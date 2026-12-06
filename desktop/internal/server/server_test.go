package server

import (
	"bytes"
	"context"
	"encoding/json"
	"image"
	"image/color"
	_ "image/jpeg"
	"image/png"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"dkst-even-web-gateway/internal/scraper"
	"dkst-even-web-gateway/internal/store"
)

func makeTestPNG(t *testing.T) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, 4, 4))
	img.Set(0, 0, color.RGBA{R: 120, G: 240, B: 120, A: 255})
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatalf("encode png: %v", err)
	}
	return buf.Bytes()
}

func TestGatewayAPIAuthAndEndpoints(t *testing.T) {
	st, err := store.Open(":memory:")
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	defer st.Close()

	_, _ = st.SaveServerConfig(store.ServerConfig{
		Host:                "127.0.0.1",
		Port:                4174,
		APIToken:            "tok-xyz",
		AllowPrivateNetwork: true,
	})

	site, err := st.CreateSite(store.Site{Name: "Tech News", URL: "https://example.com", Kind: store.SiteKindHTMLList, Enabled: true})
	if err != nil {
		t.Fatalf("create site: %v", err)
	}
	_ = st.UpsertArticles(site.ID, []store.Article{
		{ExternalKey: "k1", Title: "Article One", URL: "https://example.com/1", ContentText: "Readable content one"},
	}, 10)

	sc := scraper.NewService(st)
	gw := NewGatewayServer(st, sc, nil)
	handler := gw.Handler()

	// 1. Missing token -> 401
	req := httptest.NewRequest(http.MethodGet, "/api/health", nil)
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 without token, got %d", rec.Code)
	}

	// 2. Valid token -> 200 on /api/sites
	req = httptest.NewRequest(http.MethodGet, "/api/sites", nil)
	req.Header.Set("Authorization", "Bearer tok-xyz")
	rec = httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 on /api/sites, got %d", rec.Code)
	}
	var sitesResp struct {
		Sites []store.Site `json:"sites"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &sitesResp); err != nil || len(sitesResp.Sites) != 1 {
		t.Fatalf("unexpected sites response: %s", rec.Body.String())
	}

	// 3. /api/sites/1/articles -> 200
	req = httptest.NewRequest(http.MethodGet, "/api/sites/1/articles", nil)
	req.Header.Set("Authorization", "Bearer tok-xyz")
	rec = httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 on articles list, got %d", rec.Code)
	}

	// 4. /api/articles/1 -> 200 with cached contentText
	req = httptest.NewRequest(http.MethodGet, "/api/articles/1", nil)
	req.Header.Set("Authorization", "Bearer tok-xyz")
	rec = httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 on article detail, got %d", rec.Code)
	}
	var artResp struct {
		Article store.Article `json:"article"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &artResp); err != nil || artResp.Article.ContentText != "Readable content one" {
		t.Fatalf("unexpected article detail: %s", rec.Body.String())
	}
}

