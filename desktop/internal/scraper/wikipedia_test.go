package scraper

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"dkst-even-web-gateway/internal/store"
)

func TestFetchWikipediaRandomAndFullText(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		if r.URL.Query().Get("generator") == "random" {
			_, _ = w.Write([]byte(`{
				"query": {
					"pages": {
						"101": {
							"pageid": 101,
							"title": "Sample Topic",
							"fullurl": "https://en.wikipedia.org/wiki/Sample_Topic",
							"extract": "Sample Topic is a clean plain-text Wikipedia article.\n\n\n\nSecond paragraph.",
							"thumbnail": {"source": "https://upload.wikimedia.org/sample.jpg"}
						}
					}
				}
			}`))
			return
		}
		if r.URL.Query().Get("titles") == "Sample Topic" {
			_, _ = w.Write([]byte(`{
				"query": {
					"pages": {
						"101": {
							"pageid": 101,
							"title": "Sample Topic",
							"extract": "Full plain-text body of Sample Topic.",
							"thumbnail": {"source": "https://upload.wikimedia.org/sample.jpg"}
						}
					}
				}
			}`))
			return
		}
		http.NotFound(w, r)
	}))
	defer srv.Close()

	f := NewFetcher(func() bool { return true }, func() string { return "" })
	site := store.Site{ID: 1, Name: "Wikipedia (EN)", URL: srv.URL, Kind: store.SiteKindWikipediaRandom}

	arts, err := FetchWikipediaRandomArticles(context.Background(), f, site, 1, true)
	if err != nil {
		t.Fatalf("FetchWikipediaRandomArticles failed: %v", err)
	}
	if len(arts) != 1 || arts[0].Title != "Sample Topic" || arts[0].ImageURL != "https://upload.wikimedia.org/sample.jpg" {
		t.Fatalf("unexpected articles: %+v", arts)
	}
	if !strings.Contains(arts[0].ContentText, "Second paragraph.") || strings.Contains(arts[0].ContentText, "\n\n\n") {
		t.Fatalf("expected cleaned extract, got %q", arts[0].ContentText)
	}

	fullText, thumb, err := FetchWikipediaFullText(context.Background(), f, srv.URL, "Sample Topic")
	if err != nil || fullText != "Full plain-text body of Sample Topic." || thumb != "https://upload.wikimedia.org/sample.jpg" {
		t.Fatalf("unexpected full text result: text=%q thumb=%q err=%v", fullText, thumb, err)
	}
}
