package scraper

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"dkst-even-web-gateway/internal/store"

	"golang.org/x/text/encoding/korean"
)

func TestSSRFValidation(t *testing.T) {
	ctx := context.Background()
	if _, _, err := ValidateURL(ctx, "http://127.0.0.1:8080/test", false); err == nil {
		t.Fatal("expected loopback IP to be blocked when allowPrivate=false")
	}
	if _, _, err := ValidateURL(ctx, "http://192.168.0.10/test", false); err == nil {
		t.Fatal("expected private IP to be blocked when allowPrivate=false")
	}
	if _, _, err := ValidateURL(ctx, "http://127.0.0.1:8080/test", true); err != nil {
		t.Fatalf("expected loopback IP allowed when allowPrivate=true, got %v", err)
	}
}

func TestParseFeedRSSAndRelativeURLs(t *testing.T) {
	rss := `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel><title>Sample</title>
<item>
  <title>안경용 웹 게이트웨이 출시</title>
  <link>/post/1</link>
  <description><![CDATA[<p>첫 번째 문단입니다.</p><img src="/images/a.png"/>]]></description>
  <pubDate>Wed, 02 Dec 2026 09:00:00 +0900</pubDate>
</item>
</channel></rss>`
	items, err := ParseFeed(1, "https://example.com/feeds/rss.xml", []byte(rss), 10)
	if err != nil || len(items) != 1 {
		t.Fatalf("expected 1 rss item, got %d (err=%v)", len(items), err)
	}
	if items[0].URL != "https://example.com/post/1" {
		t.Fatalf("expected resolved article URL, got %q", items[0].URL)
	}
	if items[0].Title != "안경용 웹 게이트웨이 출시" || items[0].ImageURL != "https://example.com/images/a.png" {
		t.Fatalf("unexpected rss parse result: %+v", items[0])
	}
}

func TestParseFeedEmptyAndMalformed(t *testing.T) {
	emptyRSS := `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>Empty</title></channel></rss>`
	items, err := ParseFeed(1, "https://example.com/rss.xml", []byte(emptyRSS), 10)
	if err != nil {
		t.Fatalf("expected empty valid RSS feed to succeed with 0 items, got err=%v", err)
	}
	if len(items) != 0 {
		t.Fatalf("expected 0 items, got %d", len(items))
	}

	if _, err := ParseFeed(1, "https://example.com/rss.xml", []byte("   "), 10); err == nil {
		t.Fatal("expected error for empty feed body")
	}
	if _, err := ParseFeed(1, "https://example.com/rss.xml", []byte("<not-valid-xml"), 10); err == nil {
		t.Fatal("expected error for malformed feed")
	}
}

func TestExtractHTMLArticleListSelectorAndHeuristic(t *testing.T) {
	html := `<html><body>
	<nav><a href="/home">Home</a></nav>
	<main>
	  <article class="post">
	    <h2><a href="/news/101">Even Realities G2 Firmware Update Notes</a></h2>
	    <img src="" data-src="/thumbs/101.png" />
	  </article>
	  <article class="post">
	    <h2><a href="/news/102">Local Desktop Gateway Architecture Guide</a></h2>
	  </article>
	</main>
	</body></html>`

	// Selector mode with lazy-loaded image
	siteSel := store.Site{ID: 1, ListSelector: "article.post", TitleSelector: "h2 a", MaxArticles: 10}
	items, err := ExtractHTMLArticleList(siteSel, "https://news.example.com/", []byte(html))
	if err != nil || len(items) != 2 {
		t.Fatalf("selector expected 2 items, got %d (%v)", len(items), err)
	}
	if items[0].URL != "https://news.example.com/news/101" {
		t.Fatalf("expected resolved absolute URL, got %q", items[0].URL)
	}
	if items[0].ImageURL != "https://news.example.com/thumbs/101.png" {
		t.Fatalf("expected resolved data-src image URL, got %q", items[0].ImageURL)
	}

	// Heuristic mode
	siteAuto := store.Site{ID: 1, MaxArticles: 10}
	autoItems, err := ExtractHTMLArticleList(siteAuto, "https://news.example.com/", []byte(html))
	if err != nil || len(autoItems) != 2 {
		t.Fatalf("heuristic expected 2 items, got %d (%v)", len(autoItems), err)
	}
}

