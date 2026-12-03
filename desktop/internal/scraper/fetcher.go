package scraper

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/chromedp/chromedp"
	"golang.org/x/net/html/charset"
	"golang.org/x/text/encoding"
	"golang.org/x/text/encoding/unicode"
)

const (
	defaultUserAgent   = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 DKST-Even-Web-Gateway/0.1"
	wikimediaUserAgent = "DKSTEvenWebGateway/1.0 (https://github.com/dinkisstyle/DKST-Even-Realities; Even Realities reader)"
	maxBodyBytes       = 8 * 1024 * 1024 // 8 MB
	maxImageBytes      = 8 * 1024 * 1024
)

func userAgentForURL(rawURL string) string {
	u, err := url.Parse(strings.TrimSpace(rawURL))
	if err == nil {
		host := strings.ToLower(u.Hostname())
		if host == "wikipedia.org" || strings.HasSuffix(host, ".wikipedia.org") ||
			host == "wikimedia.org" || strings.HasSuffix(host, ".wikimedia.org") ||
			host == "wiktionary.org" || strings.HasSuffix(host, ".wiktionary.org") ||
			host == "wikibooks.org" || strings.HasSuffix(host, ".wikibooks.org") ||
			host == "wikinews.org" || strings.HasSuffix(host, ".wikinews.org") ||
			host == "wikiquote.org" || strings.HasSuffix(host, ".wikiquote.org") ||
			host == "wikisource.org" || strings.HasSuffix(host, ".wikisource.org") ||
			host == "wikiversity.org" || strings.HasSuffix(host, ".wikiversity.org") ||
			host == "wikivoyage.org" || strings.HasSuffix(host, ".wikivoyage.org") ||
			host == "wikidata.org" || strings.HasSuffix(host, ".wikidata.org") {
			return wikimediaUserAgent
		}
	}
	return defaultUserAgent
}

// ResolveUserAgent returns the sanitized custom User-Agent if provided, otherwise falls back to URL-based defaults.
func ResolveUserAgent(rawURL string, customUA string) string {
	clean := strings.TrimSpace(strings.NewReplacer("\r", "", "\n", "").Replace(customUA))
	if clean != "" {
		return clean
	}
	return userAgentForURL(rawURL)
}

type FetchResult struct {
	FinalURL    string
	ContentType string
	Body        []byte
	StatusCode  int
}

type Fetcher struct {
	AllowPrivate  func() bool
	ChromePath    func() string
	publicClient  *http.Client
	privateClient *http.Client
}

func NewFetcher(allowPrivate func() bool, chromePath func() string) *Fetcher {
	f := &Fetcher{
		AllowPrivate: allowPrivate,
		ChromePath:   chromePath,
	}
	f.publicClient = f.buildClient(false)
	f.privateClient = f.buildClient(true)
	return f
}

func (f *Fetcher) httpClient(allowPrivate bool) *http.Client {
	if allowPrivate {
		if f.privateClient != nil {
			return f.privateClient
		}
		return f.buildClient(true)
	}
	if f.publicClient != nil {
		return f.publicClient
	}
	return f.buildClient(false)
}

func (f *Fetcher) allowPrivate() bool {
	if f != nil && f.AllowPrivate != nil {
		return f.AllowPrivate()
	}
	return false
}

func (f *Fetcher) chromePath() string {
	if f != nil && f.ChromePath != nil {
		return strings.TrimSpace(f.ChromePath())
	}
	return ""
}

func (f *Fetcher) buildClient(allowPrivate bool) *http.Client {
	dialer := &net.Dialer{
		Timeout:   10 * time.Second,
		KeepAlive: 30 * time.Second,
	}
	transport := &http.Transport{
		DialContext: func(ctx context.Context, network, addr string) (net.Conn, error) {
			host, port, err := net.SplitHostPort(addr)
			if err != nil {
				return nil, err
			}
			if !allowPrivate {
				if ip := net.ParseIP(host); ip != nil {
					if !IsPublicIP(ip) {
						return nil, ErrPrivateHost
					}
					return dialer.DialContext(ctx, network, net.JoinHostPort(ip.String(), port))
				}
				ips, err := net.DefaultResolver.LookupIP(ctx, "ip", host)
				if err != nil || len(ips) == 0 {
					return nil, fmt.Errorf("dns lookup failed for %s: %w", host, err)
				}
				for _, ip := range ips {
					if !IsPublicIP(ip) {
						return nil, ErrPrivateHost
					}
				}
				return dialer.DialContext(ctx, network, net.JoinHostPort(ips[0].String(), port))
			}
			return dialer.DialContext(ctx, network, addr)
		},
		TLSHandshakeTimeout:   10 * time.Second,
		ResponseHeaderTimeout: 15 * time.Second,
	}
	return &http.Client{
		Transport: transport,
		Timeout:   20 * time.Second,
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			if len(via) >= 5 {
				return errors.New("too many redirects")
			}
			_, _, err := ValidateURL(req.Context(), req.URL.String(), allowPrivate)
			return err
		},
	}
}