func TestEndToEndGatewayFlow(t *testing.T) {
	pngBytes := makeTestPNG(t)
	var articlePageHits atomic.Int32

	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/rss.xml":
			w.Header().Set("Content-Type", "application/rss+xml; charset=utf-8")
			_, _ = w.Write([]byte(`<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel><title>Mock RSS</title>
<item>
  <title>RSS Headline One</title>
  <link>/article/rss-1</link>
  <description>Short teaser</description>
  <enclosure url="/assets/cover.png" type="image/png" />
</item>
</channel></rss>`))

		case "/list":
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			_, _ = w.Write([]byte(`<html><body><main>
				<article class="card">
					<h2><a href="/article/html-1">HTML List Article Title</a></h2>
					<img src="" data-src="/assets/cover.png" />
				</article>
			</main></body></html>`))

		case "/article/rss-1", "/article/html-1":
			articlePageHits.Add(1)
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			_, _ = w.Write([]byte(`<html><head><title>Full Article</title><meta property="og:image" content="/assets/cover.png"></head>
				<body><div class="post-body"><p>First full paragraph for Even Realities glasses.</p><p>Second paragraph cached in SQLite.</p></div></body></html>`))

		case "/single":
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			_, _ = w.Write([]byte(`<html><head><title>Single Page Brief</title></head>
				<body><main><article class="solo"><p>Standalone weather and schedule briefing for glasses.</p></article></main></body></html>`))

		case "/assets/cover.png":
			w.Header().Set("Content-Type", "image/png")
			_, _ = w.Write(pngBytes)

		default:
			http.NotFound(w, r)
		}
	}))
	defer upstream.Close()

	st, err := store.Open(":memory:")
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	defer st.Close()

	const token = "e2e-secret-token"
	_, err = st.SaveServerConfig(store.ServerConfig{
		Host:                "127.0.0.1",
		Port:                4174,
		APIToken:            token,
		AllowPrivateNetwork: true,
	})
	if err != nil {
		t.Fatalf("save config: %v", err)
	}

	rssSite, err := st.CreateSite(store.Site{
		Name:            "Mock RSS",
		URL:             upstream.URL + "/rss.xml",
		Kind:            store.SiteKindRSS,
		ContentSelector: ".post-body",
		Enabled:         true,
	})
	if err != nil {
		t.Fatalf("create rss site: %v", err)
	}
	listSite, err := st.CreateSite(store.Site{
		Name:            "Mock List",
		URL:             upstream.URL + "/list",
		Kind:            store.SiteKindHTMLList,
		ListSelector:    "article.card",
		TitleSelector:   "h2 a",
		ContentSelector: ".post-body",
		Enabled:         true,
	})
	if err != nil {
		t.Fatalf("create list site: %v", err)
	}
	singleSite, err := st.CreateSite(store.Site{
		Name:            "Mock Single",
		URL:             upstream.URL + "/single",
		Kind:            store.SiteKindSinglePage,
		ContentSelector: "article.solo",
		Enabled:         true,
	})
	if err != nil {
		t.Fatalf("create single site: %v", err)
	}

	sc := scraper.NewService(st)
	gw := NewGatewayServer(st, sc, nil)
	gwSrv := httptest.NewServer(gw.Handler())
	defer gwSrv.Close()

	doReq := func(method, path string, bearer string) *http.Response {
		t.Helper()
		req, err := http.NewRequest(method, gwSrv.URL+path, nil)
		if err != nil {
			t.Fatalf("new request: %v", err)
		}
		if bearer != "" {
			req.Header.Set("Authorization", "Bearer "+bearer)
		}
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatalf("http %s %s: %v", method, path, err)
		}
		return resp
	}

	// 1. Bearer auth enforcement
	resp := doReq(http.MethodGet, "/api/sites", "")
	resp.Body.Close()
	if resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 without token, got %d", resp.StatusCode)
	}
	resp = doReq(http.MethodGet, "/api/sites", "wrong-token")
	resp.Body.Close()
	if resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 with wrong token, got %d", resp.StatusCode)
	}

	// 2. Fetch RSS site articles (triggers auto-fetch on first access)
	resp = doReq(http.MethodGet, "/api/sites/"+strconv.FormatInt(rssSite.ID, 10)+"/articles", token)
	var rssArticlesResp struct {
		Articles []store.ArticleSummary `json:"articles"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&rssArticlesResp); err != nil {
		t.Fatalf("decode rss articles: %v", err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusOK || len(rssArticlesResp.Articles) != 1 {
		t.Fatalf("expected 1 rss article, got status=%d len=%d", resp.StatusCode, len(rssArticlesResp.Articles))
	}
	if !rssArticlesResp.Articles[0].HasImage {
		t.Fatal("expected rss article to have resolved image")
	}

	// 3. On-demand article content extraction & caching
	artID := rssArticlesResp.Articles[0].ID
	resp = doReq(http.MethodGet, "/api/articles/"+strconv.FormatInt(artID, 10), token)
	var artDetail struct {
		Article store.Article `json:"article"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&artDetail); err != nil {
		t.Fatalf("decode article detail: %v", err)
	}
	resp.Body.Close()
	if !strings.Contains(artDetail.Article.ContentText, "First full paragraph for Even Realities glasses.") {
		t.Fatalf("unexpected extracted article content: %q", artDetail.Article.ContentText)
	}
	if hits := articlePageHits.Load(); hits != 1 {
		t.Fatalf("expected 1 upstream article hit, got %d", hits)
	}

	// Second request should serve cached content from SQLite without hitting upstream again
	resp = doReq(http.MethodGet, "/api/articles/"+strconv.FormatInt(artID, 10), token)
	resp.Body.Close()
	if hits := articlePageHits.Load(); hits != 1 {
		t.Fatalf("expected cached article content (still 1 upstream hit), got %d", hits)
	}

	// Mark article as read
	resp = doReq(http.MethodPost, "/api/articles/"+strconv.FormatInt(artID, 10)+"/read", token)
	resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 on mark read, got %d", resp.StatusCode)
	}

	// 4. HTML list site auto-fetch
	resp = doReq(http.MethodGet, "/api/sites/"+strconv.FormatInt(listSite.ID, 10)+"/articles", token)
	var listResp struct {
		Articles []store.ArticleSummary `json:"articles"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&listResp); err != nil {
		t.Fatalf("decode html list articles: %v", err)
	}
	resp.Body.Close()
	if len(listResp.Articles) != 1 || listResp.Articles[0].Title != "HTML List Article Title" {
		t.Fatalf("unexpected html list articles: %+v", listResp.Articles)
	}

	// 5. Single page site auto-fetch
	resp = doReq(http.MethodGet, "/api/sites/"+strconv.FormatInt(singleSite.ID, 10)+"/articles", token)
	var singleResp struct {
		Articles []store.ArticleSummary `json:"articles"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&singleResp); err != nil {
		t.Fatalf("decode single page articles: %v", err)
	}
	resp.Body.Close()
	if len(singleResp.Articles) != 1 || !singleResp.Articles[0].HasContent {
		t.Fatalf("unexpected single page articles: %+v", singleResp.Articles)
	}

	// 6. Image proxy with ?token= auth
	imgTarget := url.QueryEscape(upstream.URL + "/assets/cover.png")
	resp = doReq(http.MethodGet, "/api/image?url="+imgTarget+"&token="+token, "")
	var gotImg bytes.Buffer
	_, _ = gotImg.ReadFrom(resp.Body)
	resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 from image proxy, got %d", resp.StatusCode)
	}
	if !strings.HasPrefix(resp.Header.Get("Content-Type"), "image/jpeg") {
		t.Fatalf("expected downscaled image/jpeg content-type, got %q", resp.Header.Get("Content-Type"))
	}
	if gotImg.Len() == 0 {
		t.Fatalf("expected non-empty downscaled image bytes")
	}

	// 7. SSRF protection: disable AllowPrivateNetwork and verify loopback image proxy is blocked with 403
	_, err = st.SaveServerConfig(store.ServerConfig{
		Host:                "127.0.0.1",
		Port:                4174,
		APIToken:            token,
		AllowPrivateNetwork: false,
	})
	if err != nil {
		t.Fatalf("disable allowPrivateNetwork: %v", err)
	}
	resp = doReq(http.MethodGet, "/api/image?url="+imgTarget+"&token="+token, "")
	resp.Body.Close()
	if resp.StatusCode != http.StatusForbidden {
		t.Fatalf("expected 403 Forbidden for loopback image proxy with SSRF protection enabled, got %d", resp.StatusCode)
	}
}

