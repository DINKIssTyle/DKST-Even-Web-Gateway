package scraper

import (
	"context"
	"fmt"
	"strings"
	"sync"
	"time"

	"dkst-even-web-gateway/internal/store"
)

type TestSiteResult struct {
	DetectedKind  string          `json:"detectedKind"`
	FinalURL      string          `json:"finalUrl"`
	Articles      []store.Article `json:"articles"`
	SampleContent string          `json:"sampleContent"`
	Error         string          `json:"error,omitempty"`
}

type RefreshAllResult struct {
	Total     int      `json:"total"`
	Succeeded int      `json:"succeeded"`
	Failed    int      `json:"failed"`
	Errors    []string `json:"errors,omitempty"`
}

type refreshCall struct {
	done chan struct{}
	site store.Site
	err  error
}

type articleCall struct {
	done    chan struct{}
	article store.Article
	err     error
}

type Service struct {
	store           *store.Store
	fetcher         *Fetcher
	mu              sync.Mutex
	stopCh          chan struct{}
	running         bool
	inFlight        map[int64]*refreshCall
	articleInFlight map[int64]*articleCall
}

func NewService(st *store.Store) *Service {
	svc := &Service{
		store:           st,
		inFlight:        make(map[int64]*refreshCall),
		articleInFlight: make(map[int64]*articleCall),
	}
	svc.fetcher = NewFetcher(
		func() bool {
			cfg, err := st.GetServerConfig()
			return err == nil && cfg.AllowPrivateNetwork
		},
		func() string {
			cfg, err := st.GetServerConfig()
			if err != nil {
				return ""
			}
			return cfg.ChromePath
		},
	)
	return svc
}

func (s *Service) Fetcher() *Fetcher {
	return s.fetcher
}

func (s *Service) StartScheduler() {
	s.mu.Lock()
	if s.running {
		s.mu.Unlock()
		return
	}
	s.stopCh = make(chan struct{})
	s.running = true
	stopCh := s.stopCh
	s.mu.Unlock()

	go func() {
		ticker := time.NewTicker(1 * time.Minute)
		defer ticker.Stop()
		for {
			select {
			case <-stopCh:
				return
			case <-ticker.C:
				s.refreshDueSites()
			}
		}
	}()
}

func (s *Service) StopScheduler() {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.running {
		return
	}
	close(s.stopCh)
	s.running = false
}

func (s *Service) refreshDueSites() {
	sites, err := s.store.ListSites(true)
	if err != nil {
		return
	}
	now := time.Now().UTC()
	for _, site := range sites {
		if site.LastFetchedAt != "" {
			if t, err := time.Parse(time.RFC3339, site.LastFetchedAt); err == nil {
				if now.Sub(t) < time.Duration(site.RefreshIntervalMin)*time.Minute {
					continue
				}
			}
		}
		ctx, cancel := context.WithTimeout(context.Background(), 35*time.Second)
		_, _ = s.RefreshSite(ctx, site.ID)
		cancel()
	}
}

func (s *Service) fetchPage(ctx context.Context, rawURL string, mode store.RenderMode) (FetchResult, error) {
	if mode == store.RenderModeBrowser {
		return s.fetcher.FetchBrowser(ctx, rawURL)
	}
	return s.fetcher.FetchStatic(ctx, rawURL, "")
}