func TestInvalidCSSSelectorsReturnErrorsWithoutPanic(t *testing.T) {
	html := `<html><body><div class="body"><p>Hello world</p></div></body></html>`

	if _, err := ExtractHTMLArticleList(store.Site{ID: 1, ListSelector: "div[broken"}, "https://example.com/", []byte(html)); err == nil {
		t.Fatal("expected error for invalid ListSelector")
	}
	if _, err := ExtractHTMLArticleList(store.Site{ID: 1, ListSelector: "div", TitleSelector: "h2[[invalid"}, "https://example.com/", []byte(html)); err == nil {
		t.Fatal("expected error for invalid TitleSelector")
	}
	if _, err := ExtractArticleContent("https://example.com/p/1", []byte(html), "article>[bad"); err == nil {
		t.Fatal("expected error for invalid ContentSelector")
	}
}

func TestExtractArticleContent(t *testing.T) {
	html := `<html><head><title>Sample Page</title><meta property="og:image" content="/site-logo.jpg"></head>
	<body><header>Menu</header><div class="article-body"><p>Hello Even Realities glasses reader.</p><p>Second paragraph of Korean 한글 본문 테스트.</p><img src="/cover.jpg"/></div></body></html>`
	extracted, err := ExtractArticleContent("https://example.com/p/1", []byte(html), ".article-body")
	if err != nil {
		t.Fatalf("extract content failed: %v", err)
	}
	if !strings.Contains(extracted.Text, "한글 본문 테스트") || extracted.ImageURL != "https://example.com/cover.jpg" {
		t.Fatalf("unexpected extracted content: %+v", extracted)
	}
}

func TestExtractArticleContentMultipleSelectors(t *testing.T) {
	html := `<html><head><title>Post with Comments</title></head><body>
		<article class="post-body"><p>본문 내용입니다.</p><img src="/img/post.png"/></article>
		<section class="comments">
			<div class="comment-item"><p>첫 번째 댓글입니다.</p></div>
			<div class="comment-item"><p>두 번째 댓글입니다.</p></div>
		</section>
	</body></html>`
	extracted, err := ExtractArticleContent("https://example.com/free/1", []byte(html), "article.post-body, .comment-item")
	if err != nil {
		t.Fatalf("multi selector extract failed: %v", err)
	}
	for _, want := range []string{"본문 내용입니다.", "첫 번째 댓글입니다.", "두 번째 댓글입니다."} {
		if !strings.Contains(extracted.Text, want) {
			t.Fatalf("expected %q in combined text, got %q", want, extracted.Text)
		}
	}
	if extracted.ImageURL != "https://example.com/img/post.png" {
		t.Fatalf("expected post image, got %q", extracted.ImageURL)
	}
}

func TestExtractArticleContentPrefersBodyImageOverOGLogo(t *testing.T) {
	html := `<html><head>
		<title>Community Post</title>
		<meta property="og:image" content="https://example.com/static/site-logo.png">
	</head><body>
		<article>
			<h1>Community Post Title</h1>
			<img class="avatar" src="/avatars/user1.png" width="32" height="32"/>
			<p>This is a detailed community post with enough text for readability extraction to treat it as the main article body cleanly.</p>
			<p>Here is another paragraph explaining the photo attached below in the post body.</p>
			<img data-src="/uploads/real-photo.jpg" alt="photo"/>
		</article>
	</body></html>`
	extracted, err := ExtractArticleContent("https://example.com/posts/1001", []byte(html), "")
	if err != nil {
		t.Fatalf("extract failed: %v", err)
	}
	if extracted.ImageURL != "https://example.com/uploads/real-photo.jpg" {
		t.Fatalf("expected body image over og:image logo and avatar, got %q", extracted.ImageURL)
	}
}

func TestFilterExcludedArticles(t *testing.T) {
	items := []store.Article{
		{Title: "공지 게시판 이용 안내"},
		{Title: "[AD] 프로모션 안내"},
		{Title: "오늘의 유용한 테크 뉴스"},
	}
	filtered := FilterExcludedArticles(items, "공지, ad")
	if len(filtered) != 1 || filtered[0].Title != "오늘의 유용한 테크 뉴스" {
		t.Fatalf("unexpected filtered articles: %+v", filtered)
	}
}

func TestDecodeEUCKRCharset(t *testing.T) {
	utf8HTML := `<html><head><meta charset="euc-kr"><title>한국어 테스트</title></head><body><div class="content"><p>이븐 리얼리티즈 안경용 게이트웨이 본문입니다.</p></div></body></html>`
	euckrBytes, err := korean.EUCKR.NewEncoder().Bytes([]byte(utf8HTML))
	if err != nil {
		t.Fatalf("encode euc-kr: %v", err)
	}

	decoded := decodeTextBodyToUTF8(euckrBytes, "text/html; charset=euc-kr")
	extracted, err := ExtractArticleContent("https://example.kr/post/1", decoded, ".content")
	if err != nil {
		t.Fatalf("extract euc-kr content failed: %v", err)
	}
	if !strings.Contains(extracted.Text, "이븐 리얼리티즈 안경용 게이트웨이 본문입니다") {
		t.Fatalf("expected decoded Korean text, got %q", extracted.Text)
	}
}

