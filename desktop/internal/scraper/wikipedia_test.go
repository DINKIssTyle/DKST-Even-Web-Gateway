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

func TestSiteUserAgentResolutionAndForwarding(t *testing.T) {
	// 1. Default UA resolution (Wikimedia vs normal site vs custom)
	if got := ResolveUserAgent("https://ko.wikipedia.org/w/api.php", ""); got != wikimediaUserAgent {
		t.Fatalf("expected wikimedia UA for wikipedia.org, got %q", got)
	}
	if got := ResolveUserAgent("https://example.com/news", ""); got != defaultUserAgent {
		t.Fatalf("expected default UA for normal host, got %q", got)
	}
	customUA := "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) Safari/604.1"
	if got := ResolveUserAgent("https://example.com/news", "  "+customUA+"\r\n"); got != customUA {
		t.Fatalf("expected sanitized custom UA %q, got %q", customUA, got)
	}

	// 2. Store persistence + ScrapeSite forwarding of User-Agent header
	var seenUA string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		seenUA = r.Header.Get("User-Agent")
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		_, _ = w.Write([]byte(`<html><head><title>Mobile Page</title></head><body><article><p>Hello from mobile UA test page with enough readable text to extract cleanly.</p></article></body></html>`))
	}))
	defer srv.Close()

	st, err := store.Open(":memory:")
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	defer st.Close()
	_, _ = st.SaveServerConfig(store.ServerConfig{Host: "127.0.0.1", Port: 4174, AllowPrivateNetwork: true})

	site, err := st.CreateSite(store.Site{
		Name:      "Mobile Site",
		URL:       srv.URL,
		Kind:      store.SiteKindSinglePage,
		UserAgent: customUA + "\n",
		Enabled:   true,
	})
	if err != nil {
		t.Fatalf("create site: %v", err)
	}
	if site.UserAgent != customUA {
		t.Fatalf("expected persisted sanitized UA %q, got %q", customUA, site.UserAgent)
	}

	svc := NewService(st)
	if _, _, _, err := svc.ScrapeSite(context.Background(), site); err != nil {
		t.Fatalf("ScrapeSite failed: %v", err)
	}
	if seenUA != customUA {
		t.Fatalf("expected upstream to receive User-Agent %q, got %q", customUA, seenUA)
	}
}
