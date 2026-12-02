package scraper

import (
	"bytes"
	"fmt"
	"net/url"
	"strings"

	"github.com/PuerkitoBio/goquery"
	"github.com/andybalholm/cascadia"
	readability "github.com/go-shiori/go-readability"
)

type ExtractedContent struct {
	Title       string
	Author      string
	PublishedAt string
	Text        string
	Summary     string
	ImageURL    string
}

// ExtractArticleContent extracts clean readable text from an HTML page.
// If contentSelector is non-empty, it extracts that element first; otherwise uses go-readability.
func ExtractArticleContent(pageURL string, body []byte, contentSelector string) (ExtractedContent, error) {
	doc, docErr := goquery.NewDocumentFromReader(bytes.NewReader(body))
	fallbackImg := ""
	fallbackTitle := ""
	if docErr == nil {
		fallbackImg = extractFirstImage(pageURL, body)
		fallbackTitle = cleanInlineText(doc.Find("title").First().Text())
	}

	if sel := strings.TrimSpace(contentSelector); sel != "" && docErr == nil {
		parts := splitTopLevelCSSSelectors(sel)
		if len(parts) == 0 {
			parts = []string{sel}
		}
		var sections []string
		var firstImg string
		seenNodes := make(map[any]struct{})

		for _, part := range parts {
			matcher, selErr := cascadia.Compile(part)
			if selErr != nil {
				return ExtractedContent{}, fmt.Errorf("invalid content CSS selector %q: %w", part, selErr)
			}
			selected := doc.FindMatcher(matcher)
			selected.Each(func(_ int, el *goquery.Selection) {
				if len(el.Nodes) > 0 {
					node := el.Nodes[0]
					if _, dup := seenNodes[node]; dup {
						return
					}
					seenNodes[node] = struct{}{}
				}
				clone := el.Clone()
				clone.Find("script, style, noscript, nav, footer").Remove()
				htmlChunk, _ := clone.Html()
				text := normalizeArticleParagraphs(extractPlainTextFromHTML(htmlChunk))
				if text != "" {
					sections = append(sections, text)
				}
				if firstImg == "" && htmlChunk != "" {
					firstImg = extractFirstContentImage(pageURL, []byte(htmlChunk))
				}
			})
		}

		if len(sections) > 0 {
			combined := strings.Join(sections, "\n\n")
			// When explicit ContentSelector is provided, only use an actual image found inside
			// the selected content (never fall back to site-wide og:image logos).
			return ExtractedContent{
				Title:    fallbackTitle,
				Text:     combined,
				Summary:  truncateRunes(cleanInlineText(combined), 220),
				ImageURL: firstImg,
			}, nil
		}
	}

	parsedURL, _ := url.Parse(pageURL)
	article, err := readability.FromReader(bytes.NewReader(body), parsedURL)
	if err == nil && strings.TrimSpace(article.TextContent) != "" {
		text := normalizeArticleParagraphs(article.TextContent)
		title := cleanInlineText(article.Title)
		if title == "" {
			title = fallbackTitle
		}
		// Prefer an actual image inside the extracted article body over site-wide og:image logos.
		img := ""
		if strings.TrimSpace(article.Content) != "" {
			img = extractFirstContentImage(pageURL, []byte(article.Content))
		}
		if img == "" {
			if cand := resolveURL(pageURL, article.Image); cand != "" && !isLikelySiteLogoURL(cand) {
				img = cand
			}
		}
		if img == "" && fallbackImg != "" && !isLikelySiteLogoURL(fallbackImg) {
			img = fallbackImg
		}
		summary := cleanInlineText(article.Excerpt)
		if summary == "" {
			summary = truncateRunes(cleanInlineText(text), 220)
		}
		pub := ""
		if article.PublishedTime != nil {
			pub = article.PublishedTime.Format("2006-01-02 15:04")
		}
		return ExtractedContent{
			Title:       title,
			Author:      cleanInlineText(article.Byline),
			PublishedAt: pub,
			Text:        text,
			Summary:     summary,
			ImageURL:    img,
		}, nil
	}

	// Final fallback: strip chrome and take body text
	if docErr == nil {
		doc.Find("script, style, noscript, nav, header, footer, aside").Remove()
		bodyHTML, _ := doc.Find("body").Html()
		text := normalizeArticleParagraphs(extractPlainTextFromHTML(bodyHTML))
		return ExtractedContent{
			Title:    fallbackTitle,
			Text:     text,
			Summary:  truncateRunes(cleanInlineText(text), 220),
			ImageURL: fallbackImg,
		}, nil
	}

	return ExtractedContent{}, err
}

func normalizeArticleParagraphs(raw string) string {
	raw = strings.ReplaceAll(raw, "\r\n", "\n")
	raw = strings.ReplaceAll(raw, "\r", "\n")
	lines := strings.Split(raw, "\n")
	cleaned := make([]string, 0, len(lines))
	for _, line := range lines {
		line = cleanInlineText(line)
		if line != "" {
			cleaned = append(cleaned, line)
		}
	}
	return strings.Join(cleaned, "\n\n")
}

func truncateRunes(s string, max int) string {
	runes := []rune(s)
	if len(runes) <= max {
		return s
	}
	return string(runes[:max]) + "..."
}

// splitTopLevelCSSSelectors splits a selector list on top-level commas while preserving
// commas inside parentheses or attribute brackets (e.g. :is(.a, .b)).
func splitTopLevelCSSSelectors(raw string) []string {
	var out []string
	var buf strings.Builder
	parenDepth := 0
	bracketDepth := 0
	inQuote := rune(0)

	for _, r := range raw {
		if inQuote != 0 {
			buf.WriteRune(r)
			if r == inQuote {
				inQuote = 0
			}
			continue
		}
		switch r {
		case '"', '\'':
			inQuote = r
			buf.WriteRune(r)
		case '(':
			parenDepth++
			buf.WriteRune(r)
		case ')':
			if parenDepth > 0 {
				parenDepth--
			}
			buf.WriteRune(r)
		case '[':
			bracketDepth++
			buf.WriteRune(r)
		case ']':
			if bracketDepth > 0 {
				bracketDepth--
			}
			buf.WriteRune(r)
		case ',':
			if parenDepth == 0 && bracketDepth == 0 {
				if part := strings.TrimSpace(buf.String()); part != "" {
					out = append(out, part)
				}
				buf.Reset()
				continue
			}
			buf.WriteRune(r)
		default:
			buf.WriteRune(r)
		}
	}
	if part := strings.TrimSpace(buf.String()); part != "" {
		out = append(out, part)
	}
	return out
}