func TestConcurrentRefreshSiteDeduplication(t *testing.T) {
	var hits atomic.Int32
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		time.Sleep(120 * time.Millisecond)
		w.Header().Set("Content-Type", "application/rss+xml; charset=utf-8")
		_, _ = w.Write([]byte(`<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel><title>Concurrent Feed</title>
<item><title>Deduplicated Article</title><link>/a/1</link><description>Body</description></item>
</channel></rss>`))
	}))
	defer upstream.Close()

	st, err := store.Open(":memory:")
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	defer st.Close()
	_, _ = st.SaveServerConfig(store.ServerConfig{AllowPrivateNetwork: true})

	site, err := st.CreateSite(store.Site{
		Name:    "Concurrent Test",
		URL:     upstream.URL + "/rss.xml",
		Kind:    store.SiteKindRSS,
		Enabled: true,
	})
	if err != nil {
		t.Fatalf("create site: %v", err)
	}

	svc := NewService(st)
	const callers = 5
	var wg sync.WaitGroup
	errs := make(chan error, callers)
	for i := 0; i < callers; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			updated, err := svc.RefreshSite(context.Background(), site.ID)
			if err != nil {
				errs <- err
				return
			}
			if updated.ArticleCount != 1 {
				errs <- context.DeadlineExceeded
			}
		}()
	}
	wg.Wait()
	close(errs)
	for err := range errs {
		t.Fatalf("concurrent refresh error: %v", err)
	}
	if got := hits.Load(); got != 1 {
		t.Fatalf("expected singleflight dedup to hit upstream once, got %d hits", got)
	}
}

func TestIdleModePausesAndResumesAutoRefresh(t *testing.T) {
	st, err := store.Open(":memory:")
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	defer st.Close()

	_, _ = st.SaveServerConfig(store.ServerConfig{
		Host:                "127.0.0.1",
		Port:                4174,
		AllowPrivateNetwork: true,
		IdlePauseMinutes:    10,
	})

	var hits atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		w.Header().Set("Content-Type", "application/rss+xml; charset=utf-8")
		_, _ = w.Write([]byte(`<?xml version="1.0"?><rss version="2.0"><channel><title>T</title><item><title>Post 1</title><link>/p1</link></item></channel></rss>`))
	}))
	defer srv.Close()

	_, err = st.CreateSite(store.Site{
		Name:               "Feed",
		URL:                srv.URL,
		Kind:               store.SiteKindRSS,
		RefreshIntervalMin: 1,
		Enabled:            true,
	})
	if err != nil {
		t.Fatalf("create site: %v", err)
	}

	svc := NewService(st)
	baseTime := time.Date(2026, 12, 3, 1, 0, 0, 0, time.UTC)
	curTime := baseTime
	svc.nowFn = func() time.Time { return curTime }

	// 1. Initially idle -> refreshDueSites does not hit upstream
	if !svc.IsIdle() {
		t.Fatalf("expected service to start idle before any plugin request")
	}
	svc.refreshDueSites()
	if hits.Load() != 0 {
		t.Fatalf("expected 0 upstream hits while idle, got %d", hits.Load())
	}

	// 2. Plugin connects -> wakes up and refreshes due site
	if woke := svc.TouchClientActivity(); !woke {
		t.Fatalf("expected TouchClientActivity to report wake-up from idle")
	}
	if svc.IsIdle() {
		t.Fatalf("expected service to be active after plugin activity")
	}
	svc.refreshDueSites()
	if hits.Load() != 1 {
		t.Fatalf("expected 1 upstream hit while active, got %d", hits.Load())
	}

	// 3. After IdlePauseMinutes elapses -> automatically returns to idle
	curTime = baseTime.Add(11 * time.Minute)
	if !svc.IsIdle() {
		t.Fatalf("expected service to return to idle after 11 minutes")
	}
	svc.refreshDueSites()
	if hits.Load() != 1 {
		t.Fatalf("expected no additional hits after returning to idle, got %d", hits.Load())
	}

	// 4. IdlePauseMinutes == 0 disables idle pause (always active)
	_, _ = st.SaveServerConfig(store.ServerConfig{
		Host:                "127.0.0.1",
		Port:                4174,
		AllowPrivateNetwork: true,
		IdlePauseMinutes:    0,
	})
	if svc.IsIdle() {
		t.Fatalf("expected IsIdle=false when IdlePauseMinutes is 0")
	}
}
