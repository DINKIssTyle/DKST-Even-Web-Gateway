package pwa

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestHandlerServesTTSModules(t *testing.T) {
	h := Handler()

	paths := []string{
		"/tts/normalize.js",
		"/tts/segmenter.js",
		"/tts/engine-webspeech.js",
		"/tts/engine-gateway.js",
		"/tts/ai-stream-gate.js",
		"/tts/screen-guard.js",
		"/tts/player.js",
		"/pwa/tts/player.js",
	}

	for _, p := range paths {
		req := httptest.NewRequest(http.MethodGet, p, nil)
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)

		if rec.Code != http.StatusOK {
			t.Fatalf("GET %s: expected 200, got %d", p, rec.Code)
		}
		ct := rec.Header().Get("Content-Type")
		if !strings.HasPrefix(ct, "application/javascript") {
			t.Fatalf("GET %s: unexpected content-type %q", p, ct)
		}
		if rec.Body.Len() == 0 {
			t.Fatalf("GET %s: empty body", p)
		}
	}

	// Ensure unknown or traversal paths return 404
	for _, bad := range []string{"/tts/tts.test.mjs", "/tts/../embed.go", "/tts/nonexistent.js"} {
		req := httptest.NewRequest(http.MethodGet, bad, nil)
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusNotFound {
			t.Fatalf("GET %s: expected 404, got %d", bad, rec.Code)
		}
	}
}
