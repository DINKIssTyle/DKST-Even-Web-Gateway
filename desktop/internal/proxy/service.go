package proxy

import (
	"encoding/json"
	"fmt"
	"io"
	"math"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"dkst-even-web-gateway/internal/store"
)

var placeholderRe = regexp.MustCompile(`\{([a-zA-Z0-9_.-]+)\}`)

type cachedResp struct {
	at          time.Time
	status      int
	contentType string
	body        []byte
}

type routeState struct {
	mu          sync.Mutex
	cache       map[string]cachedResp
	nextAllowed time.Time
}

type Service struct {
	client *http.Client
	mu     sync.Mutex
	states map[int64]*routeState
	nowFn  func() time.Time
}

func NewService() *Service {
	return &Service{
		client: &http.Client{
			Timeout: 0, // Controlled by request context
		},
		states: make(map[int64]*routeState),
	}
}

func (s *Service) now() time.Time {
	if s.nowFn != nil {
		return s.nowFn()
	}
	return time.Now()
}

func (s *Service) stateFor(routeID int64) *routeState {
	s.mu.Lock()
	defer s.mu.Unlock()
	st, ok := s.states[routeID]
	if !ok {
		st = &routeState{cache: make(map[string]cachedResp)}
		s.states[routeID] = st
	}
	return st
}

// ClearRouteCache drops cached entries for a route (e.g. when updated or deleted).
func (s *Service) ClearRouteCache(routeID int64) {
	s.mu.Lock()
	delete(s.states, routeID)
	s.mu.Unlock()
}

// ResolveTargetURL resolves either a template URL containing {param} placeholders
// or a base pass-through URL, always stripping the gateway's own `token` query param.
func ResolveTargetURL(targetTemplate string, subPath string, query url.Values) (string, error) {
	targetTemplate = strings.TrimSpace(targetTemplate)
	if targetTemplate == "" {
		return "", fmt.Errorf("empty target URL")
	}

	if placeholderRe.MatchString(targetTemplate) {
		var missing []string
		resolved := placeholderRe.ReplaceAllStringFunc(targetTemplate, func(match string) string {
			key := match[1 : len(match)-1]
			val := strings.TrimSpace(query.Get(key))
			if val == "" {
				missing = append(missing, key)
				return match
			}
			return url.PathEscape(val)
		})
		if len(missing) > 0 {
			return "", fmt.Errorf("missing required query parameter(s): %s", strings.Join(missing, ", "))
		}
		return resolved, nil
	}

	parsed, err := url.Parse(targetTemplate)
	if err != nil {
		return "", fmt.Errorf("invalid target URL: %w", err)
	}
	if sub := strings.TrimPrefix(subPath, "/"); sub != "" {
		basePath := strings.TrimRight(parsed.Path, "/")
		parsed.Path = basePath + "/" + sub
	}
	merged := parsed.Query()
	for k, vals := range query {
		if strings.EqualFold(k, "token") {
			continue
		}
		merged.Del(k)
		for _, v := range vals {
			merged.Add(k, v)
		}
	}
	parsed.RawQuery = merged.Encode()
	return parsed.String(), nil
}

func methodAllowed(methodsSpec string, method string) bool {
	method = strings.ToUpper(strings.TrimSpace(method))
	switch strings.ToUpper(strings.TrimSpace(methodsSpec)) {
	case "ALL":
		return true
	case "GET,POST":
		return method == http.MethodGet || method == http.MethodPost
	default:
		return method == http.MethodGet
	}
}

func parseCustomHeaders(raw string) http.Header {
	h := make(http.Header)
	for _, line := range strings.Split(raw, "\n") {
		line = strings.TrimSpace(line)
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		idx := strings.IndexByte(line, ':')
		if idx <= 0 {
			continue
		}
		k := strings.TrimSpace(line[:idx])
		v := strings.TrimSpace(line[idx+1:])
		if k != "" {
			h.Set(k, v)
		}
	}
	return h
}

func writeJSONError(w http.ResponseWriter, status int, msg string) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]string{"error": msg})
}

