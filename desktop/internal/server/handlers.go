package server

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"

	"dkst-even-web-gateway/internal/scraper"
	"dkst-even-web-gateway/internal/server/pwa"
	"dkst-even-web-gateway/internal/store"
)

const GatewayVersion = "0.1.0"

func (s *GatewayServer) buildMux() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("/api/health", s.handleHealth)
	mux.HandleFunc("/api/ai/status", s.handleAIStatus)
	mux.HandleFunc("/api/sites", s.handleSites)
	mux.HandleFunc("/api/sites/", s.handleSiteSubroutes)
	mux.HandleFunc("/api/articles", s.handleArticles)
	mux.HandleFunc("/api/articles/", s.handleArticleSubroutes)
	mux.HandleFunc("/api/image", s.handleImageProxy)
	mux.HandleFunc("/api/proxy/", s.handleProxyRoute)
	mux.HandleFunc("/api/tts/voices", s.handleTTSVoices)
	mux.HandleFunc("/api/tts/speak", s.handleTTSSpeak)
	mux.HandleFunc("/", s.handlePWA)
	return s.withCORSAndAuth(mux)
}

func (s *GatewayServer) handlePWA(w http.ResponseWriter, r *http.Request) {
	if strings.HasPrefix(r.URL.Path, "/api/") {
		writeError(w, http.StatusNotFound, "not found")
		return
	}
	cfg, err := s.store.GetServerConfig()
	if err != nil || !cfg.EnablePWA {
		http.NotFound(w, r)
		return
	}
	pwa.Handler().ServeHTTP(w, r)
}

func (s *GatewayServer) handleProxyRoute(w http.ResponseWriter, r *http.Request) {
	rest := strings.TrimPrefix(r.URL.Path, "/api/proxy/")
	rest = strings.TrimLeft(rest, "/")
	if rest == "" {
		writeError(w, http.StatusNotFound, "proxy route not found")
		return
	}
	slug := rest
	subPath := ""
	if slash := strings.IndexByte(rest, '/'); slash >= 0 {
		slug = rest[:slash]
		subPath = rest[slash+1:]
	}
	route, err := s.store.GetProxyRouteBySlug(slug)
	if errors.Is(err, sql.ErrNoRows) || (err == nil && !route.Enabled) {
		writeError(w, http.StatusNotFound, "proxy route not found")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	s.proxy.ServeRoute(w, r, route, subPath)
}

func (s *GatewayServer) handleHealth(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	sites, err := s.store.ListSites(true)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":        true,
		"name":      "DKST Even Web Gateway",
		"version":   GatewayVersion,
		"siteCount": len(sites),
	})
}

func (s *GatewayServer) handleSites(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	sites, err := s.store.ListSites(true)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"sites": sites})
}

