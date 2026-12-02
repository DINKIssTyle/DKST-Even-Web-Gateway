package scraper

import (
	"bytes"
	"errors"
	"net/url"
	"regexp"
	"strings"

	"dkst-even-web-gateway/internal/store"

	"github.com/PuerkitoBio/goquery"
	"github.com/mmcdole/gofeed"
)

var htmlTagRe = regexp.MustCompile(`<[^>]+>`)
var spaceRe = regexp.MustCompile(`\s+`)

func LooksLikeFeed(contentType string, body []byte) bool {
	ct := strings.ToLower(contentType)
	if strings.Contains(ct, "rss") || strings.Contains(ct, "atom") || strings.Contains(ct, "xml") {
		return true
	}
	head := strings.ToLower(string(body[:min(len(body), 512)]))
	return strings.Contains(head, "<rss") || strings.Contains(head, "<feed") || strings.Contains(head, "<rdf:rdf")
}

// DiscoverFeedURL inspects an HTML document for an alternate RSS/Atom link.
func DiscoverFeedURL(baseURL string, body []byte) string {
	doc, err := goquery.NewDocumentFromReader(bytes.NewReader(body))
	if err != nil {
		return ""
	}
	var discovered string
	doc.Find(`link[rel~="alternate"]`).EachWithBreak(func(_ int, s *goquery.Selection) bool {
		t := strings.ToLower(strings.TrimSpace(s.AttrOr("type", "")))
		if strings.Contains(t, "rss") || strings.Contains(t, "atom") {
			href := strings.TrimSpace(s.AttrOr("href", ""))
			if href != "" {
				discovered = resolveURL(baseURL, href)
				return false
			}
		}
		return true
	})
	return discovered
}

func ParseFeed(siteID int64, baseURL string, body []byte, maxArticles int) ([]store.Article, error) {
	if len(bytes.TrimSpace(body)) == 0 {
		return nil, errors.New("empty feed body")
	}
	parser := gofeed.NewParser()
	feed, err := parser.Parse(bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	if feed == nil {
		return nil, errors.New("feed parser returned nil feed")
	}
	if maxArticles <= 0 {
		maxArticles = 30
	}
	effectiveBase := strings.TrimSpace(baseURL)
	if effectiveBase == "" {
		effectiveBase = strings.TrimSpace(feed.Link)
	}
	out := make([]store.Article, 0, min(len(feed.Items), maxArticles))
	for _, item := range feed.Items {
		if len(out) >= maxArticles {
			break
		}
		if item == nil {
			continue
		}
		articleURL := resolveURL(effectiveBase, item.Link)
		if articleURL == "" {
			articleURL = strings.TrimSpace(item.Link)
		}
		title := cleanInlineText(item.Title)
		if title == "" {
			title = cleanInlineText(articleURL)
		}
		if title == "" {
			continue
		}
		key := strings.TrimSpace(item.GUID)
		if key == "" {
			key = articleURL
		}
		if key == "" {
			key = title
		}
		author := ""
		if item.Author != nil {
			author = cleanInlineText(item.Author.Name)
		} else if len(item.Authors) > 0 && item.Authors[0] != nil {
			author = cleanInlineText(item.Authors[0].Name)
		}
		published := strings.TrimSpace(item.Published)
		if published == "" {
			published = strings.TrimSpace(item.Updated)
		}

		rawContent := item.Content
		if strings.TrimSpace(rawContent) == "" {
			rawContent = item.Description
		}
		cleanContent := extractPlainTextFromHTML(rawContent)
		summary := cleanInlineText(extractPlainTextFromHTML(item.Description))
		if len([]rune(summary)) > 220 {
			summary = string([]rune(summary)[:220]) + "..."
		}

		imgBase := articleURL
		if imgBase == "" {
			imgBase = effectiveBase
		}
		imgURL := ""
		if item.Image != nil && item.Image.URL != "" {
			imgURL = resolveURL(imgBase, item.Image.URL)
		}
		if imgURL == "" {
			for _, enc := range item.Enclosures {
				if enc != nil && strings.HasPrefix(strings.ToLower(enc.Type), "image/") && enc.URL != "" {
					if resolved := resolveURL(imgBase, enc.URL); resolved != "" {
						imgURL = resolved
						break
					}
				}
			}
		}
		if imgURL == "" && rawContent != "" {
			imgURL = extractFirstImage(imgBase, []byte(rawContent))
		}

		// Keep RSS content if it looks substantial; otherwise leave empty so on-demand readability fetches full page.
		contentText := ""
		if len([]rune(cleanContent)) >= 280 || articleURL == "" {
			contentText = cleanContent
		}

		out = append(out, store.Article{
			SiteID:      siteID,
			ExternalKey: key,
			Title:       title,
			URL:         articleURL,
			Author:      author,
			PublishedAt: published,
			Summary:     summary,
			ContentText: contentText,
			ImageURL:    imgURL,
		})
	}
	return out, nil
}

func resolveURL(baseRaw, href string) string {
	href = strings.TrimSpace(href)
	if href == "" {
		return ""
	}
	lower := strings.ToLower(href)
	if strings.HasPrefix(lower, "javascript:") || strings.HasPrefix(lower, "mailto:") || strings.HasPrefix(lower, "data:") || strings.HasPrefix(lower, "tel:") || strings.HasPrefix(href, "#") {
		return ""
	}
	rel, err := url.Parse(href)
	if err != nil {
		return ""
	}
	if strings.TrimSpace(baseRaw) == "" {
		if rel.Scheme != "http" && rel.Scheme != "https" {
			return ""
		}
		rel.Fragment = ""
		return rel.String()
	}
	base, err := url.Parse(baseRaw)
	if err != nil {
		if rel.Scheme != "http" && rel.Scheme != "https" {
			return ""
		}
		rel.Fragment = ""
		return rel.String()
	}
	resolved := base.ResolveReference(rel)
	if resolved.Scheme != "http" && resolved.Scheme != "https" {
		return ""
	}
	resolved.Fragment = ""
	return resolved.String()
}

func cleanInlineText(s string) string {
	s = strings.TrimSpace(s)
	if s == "" {
		return ""
	}
	return strings.TrimSpace(spaceRe.ReplaceAllString(s, " "))
}

func extractPlainTextFromHTML(raw string) string {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return ""
	}
	doc, err := goquery.NewDocumentFromReader(strings.NewReader(raw))
	if err != nil {
		return cleanInlineText(htmlTagRe.ReplaceAllString(raw, " "))
	}
	doc.Find("script, style, noscript").Remove()
	var paragraphs []string
	doc.Find("p, li, h1, h2, h3, h4, blockquote, div").Each(func(_ int, s *goquery.Selection) {
		if s.Find("p, li, div").Length() > 0 {
			return
		}
		t := cleanInlineText(s.Text())
		if t != "" {
			paragraphs = append(paragraphs, t)
		}
	})
	if len(paragraphs) > 0 {
		return strings.Join(paragraphs, "\n\n")
	}
	return cleanInlineText(doc.Text())
}

