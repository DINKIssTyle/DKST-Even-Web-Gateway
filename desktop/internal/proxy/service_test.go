package proxy

import (
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"dkst-even-web-gateway/internal/store"
)

func TestResolveTargetURLTemplateAndPassthrough(t *testing.T) {
	// 1. Template substitution (DKST-Aircraft style)
	q := url.Values{"lat": {"37.5665"}, "lon": {"126.9780"}, "radius": {"50"}, "token": {"secret-gw-tok"}}
	got, err := ResolveTargetURL("https://opendata.adsb.fi/api/v3/lat/{lat}/lon/{lon}/dist/{radius}", "", q)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	want := "https://opendata.adsb.fi/api/v3/lat/37.5665/lon/126.9780/dist/50"
	if got != want {
		t.Fatalf("got %q, want %q", got, want)
	}

	// Missing placeholder -> error
	if _, err := ResolveTargetURL("https://opendata.adsb.fi/api/v3/lat/{lat}/lon/{lon}", "", url.Values{"lat": {"37.5665"}}); err == nil {
		t.Fatalf("expected error for missing lon parameter")
	}

	// 2. Pass-through mode strips gateway `token` and appends subPath
	got2, err := ResolveTargetURL("https://api.example.com/base", "v1/items", url.Values{"page": {"2"}, "token": {"secret-gw-tok"}})
	if err != nil {
		t.Fatalf("unexpected passthrough error: %v", err)
	}
	if strings.Contains(got2, "secret-gw-tok") || !strings.Contains(got2, "/base/v1/items") || !strings.Contains(got2, "page=2") {
		t.Fatalf("unexpected passthrough URL: %q", got2)
	}
}

func TestServeRouteCacheAndRateLimit(t *testing.T) {
	var hits atomic.Int32
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		if r.Header.Get("X-Custom") != "hello" {
			t.Errorf("expected custom header X-Custom=hello, got %q", r.Header.Get("X-Custom"))
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"ok":true,"path":"` + r.URL.Path + `"}`))
	}))
	defer upstream.Close()

	svc := NewService()
	now := time.Date(2026, 12, 3, 13, 0, 0, 0, time.UTC)
	svc.nowFn = func() time.Time { return now }

	route := store.ProxyRoute{
		ID:            1,
		Name:          "Aircraft",
		Slug:          "aircraft",
		TargetURL:     upstream.URL + "/lat/{lat}/lon/{lon}",
		Methods:       "GET",
		CacheTTLSec:   10,
		MinIntervalMs: 1100,
		CustomHeaders: "X-Custom: hello",
		Enabled:       true,
	}

	// 1st request -> hits upstream (Seoul City Hall)
	rec := httptest.NewRecorder()
	svc.ServeRoute(rec, httptest.NewRequest(http.MethodGet, "/api/proxy/aircraft?lat=37.5665&lon=126.9780", nil), route, "")
	if rec.Code != http.StatusOK || hits.Load() != 1 {
		t.Fatalf("expected 200 and 1 hit, got %d (%d hits)", rec.Code, hits.Load())
	}

	// 2nd identical request within 10s -> cache HIT (still 1 upstream hit)
	rec2 := httptest.NewRecorder()
	svc.ServeRoute(rec2, httptest.NewRequest(http.MethodGet, "/api/proxy/aircraft?lat=37.5665&lon=126.9780", nil), route, "")
	if rec2.Code != http.StatusOK || rec2.Header().Get("X-Proxy-Cache") != "HIT" || hits.Load() != 1 {
		t.Fatalf("expected cache hit, got %d cache=%q hits=%d", rec2.Code, rec2.Header().Get("X-Proxy-Cache"), hits.Load())
	}

	// Different Seoul coordinates within 1100ms -> 429 rate limited with Retry-After
	rec3 := httptest.NewRecorder()
	svc.ServeRoute(rec3, httptest.NewRequest(http.MethodGet, "/api/proxy/aircraft?lat=37.5547&lon=126.9707", nil), route, "")
	if rec3.Code != http.StatusTooManyRequests || rec3.Header().Get("Retry-After") == "" {
		t.Fatalf("expected 429 with Retry-After, got %d retry=%q", rec3.Code, rec3.Header().Get("Retry-After"))
	}

	// After 2 seconds -> succeeds
	now = now.Add(2 * time.Second)
	rec4 := httptest.NewRecorder()
	svc.ServeRoute(rec4, httptest.NewRequest(http.MethodGet, "/api/proxy/aircraft?lat=37.5547&lon=126.9707", nil), route, "")
	if rec4.Code != http.StatusOK || hits.Load() != 2 {
		t.Fatalf("expected 200 after rate limit window, got %d (%d hits)", rec4.Code, hits.Load())
	}
}
