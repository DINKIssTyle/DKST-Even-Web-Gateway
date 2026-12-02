package ai

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestNormalizeBaseURL(t *testing.T) {
	cases := map[string]string{
		"127.0.0.1:1234":                            "http://127.0.0.1:1234/v1",
		"localhost:11434/":                          "http://localhost:11434/v1",
		"http://192.168.0.5:1234":                   "http://192.168.0.5:1234/v1",
		"https://api.openai.com/v1":                 "https://api.openai.com/v1",
		"https://api.openai.com/v1/chat/completions": "https://api.openai.com/v1",
		"http://127.0.0.1:8080/v1/models":           "http://127.0.0.1:8080/v1",
	}
	for in, want := range cases {
		got, err := NormalizeBaseURL(in)
		if err != nil || got != want {
			t.Fatalf("NormalizeBaseURL(%q) = %q (err=%v), want %q", in, got, err, want)
		}
	}
}

func TestClientModelsAndChatComplete(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer sk-test" {
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		switch r.URL.Path {
		case "/v1/models":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"data": []map[string]string{{"id": "qwen2.5-7b"}, {"id": "llama-3.1"}},
			})
		case "/v1/chat/completions":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"choices": []map[string]any{
					{"message": map[string]string{"content": "<think>internal reasoning</think>\n요약된 결과입니다."}},
				},
			})
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	client := NewClient()
	cfg := Config{Endpoint: srv.URL, APIKey: "sk-test", Model: "qwen2.5-7b"}

	models, err := client.ListModels(context.Background(), cfg)
	if err != nil || len(models) != 2 || models[0] != "llama-3.1" {
		t.Fatalf("unexpected models: %v (err=%v)", models, err)
	}

	out, err := client.ChatComplete(context.Background(), cfg, "요약해줘", "원문 본문")
	if err != nil || out != "요약된 결과입니다." {
		t.Fatalf("unexpected completion: %q (err=%v)", out, err)
	}
}
