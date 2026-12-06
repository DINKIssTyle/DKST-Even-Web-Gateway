package scraper

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"dkst-even-web-gateway/internal/ai"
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
	store            *store.Store
	fetcher          *Fetcher
	aiClient         *ai.Client
	mu               sync.Mutex
	stopCh           chan struct{}
	running          bool
	inFlight         map[int64]*refreshCall
	articleInFlight  map[int64]*articleCall
	aiTitleInFlight  map[int64]chan struct{}
	lastClientActive atomic.Int64
	idleReported     atomic.Bool
	onIdleChanged    func(idle bool)
	nowFn            func() time.Time
}

func NewService(st *store.Store) *Service {
	svc := &Service{
		store:           st,
		aiClient:        ai.NewClient(),
		inFlight:        make(map[int64]*refreshCall),
		articleInFlight: make(map[int64]*articleCall),
		aiTitleInFlight: make(map[int64]chan struct{}),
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

func (s *Service) AIClient() *ai.Client {
	return s.aiClient
}

func (s *Service) SetOnIdleChanged(fn func(idle bool)) {
	s.mu.Lock()
	s.onIdleChanged = fn
	s.mu.Unlock()
}

func (s *Service) now() time.Time {
	if s.nowFn != nil {
		return s.nowFn()
	}
	return time.Now()
}

// IsIdle reports whether background auto-refresh should pause due to no recent plugin activity.
// Returns false when IdlePauseMinutes == 0 (idle pause disabled).
func (s *Service) IsIdle() bool {
	idleMins := 10
	if cfg, err := s.store.GetServerConfig(); err == nil {
		if cfg.IdlePauseMinutes <= 0 {
			return false
		}
		idleMins = cfg.IdlePauseMinutes
	}
	lastNano := s.lastClientActive.Load()
	if lastNano == 0 {
		return true
	}
	return s.now().Sub(time.Unix(0, lastNano)) >= time.Duration(idleMins)*time.Minute
}

// LastClientActivity returns the timestamp of the last authenticated plugin API request, or zero if none.
func (s *Service) LastClientActivity() time.Time {
	lastNano := s.lastClientActive.Load()
	if lastNano == 0 {
		return time.Time{}
	}
	return time.Unix(0, lastNano).UTC()
}

// TouchClientActivity records a plugin API request. Returns true if the server just woke up from idle.
func (s *Service) TouchClientActivity() bool {
	wasIdle := s.IsIdle()
	s.lastClientActive.Store(s.now().UnixNano())
	s.idleReported.Store(false)
	if wasIdle {
		s.notifyIdleChanged(false)
	}
	return wasIdle
}

func (s *Service) notifyIdleChanged(idle bool) {
	s.mu.Lock()
	fn := s.onIdleChanged
	s.mu.Unlock()
	if fn != nil {
		fn(idle)
	}
}

// TriggerDueRefreshIfActive refreshes any enabled sites whose interval has elapsed if not idle.
func (s *Service) TriggerDueRefreshIfActive() {
	s.refreshDueSites()
}

func (s *Service) StartScheduler() {
	s.mu.Lock()
	if s.running {
		s.mu.Unlock()
		return
	}
	s.stopCh = make(chan struct{})
	s.running = true
	s.idleReported.Store(s.IsIdle())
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
	if s.IsIdle() {
		if s.idleReported.CompareAndSwap(false, true) {
			s.notifyIdleChanged(true)
		}
		return
	}
	s.idleReported.Store(false)

	sites, err := s.store.ListSites(true)
	if err != nil {
		return
	}
	now := s.now().UTC()
	for _, site := range sites {
		if site.Kind == store.SiteKindCollection {
			continue
		}
		if s.IsIdle() {
			return
		}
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

func (s *Service) fetchPage(ctx context.Context, rawURL string, mode store.RenderMode, customUA string) (FetchResult, error) {
	if mode == store.RenderModeBrowser {
		return s.fetcher.FetchBrowserWithUA(ctx, rawURL, customUA)
	}
	return s.fetcher.FetchStaticWithUA(ctx, rawURL, "", customUA)
}

// ScrapeSite fetches and parses articles for a site without persisting them (used for both refresh and preview test).
func (s *Service) ScrapeSite(ctx context.Context, site store.Site) (string, string, []store.Article, error) {
	kind := site.Kind
	if kind == "" {
		kind = store.SiteKindAuto
	}

	if kind == store.SiteKindWikipediaRandom {
		count := site.MaxArticles
		if count <= 0 || count > 20 {
			count = 15
		}
		articles, err := FetchWikipediaRandomArticles(ctx, s.fetcher, site, count, false)
		if err != nil {
			return string(store.SiteKindWikipediaRandom), site.URL, nil, err
		}
		return string(store.SiteKindWikipediaRandom), site.URL, articles, nil
	}

	res, err := s.fetchPage(ctx, site.URL, site.RenderMode, site.UserAgent)
	if err != nil {
		return "", "", nil, err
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
			if feedRes, err := s.fetcher.FetchStaticWithUA(ctx, feedURL, "application/rss+xml,application/atom+xml,application/xml,text/xml,*/*", site.UserAgent); err == nil {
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
	if site.Kind == store.SiteKindCollection {
		return s.refreshCollectionOnce(ctx, site)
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
	if err == nil {
		if updated.RenderMode != store.RenderModeBrowser {
			go s.prefetchTopArticles(siteID, 5)
		}
		if strings.TrimSpace(updated.TitleAIPrompt) != "" {
			go s.processSiteAITitles(siteID, updated.TitleAIPrompt)
		}
	}
	return updated, err
}

func (s *Service) refreshCollectionOnce(ctx context.Context, site store.Site) (store.Site, error) {
	cfg := store.NormalizeCollectionConfig(site.CollectionConfig)
	var errs []string
	for _, childID := range cfg.SiteIDs {
		if childID == site.ID {
			continue
		}
		if ctx.Err() != nil {
			errs = append(errs, ctx.Err().Error())
			break
		}
		child, err := s.store.GetSite(childID)
		if err != nil || child.Kind == store.SiteKindCollection {
			continue
		}
		if _, err := s.RefreshSite(ctx, childID); err != nil {
			errs = append(errs, fmt.Sprintf("%s: %v", child.Name, err))
		}
	}
	now := time.Now().UTC().Format(time.RFC3339)
	lastErr := strings.Join(errs, "; ")
	_ = s.store.UpdateSiteFetchStatus(site.ID, now, lastErr)
	updated, err := s.store.GetSite(site.ID)
	if err != nil {
		return site, err
	}
	return updated, nil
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
	filtered := make([]store.Site, 0, len(sites))
	for _, st := range sites {
		if st.Kind != store.SiteKindCollection {
			filtered = append(filtered, st)
		}
	}
	sites = filtered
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
	if draft.Kind == store.SiteKindCollection {
		opts := store.CollectionQueryOptions(draft, 15, 0)
		summaries, _, err := s.store.ListFilteredArticles(opts)
		if err != nil {
			return TestSiteResult{Error: err.Error()}
		}
		articles := make([]store.Article, 0, len(summaries))
		for _, item := range summaries {
			articles = append(articles, store.Article{
				ID:          item.ID,
				SiteID:      item.SiteID,
				SiteName:    item.SiteName,
				Title:       item.Title,
				AITitle:     item.AITitle,
				URL:         item.URL,
				Author:      item.Author,
				PublishedAt: item.PublishedAt,
				Summary:     item.Summary,
				IsRead:      item.IsRead,
				FetchedAt:   item.FetchedAt,
			})
		}
		sample := ""
		if len(articles) > 0 {
			if full, err := s.store.GetArticle(articles[0].ID); err == nil {
				sample = strings.TrimSpace(full.ContentText)
				if sample == "" {
					sample = strings.TrimSpace(full.Summary)
				}
			}
		}
		return TestSiteResult{
			DetectedKind:  string(store.SiteKindCollection),
			Articles:      articles,
			SampleContent: truncateRunes(sample, 1200),
		}
	}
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
			if page, err := s.fetchPage(ctx, articles[0].URL, draft.RenderMode, draft.UserAgent); err == nil {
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
		s.annotateArticleAIState(&article)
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
	if site.Kind == store.SiteKindWikipediaRandom {
		fullText, thumb, wikiErr := FetchWikipediaFullText(ctx, s.fetcher, site.URL, article.Title)
		if wikiErr == nil && strings.TrimSpace(fullText) != "" {
			article.ContentText = fullText
			if thumb != "" {
				article.ImageURL = thumb
			}
			_ = s.store.UpdateArticleContent(article.ID, article.ContentText, article.ImageURL)
			s.annotateArticleAIState(&article)
			return article, nil
		}
		if article.Summary != "" {
			article.ContentText = article.Summary
			s.annotateArticleAIState(&article)
			return article, nil
		}
		return article, wikiErr
	}
	res, err := s.fetchPage(ctx, article.URL, site.RenderMode, site.UserAgent)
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
	s.annotateArticleAIState(&article)
	return article, nil
}

// FetchNextRandomArticle fetches one fresh random Wikipedia article with full plain text,
// persists it into SQLite for the site, and returns it ready for the reader (including AI pending state).
func (s *Service) FetchNextRandomArticle(ctx context.Context, siteID int64) (store.Article, error) {
	site, err := s.store.GetSite(siteID)
	if err != nil {
		return store.Article{}, err
	}
	if site.Kind != store.SiteKindWikipediaRandom {
		return store.Article{}, errors.New("site is not a wikipedia_random source")
	}

	arts, err := FetchWikipediaRandomArticles(ctx, s.fetcher, site, 1, true)
	if err != nil {
		return store.Article{}, err
	}
	if len(arts) == 0 {
		return store.Article{}, errors.New("no random wikipedia article returned")
	}

	keep := site.MaxArticles
	if keep < 10 {
		keep = 20
	}
	if err := s.store.UpsertArticles(site.ID, arts[:1], keep); err != nil {
		return store.Article{}, err
	}
	_ = s.store.UpdateSiteFetchStatus(site.ID, time.Now().UTC().Format(time.RFC3339), "")

	latest, err := s.store.ListArticles(site.ID, 1, 0)
	if err != nil || len(latest) == 0 {
		return store.Article{}, errors.New("failed to load saved wikipedia article")
	}
	full, err := s.store.GetArticle(latest[0].ID)
	if err != nil {
		return store.Article{}, err
	}
	if strings.TrimSpace(site.TitleAIPrompt) != "" {
		go s.processSiteAITitles(site.ID, site.TitleAIPrompt)
	}
	s.annotateArticleAIState(&full)
	return full, nil
}

// EnsureArticleContentWithCollection ensures the article body is fetched and annotates
// AI state using the Collection's prompts when set, falling back to the source site's prompts.
func (s *Service) EnsureArticleContentWithCollection(ctx context.Context, articleID int64, collectionID int64) (store.Article, error) {
	article, err := s.EnsureArticleContent(ctx, articleID)
	if err != nil {
		return store.Article{}, err
	}
	if collectionID > 0 {
		s.annotateArticleAIStateWithCollection(&article, collectionID)
	}
	return article, nil
}

// resolveEffectivePrompts applies Collection AI prompts first when non-empty,
// falling back to the article's original site prompts.
func (s *Service) resolveEffectivePrompts(articleSite store.Site, collectionID int64) (titlePrompt string, contentPrompt string) {
	titlePrompt = strings.TrimSpace(articleSite.TitleAIPrompt)
	contentPrompt = strings.TrimSpace(articleSite.ContentAIPrompt)
	if collectionID <= 0 {
		return titlePrompt, contentPrompt
	}
	colSite, err := s.store.GetSite(collectionID)
	if err != nil || colSite.Kind != store.SiteKindCollection {
		return titlePrompt, contentPrompt
	}
	if p := strings.TrimSpace(colSite.TitleAIPrompt); p != "" {
		titlePrompt = p
	}
	if p := strings.TrimSpace(colSite.ContentAIPrompt); p != "" {
		contentPrompt = p
	}
	return titlePrompt, contentPrompt
}

// annotateArticleAIState clears stale AI fields (when a site's prompt changed) and marks
// AIContentPending=true when the site has a content AI prompt that has not been processed yet.
func (s *Service) annotateArticleAIState(article *store.Article) {
	s.annotateArticleAIStateWithCollection(article, 0)
}

func (s *Service) annotateArticleAIStateWithCollection(article *store.Article, collectionID int64) {
	site, err := s.store.GetSite(article.SiteID)
	if err != nil {
		return
	}
	titlePrompt, contentPrompt := s.resolveEffectivePrompts(site, collectionID)
	if titlePrompt != "" && strings.TrimSpace(article.AITitlePrompt) != titlePrompt {
		article.AITitle = ""
	}
	if contentPrompt == "" {
		article.AIContentPending = false
		return
	}
	if article.AIContent != "" && strings.TrimSpace(article.AIContentPrompt) == contentPrompt {
		article.AIContentPending = false
		return
	}
	// Stale or missing AI content for the current effective prompt
	article.AIContent = ""
	hasText := strings.TrimSpace(article.ContentText) != "" || strings.TrimSpace(article.Summary) != ""
	if !hasText {
		article.AIContentPending = false
		return
	}
	aiCfg, cfgErr := s.store.GetAIConfig()
	article.AIContentPending = cfgErr == nil && isAIConfigured(aiCfg)
}

// AIActionResult is returned when executing an on-demand AI action on a cached article.
type AIActionResult struct {
	Title       string `json:"title"`
	ContentText string `json:"contentText"`
	Label       string `json:"label"`
}

func toAIClientConfig(cfg store.AIConfig) ai.Config {
	return ai.Config{
		Endpoint: cfg.Endpoint,
		APIKey:   cfg.APIKey,
		Model:    cfg.Model,
	}
}

func isAIConfigured(cfg store.AIConfig) bool {
	return strings.TrimSpace(cfg.Endpoint) != "" && strings.TrimSpace(cfg.Model) != ""
}

// ProcessSiteAITitlesAsync triggers background AI title processing for a site (e.g. after saving site AI settings).
func (s *Service) ProcessSiteAITitlesAsync(siteID int64) {
	site, err := s.store.GetSite(siteID)
	if err != nil || strings.TrimSpace(site.TitleAIPrompt) == "" {
		return
	}
	go s.processSiteAITitles(siteID, site.TitleAIPrompt)
}

func (s *Service) processSiteAITitles(siteID int64, prompt string) {
	_ = s.processSiteAITitlesWithContext(context.Background(), siteID, prompt, 60)
}

// ProcessSiteAITitlesSync processes all remaining articles for siteID that lack an AI title
// for the site's configured TitleAIPrompt, blocking until completion or ctx cancellation.
func (s *Service) ProcessSiteAITitlesSync(ctx context.Context, siteID int64) error {
	site, err := s.store.GetSite(siteID)
	if err != nil {
		return err
	}
	prompt := strings.TrimSpace(site.TitleAIPrompt)
	if prompt == "" {
		return nil
	}
	limit := site.MaxArticles
	if limit < 60 {
		limit = 60
	}
	return s.processSiteAITitlesWithContext(ctx, siteID, prompt, limit)
}

func (s *Service) processSiteAITitlesWithContext(ctx context.Context, siteID int64, prompt string, limit int) error {
	prompt = strings.TrimSpace(prompt)
	if prompt == "" {
		return nil
	}
	aiCfg, err := s.store.GetAIConfig()
	if err != nil || !isAIConfigured(aiCfg) {
		return nil
	}

	// Coordinate per-site batches so concurrent background/foreground refreshes never duplicate LLM calls.
	for {
		s.mu.Lock()
		if s.aiTitleInFlight == nil {
			s.aiTitleInFlight = make(map[int64]chan struct{})
		}
		if existing, ok := s.aiTitleInFlight[siteID]; ok {
			s.mu.Unlock()
			select {
			case <-existing:
				// Previous batch finished; loop once to check if any articles still need processing.
				continue
			case <-ctx.Done():
				return ctx.Err()
			}
		}
		done := make(chan struct{})
		s.aiTitleInFlight[siteID] = done
		s.mu.Unlock()

		defer func() {
			s.mu.Lock()
			delete(s.aiTitleInFlight, siteID)
			close(done)
			s.mu.Unlock()
		}()
		break
	}

	articles, err := s.store.ListArticlesNeedingAITitle(siteID, prompt, limit)
	if err != nil || len(articles) == 0 {
		return err
	}
	clientCfg := toAIClientConfig(aiCfg)
	sysPrompt := "You process article titles for a compact smart glasses display. Follow the user's instruction strictly and return ONLY the single processed title line with no quotes, markdown, or extra commentary."
	for _, a := range articles {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		reqCtx, cancel := context.WithTimeout(ctx, 20*time.Second)
		userPrompt := fmt.Sprintf("Instruction: %s\n\nTitle:\n%s", prompt, a.Title)
		out, callErr := s.aiClient.ChatComplete(reqCtx, clientCfg, sysPrompt, userPrompt)
		cancel()
		if callErr != nil {
			// Stop batch early if the endpoint is unreachable/failing or context cancelled
			return callErr
		}
		out = strings.TrimSpace(strings.ReplaceAll(out, "\n", " "))
		if out != "" {
			_ = s.store.UpdateArticleAITitle(a.ID, out, prompt)
		}
	}
	return nil
}

func (s *Service) maybeApplySiteContentAI(ctx context.Context, site store.Site, article *store.Article) {
	prompt := strings.TrimSpace(site.ContentAIPrompt)
	if prompt == "" || strings.TrimSpace(article.ContentText) == "" {
		return
	}
	if article.AIContent != "" && strings.TrimSpace(article.AIContentPrompt) == prompt {
		return
	}
	aiCfg, err := s.store.GetAIConfig()
	if err != nil || !isAIConfigured(aiCfg) {
		return
	}
	aiCtx, cancel := context.WithTimeout(ctx, 45*time.Second)
	defer cancel()
	sysPrompt := "You process article text for a compact smart glasses display. Follow the user's instruction strictly and return clean plain text without markdown formatting."
	userPrompt := fmt.Sprintf("Instruction: %s\n\nTitle: %s\n\nContent:\n%s", prompt, article.Title, truncateRunes(article.ContentText, 8000))
	out, err := s.aiClient.ChatComplete(aiCtx, toAIClientConfig(aiCfg), sysPrompt, userPrompt)
	if err != nil {
		return
	}
	out = strings.TrimSpace(out)
	if out != "" {
		article.AIContent = out
		article.AIContentPrompt = prompt
		_ = s.store.UpdateArticleAIContent(article.ID, out, prompt)
	}
}

func languageName(code string) string {
	switch strings.ToLower(strings.TrimSpace(code)) {
	case "ko", "ko-kr":
		return "Korean"
	case "ja", "ja-jp":
		return "Japanese"
	case "zh", "zh-cn", "zh-tw":
		return "Chinese"
	default:
		return "English"
	}
}

// RunArticleAI executes an on-demand AI action (site_content, translate, summarize, custom1..3)
// against the server-cached original article text. Respects ctx cancellation immediately.
func (s *Service) RunArticleAI(ctx context.Context, articleID int64, action string, targetLang string) (AIActionResult, error) {
	return s.runArticleAIInternal(ctx, articleID, 0, action, targetLang, false, nil, nil)
}

// RunArticleAIWithCollection executes an on-demand AI action, preferring the Collection's AI prompt when provided.
func (s *Service) RunArticleAIWithCollection(ctx context.Context, articleID int64, collectionID int64, action string, targetLang string) (AIActionResult, error) {
	return s.runArticleAIInternal(ctx, articleID, collectionID, action, targetLang, false, nil, nil)
}

// RunArticleAIStream streams an on-demand AI action against the server-cached original article text.
// onMeta is called once before streaming starts; onDelta is called for each visible text chunk.
func (s *Service) RunArticleAIStream(
	ctx context.Context,
	articleID int64,
	action string,
	targetLang string,
	onMeta func(title string, label string) error,
	onDelta func(delta string) error,
) (AIActionResult, error) {
	return s.runArticleAIInternal(ctx, articleID, 0, action, targetLang, true, onMeta, onDelta)
}

// RunArticleAIStreamWithCollection streams an on-demand AI action, preferring the Collection's AI prompt when provided.
func (s *Service) RunArticleAIStreamWithCollection(
	ctx context.Context,
	articleID int64,
	collectionID int64,
	action string,
	targetLang string,
	onMeta func(title string, label string) error,
	onDelta func(delta string) error,
) (AIActionResult, error) {
	return s.runArticleAIInternal(ctx, articleID, collectionID, action, targetLang, true, onMeta, onDelta)
}

func (s *Service) runArticleAIInternal(
	ctx context.Context,
	articleID int64,
	collectionID int64,
	action string,
	targetLang string,
	stream bool,
	onMeta func(title string, label string) error,
	onDelta func(delta string) error,
) (AIActionResult, error) {
	aiCfg, err := s.store.GetAIConfig()
	if err != nil {
		return AIActionResult{}, err
	}
	if !isAIConfigured(aiCfg) {
		return AIActionResult{}, errors.New("AI endpoint and model are not configured")
	}

	article, err := s.EnsureArticleContentWithCollection(ctx, articleID, collectionID)
	if err != nil {
		return AIActionResult{}, err
	}
	sourceText := strings.TrimSpace(article.ContentText)
	if sourceText == "" {
		sourceText = strings.TrimSpace(article.Summary)
	}
	if sourceText == "" && strings.TrimSpace(article.Title) == "" {
		return AIActionResult{}, errors.New("article has no text content")
	}

	displayTitle := strings.TrimSpace(article.AITitle)
	if displayTitle == "" {
		displayTitle = article.Title
	}

	langName := languageName(targetLang)
	sysPrompt := "You are an assistant formatting articles for a compact monochrome smart glasses reader. Respond in clean plain text only (no markdown headings, no bold/italic markers, no code fences)."
	var instruction string
	var label string
	var cacheSitePrompt string

	switch strings.ToLower(strings.TrimSpace(action)) {
	case "site_content":
		site, siteErr := s.store.GetSite(article.SiteID)
		if siteErr != nil {
			return AIActionResult{}, siteErr
		}
		_, prompt := s.resolveEffectivePrompts(site, collectionID)
		if prompt == "" {
			return AIActionResult{}, errors.New("site content AI prompt is not configured")
		}
		if article.AIContent != "" && strings.TrimSpace(article.AIContentPrompt) == prompt {
			if onMeta != nil {
				if err := onMeta(displayTitle, "AI"); err != nil {
					return AIActionResult{}, err
				}
			}
			if onDelta != nil {
				if err := onDelta(article.AIContent); err != nil {
					return AIActionResult{}, err
				}
			}
			return AIActionResult{
				Title:       displayTitle,
				ContentText: article.AIContent,
				Label:       "AI",
			}, nil
		}
		label = "AI"
		instruction = prompt
		cacheSitePrompt = prompt
	case "translate":
		label = "AI"
		instruction = fmt.Sprintf("Translate the following article faithfully into %s. Preserve paragraph breaks and keep it natural and clear.", langName)
	case "summarize":
		label = "AI"
		instruction = fmt.Sprintf("Summarize the key points of the following article concisely in %s so it is easy to read on smart glasses.", langName)
	case "custom1", "custom2", "custom3":
		idx := int(action[len(action)-1] - '1')
		cp := aiCfg.CustomPrompts[idx]
		if strings.TrimSpace(cp.Prompt) == "" {
			return AIActionResult{}, fmt.Errorf("custom prompt %d is not configured", idx+1)
		}
		instruction = cp.Prompt
		label = cp.Name
		if label == "" {
			label = fmt.Sprintf("AI %d", idx+1)
		}
	default:
		return AIActionResult{}, fmt.Errorf("unsupported AI action %q", action)
	}

	if onMeta != nil {
		if err := onMeta(displayTitle, label); err != nil {
			return AIActionResult{}, err
		}
	}

	userPrompt := fmt.Sprintf("Instruction: %s\n\nTitle: %s\n\nArticle:\n%s",
		instruction, article.Title, truncateRunes(sourceText, 10000))

	var out string
	if stream {
		out, err = s.aiClient.ChatCompleteStream(ctx, toAIClientConfig(aiCfg), sysPrompt, userPrompt, onDelta)
	} else {
		out, err = s.aiClient.ChatComplete(ctx, toAIClientConfig(aiCfg), sysPrompt, userPrompt)
	}
	if err != nil {
		return AIActionResult{}, err
	}
	cleaned := strings.TrimSpace(out)
	if cacheSitePrompt != "" && cleaned != "" {
		_ = s.store.UpdateArticleAIContent(article.ID, cleaned, cacheSitePrompt)
	}
	return AIActionResult{
		Title:       displayTitle,
		ContentText: cleaned,
		Label:       label,
	}, nil
}
