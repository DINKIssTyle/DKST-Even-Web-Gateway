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

func TestClientChatCompleteStreamAndThinkFilter(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		chunks := []string{
			`{"choices":[{"delta":{"content":"<th"}}]}`,
			`{"choices":[{"delta":{"content":"ink>internal reasoning</thi"}}]}`,
			`{"choices":[{"delta":{"content":"nk>\n첫 번째 문장입니다. "}}]}`,
			`{"choices":[{"delta":{"content":"두 번째 문장입니다."}}]}`,
		}
		for _, c := range chunks {
			_, _ = w.Write([]byte("data: " + c + "\n\n"))
		}
		_, _ = w.Write([]byte("data: [DONE]\n\n"))
	}))
	defer srv.Close()

	client := NewClient()
	cfg := Config{Endpoint: srv.URL, Model: "test-stream-model"}
	var deltas []string
	full, err := client.ChatCompleteStream(context.Background(), cfg, "sys", "user", func(d string) error {
		deltas = append(deltas, d)
		return nil
	})
	if err != nil {
		t.Fatalf("ChatCompleteStream failed: %v", err)
	}
	if full != "첫 번째 문장입니다. 두 번째 문장입니다." {
		t.Fatalf("unexpected streamed text: %q", full)
	}
	if len(deltas) < 2 {
		t.Fatalf("expected incremental deltas, got %v", deltas)
	}
}