func pickFreePort(t *testing.T) int {
	t.Helper()
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("pick free port: %v", err)
	}
	defer ln.Close()
	return ln.Addr().(*net.TCPAddr).Port
}

func TestGatewayServerRestartOnPortChange(t *testing.T) {
	st, err := store.Open(":memory:")
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	defer st.Close()

	port1 := pickFreePort(t)
	port2 := pickFreePort(t)
	if port1 == port2 {
		port2 = pickFreePort(t)
	}

	_, err = st.SaveServerConfig(store.ServerConfig{Host: "127.0.0.1", Port: port1})
	if err != nil {
		t.Fatalf("save initial config: %v", err)
	}
	sc := scraper.NewService(st)
	gw := NewGatewayServer(st, sc, nil)
	defer func() { _, _ = gw.Stop() }()

	status, err := gw.Start()
	if err != nil || !status.Running || status.Port != port1 {
		t.Fatalf("start failed: status=%+v err=%v", status, err)
	}

	// Change port in config and trigger RestartIfEndpointChanged
	_, err = st.SaveServerConfig(store.ServerConfig{Host: "127.0.0.1", Port: port2})
	if err != nil {
		t.Fatalf("save updated config: %v", err)
	}
	newStatus, restarted, err := gw.RestartIfEndpointChanged()
	if err != nil || !restarted || !newStatus.Running || newStatus.Port != port2 {
		t.Fatalf("expected clean restart on port %d, got status=%+v restarted=%v err=%v", port2, newStatus, restarted, err)
	}

	resp, err := http.Get(newStatus.LocalURL + "/api/health")
	if err != nil {
		t.Fatalf("health check on restarted port failed: %v", err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 on restarted /api/health, got %d", resp.StatusCode)
	}
}

func TestGatewayAIEndpointsAndCancellation(t *testing.T) {
	st, err := store.Open(":memory:")
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	defer st.Close()

	var upstreamCancelled atomic.Bool
	blockCh := make(chan struct{})
	defer close(blockCh)

	mockAI := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/chat/completions" {
			http.NotFound(w, r)
			return
		}
		var body struct {
			Messages []struct {
				Role    string `json:"role"`
				Content string `json:"content"`
			} `json:"messages"`
		}
		_ = json.NewDecoder(r.Body).Decode(&body)
		userMsg := ""
		if len(body.Messages) > 1 {
			userMsg = body.Messages[1].Content
		}
		if strings.Contains(userMsg, "SLOW_CANCEL_TEST") {
			select {
			case <-r.Context().Done():
				upstreamCancelled.Store(true)
				return
			case <-blockCh:
				return
			}
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"choices":[{"message":{"content":"번역된 본문입니다."}}]}`))
	}))
	defer mockAI.Close()

	site, err := st.CreateSite(store.Site{Name: "Sample", URL: "https://example.com", Kind: store.SiteKindHTMLList, Enabled: true})
	if err != nil {
		t.Fatalf("create site: %v", err)
	}
	_ = st.UpsertArticles(site.ID, []store.Article{
		{ExternalKey: "a1", Title: "Hello World", URL: "https://example.com/1", ContentText: "Original English body text."},
		{ExternalKey: "a2", Title: "Slow Article", URL: "https://example.com/2", ContentText: "SLOW_CANCEL_TEST body."},
	}, 10)

	sc := scraper.NewService(st)
	gw := NewGatewayServer(st, sc, nil)
	handler := gw.Handler()

	// 1. Before AI config -> enabled: false
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/ai/status", nil))
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"enabled":false`) {
		t.Fatalf("expected enabled:false, got %d %s", rec.Code, rec.Body.String())
	}

	// 2. Configure AI with host:port only (strip http://)
	hostPort := strings.TrimPrefix(mockAI.URL, "http://")
	_, err = st.SaveAIConfig(store.AIConfig{
		Endpoint: hostPort,
		Model:    "test-model",
		CustomPrompts: [3]store.AICustomPrompt{
			{Index: 1, Name: "3줄 요약", Prompt: "Summarize in 3 lines"},
			{Index: 2, Name: "", Prompt: ""},
			{Index: 3, Name: "핵심만", Prompt: "Key facts only"},
		},
	})
	if err != nil {
		t.Fatalf("save ai config: %v", err)
	}

	rec = httptest.NewRecorder()
	handler.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/ai/status", nil))
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"enabled":true`) {
		t.Fatalf("expected enabled:true, got %d %s", rec.Code, rec.Body.String())
	}

	// 3. POST /api/articles/{id}/ai translates cached article without sending body from client
	articles, _ := st.ListArticles(site.ID, 10, 0)
	var firstID, slowID int64
	for _, a := range articles {
		if a.Title == "Hello World" {
			firstID = a.ID
		} else if a.Title == "Slow Article" {
			slowID = a.ID
		}
	}
	req := httptest.NewRequest(http.MethodPost, "/api/articles/"+strconv.FormatInt(firstID, 10)+"/ai", strings.NewReader(`{"action":"translate","lang":"ko"}`))
	req.Header.Set("Content-Type", "application/json")
	rec = httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), "번역된 본문입니다.") {
		t.Fatalf("expected translated body, got %d %s", rec.Code, rec.Body.String())
	}

	// 4. Cancelling client request context propagates to upstream LLM request
	ctx, cancel := context.WithCancel(context.Background())
	reqCancel := httptest.NewRequest(http.MethodPost, "/api/articles/"+strconv.FormatInt(slowID, 10)+"/ai", strings.NewReader(`{"action":"summarize","lang":"ko"}`)).WithContext(ctx)
	reqCancel.Header.Set("Content-Type", "application/json")
	done := make(chan int, 1)
	go func() {
		r := httptest.NewRecorder()
		handler.ServeHTTP(r, reqCancel)
		done <- r.Code
	}()
	time.Sleep(50 * time.Millisecond)
	cancel()
	select {
	case code := <-done:
		if code != 499 {
			t.Fatalf("expected 499 on cancelled request, got %d", code)
		}
	case <-time.After(2 * time.Second):
		t.Fatalf("cancelled AI request did not abort promptly")
	}
	time.Sleep(30 * time.Millisecond)
	if !upstreamCancelled.Load() {
		t.Fatalf("expected upstream mock AI request context to be cancelled")
	}

	// 5. Site-wide content AI prompt: GET /api/articles/{id} returns immediately with aiContentPending=true,
	//    then POST /api/articles/{id}/ai action=site_content processes & caches it.
	if _, err := st.UpdateSiteAIPrompts(site.ID, "", "한국어로 요약"); err != nil {
		t.Fatalf("update site ai prompts: %v", err)
	}
	rec = httptest.NewRecorder()
	handler.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/articles/"+strconv.FormatInt(firstID, 10), nil))
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"aiContentPending":true`) {
		t.Fatalf("expected aiContentPending:true without blocking, got %d %s", rec.Code, rec.Body.String())
	}

	reqSiteAI := httptest.NewRequest(http.MethodPost, "/api/articles/"+strconv.FormatInt(firstID, 10)+"/ai", strings.NewReader(`{"action":"site_content","lang":"ko"}`))
	reqSiteAI.Header.Set("Content-Type", "application/json")
	rec = httptest.NewRecorder()
	handler.ServeHTTP(rec, reqSiteAI)
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), "번역된 본문입니다.") {
		t.Fatalf("expected site_content AI result, got %d %s", rec.Code, rec.Body.String())
	}

	// Subsequent GET /api/articles/{id} now returns cached aiContent with aiContentPending omitted/false
	rec = httptest.NewRecorder()
	handler.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/articles/"+strconv.FormatInt(firstID, 10), nil))
	if rec.Code != http.StatusOK || strings.Contains(rec.Body.String(), `"aiContentPending":true`) || !strings.Contains(rec.Body.String(), `"aiContent":"번역된 본문입니다."`) {
		t.Fatalf("expected cached aiContent without pending flag, got %d %s", rec.Code, rec.Body.String())
	}

	// 6. SSE streaming mode returns text/event-stream with meta, delta, and done events
	reqStream := httptest.NewRequest(http.MethodPost, "/api/articles/"+strconv.FormatInt(firstID, 10)+"/ai", strings.NewReader(`{"action":"translate","lang":"ko","stream":true}`))
	reqStream.Header.Set("Content-Type", "application/json")
	reqStream.Header.Set("Accept", "text/event-stream")
	rec = httptest.NewRecorder()
	handler.ServeHTTP(rec, reqStream)
	if rec.Code != http.StatusOK || !strings.Contains(rec.Header().Get("Content-Type"), "text/event-stream") {
		t.Fatalf("expected text/event-stream 200, got %d %q", rec.Code, rec.Header().Get("Content-Type"))
	}
	bodyStr := rec.Body.String()
	if !strings.Contains(bodyStr, `"type":"meta"`) || !strings.Contains(bodyStr, `"type":"delta"`) || !strings.Contains(bodyStr, `"type":"done"`) {
		t.Fatalf("expected meta/delta/done SSE frames, got %s", bodyStr)
	}
}

