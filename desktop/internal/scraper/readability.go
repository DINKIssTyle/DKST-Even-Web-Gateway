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
		matcher, selErr := cascadia.Compile(sel)
		if selErr != nil {
			return ExtractedContent{}, fmt.Errorf("invalid content CSS selector %q: %w", sel, selErr)
		}
		selected := doc.FindMatcher(matcher)
		if selected.Length() > 0 {
			selected.Find("script, style, noscript, nav, footer").Remove()
			htmlChunk, _ := selected.First().Html()
			text := normalizeArticleParagraphs(extractPlainTextFromHTML(htmlChunk))
			if text != "" {
				img := extractFirstImage(pageURL, []byte(htmlChunk))
				if img == "" {
					img = fallbackImg
				}
				return ExtractedContent{
					Title:    fallbackTitle,
					Text:     text,
					Summary:  truncateRunes(cleanInlineText(text), 220),
					ImageURL: img,
				}, nil
			}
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
		img := resolveURL(pageURL, article.Image)
		if img == "" {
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
