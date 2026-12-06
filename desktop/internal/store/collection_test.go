package store

import (
	"testing"
	"time"
)

func TestCollectionSmartFilteringAndSorting(t *testing.T) {
	st, err := Open(":memory:")
	if err != nil {
		t.Fatalf("open store: %v", err)
	}
	defer st.Close()

	siteA, err := st.CreateSite(Site{Name: "Tech Site", URL: "https://tech.example.com", Kind: SiteKindRSS, Enabled: true})
	if err != nil {
		t.Fatalf("create siteA: %v", err)
	}
	siteB, err := st.CreateSite(Site{Name: "World News", URL: "https://world.example.com", Kind: SiteKindRSS, Enabled: true})
	if err != nil {
		t.Fatalf("create siteB: %v", err)
	}

	now := time.Now().UTC()
	t1 := now.Add(-3 * time.Hour).Format(time.RFC3339)
	t2 := now.Add(-2 * time.Hour).Format(time.RFC3339)
	t3 := now.Add(-1 * time.Hour).Format(time.RFC3339)

	if err := st.UpsertArticles(siteA.ID, []Article{
		{ExternalKey: "a1", Title: "Apple releases new AI chip", URL: "https://tech.example.com/1", Summary: "Apple Silicon update", FetchedAt: t1},
		{ExternalKey: "a2", Title: "Sponsored promo deal", URL: "https://tech.example.com/2", Summary: "Ad content", FetchedAt: t3},
	}, 30); err != nil {
		t.Fatalf("upsert siteA: %v", err)
	}
	if err := st.UpsertArticles(siteB.ID, []Article{
		{ExternalKey: "b1", Title: "Global AI Summit", URL: "https://world.example.com/1", Summary: "AI policy news", FetchedAt: t2},
	}, 30); err != nil {
		t.Fatalf("upsert siteB: %v", err)
	}

	// Mark a1 as read
	artsA, err := st.ListArticles(siteA.ID, 10, 0)
	if err != nil || len(artsA) != 2 {
		t.Fatalf("list siteA articles: %v (len=%d)", err, len(artsA))
	}
	var a1ID int64
	for _, a := range artsA {
		if a.Title == "Apple releases new AI chip" {
			a1ID = a.ID
		}
	}
	if err := st.MarkArticleRead(a1ID, true); err != nil {
		t.Fatalf("mark read: %v", err)
	}

	// 1. Unread collection across both sites excluding "promo"
	col, err := st.CreateSite(Site{
		Name:    "Smart Unread",
		Kind:    SiteKindCollection,
		Enabled: true,
		CollectionConfig: &CollectionConfig{
			SiteIDs:         []int64{siteA.ID, siteB.ID},
			ReadFilter:      CollectionReadUnread,
			ExcludeKeywords: "promo",
		},
	})
	if err != nil {
		t.Fatalf("create collection: %v", err)
	}
	if col.ArticleCount != 1 || col.UnreadCount != 1 {
		t.Fatalf("expected 1 matched unread article, got total=%d unread=%d", col.ArticleCount, col.UnreadCount)
	}
	items, total, err := st.ListFilteredArticles(CollectionQueryOptions(col, 20, 0))
	if err != nil {
		t.Fatalf("list collection articles: %v", err)
	}
	if total != 1 || len(items) != 1 || items[0].Title != "Global AI Summit" || items[0].SiteName != "World News" {
		t.Fatalf("unexpected unread collection items: total=%d items=%+v", total, items)
	}

	// 2. Read + Include keyword ("AI")
	col.CollectionConfig.ReadFilter = CollectionReadRead
	col.CollectionConfig.IncludeKeywords = "AI"
	col, err = st.UpdateSite(col)
	if err != nil {
		t.Fatalf("update collection: %v", err)
	}
	items, total, err = st.ListFilteredArticles(CollectionQueryOptions(col, 20, 0))
	if err != nil {
		t.Fatalf("list read+keyword collection: %v", err)
	}
	if total != 1 || len(items) != 1 || items[0].ID != a1ID {
		t.Fatalf("expected read AI article a1, got total=%d items=%+v", total, items)
	}

	// 3. All read statuses with fetched_at DESC ordering across sites
	allItems, allTotal, err := st.ListFilteredArticles(ArticleQueryOptions{
		ReadFilter:       CollectionReadAll,
		EnabledSitesOnly: true,
		Limit:            10,
	})
	if err != nil {
		t.Fatalf("list all filtered: %v", err)
	}
	if allTotal != 3 || len(allItems) != 3 {
		t.Fatalf("expected 3 total articles, got total=%d len=%d", allTotal, len(allItems))
	}
	if allItems[0].Title != "Sponsored promo deal" || allItems[1].Title != "Global AI Summit" || allItems[2].Title != "Apple releases new AI chip" {
		t.Fatalf("expected fetched_at DESC ordering, got: %+v", allItems)
	}
}