func makeSizedTestPNG(t *testing.T, w, h int) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	img.Set(0, 0, color.RGBA{R: 80, G: 180, B: 240, A: 255})
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatalf("encode %dx%d png: %v", w, h, err)
	}
	return buf.Bytes()
}

func TestOptInPWAAndAuthScoping(t *testing.T) {
	// 1. DefaultServerConfig and fresh Store default EnablePWA to false (opt-in)
	if store.DefaultServerConfig().EnablePWA {
		t.Fatalf("expected DefaultServerConfig().EnablePWA to be false")
	}

	st, err := store.Open(":memory:")
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	defer st.Close()

	initialCfg, err := st.GetServerConfig()
	if err != nil {
		t.Fatalf("get default config: %v", err)
	}
	if initialCfg.EnablePWA {
		t.Fatalf("expected fresh store EnablePWA to default to false")
	}

	sc := scraper.NewService(st)
	gw := NewGatewayServer(st, sc, nil)
	handler := gw.Handler()

	// 2. EnablePWA=false -> GET / and GET /manifest.webmanifest return 404
	for _, p := range []string{"/", "/manifest.webmanifest"} {
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, p, nil))
		if rec.Code != http.StatusNotFound {
			t.Fatalf("expected 404 when EnablePWA=false for %s, got %d", p, rec.Code)
		}
	}

	// 3. EnablePWA=true + APIToken set
	const token = "pwa-secret-token"
	_, err = st.SaveServerConfig(store.ServerConfig{
		Host:                "127.0.0.1",
		Port:                4174,
		APIToken:            token,
		AllowPrivateNetwork: true,
		EnablePWA:           true,
	})
	if err != nil {
		t.Fatalf("save config with EnablePWA=true: %v", err)
	}

	// GET / -> 200 HTML without token
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 for GET / without token, got %d", rec.Code)
	}
	if ct := rec.Header().Get("Content-Type"); !strings.Contains(ct, "text/html") {
		t.Fatalf("expected text/html for GET /, got %q", ct)
	}

	// GET /manifest.webmanifest -> 200 JSON without token
	rec = httptest.NewRecorder()
	handler.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/manifest.webmanifest", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 for GET /manifest.webmanifest without token, got %d", rec.Code)
	}
	if ct := rec.Header().Get("Content-Type"); !strings.Contains(ct, "json") {
		t.Fatalf("expected json Content-Type for manifest, got %q", ct)
	}
	var manifest map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &manifest); err != nil {
		t.Fatalf("manifest.webmanifest is not valid JSON: %v", err)
	}

	// GET /sw.js -> 200 JS without token
	rec = httptest.NewRecorder()
	handler.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/sw.js", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 for GET /sw.js without token, got %d", rec.Code)
	}
	if ct := rec.Header().Get("Content-Type"); !strings.Contains(ct, "javascript") {
		t.Fatalf("expected javascript Content-Type for sw.js, got %q", ct)
	}

	// GET /api/sites without token -> 401
	rec = httptest.NewRecorder()
	handler.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/sites", nil))
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 for GET /api/sites without token, got %d", rec.Code)
	}

	// GET /api/sites with Bearer token -> 200
	req := httptest.NewRequest(http.MethodGet, "/api/sites", nil)
	req.Header.Set("Authorization", "Bearer "+token)
	rec = httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 for GET /api/sites with Bearer token, got %d", rec.Code)
	}
}