func (s *GatewayServer) handleSiteSubroutes(w http.ResponseWriter, r *http.Request) {
	// Expected: /api/sites/{id}/articles or /api/sites/{id}/refresh
	rest := strings.TrimPrefix(r.URL.Path, "/api/sites/")
	parts := strings.Split(strings.Trim(rest, "/"), "/")
	if len(parts) != 2 {
		writeError(w, http.StatusNotFound, "not found")
		return
	}
	siteID, err := strconv.ParseInt(parts[0], 10, 64)
	if err != nil || siteID <= 0 {
		writeError(w, http.StatusBadRequest, "invalid site id")
		return
	}

	switch parts[1] {
	case "articles":
		if r.Method != http.MethodGet {
			writeError(w, http.StatusMethodNotAllowed, "method not allowed")
			return
		}
		site, err := s.store.GetSite(siteID)
		if errors.Is(err, sql.ErrNoRows) {
			writeError(w, http.StatusNotFound, "site not found")
			return
		}
		if err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
		// Auto-fetch on first access if regular site has never been fetched
		if site.Kind != store.SiteKindCollection && site.LastFetchedAt == "" && site.ArticleCount == 0 {
			if updated, err := s.scraper.RefreshSite(r.Context(), siteID); err == nil {
				site = updated
			} else if reloaded, getErr := s.store.GetSite(siteID); getErr == nil {
				site = reloaded
			}
		}
		limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
		offset, _ := strconv.Atoi(r.URL.Query().Get("offset"))
		if site.Kind == store.SiteKindCollection {
			opts := store.CollectionQueryOptions(site, limit, offset)
			articles, total, err := s.store.ListFilteredArticles(opts)
			if err != nil {
				writeError(w, http.StatusInternalServerError, err.Error())
				return
			}
			writeJSON(w, http.StatusOK, map[string]any{
				"site":     site,
				"articles": articles,
				"total":    total,
			})
			return
		}
		if limit <= 0 {
			limit = 40
		}
		articles, err := s.store.ListArticles(siteID, limit, offset)
		if err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"site":     site,
			"articles": articles,
		})

	case "refresh":
		if r.Method != http.MethodPost {
			writeError(w, http.StatusMethodNotAllowed, "method not allowed")
			return
		}
		site, err := s.scraper.RefreshSite(r.Context(), siteID)
		if err != nil {
			writeError(w, http.StatusBadGateway, err.Error())
			return
		}
		if site.Kind == store.SiteKindCollection {
			opts := store.CollectionQueryOptions(site, site.MaxArticles, 0)
			articles, total, err := s.store.ListFilteredArticles(opts)
			if err != nil {
				writeError(w, http.StatusInternalServerError, err.Error())
				return
			}
			writeJSON(w, http.StatusOK, map[string]any{
				"site":     site,
				"articles": articles,
				"total":    total,
			})
			return
		}
		waitAI := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("waitAiTitles")))
		if waitAI == "1" || waitAI == "true" {
			_ = s.scraper.ProcessSiteAITitlesSync(r.Context(), siteID)
		}
		articles, err := s.store.ListArticles(siteID, 60, 0)
		if err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"site":     site,
			"articles": articles,
		})

	case "next-random":
		if r.Method != http.MethodPost {
			writeError(w, http.StatusMethodNotAllowed, "method not allowed")
			return
		}
		article, err := s.scraper.FetchNextRandomArticle(r.Context(), siteID)
		if errors.Is(err, sql.ErrNoRows) {
			writeError(w, http.StatusNotFound, "site not found")
			return
		}
		if err != nil {
			writeError(w, http.StatusBadGateway, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"article": article})

	default:
		writeError(w, http.StatusNotFound, "not found")
	}
}

func parseSiteIDsParam(r *http.Request) []int64 {
	raw := strings.TrimSpace(r.URL.Query().Get("site_ids"))
	if raw == "" {
		raw = strings.TrimSpace(r.URL.Query().Get("site_id"))
	}
	if raw == "" {
		return nil
	}
	parts := strings.Split(raw, ",")
	ids := make([]int64, 0, len(parts))
	for _, p := range parts {
		if id, err := strconv.ParseInt(strings.TrimSpace(p), 10, 64); err == nil && id > 0 {
			ids = append(ids, id)
		}
	}
	return ids
}

func parseReadFilterParam(r *http.Request) store.CollectionReadFilter {
	readParam := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("read")))
	switch readParam {
	case "unread":
		return store.CollectionReadUnread
	case "read":
		return store.CollectionReadRead
	case "all":
		return store.CollectionReadAll
	}
	unreadParam := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("unread")))
	if unreadParam == "true" || unreadParam == "1" {
		return store.CollectionReadUnread
	}
	return store.CollectionReadAll
}

func parseSinceParam(r *http.Request) string {
	if since := strings.TrimSpace(r.URL.Query().Get("since")); since != "" {
		return since
	}
	if hours, err := strconv.Atoi(strings.TrimSpace(r.URL.Query().Get("hours"))); err == nil && hours > 0 {
		return time.Now().UTC().Add(-time.Duration(hours) * time.Hour).Format(time.RFC3339)
	}
	return ""
}

func (s *GatewayServer) handleArticles(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	offset, _ := strconv.Atoi(r.URL.Query().Get("offset"))
	if limit <= 0 {
		limit = 40
	}
	if limit > 100 {
		limit = 100
	}
	matchAll := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("match_all")))
	opts := store.ArticleQueryOptions{
		SiteIDs:          parseSiteIDsParam(r),
		ReadFilter:       parseReadFilterParam(r),
		IncludeKeywords:  strings.TrimSpace(r.URL.Query().Get("include")),
		ExcludeKeywords:  strings.TrimSpace(r.URL.Query().Get("exclude")),
		MatchAllInclude:  matchAll == "true" || matchAll == "1",
		Query:            strings.TrimSpace(r.URL.Query().Get("q")),
		Since:            parseSinceParam(r),
		Limit:            limit,
		Offset:           offset,
		EnabledSitesOnly: true,
	}
	articles, total, err := s.store.ListFilteredArticles(opts)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"articles": articles,
		"total":    total,
	})
}

