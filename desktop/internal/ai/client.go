package ai

import (
	"bufio"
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
	httpClient   *http.Client
	streamClient *http.Client
}

func NewClient() *Client {
	return &Client{
		httpClient: &http.Client{
			Timeout: 90 * time.Second,
		},
		streamClient: &http.Client{
			Timeout: 0, // Controlled by request context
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

// thinkStreamFilter strips <think>...</think> blocks incrementally across arbitrary token boundaries.
type thinkStreamFilter struct {
	inThink     bool
	seenVisible bool
	buf         string
}

func (f *thinkStreamFilter) Push(chunk string) string {
	f.buf += chunk
	var out strings.Builder
	for len(f.buf) > 0 {
		lower := strings.ToLower(f.buf)
		if f.inThink {
			idx := strings.Index(lower, "</think>")
			if idx >= 0 {
				f.buf = f.buf[idx+len("</think>"):]
				f.inThink = false
				continue
			}
			// Keep up to 7 trailing bytes in case "</think>" is split across chunks.
			if len(f.buf) > 7 {
				f.buf = f.buf[len(f.buf)-7:]
			}
			break
		}

		idx := strings.Index(lower, "<think>")
		if idx >= 0 {
			if idx > 0 {
				f.emit(&out, f.buf[:idx])
			}
			f.buf = f.buf[idx+len("<think>"):]
			f.inThink = true
			continue
		}

		// Hold back a potential partial "<think>" prefix at the tail (e.g. "<", "<th").
		hold := partialTagSuffixLen(lower, "<think>")
		emitLen := len(f.buf) - hold
		if emitLen > 0 {
			f.emit(&out, f.buf[:emitLen])
			f.buf = f.buf[emitLen:]
		}
		break
	}
	return out.String()
}

func (f *thinkStreamFilter) Flush() string {
	if f.inThink || len(f.buf) == 0 {
		f.buf = ""
		return ""
	}
	var out strings.Builder
	f.emit(&out, f.buf)
	f.buf = ""
	return out.String()
}

func (f *thinkStreamFilter) emit(out *strings.Builder, s string) {
	if !f.seenVisible {
		s = strings.TrimLeft(s, " \t\r\n")
		if s == "" {
			return
		}
		f.seenVisible = true
	}
	out.WriteString(s)
}

func partialTagSuffixLen(s, tag string) int {
	maxCheck := len(tag) - 1
	if len(s) < maxCheck {
		maxCheck = len(s)
	}
	for n := maxCheck; n >= 1; n-- {
		if strings.HasSuffix(s, tag[:n]) {
			return n
		}
	}
	return 0
}

// ChatCompleteStream streams tokens from an OpenAI-compatible /v1/chat/completions endpoint,
// stripping <think>...</think> blocks and invoking onDelta for each visible text chunk.
func (c *Client) ChatCompleteStream(
	ctx context.Context,
	cfg Config,
	systemPrompt string,
	userContent string,
	onDelta func(delta string) error,
) (string, error) {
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
		"stream":      true,
	})
	if err != nil {
		return "", err
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, base+"/chat/completions", bytes.NewReader(payload))
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "text/event-stream, application/json")
	if key := strings.TrimSpace(cfg.APIKey); key != "" {
		req.Header.Set("Authorization", "Bearer "+key)
	}

	client := c.streamClient
	if client == nil {
		client = c.httpClient
	}
	resp, err := client.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 512*1024))
		return "", fmt.Errorf("AI completion HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(body)))
	}

	// Fallback if the upstream endpoint ignored stream:true and returned a single JSON payload.
	ct := strings.ToLower(resp.Header.Get("Content-Type"))
	if strings.Contains(ct, "application/json") && !strings.Contains(ct, "text/event-stream") {
		body, err := io.ReadAll(io.LimitReader(resp.Body, 4*1024*1024))
		if err != nil {
			return "", err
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
		if onDelta != nil {
			if err := onDelta(cleaned); err != nil {
				return "", err
			}
		}
		return cleaned, nil
	}

	scanner := bufio.NewScanner(resp.Body)
	scanner.Buffer(make([]byte, 0, 64*1024), 1024*1024)

	var filter thinkStreamFilter
	var full strings.Builder

	emit := func(text string) error {
		if text == "" {
			return nil
		}
		full.WriteString(text)
		if onDelta != nil {
			return onDelta(text)
		}
		return nil
	}

	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line == "" || strings.HasPrefix(line, ":") {
			continue
		}
		if !strings.HasPrefix(line, "data:") {
			continue
		}
		data := strings.TrimSpace(strings.TrimPrefix(line, "data:"))
		if data == "[DONE]" {
			break
		}
		var chunk struct {
			Choices []struct {
				Delta struct {
					Content string `json:"content"`
				} `json:"delta"`
				Message struct {
					Content string `json:"content"`
				} `json:"message"`
			} `json:"choices"`
		}
		if err := json.Unmarshal([]byte(data), &chunk); err != nil {
			continue
		}
		if len(chunk.Choices) == 0 {
			continue
		}
		piece := chunk.Choices[0].Delta.Content
		if piece == "" {
			piece = chunk.Choices[0].Message.Content
		}
		if piece == "" {
			continue
		}
		if visible := filter.Push(piece); visible != "" {
			if err := emit(visible); err != nil {
				return "", err
			}
		}
	}
	if err := scanner.Err(); err != nil {
		return "", err
	}
	if rem := filter.Flush(); rem != "" {
		if err := emit(rem); err != nil {
			return "", err
		}
	}
	result := strings.TrimSpace(full.String())
	if result == "" {
		return "", errors.New("AI returned empty content")
	}
	return result, nil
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