func TestImageProxyResolutionBounds(t *testing.T) {
	largePNG := makeSizedTestPNG(t, 1600, 1600)
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "image/png")
		_, _ = w.Write(largePNG)
	}))
	defer upstream.Close()

	st, err := store.Open(":memory:")
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	defer st.Close()

	_, err = st.SaveServerConfig(store.ServerConfig{
		Host:                "127.0.0.1",
		Port:                4174,
		AllowPrivateNetwork: true,
	})
	if err != nil {
		t.Fatalf("save config: %v", err)
	}

	sc := scraper.NewService(st)
	gw := NewGatewayServer(st, sc, nil)
	handler := gw.Handler()

	imgURL := url.QueryEscape(upstream.URL + "/large.png")

	// 1. Omitted w/h -> stays <= 288x144
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/image?url="+imgURL, nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 for default image proxy, got %d", rec.Code)
	}
	img, _, err := image.Decode(bytes.NewReader(rec.Body.Bytes()))
	if err != nil {
		t.Fatalf("decode default proxy image: %v", err)
	}
	b := img.Bounds()
	if b.Dx() > 288 || b.Dy() > 144 {
		t.Fatalf("expected default image <= 288x144, got %dx%d", b.Dx(), b.Dy())
	}

	// 2. w=800&h=800 -> preserves higher resolution (800x800)
	rec = httptest.NewRecorder()
	handler.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/image?url="+imgURL+"&w=800&h=800", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 for 800x800 image proxy, got %d", rec.Code)
	}
	img, _, err = image.Decode(bytes.NewReader(rec.Body.Bytes()))
	if err != nil {
		t.Fatalf("decode 800x800 proxy image: %v", err)
	}
	b = img.Bounds()
	if b.Dx() != 800 || b.Dy() != 800 {
		t.Fatalf("expected 800x800 image, got %dx%d", b.Dx(), b.Dy())
	}

	// 3. w=2000&h=2000 -> capped at 1200x1200
	rec = httptest.NewRecorder()
	handler.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/image?url="+imgURL+"&w=2000&h=2000", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 for 2000x2000 image proxy, got %d", rec.Code)
	}
	img, _, err = image.Decode(bytes.NewReader(rec.Body.Bytes()))
	if err != nil {
		t.Fatalf("decode capped proxy image: %v", err)
	}
	b = img.Bounds()
	if b.Dx() != 1200 || b.Dy() != 1200 {
		t.Fatalf("expected image capped at 1200x1200, got %dx%d", b.Dx(), b.Dy())
	}
}