// ScrapeSite fetches and parses articles for a site without persisting them (used for both refresh and preview test).
func (s *Service) ScrapeSite(ctx context.Context, site store.Site) (string, string, []store.Article, error) {
	res, err := s.fetchPage(ctx, site.URL, site.RenderMode)
	if err != nil {
		return "", "", nil, err
	}

	kind := site.Kind
	if kind == "" {
		kind = store.SiteKindAuto
	}

	// Single page mode: treat the registered URL itself as one readable article.
	if kind == store.SiteKindSinglePage {
		extracted, err := ExtractArticleContent(res.FinalURL, res.Body, site.ContentSelector)
		if err != nil {
			return string(store.SiteKindSinglePage), res.FinalURL, nil, err
		}
		title := extracted.Title
		if title == "" {
			title = site.Name
		}
		art := store.Article{
			SiteID:      site.ID,
			ExternalKey: res.FinalURL,
			Title:       title,
			URL:         res.FinalURL,
			Author:      extracted.Author,
			PublishedAt: extracted.PublishedAt,
			Summary:     extracted.Summary,
			ContentText: extracted.Text,
			ImageURL:    extracted.ImageURL,
		}
		return string(store.SiteKindSinglePage), res.FinalURL, []store.Article{art}, nil
	}

	// Explicit RSS or Auto-detected RSS/Atom feed
	if kind == store.SiteKindRSS || (kind == store.SiteKindAuto && LooksLikeFeed(res.ContentType, res.Body)) {
		articles, err := ParseFeed(site.ID, res.FinalURL, res.Body, site.MaxArticles)
		if err == nil {
			articles = FilterExcludedArticles(articles, site.ExcludeKeywords)
			if len(articles) > 0 || kind == store.SiteKindRSS {
				return string(store.SiteKindRSS), res.FinalURL, articles, nil
			}
		} else if kind == store.SiteKindRSS {
			return string(store.SiteKindRSS), res.FinalURL, nil, fmt.Errorf("failed to parse RSS/Atom feed: %w", err)
		}
	}

	// Auto mode: check HTML <link rel="alternate"> RSS/Atom discovery if no listSelector was provided
	if kind == store.SiteKindAuto && strings.TrimSpace(site.ListSelector) == "" {
		if feedURL := DiscoverFeedURL(res.FinalURL, res.Body); feedURL != "" {
			if feedRes, err := s.fetcher.FetchStatic(ctx, feedURL, "application/rss+xml,application/atom+xml,application/xml,text/xml,*/*"); err == nil {
				if articles, err := ParseFeed(site.ID, feedRes.FinalURL, feedRes.Body, site.MaxArticles); err == nil {
					articles = FilterExcludedArticles(articles, site.ExcludeKeywords)
					if len(articles) > 0 {
						return string(store.SiteKindRSS), feedRes.FinalURL, articles, nil
					}
				}
			}
		}
	}

	// HTML list extraction
	articles, err := ExtractHTMLArticleList(site, res.FinalURL, res.Body)
	if err != nil {
		return string(store.SiteKindHTMLList), res.FinalURL, nil, err
	}
	articles = FilterExcludedArticles(articles, site.ExcludeKeywords)
	if len(articles) > 0 {
		return string(store.SiteKindHTMLList), res.FinalURL, articles, nil
	}

	// Auto fallback: if no article links were found, treat as single readable page
	if kind == store.SiteKindAuto {
		extracted, err := ExtractArticleContent(res.FinalURL, res.Body, site.ContentSelector)
		if err == nil && extracted.Text != "" {
			title := extracted.Title
			if title == "" {
				title = site.Name
			}
			art := store.Article{
				SiteID:      site.ID,
				ExternalKey: res.FinalURL,
				Title:       title,
				URL:         res.FinalURL,
				Author:      extracted.Author,
				PublishedAt: extracted.PublishedAt,
				Summary:     extracted.Summary,
				ContentText: extracted.Text,
				ImageURL:    extracted.ImageURL,
			}
			return string(store.SiteKindSinglePage), res.FinalURL, []store.Article{art}, nil
		}
	}

	return string(store.SiteKindHTMLList), res.FinalURL, []store.Article{}, nil
}

// FilterExcludedArticles drops articles whose title contains any comma-separated excluded keyword.
func FilterExcludedArticles(articles []store.Article, excludeKeywords string) []store.Article {
	keywords := store.ParseExcludeKeywords(excludeKeywords)
	if len(keywords) == 0 || len(articles) == 0 {
		return articles
	}
	out := make([]store.Article, 0, len(articles))
	for _, a := range articles {
		if store.TitleMatchesExcludeKeywords(a.Title, keywords) {
			continue
		}
		out = append(out, a)
	}
	return out
}