var xmlEncodingRe = regexp.MustCompile(`(?i)(<\?xml[^>]*\bencoding\s*=\s*["'])([^"']+)(["'])`)

func shouldDecodeText(contentType string) bool {
	ct := strings.ToLower(strings.TrimSpace(strings.Split(contentType, ";")[0]))
	if ct == "" {
		return true
	}
	return strings.HasPrefix(ct, "text/") ||
		strings.Contains(ct, "xml") ||
		strings.Contains(ct, "html") ||
		strings.Contains(ct, "rss") ||
		strings.Contains(ct, "atom")
}

// decodeTextBodyToUTF8 converts non-UTF8 HTML/XML payloads (such as EUC-KR, Shift_JIS,
// Windows-1252) to UTF-8 so downstream parsers handle them cleanly.
func decodeTextBodyToUTF8(body []byte, contentType string) []byte {
	if len(body) == 0 || !shouldDecodeText(contentType) {
		return body
	}
	enc, name, _ := charset.DetermineEncoding(body, contentType)
	if enc == nil || enc == encoding.Nop || enc == unicode.UTF8 {
		return body
	}
	// If the payload is already valid UTF-8 and the detected encoding is only a
	// weak latin1/windows-1252 fallback without an explicit charset header, keep it as-is.
	lowerName := strings.ToLower(name)
	if (lowerName == "windows-1252" || lowerName == "iso-8859-1") &&
		!strings.Contains(strings.ToLower(contentType), "charset=") &&
		utf8.Valid(body) {
		return body
	}
	decoded, err := enc.NewDecoder().Bytes(body)
	if err != nil || len(decoded) == 0 {
		return body
	}
	// Rewrite XML prolog encoding declaration if present so XML parsers don't reject UTF-8 bytes.
	if bytes.HasPrefix(bytes.TrimSpace(decoded), []byte("<?xml")) {
		headLen := min(len(decoded), 256)
		rewritten := xmlEncodingRe.ReplaceAll(decoded[:headLen], []byte("${1}UTF-8${3}"))
		if !bytes.Equal(rewritten, decoded[:headLen]) {
			out := make([]byte, 0, len(rewritten)+len(decoded)-headLen)
			out = append(out, rewritten...)
			out = append(out, decoded[headLen:]...)
			decoded = out
		}
	}
	return decoded
}

func (f *Fetcher) fetchStaticRaw(ctx context.Context, rawURL string, accept string, customUA string, limitBytes int64) (FetchResult, error) {
	allowPrivate := f.allowPrivate()
	if _, _, err := ValidateURL(ctx, rawURL, allowPrivate); err != nil {
		return FetchResult{}, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, rawURL, nil)
	if err != nil {
		return FetchResult{}, err
	}
	req.Header.Set("User-Agent", ResolveUserAgent(rawURL, customUA))
	if accept == "" {
		accept = "text/html,application/xhtml+xml,application/xml;q=0.9,application/rss+xml,application/atom+xml,*/*;q=0.8"
	}
	req.Header.Set("Accept", accept)
	req.Header.Set("Accept-Language", "ko-KR,ko;q=0.9,en-US;q=0.8,en;q=0.7")

	client := f.httpClient(allowPrivate)
	resp, err := client.Do(req)
	if err != nil {
		return FetchResult{}, err
	}
	defer resp.Body.Close()

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return FetchResult{StatusCode: resp.StatusCode}, fmt.Errorf("upstream HTTP %d", resp.StatusCode)
	}

	limited := io.LimitReader(resp.Body, limitBytes+1)
	body, err := io.ReadAll(limited)
	if err != nil {
		return FetchResult{}, err
	}
	if int64(len(body)) > limitBytes {
		return FetchResult{}, fmt.Errorf("response exceeds %dMB limit", limitBytes/(1024*1024))
	}

	return FetchResult{
		FinalURL:    resp.Request.URL.String(),
		ContentType: resp.Header.Get("Content-Type"),
		Body:        body,
		StatusCode:  resp.StatusCode,
	}, nil
}