func TestGatewayCORSProxyRoute(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("token") != "" {
			t.Errorf("gateway API token leaked to upstream: %s", r.URL.RawQuery)
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"path":"` + r.URL.Path + `"}`))
	}))
	defer upstream.Close()

	st, err := store.Open(":memory:")
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	defer st.Close()

	_, _ = st.SaveServerConfig(store.ServerConfig{
		Host:     "127.0.0.1",
		Port:     4174,
		APIToken: "main-secret-token",
	})
	_, err = st.CreateProxyRoute(store.ProxyRoute{
		Name:        "DKST Aircraft",
		Slug:        "aircraft",
		TargetURL:   upstream.URL + "/api/v3/lat/{lat}/lon/{lon}/dist/{radius}",
		Methods:     "GET",
		CacheTTLSec: 10,
		Enabled:     true,
	})
	if err != nil {
		t.Fatalf("create proxy route: %v", err)
	}

	sc := scraper.NewService(st)
	gw := NewGatewayServer(st, sc, nil)
	handler := gw.Handler()

	// 1. Missing token -> 401
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/proxy/aircraft?lat=37.5665&lon=126.9780&radius=50", nil))
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 without token, got %d", rec.Code)
	}

	// 2. Valid ?token= -> 200 with CORS headers and substituted upstream path
	rec = httptest.NewRecorder()
	handler.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/proxy/aircraft?token=main-secret-token&lat=37.5665&lon=126.9780&radius=50", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 with valid token, got %d %s", rec.Code, rec.Body.String())
	}
	if rec.Header().Get("Access-Control-Allow-Origin") != "*" {
		t.Fatalf("expected CORS header, got %q", rec.Header().Get("Access-Control-Allow-Origin"))
	}
	if !strings.Contains(rec.Body.String(), "/api/v3/lat/37.5665/lon/126.9780/dist/50") {
		t.Fatalf("unexpected proxied response: %s", rec.Body.String())
	}

	// 3. Unknown proxy slug -> 404
	rec = httptest.NewRecorder()
	handler.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/proxy/unknown?token=main-secret-token", nil))
	if rec.Code != http.StatusNotFound {
		t.Fatalf("expected 404 for unknown slug, got %d", rec.Code)
	}
}

func TestWikipediaRandomNextEndpoint(t *testing.T) {
	mockWiki := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/w/api.php" {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{
			"query": {
				"pages": {
					"42": {
						"pageid": 42,
						"title": "Seoul",
						"fullurl": "https://en.wikipedia.org/wiki/Seoul",
						"extract": "Seoul is the capital city of South Korea.\n\nIt sits along the Han River.",
						"thumbnail": {"source": "https://upload.wikimedia.org/seoul.jpg"}
					}
				}
			}
		}`))
	}))
	defer mockWiki.Close()

	st, err := store.Open(":memory:")
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	defer st.Close()

	_, _ = st.SaveServerConfig(store.ServerConfig{
		Host:                "127.0.0.1",
		Port:                4174,
		AllowPrivateNetwork: true,
	})

	site, err := st.CreateSite(store.Site{
		Name:    "Wikipedia (EN)",
		URL:     mockWiki.URL,
		Kind:    store.SiteKindWikipediaRandom,
		Enabled: true,
	})
	if err != nil {
		t.Fatalf("create wiki site: %v", err)
	}

	sc := scraper.NewService(st)
	gw := NewGatewayServer(st, sc, nil)
	handler := gw.Handler()

	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/sites/"+strconv.FormatInt(site.ID, 10)+"/next-random", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 from next-random, got %d %s", rec.Code, rec.Body.String())
	}
	var payload struct {
		Article store.Article `json:"article"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &payload); err != nil {
		t.Fatalf("decode response: %v", err)
	}
	if payload.Article.ID == 0 || payload.Article.Title != "Seoul" {
		t.Fatalf("unexpected article: %+v", payload.Article)
	}
	if !strings.Contains(payload.Article.ContentText, "Han River") {
		t.Fatalf("expected full extract in contentText, got %q", payload.Article.ContentText)
	}
	if payload.Article.ImageURL != "https://upload.wikimedia.org/seoul.jpg" {
		t.Fatalf("unexpected imageUrl: %q", payload.Article.ImageURL)
	}
}

func TestRefreshSiteWaitAITitles(t *testing.T) {
	mockSite := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/rss+xml; charset=utf-8")
		_, _ = w.Write([]byte(`<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel><title>Tech Feed</title>
<item><title>Original English Headline</title><link>https://example.com/p1</link><description>Body</description></item>
</channel></rss>`))
	}))
	defer mockSite.Close()

	mockAI := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"choices":[{"message":{"content":"번역된 헤드라인"}}]}`))
	}))
	defer mockAI.Close()

	st, err := store.Open(":memory:")
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	defer st.Close()
	_, _ = st.SaveServerConfig(store.ServerConfig{Host: "127.0.0.1", Port: 4174, AllowPrivateNetwork: true})
	_, _ = st.SaveAIConfig(store.AIConfig{Endpoint: mockAI.URL, Model: "test-model"})

	site, err := st.CreateSite(store.Site{
		Name:          "Tech Feed",
		URL:           mockSite.URL,
		Kind:          store.SiteKindRSS,
		TitleAIPrompt: "Translate title to Korean",
		Enabled:       true,
	})
	if err != nil {
		t.Fatalf("create site: %v", err)
	}

	sc := scraper.NewService(st)
	gw := NewGatewayServer(st, sc, nil)
	handler := gw.Handler()

	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/sites/"+strconv.FormatInt(site.ID, 10)+"/refresh?waitAiTitles=1", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d %s", rec.Code, rec.Body.String())
	}
	if !strings.Contains(rec.Body.String(), `"aiTitle":"번역된 헤드라인"`) {
		t.Fatalf("expected aiTitle to be completed synchronously before response, got %s", rec.Body.String())
	}
}