func (s *GatewayServer) handleArticleSearch(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	query := strings.TrimSpace(r.URL.Query().Get("q"))
	if query == "" {
		writeError(w, http.StatusBadRequest, "query parameter 'q' is required")
		return
	}
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	offset, _ := strconv.Atoi(r.URL.Query().Get("offset"))
	if limit <= 0 {
		limit = 20
	}
	if limit > 50 {
		limit = 50
	}
	opts := store.ArticleQueryOptions{
		SiteIDs:          parseSiteIDsParam(r),
		ReadFilter:       parseReadFilterParam(r),
		Query:            query,
		Since:            parseSinceParam(r),
		Limit:            limit,
		Offset:           offset,
		EnabledSitesOnly: true,
	}
	articles, total, err := s.store.ListFilteredArticles(opts)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"query":    query,
		"articles": articles,
		"total":    total,
	})
}

func (s *GatewayServer) handleArticleSubroutes(w http.ResponseWriter, r *http.Request) {
	// Expected: /api/articles/search, /api/articles/{id}, /api/articles/{id}/read, or /api/articles/{id}/ai
	rest := strings.TrimPrefix(r.URL.Path, "/api/articles/")
	parts := strings.Split(strings.Trim(rest, "/"), "/")
	if len(parts) == 1 && parts[0] == "search" {
		s.handleArticleSearch(w, r)
		return
	}
	if len(parts) < 1 || len(parts) > 2 {
		writeError(w, http.StatusNotFound, "not found")
		return
	}
	articleID, err := strconv.ParseInt(parts[0], 10, 64)
	if err != nil || articleID <= 0 {
		writeError(w, http.StatusBadRequest, "invalid article id")
		return
	}

	if len(parts) == 1 {
		if r.Method != http.MethodGet {
			writeError(w, http.StatusMethodNotAllowed, "method not allowed")
			return
		}
		collectionID, _ := strconv.ParseInt(strings.TrimSpace(r.URL.Query().Get("collection_id")), 10, 64)
		article, err := s.scraper.EnsureArticleContentWithCollection(r.Context(), articleID, collectionID)
		if errors.Is(err, sql.ErrNoRows) {
			writeError(w, http.StatusNotFound, "article not found")
			return
		}
		if err != nil {
			writeError(w, http.StatusBadGateway, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"article": article})
		return
	}

	if parts[1] == "read" {
		if r.Method != http.MethodPost {
			writeError(w, http.StatusMethodNotAllowed, "method not allowed")
			return
		}
		readVal := true
		if r.Body != nil {
			var req struct {
				Read *bool `json:"read"`
			}
			err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024)).Decode(&req)
			if err != nil && !errors.Is(err, io.EOF) {
				writeError(w, http.StatusBadRequest, "invalid request body")
				return
			}
			if req.Read != nil {
				readVal = *req.Read
			}
		}
		if err := s.store.MarkArticleRead(articleID, readVal); err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "read": readVal})
		return
	}

	if parts[1] == "ai" {
		if r.Method != http.MethodPost {
			writeError(w, http.StatusMethodNotAllowed, "method not allowed")
			return
		}
		var req struct {
			Action       string `json:"action"`
			Lang         string `json:"lang"`
			Stream       bool   `json:"stream"`
			CollectionID int64  `json:"collectionId"`
		}
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&req); err != nil {
			writeError(w, http.StatusBadRequest, "invalid request body")
			return
		}

		wantStream := req.Stream || strings.Contains(strings.ToLower(r.Header.Get("Accept")), "text/event-stream")
		if wantStream {
			s.handleArticleAIStream(w, r, articleID, req.CollectionID, req.Action, req.Lang)
			return
		}

		result, err := s.scraper.RunArticleAIWithCollection(r.Context(), articleID, req.CollectionID, req.Action, req.Lang)
		if err != nil {
			switch {
			case errors.Is(err, context.Canceled):
				writeError(w, 499, "request cancelled")
			case errors.Is(err, sql.ErrNoRows):
				writeError(w, http.StatusNotFound, "article not found")
			default:
				writeError(w, http.StatusBadGateway, err.Error())
			}
			return
		}
		writeJSON(w, http.StatusOK, result)
		return
	}

	writeError(w, http.StatusNotFound, "not found")
}

