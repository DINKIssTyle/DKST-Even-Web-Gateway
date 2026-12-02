package scraper

import (
	"bytes"
	"fmt"
	"net/url"
	"strings"

	"dkst-even-web-gateway/internal/store"

	"github.com/PuerkitoBio/goquery"
	"github.com/andybalholm/cascadia"
)

// ExtractHTMLArticleList extracts article links from a listing page using an optional CSS selector
// or semantic heuristics when no selector is provided.
func ExtractHTMLArticleList(site store.Site, baseURL string, body []byte) ([]store.Article, error) {
	doc, err := goquery.NewDocumentFromReader(bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	doc.Find("script, style, noscript, svg").Remove()

	maxArticles := site.MaxArticles
	if maxArticles <= 0 {
		maxArticles = 30
	}

	seen := make(map[string]struct{})
	out := make([]store.Article, 0, maxArticles)

	addLink := func(rawHref, rawTitle, imgURL string) {
		if len(out) >= maxArticles {
			return
		}
		href := resolveURL(baseURL, rawHref)
		if href == "" {
			return
		}
		if _, exists := seen[href]; exists {
			return
		}
		title := cleanInlineText(rawTitle)
		if len([]rune(title)) < 4 {
			return
		}
		seen[href] = struct{}{}
		out = append(out, store.Article{
			SiteID:      site.ID,
			ExternalKey: href,
			Title:       title,
			URL:         href,
			ImageURL:    imgURL,
		})
	}

	if sel := strings.TrimSpace(site.ListSelector); sel != "" {
		listMatcher, err := cascadia.Compile(sel)
		if err != nil {
			return nil, fmt.Errorf("invalid list CSS selector %q: %w", sel, err)
		}
		var titleMatcher cascadia.Selector
		if ts := strings.TrimSpace(site.TitleSelector); ts != "" {
			titleMatcher, err = cascadia.Compile(ts)
			if err != nil {
				return nil, fmt.Errorf("invalid title CSS selector %q: %w", ts, err)
			}
		}
		doc.FindMatcher(listMatcher).Each(func(_ int, s *goquery.Selection) {
			if len(out) >= maxArticles {
				return
			}
			linkSel := s
			if !s.Is("a") {
				linkSel = s.Find("a[href]").First()
			}
			href := linkSel.AttrOr("href", "")
			title := ""
			if titleMatcher != nil {
				title = s.FindMatcher(titleMatcher).First().Text()
			}
			if strings.TrimSpace(title) == "" {
				title = linkSel.Text()
			}
			if strings.TrimSpace(title) == "" {
				title = linkSel.AttrOr("title", "")
			}
			img := ""
			if imgEl := s.Find("img").First(); imgEl.Length() > 0 {
				img = extractImgAttr(imgEl, baseURL)
			}
			addLink(href, title, img)
		})
		return out, nil
	}

	// Heuristic mode: prioritize links inside semantic article/heading containers.
	baseParsed, _ := url.Parse(baseURL)
	candidates := []string{
		"article h1 a[href], article h2 a[href], article h3 a[href]",
		"main h1 a[href], main h2 a[href], main h3 a[href]",
		"article a[href]",
		"h2 a[href], h3 a[href]",
		"main ul li a[href], main ol li a[href], table tbody tr td a[href]",
		"a[href]",
	}

	for _, selector := range candidates {
		doc.Find(selector).Each(func(_ int, a *goquery.Selection) {
			if len(out) >= maxArticles {
				return
			}
			if a.ParentsFiltered("nav, footer, header, aside").Length() > 0 {
				return
			}
			href := a.AttrOr("href", "")
			resolved := resolveURL(baseURL, href)
			if resolved == "" || resolved == baseURL {
				return
			}
			// In generic fallback, skip pure navigation/short links
			title := cleanInlineText(a.Text())
			if len([]rune(title)) < 8 {
				return
			}
			if selector == "a[href]" && baseParsed != nil {
				if u, err := url.Parse(resolved); err == nil && u.Path == "/" {
					return
				}
			}
			addLink(resolved, title, "")
		})
		if len(out) >= 5 {
			break
		}
	}

	return out, nil
}