func (s *Service) ServeRoute(w http.ResponseWriter, r *http.Request, route store.ProxyRoute, subPath string) {
	if !methodAllowed(route.Methods, r.Method) {
		writeJSONError(w, http.StatusMethodNotAllowed, fmt.Sprintf("method %s not allowed for this proxy", r.Method))
		return
	}

	targetURL, err := ResolveTargetURL(route.TargetURL, subPath, r.URL.Query())
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, err.Error())
		return
	}

	st := s.stateFor(route.ID)
	cacheKey := r.Method + " " + targetURL
	useCache := r.Method == http.MethodGet && route.CacheTTLSec > 0

	if useCache {
		now := s.now()
		st.mu.Lock()
		if entry, ok := st.cache[cacheKey]; ok && now.Sub(entry.at) < time.Duration(route.CacheTTLSec)*time.Second {
			st.mu.Unlock()
			if entry.contentType != "" {
				w.Header().Set("Content-Type", entry.contentType)
			}
			w.Header().Set("Cache-Control", "no-store")
			w.Header().Set("X-Content-Type-Options", "nosniff")
			w.Header().Set("X-Proxy-Cache", "HIT")
			w.WriteHeader(entry.status)
			_, _ = w.Write(entry.body)
			return
		}
		st.mu.Unlock()
	}

	if route.MinIntervalMs > 0 {
		now := s.now()
		st.mu.Lock()
		if now.Before(st.nextAllowed) {
			waitSec := int(math.Ceil(st.nextAllowed.Sub(now).Seconds()))
			if waitSec < 1 {
				waitSec = 1
			}
			st.mu.Unlock()
			w.Header().Set("Retry-After", strconv.Itoa(waitSec))
			writeJSONError(w, http.StatusTooManyRequests, "rate limit active; please wait before retrying")
			return
		}
		st.nextAllowed = now.Add(time.Duration(route.MinIntervalMs) * time.Millisecond)
		st.mu.Unlock()
	}

	var reqBody io.Reader
	if r.Body != nil && r.Method != http.MethodGet && r.Method != http.MethodHead {
		reqBody = http.MaxBytesReader(w, r.Body, 4*1024*1024)
	}
	upReq, err := http.NewRequestWithContext(r.Context(), r.Method, targetURL, reqBody)
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, err.Error())
		return
	}
	if ct := r.Header.Get("Content-Type"); ct != "" {
		upReq.Header.Set("Content-Type", ct)
	}
	if acc := r.Header.Get("Accept"); acc != "" {
		upReq.Header.Set("Accept", acc)
	} else {
		upReq.Header.Set("Accept", "application/json, */*")
	}
	if targetAuth := strings.TrimSpace(r.Header.Get("X-Target-Authorization")); targetAuth != "" {
		upReq.Header.Set("Authorization", targetAuth)
	}
	upReq.Header.Set("User-Agent", "DKST-Even-Web-Gateway-Proxy/1.0")
	for k, vals := range parseCustomHeaders(route.CustomHeaders) {
		if len(vals) > 0 {
			upReq.Header.Set(k, vals[0])
		}
	}

	resp, err := s.client.Do(upReq)
	if err != nil {
		writeJSONError(w, http.StatusBadGateway, "upstream request failed: "+err.Error())
		return
	}
	defer resp.Body.Close()

	if resp.StatusCode == http.StatusTooManyRequests {
		retryAfter := parseRetryAfter(resp.Header.Get("Retry-After"), s.now())
		if retryAfter < 10*time.Second && route.MinIntervalMs > 0 {
			retryAfter = 30 * time.Second
		}
		if retryAfter > 0 {
			st.mu.Lock()
			if until := s.now().Add(retryAfter); until.After(st.nextAllowed) {
				st.nextAllowed = until
			}
			st.mu.Unlock()
			w.Header().Set("Retry-After", strconv.Itoa(int(math.Ceil(retryAfter.Seconds()))))
		}
	}

	ct := resp.Header.Get("Content-Type")
	if ct != "" {
		w.Header().Set("Content-Type", ct)
	}
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")

	// Stream SSE responses directly without buffering.
	if strings.Contains(strings.ToLower(ct), "text/event-stream") {
		w.Header().Set("X-Accel-Buffering", "no")
		w.WriteHeader(resp.StatusCode)
		flusher, _ := w.(http.Flusher)
		buf := make([]byte, 4096)
		for {
			n, readErr := resp.Body.Read(buf)
			if n > 0 {
				_, _ = w.Write(buf[:n])
				if flusher != nil {
					flusher.Flush()
				}
			}
			if readErr != nil {
				break
			}
		}
		return
	}

	body, err := io.ReadAll(io.LimitReader(resp.Body, 8*1024*1024))
	if err != nil {
		writeJSONError(w, http.StatusBadGateway, "failed reading upstream response")
		return
	}

	if useCache && resp.StatusCode >= 200 && resp.StatusCode < 300 {
		st.mu.Lock()
		if len(st.cache) >= 128 {
			for k := range st.cache {
				delete(st.cache, k)
				break
			}
		}
		st.cache[cacheKey] = cachedResp{
			at:          s.now(),
			status:      resp.StatusCode,
			contentType: ct,
			body:        body,
		}
		st.mu.Unlock()
	}

	w.WriteHeader(resp.StatusCode)
	_, _ = w.Write(body)
}

func parseRetryAfter(raw string, now time.Time) time.Duration {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return 0
	}
	if secs, err := strconv.Atoi(raw); err == nil && secs > 0 {
		return time.Duration(secs) * time.Second
	}
	if t, err := http.ParseTime(raw); err == nil {
		if d := t.Sub(now); d > 0 {
			return d
		}
	}
	return 0
}