// FetchStatic fetches a web resource via plain HTTP(S) and decodes text payloads to UTF-8.
func (f *Fetcher) FetchStatic(ctx context.Context, rawURL string, accept string) (FetchResult, error) {
	return f.FetchStaticWithUA(ctx, rawURL, accept, "")
}

// FetchStaticWithUA fetches a web resource via plain HTTP(S) using an optional custom User-Agent.
func (f *Fetcher) FetchStaticWithUA(ctx context.Context, rawURL string, accept string, customUA string) (FetchResult, error) {
	res, err := f.fetchStaticRaw(ctx, rawURL, accept, customUA, maxBodyBytes)
	if err != nil {
		return res, err
	}
	res.Body = decodeTextBodyToUTF8(res.Body, res.ContentType)
	return res, nil
}

// FetchBrowser renders a JS-heavy page via headless Chrome/Chromium using chromedp.
func (f *Fetcher) FetchBrowser(ctx context.Context, rawURL string) (FetchResult, error) {
	return f.FetchBrowserWithUA(ctx, rawURL, "")
}

// FetchBrowserWithUA renders a JS-heavy page via headless Chrome/Chromium using an optional custom User-Agent.
func (f *Fetcher) FetchBrowserWithUA(ctx context.Context, rawURL string, customUA string) (FetchResult, error) {
	allowPrivate := f.allowPrivate()
	if _, _, err := ValidateURL(ctx, rawURL, allowPrivate); err != nil {
		return FetchResult{}, err
	}

	opts := append(chromedp.DefaultExecAllocatorOptions[:],
		chromedp.Flag("headless", true),
		chromedp.Flag("disable-gpu", true),
		chromedp.Flag("no-sandbox", true),
		chromedp.UserAgent(ResolveUserAgent(rawURL, customUA)),
	)
	if execPath := f.chromePath(); execPath != "" {
		opts = append(opts, chromedp.ExecPath(execPath))
	}

	allocCtx, cancelAlloc := chromedp.NewExecAllocator(ctx, opts...)
	defer cancelAlloc()

	taskCtx, cancelTask := chromedp.NewContext(allocCtx)
	defer cancelTask()

	timeoutCtx, cancelTimeout := context.WithTimeout(taskCtx, 30*time.Second)
	defer cancelTimeout()

	if err := chromedp.Do(timeoutCtx,
		chromedp.Navigate(rawURL),
		chromedp.WaitReady("body"),
		chromedp.Sleep(1200*time.Millisecond),
	); err != nil {
		return FetchResult{}, fmt.Errorf("headless browser fetch failed: %w", err)
	}
	finalURL, _ := chromedp.Run(timeoutCtx, chromedp.Location())
	htmlOut, err := chromedp.Run(timeoutCtx, chromedp.OuterHTML("html"))
	if err != nil {
		return FetchResult{}, fmt.Errorf("headless browser read html failed: %w", err)
	}
	if finalURL == "" {
		finalURL = rawURL
	}
	return FetchResult{
		FinalURL:    finalURL,
		ContentType: "text/html; charset=utf-8",
		Body:        []byte(htmlOut),
		StatusCode:  200,
	}, nil
}

// FetchImage fetches an image safely for the gateway image proxy.
func (f *Fetcher) FetchImage(ctx context.Context, rawURL string) (FetchResult, error) {
	res, err := f.fetchStaticRaw(ctx, rawURL, "image/jpeg,image/png,image/webp,image/gif,*/*;q=0.5", "", maxImageBytes)
	if err != nil {
		return FetchResult{}, err
	}
	ct := strings.ToLower(strings.TrimSpace(strings.Split(res.ContentType, ";")[0]))
	if !strings.HasPrefix(ct, "image/") {
		return FetchResult{}, fmt.Errorf("unsupported image content-type: %s", ct)
	}
	return res, nil
}
