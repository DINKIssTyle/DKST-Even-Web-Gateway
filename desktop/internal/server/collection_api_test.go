package server

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"dkst-even-web-gateway/internal/scraper"
	"dkst-even-web-gateway/internal/store"
)

func TestUnifiedArticleAndCollectionEndpoints(t *testing.T) {
	st, err := store.Open(":memory:")
	if err != nil {
		t.Fatalf("open store: %v", err)
	}
	defer st.Close()

	sc := scraper.NewService(st)
	srv := NewGatewayServer(st, sc, nil)
	handler := srv.buildMux()

	siteA, err := st.CreateSite(store.Site{
		Name:            "Tech Daily",
		URL:             "https://tech.example.com",
		Kind:            store.SiteKindRSS,
		ContentAIPrompt: "Site prompt",
		Enabled:         true,
	})
	if err != nil {
		t.Fatalf("create siteA: %v", err)
	}
	now := time.Now().UTC()
	if err := st.UpsertArticles(siteA.ID, []store.Article{
		{ExternalKey: "k1", Title: "Go 1.25 Released", URL: "https://tech.example.com/go", ContentText: "Go release notes", FetchedAt: now.Add(-10 * time.Minute).Format(time.RFC3339)},
		{ExternalKey: "k2", Title: "Rust Async Update", URL: "https://tech.example.com/rust", ContentText: "Rust async news", FetchedAt: now.Add(-5 * time.Minute).Format(time.RFC3339)},
	}, 30); err != nil {
		t.Fatalf("upsert: %v", err)
	}

	col, err := st.CreateSite(store.Site{
		Name:            "Go Digest",
		Kind:            store.SiteKindCollection,
		ContentAIPrompt: "Collection prompt",
		Enabled:         true,
		CollectionConfig: &store.CollectionConfig{
			SiteIDs:         []int64{siteA.ID},
			ReadFilter:      store.CollectionReadUnread,
			IncludeKeywords: "Go",
		},
	})
	if err != nil {
		t.Fatalf("create collection: %v", err)
	}

	// 1. GET /api/articles?read=unread
	req := httptest.NewRequest(http.MethodGet, "/api/articles?read=unread&limit=10", nil)
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /api/articles status=%d body=%s", rec.Code, rec.Body.String())
	}
	var listResp struct {
		Articles []store.ArticleSummary `json:"articles"`
		Total    int                    `json:"total"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &listResp); err != nil {
		t.Fatalf("decode /api/articles: %v", err)
	}
	if listResp.Total != 2 || len(listResp.Articles) != 2 || listResp.Articles[0].Title != "Rust Async Update" {
		t.Fatalf("unexpected /api/articles response: %+v", listResp)
	}

	// 2. GET /api/articles/search?q=Go
	req = httptest.NewRequest(http.MethodGet, "/api/articles/search?q=Go", nil)
	rec = httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /api/articles/search status=%d body=%s", rec.Code, rec.Body.String())
	}
	var searchResp struct {
		Query    string                 `json:"query"`
		Articles []store.ArticleSummary `json:"articles"`
		Total    int                    `json:"total"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &searchResp); err != nil {
		t.Fatalf("decode search: %v", err)
	}
	if searchResp.Total != 1 || searchResp.Articles[0].Title != "Go 1.25 Released" {
		t.Fatalf("unexpected search response: %+v", searchResp)
	}
	goArticleID := searchResp.Articles[0].ID

	// 3. GET /api/sites/{collectionID}/articles
	req = httptest.NewRequest(http.MethodGet, "/api/sites/"+jsonNumber(col.ID)+"/articles", nil)
	rec = httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("GET collection articles status=%d body=%s", rec.Code, rec.Body.String())
	}
	var colResp struct {
		Site     store.Site             `json:"site"`
		Articles []store.ArticleSummary `json:"articles"`
		Total    int                    `json:"total"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &colResp); err != nil {
		t.Fatalf("decode collection articles: %v", err)
	}
	if colResp.Total != 1 || colResp.Articles[0].ID != goArticleID {
		t.Fatalf("unexpected collection articles: %+v", colResp)
	}

	// 4. POST /api/articles/{id}/read with {"read": true} then {"read": false}
	req = httptest.NewRequest(http.MethodPost, "/api/articles/"+jsonNumber(goArticleID)+"/read", bytes.NewBufferString(`{"read":true}`))
	rec = httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("mark read status=%d", rec.Code)
	}
	art, _ := st.GetArticle(goArticleID)
	if !art.IsRead {
		t.Fatalf("expected article to be marked read")
	}

	req = httptest.NewRequest(http.MethodPost, "/api/articles/"+jsonNumber(goArticleID)+"/read", bytes.NewBufferString(`{"read":false}`))
	rec = httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("mark unread status=%d", rec.Code)
	}
	art, _ = st.GetArticle(goArticleID)
	if art.IsRead {
		t.Fatalf("expected article to be marked unread")
	}

	// 5. Verify Collection AI prompt priority over original site AI prompt
	if _, err := st.SaveAIConfig(store.AIConfig{Endpoint: "http://127.0.0.1:11434/v1", Model: "test-model"}); err != nil {
		t.Fatalf("save ai config: %v", err)
	}
	if err := st.UpdateArticleAIContent(goArticleID, "Cached under site prompt", "Site prompt"); err != nil {
		t.Fatalf("cache site ai content: %v", err)
	}
	// Opening under original site -> cached AI content is valid, not pending
	req = httptest.NewRequest(http.MethodGet, "/api/articles/"+jsonNumber(goArticleID), nil)
	rec = httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	var artResp struct {
		Article store.Article `json:"article"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &artResp)
	if artResp.Article.AIContentPending || artResp.Article.AIContent != "Cached under site prompt" {
		t.Fatalf("expected cached site AI content when opened directly, got %+v", artResp.Article)
	}
	// Opening under Collection with its own prompt -> Collection prompt takes priority, so AIContentPending=true
	req = httptest.NewRequest(http.MethodGet, "/api/articles/"+jsonNumber(goArticleID)+"?collection_id="+jsonNumber(col.ID), nil)
	rec = httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	artResp.Article = store.Article{}
	_ = json.Unmarshal(rec.Body.Bytes(), &artResp)
	if !artResp.Article.AIContentPending || artResp.Article.AIContent != "" {
		t.Fatalf("expected Collection AI prompt to take priority (pending=true), got %+v", artResp.Article)
	}
}

func jsonNumber(v int64) string {
	b, _ := json.Marshal(v)
	return string(b)
}
