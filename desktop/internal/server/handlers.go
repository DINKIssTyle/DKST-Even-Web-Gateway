package server

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"

	"dkst-even-web-gateway/internal/scraper"
	"dkst-even-web-gateway/internal/server/pwa"
)

const GatewayVersion = "0.1.0"

func (s *GatewayServer) buildMux() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("/api/health", s.handleHealth)
	mux.HandleFunc("/api/ai/status", s.handleAIStatus)
	mux.HandleFunc("/api/sites", s.handleSites)
	mux.HandleFunc("/api/sites/", s.handleSiteSubroutes)
	mux.HandleFunc("/api/articles/", s.handleArticleSubroutes)
	mux.HandleFunc("/api/image", s.handleImageProxy)
	mux.HandleFunc("/api/proxy/", s.handleProxyRoute)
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
		// Auto-fetch on first access if site has never been fetched
		if site.LastFetchedAt == "" && site.ArticleCount == 0 {
			if updated, err := s.scraper.RefreshSite(r.Context(), siteID); err == nil {
				site = updated
			} else if reloaded, getErr := s.store.GetSite(siteID); getErr == nil {
				site = reloaded
			}
		}
		limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
		offset, _ := strconv.Atoi(r.URL.Query().Get("offset"))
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
		articles, err := s.store.ListArticles(siteID, 40, 0)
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

func (s *GatewayServer) handleArticleSubroutes(w http.ResponseWriter, r *http.Request) {
	// Expected: /api/articles/{id} or /api/articles/{id}/read
	rest := strings.TrimPrefix(r.URL.Path, "/api/articles/")
	parts := strings.Split(strings.Trim(rest, "/"), "/")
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
		article, err := s.scraper.EnsureArticleContent(r.Context(), articleID)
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
		if err := s.store.MarkArticleRead(articleID, true); err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true})
		return
	}

	if parts[1] == "ai" {
		if r.Method != http.MethodPost {
			writeError(w, http.StatusMethodNotAllowed, "method not allowed")
			return
		}
		var req struct {
			Action string `json:"action"`
			Lang   string `json:"lang"`
			Stream bool   `json:"stream"`
		}
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&req); err != nil {
			writeError(w, http.StatusBadRequest, "invalid request body")
			return
		}

		wantStream := req.Stream || strings.Contains(strings.ToLower(r.Header.Get("Accept")), "text/event-stream")
		if wantStream {
			s.handleArticleAIStream(w, r, articleID, req.Action, req.Lang)
			return
		}

		result, err := s.scraper.RunArticleAI(r.Context(), articleID, req.Action, req.Lang)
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

func (s *GatewayServer) handleArticleAIStream(w http.ResponseWriter, r *http.Request, articleID int64, action string, lang string) {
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

	result, err := s.scraper.RunArticleAIStream(
		r.Context(),
		articleID,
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