func (s *GatewayServer) handleArticleAIStream(w http.ResponseWriter, r *http.Request, articleID int64, collectionID int64, action string, lang string) {
	flusher, _ := w.(http.Flusher)
	headersSent := false

	writeEvent := func(payload map[string]any) error {
		if !headersSent {
			w.Header().Set("Content-Type", "text/event-stream; charset=utf-8")
			w.Header().Set("Cache-Control", "no-cache")
			w.Header().Set("Connection", "keep-alive")
			w.Header().Set("X-Accel-Buffering", "no")
			w.WriteHeader(http.StatusOK)
			headersSent = true
		}
		b, err := json.Marshal(payload)
		if err != nil {
			return err
		}
		if _, err := w.Write([]byte("data: " + string(b) + "\n\n")); err != nil {
			return err
		}
		if flusher != nil {
			flusher.Flush()
		}
		return nil
	}

	result, err := s.scraper.RunArticleAIStreamWithCollection(
		r.Context(),
		articleID,
		collectionID,
		action,
		lang,
		func(title string, label string) error {
			return writeEvent(map[string]any{
				"type":  "meta",
				"title": title,
				"label": label,
			})
		},
		func(delta string) error {
			return writeEvent(map[string]any{
				"type": "delta",
				"text": delta,
			})
		},
	)
	if err != nil {
		if !headersSent {
			switch {
			case errors.Is(err, context.Canceled):
				writeError(w, 499, "request cancelled")
			case errors.Is(err, sql.ErrNoRows):
				writeError(w, http.StatusNotFound, "article not found")
			default:
				writeError(w, http.StatusBadGateway, err.Error())
			}
			return
		}
		if !errors.Is(err, context.Canceled) {
			_ = writeEvent(map[string]any{
				"type":  "error",
				"error": err.Error(),
			})
		}
		return
	}

	_ = writeEvent(map[string]any{
		"type":        "done",
		"title":       result.Title,
		"contentText": result.ContentText,
		"label":       result.Label,
	})
}

func (s *GatewayServer) handleAIStatus(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	cfg, err := s.store.GetAIConfig()
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	enabled := strings.TrimSpace(cfg.Endpoint) != "" && strings.TrimSpace(cfg.Model) != ""
	type customPromptStatus struct {
		Index   int    `json:"index"`
		Name    string `json:"name"`
		Enabled bool   `json:"enabled"`
	}
	prompts := make([]customPromptStatus, 0, len(cfg.CustomPrompts))
	for i, cp := range cfg.CustomPrompts {
		prompts = append(prompts, customPromptStatus{
			Index:   i + 1,
			Name:    cp.Name,
			Enabled: strings.TrimSpace(cp.Prompt) != "",
		})
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"enabled":       enabled,
		"model":         cfg.Model,
		"customPrompts": prompts,
	})
}

func (s *GatewayServer) handleImageProxy(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	target := strings.TrimSpace(r.URL.Query().Get("url"))
	if target == "" {
		writeError(w, http.StatusBadRequest, "missing url parameter")
		return
	}
	res, err := s.scraper.Fetcher().FetchImage(r.Context(), target)
	if err != nil {
		switch {
		case errors.Is(err, scraper.ErrPrivateHost):
			writeError(w, http.StatusForbidden, err.Error())
		case errors.Is(err, scraper.ErrDisallowedURL):
			writeError(w, http.StatusBadRequest, err.Error())
		default:
			writeError(w, http.StatusBadGateway, err.Error())
		}
		return
	}
	maxW, _ := strconv.Atoi(r.URL.Query().Get("w"))
	maxH, _ := strconv.Atoi(r.URL.Query().Get("h"))
	body, contentType := scraper.DownscaleImage(res.Body, res.ContentType, maxW, maxH)

	w.Header().Set("Content-Type", contentType)
	w.Header().Set("Cache-Control", "public, max-age=3600")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(body)
}