func extractImgAttr(s *goquery.Selection, baseURL string) string {
	if s == nil || s.Length() == 0 {
		return ""
	}
	for _, attr := range []string{"src", "data-src", "data-original", "data-lazy-src", "data-url"} {
		cand := strings.TrimSpace(s.AttrOr(attr, ""))
		if cand == "" || strings.HasPrefix(strings.ToLower(cand), "data:") {
			continue
		}
		if resolved := resolveURL(baseURL, cand); resolved != "" {
			return resolved
		}
	}
	// Support srcset / data-srcset (pick first candidate URL)
	for _, attr := range []string{"srcset", "data-srcset"} {
		raw := strings.TrimSpace(s.AttrOr(attr, ""))
		if raw == "" {
			continue
		}
		firstEntry := strings.TrimSpace(strings.Split(raw, ",")[0])
		fields := strings.Fields(firstEntry)
		if len(fields) > 0 && !strings.HasPrefix(strings.ToLower(fields[0]), "data:") {
			if resolved := resolveURL(baseURL, fields[0]); resolved != "" {
				return resolved
			}
		}
	}
	return ""
}

func isLikelyNonContentImage(s *goquery.Selection, resolvedURL string) bool {
	// Skip explicitly tiny icons/trackers (width or height < 48px)
	for _, dimAttr := range []string{"width", "height"} {
		if raw := strings.TrimSpace(s.AttrOr(dimAttr, "")); raw != "" {
			raw = strings.TrimSuffix(strings.ToLower(raw), "px")
			var n int
			for _, ch := range raw {
				if ch >= '0' && ch <= '9' {
					n = n*10 + int(ch-'0')
				} else {
					n = 0
					break
				}
			}
			if n > 0 && n < 48 {
				return true
			}
		}
	}
	lowerURL := strings.ToLower(resolvedURL)
	lowerClass := strings.ToLower(s.AttrOr("class", "") + " " + s.AttrOr("alt", ""))
	for _, kw := range []string{"avatar", "profile", "emoticon", "emoji", "favicon", "badge", "spinner", "loading", "spacer", "pixel", "/icon", "logo"} {
		if strings.Contains(lowerURL, kw) || strings.Contains(lowerClass, kw) {
			return true
		}
	}
	return false
}

// isLikelySiteLogoURL detects site-wide default OpenGraph/logo images that shouldn't be treated as article photos.
func isLikelySiteLogoURL(rawURL string) bool {
	lower := strings.ToLower(strings.TrimSpace(rawURL))
	if lower == "" {
		return true
	}
	for _, kw := range []string{
		"logo", "favicon", "og-image", "og_image", "ogimage", "default-og", "default_og",
		"site-image", "site_image", "brand", "symbol", "apple-touch-icon", "share-image", "share_image",
	} {
		if strings.Contains(lower, kw) {
			return true
		}
	}
	return false
}

// extractFirstContentImage extracts the first substantive <img> inside an article body HTML fragment,
// ignoring og:image metadata and skipping tiny avatars/icons/emoticons when possible.
func extractFirstContentImage(baseURL string, htmlBytes []byte) string {
	doc, err := goquery.NewDocumentFromReader(bytes.NewReader(htmlBytes))
	if err != nil {
		return ""
	}
	var primary, fallback string
	doc.Find("img").EachWithBreak(func(_ int, s *goquery.Selection) bool {
		resolved := extractImgAttr(s, baseURL)
		if resolved == "" {
			return true
		}
		if fallback == "" {
			fallback = resolved
		}
		if !isLikelyNonContentImage(s, resolved) {
			primary = resolved
			return false
		}
		return true
	})
	if primary != "" {
		return primary
	}
	return fallback
}

func extractFirstImage(baseURL string, htmlBytes []byte) string {
	doc, err := goquery.NewDocumentFromReader(bytes.NewReader(htmlBytes))
	if err != nil {
		return ""
	}
	if og := strings.TrimSpace(doc.Find(`meta[property="og:image"]`).AttrOr("content", "")); og != "" {
		if resolved := resolveURL(baseURL, og); resolved != "" {
			return resolved
		}
	}
	if tw := strings.TrimSpace(doc.Find(`meta[name="twitter:image"]`).AttrOr("content", "")); tw != "" {
		if resolved := resolveURL(baseURL, tw); resolved != "" {
			return resolved
		}
	}
	return extractFirstContentImage(baseURL, htmlBytes)
}