// RefreshSite scrapes a registered site and persists its articles into SQLite.
// Concurrent calls for the same siteID share a single in-flight scrape.
func (s *Service) RefreshSite(ctx context.Context, siteID int64) (store.Site, error) {
	s.mu.Lock()
	if s.inFlight == nil {
		s.inFlight = make(map[int64]*refreshCall)
	}
	if existing, ok := s.inFlight[siteID]; ok {
		s.mu.Unlock()
		select {
		case <-existing.done:
			return existing.site, existing.err
		case <-ctx.Done():
			return store.Site{}, ctx.Err()
		}
	}
	call := &refreshCall{done: make(chan struct{})}
	s.inFlight[siteID] = call
	s.mu.Unlock()

	go func() {
		workCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 35*time.Second)
		defer cancel()
		site, err := s.refreshSiteOnce(workCtx, siteID)

		call.site = site
		call.err = err
		close(call.done)

		s.mu.Lock()
		delete(s.inFlight, siteID)
		s.mu.Unlock()
	}()

	select {
	case <-call.done:
		return call.site, call.err
	case <-ctx.Done():
		return store.Site{}, ctx.Err()
	}
}

func (s *Service) refreshSiteOnce(ctx context.Context, siteID int64) (store.Site, error) {
	site, err := s.store.GetSite(siteID)
	if err != nil {
		return store.Site{}, err
	}
	now := time.Now().UTC().Format(time.RFC3339)
	_, _, articles, err := s.ScrapeSite(ctx, site)
	if err != nil {
		_ = s.store.UpdateSiteFetchStatus(siteID, site.LastFetchedAt, err.Error())
		if updated, getErr := s.store.GetSite(siteID); getErr == nil {
			site = updated
		}
		return site, err
	}
	if err := s.store.UpsertArticles(siteID, articles, site.MaxArticles); err != nil {
		_ = s.store.UpdateSiteFetchStatus(siteID, site.LastFetchedAt, err.Error())
		return site, err
	}
	_ = s.store.UpdateSiteFetchStatus(siteID, now, "")
	_ = s.store.ClearRepeatedSiteImages(siteID)
	updated, err := s.store.GetSite(siteID)
	if err == nil && updated.RenderMode != store.RenderModeBrowser {
		go s.prefetchTopArticles(siteID, 5)
	}
	return updated, err
}

func (s *Service) prefetchTopArticles(siteID int64, count int) {
	items, err := s.store.ListArticles(siteID, count, 0)
	if err != nil {
		return
	}
	for _, item := range items {
		if item.HasContent || strings.TrimSpace(item.URL) == "" {
			continue
		}
		ctx, cancel := context.WithTimeout(context.Background(), 12*time.Second)
		_, _ = s.EnsureArticleContent(ctx, item.ID)
		cancel()
	}
}

// RefreshAllSites refreshes all enabled sites with bounded concurrency.
func (s *Service) RefreshAllSites(ctx context.Context) RefreshAllResult {
	sites, err := s.store.ListSites(true)
	if err != nil {
		return RefreshAllResult{Errors: []string{err.Error()}}
	}
	res := RefreshAllResult{Total: len(sites)}
	if len(sites) == 0 {
		return res
	}

	var mu sync.Mutex
	var wg sync.WaitGroup
	sem := make(chan struct{}, 4)

	for _, site := range sites {
		wg.Add(1)
		go func(st store.Site) {
			defer wg.Done()
			select {
			case sem <- struct{}{}:
				defer func() { <-sem }()
			case <-ctx.Done():
				mu.Lock()
				res.Failed++
				res.Errors = append(res.Errors, fmt.Sprintf("%s: %v", st.Name, ctx.Err()))
				mu.Unlock()
				return
			}
			siteCtx, cancel := context.WithTimeout(ctx, 35*time.Second)
			defer cancel()
			_, err := s.RefreshSite(siteCtx, st.ID)
			mu.Lock()
			if err != nil {
				res.Failed++
				res.Errors = append(res.Errors, fmt.Sprintf("%s: %v", st.Name, err))
			} else {
				res.Succeeded++
			}
			mu.Unlock()
		}(site)
	}
	wg.Wait()
	return res
}

