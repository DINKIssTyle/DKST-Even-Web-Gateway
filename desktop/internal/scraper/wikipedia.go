package scraper

import (
	"context"
	"encoding/json"
	"fmt"
	"net/url"
	"regexp"
	"sort"
	"strconv"
	"strings"

	"dkst-even-web-gateway/internal/store"
)

var wikiMultiBlankRe = regexp.MustCompile(`\n{3,}`)

func wikipediaAPIBase(siteURL string) string {
	u, err := url.Parse(strings.TrimSpace(siteURL))
	if err != nil || u.Scheme == "" || u.Host == "" {
		return "https://ko.wikipedia.org/w/api.php"
	}
	return fmt.Sprintf("%s://%s/w/api.php", u.Scheme, u.Host)
}

type wikiQueryResponse struct {
	Query struct {
		Pages map[string]struct {
			PageID    int64  `json:"pageid"`
			Title     string `json:"title"`
			FullURL   string `json:"fullurl"`
			Extract   string `json:"extract"`
			Thumbnail struct {
				Source string `json:"source"`
			} `json:"thumbnail"`
		} `json:"pages"`
	} `json:"query"`
}

func cleanWikipediaExtract(raw string) string {
	s := strings.ReplaceAll(raw, "\r\n", "\n")
	s = strings.TrimSpace(s)
	s = wikiMultiBlankRe.ReplaceAllString(s, "\n\n")
	return s
}

// FetchWikipediaRandomArticles fetches random main-namespace articles via the official MediaWiki API.
// If fullText is true, fetches full plain-text extracts (best for count=1); otherwise fetches intro summaries.
func FetchWikipediaRandomArticles(
	ctx context.Context,
	fetcher *Fetcher,
	site store.Site,
	count int,
	fullText bool,
) ([]store.Article, error) {
	if count <= 0 {
		count = 10
	}
	if count > 20 {
		count = 20
	}
	apiBase := wikipediaAPIBase(site.URL)
	params := url.Values{}
	params.Set("action", "query")
	params.Set("generator", "random")
	params.Set("grnnamespace", "0")
	params.Set("grnlimit", strconv.Itoa(count))
	params.Set("prop", "extracts|pageimages|info")
	params.Set("explaintext", "1")
	params.Set("exlimit", strconv.Itoa(count))
	if !fullText {
		params.Set("exintro", "1")
	}
	params.Set("inprop", "url")
	params.Set("pithumbsize", "600")
	params.Set("format", "json")

	res, err := fetcher.FetchStatic(ctx, apiBase+"?"+params.Encode(), "application/json")
	if err != nil {
		return nil, err
	}
	var parsed wikiQueryResponse
	if err := json.Unmarshal(res.Body, &parsed); err != nil {
		return nil, fmt.Errorf("parse wikipedia random API: %w", err)
	}
	if len(parsed.Query.Pages) == 0 {
		return nil, fmt.Errorf("wikipedia API returned no pages")
	}

	keys := make([]string, 0, len(parsed.Query.Pages))
	for k := range parsed.Query.Pages {
		keys = append(keys, k)
	}
	sort.Strings(keys)

	articles := make([]store.Article, 0, len(keys))
	for _, k := range keys {
		p := parsed.Query.Pages[k]
		title := strings.TrimSpace(p.Title)
		if title == "" {
			continue
		}
		extract := cleanWikipediaExtract(p.Extract)
		pageURL := strings.TrimSpace(p.FullURL)
		if pageURL == "" {
			u, _ := url.Parse(apiBase)
			pageURL = fmt.Sprintf("%s://%s/wiki/%s", u.Scheme, u.Host, url.PathEscape(strings.ReplaceAll(title, " ", "_")))
		}
		extKey := fmt.Sprintf("wiki:%d", p.PageID)
		if p.PageID <= 0 {
			extKey = pageURL
		}
		art := store.Article{
			SiteID:      site.ID,
			ExternalKey: extKey,
			Title:       title,
			URL:         pageURL,
			Summary:     truncateRunes(extract, 240),
			ImageURL:    strings.TrimSpace(p.Thumbnail.Source),
		}
		if fullText {
			art.ContentText = extract
		}
		articles = append(articles, art)
	}
	return articles, nil
}

// FetchWikipediaFullText fetches the full clean plain-text extract and thumbnail for a Wikipedia article URL.
func FetchWikipediaFullText(ctx context.Context, fetcher *Fetcher, siteURL string, title string) (string, string, error) {
	title = strings.TrimSpace(title)
	if title == "" {
		return "", "", fmt.Errorf("missing wikipedia article title")
	}
	apiBase := wikipediaAPIBase(siteURL)
	params := url.Values{}
	params.Set("action", "query")
	params.Set("titles", title)
	params.Set("prop", "extracts|pageimages")
	params.Set("explaintext", "1")
	params.Set("pithumbsize", "600")
	params.Set("redirects", "1")
	params.Set("format", "json")

	res, err := fetcher.FetchStatic(ctx, apiBase+"?"+params.Encode(), "application/json")
	if err != nil {
		return "", "", err
	}
	var parsed wikiQueryResponse
	if err := json.Unmarshal(res.Body, &parsed); err != nil {
		return "", "", fmt.Errorf("parse wikipedia extract API: %w", err)
	}
	for _, p := range parsed.Query.Pages {
		text := cleanWikipediaExtract(p.Extract)
		if text != "" {
			return text, strings.TrimSpace(p.Thumbnail.Source), nil
		}
	}
	return "", "", fmt.Errorf("wikipedia extract was empty for %q", title)
}
