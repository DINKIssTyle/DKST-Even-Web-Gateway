package ai

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"sort"
	"strings"
	"time"
)

type CustomPrompt struct {
	Index  int    `json:"index"`
	Name   string `json:"name"`
	Prompt string `json:"prompt"`
}

type Config struct {
	Endpoint      string          `json:"endpoint"`
	APIKey        string          `json:"apiKey"`
	Model         string          `json:"model"`
	CustomPrompts [3]CustomPrompt `json:"customPrompts"`
}

type TestResult struct {
	OK        bool   `json:"ok"`
	Model     string `json:"model"`
	Reply     string `json:"reply"`
	LatencyMs int64  `json:"latencyMs"`
	BaseURL   string `json:"baseUrl"`
}

type Client struct {
	httpClient *http.Client
}

func NewClient() *Client {
	return &Client{
		httpClient: &http.Client{
			Timeout: 90 * time.Second,
		},
	}
}

// NormalizeBaseURL turns user input like "127.0.0.1:1234", "localhost:11434",
// "http://192.168.0.5:1234/", or "https://api.openai.com/v1/chat/completions"
// into a clean OpenAI-compatible base URL ending in "/v1".
func NormalizeBaseURL(raw string) (string, error) {
	s := strings.TrimSpace(raw)
	if s == "" {
		return "", errors.New("AI endpoint is empty")
	}
	if !strings.Contains(s, "://") {
		s = "http://" + s
	}
	s = strings.TrimRight(s, "/")
	for _, suffix := range []string{"/chat/completions", "/completions", "/models"} {
		if strings.HasSuffix(strings.ToLower(s), suffix) {
			s = s[:len(s)-len(suffix)]
			s = strings.TrimRight(s, "/")
		}
	}
	if !strings.HasSuffix(strings.ToLower(s), "/v1") {
		s += "/v1"
	}
	return s, nil
}

func (c *Client) ListModels(ctx context.Context, cfg Config) ([]string, error) {
	base, err := NormalizeBaseURL(cfg.Endpoint)
	if err != nil {
		return nil, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, base+"/models", nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Accept", "application/json")
	if key := strings.TrimSpace(cfg.APIKey); key != "" {
		req.Header.Set("Authorization", "Bearer "+key)
	}

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	body, err := io.ReadAll(io.LimitReader(resp.Body, 4*1024*1024))
	if err != nil {
		return nil, err
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, fmt.Errorf("AI models HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(body)))
	}

	var parsed struct {
		Data []struct {
			ID string `json:"id"`
		} `json:"data"`
	}
	if err := json.Unmarshal(body, &parsed); err != nil {
		return nil, fmt.Errorf("parse models response: %w", err)
	}
	models := make([]string, 0, len(parsed.Data))
	seen := make(map[string]struct{}, len(parsed.Data))
	for _, item := range parsed.Data {
		id := strings.TrimSpace(item.ID)
		if id == "" {
			continue
		}
		if _, dup := seen[id]; dup {
			continue
		}
		seen[id] = struct{}{}
		models = append(models, id)
	}
	sort.Strings(models)
	return models, nil
}

var thinkTagRe = regexp.MustCompile(`(?is)<think>.*?</think>`)

func CleanModelOutput(raw string) string {
	s := thinkTagRe.ReplaceAllString(raw, "")
	s = strings.TrimSpace(s)
	return s
}

func (c *Client) ChatComplete(ctx context.Context, cfg Config, systemPrompt string, userContent string) (string, error) {
	base, err := NormalizeBaseURL(cfg.Endpoint)
	if err != nil {
		return "", err
	}
	model := strings.TrimSpace(cfg.Model)
	if model == "" {
		return "", errors.New("AI model is not selected")
	}

	type msg struct {
		Role    string `json:"role"`
		Content string `json:"content"`
	}
	messages := make([]msg, 0, 2)
	if sp := strings.TrimSpace(systemPrompt); sp != "" {
		messages = append(messages, msg{Role: "system", Content: sp})
	}
	messages = append(messages, msg{Role: "user", Content: userContent})

	payload, err := json.Marshal(map[string]any{
		"model":       model,
		"messages":    messages,
		"temperature": 0.3,
		"stream":      false,
	})
	if err != nil {
		return "", err
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, base+"/chat/completions", bytes.NewReader(payload))
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")
	if key := strings.TrimSpace(cfg.APIKey); key != "" {
		req.Header.Set("Authorization", "Bearer "+key)
	}

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()

	body, err := io.ReadAll(io.LimitReader(resp.Body, 4*1024*1024))
	if err != nil {
		return "", err
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return "", fmt.Errorf("AI completion HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(body)))
	}

	var parsed struct {
		Choices []struct {
			Message struct {
				Content string `json:"content"`
			} `json:"message"`
		} `json:"choices"`
	}
	if err := json.Unmarshal(body, &parsed); err != nil {
		return "", fmt.Errorf("parse completion response: %w", err)
	}
	if len(parsed.Choices) == 0 {
		return "", errors.New("AI returned empty choices")
	}
	cleaned := CleanModelOutput(parsed.Choices[0].Message.Content)
	if cleaned == "" {
		return "", errors.New("AI returned empty content")
	}
	return cleaned, nil
}

func (c *Client) TestConnection(ctx context.Context, cfg Config) (TestResult, error) {
	base, err := NormalizeBaseURL(cfg.Endpoint)
	if err != nil {
		return TestResult{}, err
	}
	start := time.Now()
	reply, err := c.ChatComplete(ctx, cfg, "Reply concisely.", "Reply with OK.")
	if err != nil {
		return TestResult{OK: false, Model: cfg.Model, BaseURL: base}, err
	}
	return TestResult{
		OK:        true,
		Model:     cfg.Model,
		Reply:     reply,
		LatencyMs: time.Since(start).Milliseconds(),
		BaseURL:   base,
	}, nil
}