// TestSite scrapes a draft site config and also fetches the first article's content for preview.
func (s *Service) TestSite(ctx context.Context, draft store.Site) TestSiteResult {
	kind, finalURL, articles, err := s.ScrapeSite(ctx, draft)
	if err != nil {
		return TestSiteResult{Error: err.Error()}
	}
	sample := ""
	sampleErr := ""
	if len(articles) > 0 {
		if articles[0].ContentText != "" {
			sample = articles[0].ContentText
		} else if articles[0].URL != "" {
			if page, err := s.fetchPage(ctx, articles[0].URL, draft.RenderMode); err == nil {
				if extracted, err := ExtractArticleContent(page.FinalURL, page.Body, draft.ContentSelector); err == nil {
					sample = extracted.Text
				} else {
					sampleErr = err.Error()
				}
			}
		}
	}
	if len(articles) > 15 {
		articles = articles[:15]
	}
	return TestSiteResult{
		DetectedKind:  kind,
		FinalURL:      finalURL,
		Articles:      articles,
		SampleContent: truncateRunes(sample, 1200),
		Error:         sampleErr,
	}
}

// EnsureArticleContent loads an article and fetches/caches its readable body on demand if empty.
// Concurrent requests for the same articleID share a single in-flight fetch.
func (s *Service) EnsureArticleContent(ctx context.Context, articleID int64) (store.Article, error) {
	article, err := s.store.GetArticle(articleID)
	if err != nil {
		return store.Article{}, err
	}
	if strings.TrimSpace(article.ContentText) != "" || strings.TrimSpace(article.URL) == "" {
		if article.ImageURL != "" && (isLikelySiteLogoURL(article.ImageURL) || s.store.IsRepeatedSiteImage(article.SiteID, article.ImageURL)) {
			article.ImageURL = ""
		}
		return article, nil
	}

	s.mu.Lock()
	if s.articleInFlight == nil {
		s.articleInFlight = make(map[int64]*articleCall)
	}
	if existing, ok := s.articleInFlight[articleID]; ok {
		s.mu.Unlock()
		select {
		case <-existing.done:
			return existing.article, existing.err
		case <-ctx.Done():
			return store.Article{}, ctx.Err()
		}
	}
	call := &articleCall{done: make(chan struct{})}
	s.articleInFlight[articleID] = call
	s.mu.Unlock()

	go func() {
		workCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 30*time.Second)
		defer cancel()
		art, fetchErr := s.fetchAndCacheArticleContent(workCtx, article)
		call.article = art
		call.err = fetchErr
		close(call.done)

		s.mu.Lock()
		delete(s.articleInFlight, articleID)
		s.mu.Unlock()
	}()

	select {
	case <-call.done:
		return call.article, call.err
	case <-ctx.Done():
		return store.Article{}, ctx.Err()
	}
}

func (s *Service) fetchAndCacheArticleContent(ctx context.Context, article store.Article) (store.Article, error) {
	site, err := s.store.GetSite(article.SiteID)
	if err != nil {
		return article, nil
	}
	res, err := s.fetchPage(ctx, article.URL, site.RenderMode)
	if err != nil {
		// Fall back to summary if upstream fetch fails
		if article.Summary != "" {
			article.ContentText = article.Summary
			return article, nil
		}
		return article, err
	}
	extracted, err := ExtractArticleContent(res.FinalURL, res.Body, site.ContentSelector)
	if err != nil || strings.TrimSpace(extracted.Text) == "" {
		if article.Summary != "" {
			article.ContentText = article.Summary
			return article, nil
		}
		if err != nil {
			return article, err
		}
		return article, fmt.Errorf("failed to extract article body")
	}
	article.ContentText = extracted.Text
	if extracted.ImageURL != "" && !isLikelySiteLogoURL(extracted.ImageURL) {
		article.ImageURL = extracted.ImageURL
	} else if article.ImageURL != "" && isLikelySiteLogoURL(article.ImageURL) {
		article.ImageURL = ""
	}
	_ = s.store.UpdateArticleContent(article.ID, article.ContentText, article.ImageURL)
	if article.ImageURL != "" && s.store.IsRepeatedSiteImage(article.SiteID, article.ImageURL) {
		_ = s.store.ClearRepeatedSiteImages(article.SiteID)
		article.ImageURL = ""
	}
	return article, nil
}
