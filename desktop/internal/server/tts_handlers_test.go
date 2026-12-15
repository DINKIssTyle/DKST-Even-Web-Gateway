package server

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"dkst-even-web-gateway/internal/ostts"
	"dkst-even-web-gateway/internal/scraper"
	"dkst-even-web-gateway/internal/store"
)

func TestGatewayTTSEndpoints(t *testing.T) {
	st, err := store.Open(":memory:")
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	defer st.Close()

	_, _ = st.SaveServerConfig(store.ServerConfig{
		Host:     "127.0.0.1",
		Port:     4174,
		APIToken: "tts-secret",
	})

	sc := scraper.NewService(st)
	gw := NewGatewayServer(st, sc, nil)
	handler := gw.Handler()

	// 1. Auth required
	req := httptest.NewRequest(http.MethodGet, "/api/tts/voices", nil)
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 without token, got %d", rec.Code)
	}

	// 2. GET /api/tts/voices with valid token
	req = httptest.NewRequest(http.MethodGet, "/api/tts/voices", nil)
	req.Header.Set("Authorization", "Bearer tts-secret")
	rec = httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 on /api/tts/voices, got %d: %s", rec.Code, rec.Body.String())
	}
	var voicesResp struct {
		Supported bool          `json:"supported"`
		Voices    []ostts.Voice `json:"voices"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &voicesResp); err != nil {
		t.Fatalf("unmarshal voices response: %v", err)
	}
	if voicesResp.Supported != ostts.Supported() {
		t.Fatalf("supported mismatch: got %v, want %v", voicesResp.Supported, ostts.Supported())
	}

	// 3. POST /api/tts/speak validation (empty text -> 400 on darwin)
	if ostts.Supported() {
		req = httptest.NewRequest(http.MethodPost, "/api/tts/speak", bytes.NewBufferString(`{"text":"   "}`))
		req.Header.Set("Authorization", "Bearer tts-secret")
		req.Header.Set("Content-Type", "application/json")
		rec = httptest.NewRecorder()
		handler.ServeHTTP(rec, req)
		if rec.Code != http.StatusBadRequest {
			t.Fatalf("expected 400 for empty text, got %d", rec.Code)
		}

		// 4. POST /api/tts/speak with compressed quality ("high") -> 200 audio/mp4
		voiceID := ""
		for _, v := range voicesResp.Voices {
			if !v.Provider && (v.Lang == "ko-KR" || v.Lang == "en-US") {
				voiceID = v.ID
				break
			}
		}
		payloadHigh, _ := json.Marshal(map[string]any{
			"text":    "테스트",
			"voice":   voiceID,
			"lang":    "ko-KR",
			"rate":    1.0,
			"quality": "high",
		})
		req = httptest.NewRequest(http.MethodPost, "/api/tts/speak", bytes.NewReader(payloadHigh))
		req.Header.Set("Authorization", "Bearer tts-secret")
		req.Header.Set("Content-Type", "application/json")
		rec = httptest.NewRecorder()
		handler.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("expected 200 on /api/tts/speak (high), got %d: %s", rec.Code, rec.Body.String())
		}
		if ct := rec.Header().Get("Content-Type"); ct != "audio/mp4" {
			t.Fatalf("expected audio/mp4 for high quality, got %q", ct)
		}
		m4aSize := rec.Body.Len()
		if m4aSize <= 100 {
			t.Fatalf("invalid m4a body len=%d", m4aSize)
		}

		// 5. POST /api/tts/speak with lossless quality -> 200 audio/wav (larger than compressed M4A)
		payloadLossless, _ := json.Marshal(map[string]any{
			"text":    "테스트",
			"voice":   voiceID,
			"lang":    "ko-KR",
			"rate":    1.0,
			"quality": "lossless",
		})
		req = httptest.NewRequest(http.MethodPost, "/api/tts/speak", bytes.NewReader(payloadLossless))
		req.Header.Set("Authorization", "Bearer tts-secret")
		req.Header.Set("Content-Type", "application/json")
		rec = httptest.NewRecorder()
		handler.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("expected 200 on /api/tts/speak (lossless), got %d: %s", rec.Code, rec.Body.String())
		}
		if ct := rec.Header().Get("Content-Type"); ct != "audio/wav" {
			t.Fatalf("expected audio/wav for lossless quality, got %q", ct)
		}
		if rec.Body.Len() <= m4aSize || !bytes.Equal(rec.Body.Bytes()[:4], []byte("RIFF")) {
			t.Fatalf("expected lossless wav (%d) > m4a (%d) with RIFF header", rec.Body.Len(), m4aSize)
		}
	}
}
