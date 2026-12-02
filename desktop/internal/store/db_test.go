package store

import (
	"testing"
)

func TestStoreCRUDAndArticles(t *testing.T) {
	st, err := Open(":memory:")
	if err != nil {
		t.Fatalf("open memory db: %v", err)
	}
	defer st.Close()

	site, err := st.CreateSite(Site{
		Name:    "Test Feed",
		URL:     "https://example.com/rss.xml",
		Kind:    SiteKindRSS,
		Enabled: true,
	})
	if err != nil {
		t.Fatalf("create site: %v", err)
	}
	if site.ID <= 0 || site.RefreshIntervalMin != 15 || site.MaxArticles != 30 {
		t.Fatalf("unexpected defaults: %+v", site)
	}

	err = st.UpsertArticles(site.ID, []Article{
		{ExternalKey: "a1", Title: "First Article", URL: "https://example.com/1", Summary: "S1"},
		{ExternalKey: "a2", Title: "Second Article", URL: "https://example.com/2", Summary: "S2", ContentText: "Full body 2"},
	}, 10)
	if err != nil {
		t.Fatalf("upsert articles: %v", err)
	}

	list, err := st.ListArticles(site.ID, 10, 0)
	if err != nil || len(list) != 2 {
		t.Fatalf("expected 2 articles, got %d (err=%v)", len(list), err)
	}
	if list[0].Title != "First Article" {
		t.Fatalf("expected First Article first, got %q", list[0].Title)
	}

	if err := st.MarkArticleRead(list[0].ID, true); err != nil {
		t.Fatalf("mark read: %v", err)
	}
	full, err := st.GetArticle(list[0].ID)
	if err != nil || !full.IsRead {
		t.Fatalf("expected article to be marked read, got %+v (err=%v)", full, err)
	}

	cfg, err := st.SaveServerConfig(ServerConfig{Host: "127.0.0.1", Port: 4999, APIToken: "secret123"})
	if err != nil || cfg.APIToken != "secret123" {
		t.Fatalf("save config failed: %+v %v", cfg, err)
	}
	loaded, err := st.GetServerConfig()
	if err != nil || loaded.Port != 4999 || loaded.APIToken != "secret123" {
		t.Fatalf("reload config mismatch: %+v %v", loaded, err)
	}
}

func TestStoreMoveSiteAndPreserveSortOrder(t *testing.T) {
	st, err := Open(":memory:")
	if err != nil {
		t.Fatalf("open memory db: %v", err)
	}
	defer st.Close()

	// Invalid URL should be rejected
	if _, err := st.CreateSite(Site{Name: "Bad", URL: "ftp://example.com/feed", Enabled: true}); err == nil {
		t.Fatal("expected invalid URL scheme to fail")
	}

	s1, err := st.CreateSite(Site{Name: "Alpha", URL: "https://example.com/a", Enabled: true})
	if err != nil {
		t.Fatalf("create s1: %v", err)
	}
	s2, err := st.CreateSite(Site{Name: "Beta", URL: "https://example.com/b", Enabled: true})
	if err != nil {
		t.Fatalf("create s2: %v", err)
	}
	s3, err := st.CreateSite(Site{Name: "Gamma", URL: "https://example.com/c", Enabled: true})
	if err != nil {
		t.Fatalf("create s3: %v", err)
	}

	// Updating s3 with SortOrder=0 should preserve its sort_order (3), not jump to top
	updated, err := st.UpdateSite(Site{
		ID:      s3.ID,
		Name:    "Gamma Updated",
		URL:     s3.URL,
		Kind:    SiteKindAuto,
		Enabled: true,
	})
	if err != nil {
		t.Fatalf("update s3: %v", err)
	}
	if updated.SortOrder != 3 {
		t.Fatalf("expected sort_order 3 preserved, got %d", updated.SortOrder)
	}

	// Move s3 up -> order should become Alpha, Gamma Updated, Beta
	reordered, err := st.MoveSite(s3.ID, "up")
	if err != nil {
		t.Fatalf("move up: %v", err)
	}
	if len(reordered) != 3 || reordered[0].ID != s1.ID || reordered[1].ID != s3.ID || reordered[2].ID != s2.ID {
		t.Fatalf("unexpected order after move up: %+v", reordered)
	}

	// Move s1 down -> order should become Gamma Updated, Alpha, Beta
	reordered, err = st.MoveSite(s1.ID, "down")
	if err != nil {
		t.Fatalf("move down: %v", err)
	}
	if reordered[0].ID != s3.ID || reordered[1].ID != s1.ID || reordered[2].ID != s2.ID {
		t.Fatalf("unexpected order after move down: %+v", reordered)
	}
}
