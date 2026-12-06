package store

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"

	_ "modernc.org/sqlite"
)

type Store struct {
	db *sql.DB
}

func Open(dbPath string) (*Store, error) {
	if dbPath != ":memory:" {
		if err := os.MkdirAll(filepath.Dir(dbPath), 0o755); err != nil {
			return nil, fmt.Errorf("create db dir: %w", err)
		}
	}
	dsn := dbPath
	if dbPath != ":memory:" {
		dsn = dbPath + "?_pragma=journal_mode(WAL)&_pragma=foreign_keys(ON)&_pragma=busy_timeout(5000)"
	}
	db, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, fmt.Errorf("open sqlite: %w", err)
	}
	if dbPath == ":memory:" {
		db.SetMaxOpenConns(1)
	}
	if _, err := db.Exec(`PRAGMA foreign_keys = ON;`); err != nil {
		_ = db.Close()
		return nil, err
	}
	s := &Store{db: db}
	if err := s.migrate(); err != nil {
		_ = db.Close()
		return nil, err
	}
	return s, nil
}

func (s *Store) Close() error {
	if s == nil || s.db == nil {
		return nil
	}
	return s.db.Close()
}

func (s *Store) migrate() error {
	schema := `
CREATE TABLE IF NOT EXISTS sites (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	name TEXT NOT NULL,
	url TEXT NOT NULL,
	kind TEXT NOT NULL DEFAULT 'auto',
	render_mode TEXT NOT NULL DEFAULT 'static',
	list_selector TEXT NOT NULL DEFAULT '',
	title_selector TEXT NOT NULL DEFAULT '',
	content_selector TEXT NOT NULL DEFAULT '',
	refresh_interval_min INTEGER NOT NULL DEFAULT 15,
	max_articles INTEGER NOT NULL DEFAULT 30,
	enabled INTEGER NOT NULL DEFAULT 1,
	sort_order INTEGER NOT NULL DEFAULT 0,
	last_fetched_at TEXT NOT NULL DEFAULT '',
	last_error TEXT NOT NULL DEFAULT '',
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS articles (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	site_id INTEGER NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
	external_key TEXT NOT NULL,
	title TEXT NOT NULL,
	url TEXT NOT NULL,
	author TEXT NOT NULL DEFAULT '',
	published_at TEXT NOT NULL DEFAULT '',
	summary TEXT NOT NULL DEFAULT '',
	content_text TEXT NOT NULL DEFAULT '',
	image_url TEXT NOT NULL DEFAULT '',
	is_read INTEGER NOT NULL DEFAULT 0,
	fetched_at TEXT NOT NULL,
	UNIQUE(site_id, external_key)
);

CREATE INDEX IF NOT EXISTS idx_articles_site_id ON articles(site_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_articles_fetched_at ON articles(fetched_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_articles_read_fetched ON articles(is_read, fetched_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS config (
	key TEXT PRIMARY KEY,
	value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS proxy_routes (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	name TEXT NOT NULL,
	slug TEXT NOT NULL UNIQUE,
	target_url TEXT NOT NULL,
	methods TEXT NOT NULL DEFAULT 'GET',
	cache_ttl_sec INTEGER NOT NULL DEFAULT 0,
	min_interval_ms INTEGER NOT NULL DEFAULT 0,
	custom_headers TEXT NOT NULL DEFAULT '',
	enabled INTEGER NOT NULL DEFAULT 1,
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL
);
`
	if _, err := s.db.Exec(schema); err != nil {
		return err
	}
	migrations := [][3]string{
		{"sites", "exclude_keywords", "TEXT NOT NULL DEFAULT ''"},
		{"sites", "title_ai_prompt", "TEXT NOT NULL DEFAULT ''"},
		{"sites", "content_ai_prompt", "TEXT NOT NULL DEFAULT ''"},
		{"sites", "user_agent", "TEXT NOT NULL DEFAULT ''"},
		{"sites", "collection_config", "TEXT NOT NULL DEFAULT ''"},
		{"articles", "ai_title", "TEXT NOT NULL DEFAULT ''"},
		{"articles", "ai_content", "TEXT NOT NULL DEFAULT ''"},
		{"articles", "ai_title_prompt", "TEXT NOT NULL DEFAULT ''"},
		{"articles", "ai_content_prompt", "TEXT NOT NULL DEFAULT ''"},
	}
	for _, m := range migrations {
		if err := s.ensureColumn(m[0], m[1], m[2]); err != nil {
			return err
		}
	}
	return nil
}

func (s *Store) ensureColumn(table, column, colDef string) error {
	rows, err := s.db.Query(fmt.Sprintf(`PRAGMA table_info(%s)`, table))
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var cid int
		var name, ctype string
		var notnull int
		var dflt sql.NullString
		var pk int
		if err := rows.Scan(&cid, &name, &ctype, &notnull, &dflt, &pk); err != nil {
			return err
		}
		if name == column {
			return nil
		}
	}
	_, err = s.db.Exec(fmt.Sprintf(`ALTER TABLE %s ADD COLUMN %s %s`, table, column, colDef))
	return err
}

func nowISO() string {
	return time.Now().UTC().Format(time.RFC3339)
}

func normalizeSite(site *Site) {
	site.Name = strings.TrimSpace(site.Name)
	site.URL = strings.TrimSpace(site.URL)
	switch site.Kind {
	case SiteKindAuto, SiteKindRSS, SiteKindHTMLList, SiteKindSinglePage, SiteKindWikipediaRandom, SiteKindCollection:
	default:
		site.Kind = SiteKindAuto
	}
	if site.Kind == SiteKindCollection {
		site.URL = ""
		site.CollectionConfig = NormalizeCollectionConfig(site.CollectionConfig)
	} else {
		site.CollectionConfig = nil
	}
	switch site.RenderMode {
	case RenderModeStatic, RenderModeBrowser:
	default:
		site.RenderMode = RenderModeStatic
	}
	if site.RefreshIntervalMin <= 0 {
		site.RefreshIntervalMin = 15
	}
	if site.RefreshIntervalMin > 1440 {
		site.RefreshIntervalMin = 1440
	}
	if site.MaxArticles <= 0 {
		site.MaxArticles = 30
	}
	if site.MaxArticles > 100 {
		site.MaxArticles = 100
	}
	site.ListSelector = strings.TrimSpace(site.ListSelector)
	site.TitleSelector = strings.TrimSpace(site.TitleSelector)
	site.ContentSelector = strings.TrimSpace(site.ContentSelector)
	site.ExcludeKeywords = strings.TrimSpace(site.ExcludeKeywords)
	site.UserAgent = strings.TrimSpace(strings.NewReplacer("\r", "", "\n", "").Replace(site.UserAgent))
	site.TitleAIPrompt = strings.TrimSpace(site.TitleAIPrompt)
	site.ContentAIPrompt = strings.TrimSpace(site.ContentAIPrompt)
}

func validateSiteURL(raw string) error {
	if raw == "" {
		return errors.New("site url is required")
	}
	u, err := url.Parse(raw)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Hostname() == "" {
		return errors.New("site url must be a valid http:// or https:// URL")
	}
	return nil
}

func NormalizeCollectionConfig(cfg *CollectionConfig) *CollectionConfig {
	out := DefaultCollectionConfig()
	if cfg == nil {
		return out
	}
	seen := make(map[int64]struct{}, len(cfg.SiteIDs))
	ids := make([]int64, 0, len(cfg.SiteIDs))
	for _, id := range cfg.SiteIDs {
		if id <= 0 {
			continue
		}
		if _, dup := seen[id]; dup {
			continue
		}
		seen[id] = struct{}{}
		ids = append(ids, id)
	}
	out.SiteIDs = ids
	switch CollectionReadFilter(strings.ToLower(strings.TrimSpace(string(cfg.ReadFilter)))) {
	case CollectionReadUnread, CollectionReadRead, CollectionReadAll:
		out.ReadFilter = CollectionReadFilter(strings.ToLower(strings.TrimSpace(string(cfg.ReadFilter))))
	default:
		out.ReadFilter = CollectionReadUnread
	}
	out.IncludeKeywords = strings.TrimSpace(cfg.IncludeKeywords)
	out.ExcludeKeywords = strings.TrimSpace(cfg.ExcludeKeywords)
	out.MatchAllInclude = cfg.MatchAllInclude
	if cfg.MaxAgeHours > 0 {
		if cfg.MaxAgeHours > 24*365 {
			out.MaxAgeHours = 24 * 365
		} else {
			out.MaxAgeHours = cfg.MaxAgeHours
		}
	}
	return out
}

func marshalCollectionConfig(cfg *CollectionConfig) string {
	if cfg == nil {
		return ""
	}
	b, err := json.Marshal(NormalizeCollectionConfig(cfg))
	if err != nil {
		return ""
	}
	return string(b)
}

func unmarshalCollectionConfig(raw string) *CollectionConfig {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return DefaultCollectionConfig()
	}
	var cfg CollectionConfig
	if err := json.Unmarshal([]byte(raw), &cfg); err != nil {
		return DefaultCollectionConfig()
	}
	return NormalizeCollectionConfig(&cfg)
}

func (s *Store) CreateSite(site Site) (Site, error) {
	normalizeSite(&site)
	if site.Name == "" {
		return Site{}, errors.New("site name is required")
	}
	if site.Kind != SiteKindCollection {
		if err := validateSiteURL(site.URL); err != nil {
			return Site{}, err
		}
	}
	now := nowISO()
	if site.SortOrder <= 0 {
		var maxOrder sql.NullInt64
		_ = s.db.QueryRow(`SELECT MAX(sort_order) FROM sites`).Scan(&maxOrder)
		if maxOrder.Valid {
			site.SortOrder = int(maxOrder.Int64) + 1
		} else {
			site.SortOrder = 1
		}
	}
	enabled := 0
	if site.Enabled {
		enabled = 1
	}
	collectionJSON := ""
	if site.Kind == SiteKindCollection {
		collectionJSON = marshalCollectionConfig(site.CollectionConfig)
	}
	res, err := s.db.Exec(`
		INSERT INTO sites (name, url, kind, render_mode, user_agent, list_selector, title_selector, content_selector, exclude_keywords, title_ai_prompt, content_ai_prompt, collection_config, refresh_interval_min, max_articles, enabled, sort_order, last_fetched_at, last_error, created_at, updated_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', '', ?, ?)`,
		site.Name, site.URL, string(site.Kind), string(site.RenderMode), site.UserAgent,
		site.ListSelector, site.TitleSelector, site.ContentSelector, site.ExcludeKeywords,
		site.TitleAIPrompt, site.ContentAIPrompt, collectionJSON,
		site.RefreshIntervalMin, site.MaxArticles, enabled, site.SortOrder, now, now,
	)
	if err != nil {
		return Site{}, err
	}
	id, err := res.LastInsertId()
	if err != nil {
		return Site{}, err
	}
	return s.GetSite(id)
}

func (s *Store) UpdateSite(site Site) (Site, error) {
	normalizeSite(&site)
	if site.ID <= 0 {
		return Site{}, errors.New("invalid site id")
	}
	if site.Name == "" {
		return Site{}, errors.New("site name is required")
	}
	if site.Kind != SiteKindCollection {
		if err := validateSiteURL(site.URL); err != nil {
			return Site{}, err
		}
	}
	enabled := 0
	if site.Enabled {
		enabled = 1
	}
	collectionJSON := ""
	if site.Kind == SiteKindCollection {
		collectionJSON = marshalCollectionConfig(site.CollectionConfig)
	}
	_, err := s.db.Exec(`
		UPDATE sites
		SET name=?, url=?, kind=?, render_mode=?, user_agent=?, list_selector=?, title_selector=?, content_selector=?, exclude_keywords=?,
		    title_ai_prompt=?, content_ai_prompt=?, collection_config=?,
		    refresh_interval_min=?, max_articles=?, enabled=?,
		    sort_order = CASE WHEN ? > 0 THEN ? ELSE sort_order END,
		    updated_at=?
		WHERE id=?`,
		site.Name, site.URL, string(site.Kind), string(site.RenderMode), site.UserAgent,
		site.ListSelector, site.TitleSelector, site.ContentSelector, site.ExcludeKeywords,
		site.TitleAIPrompt, site.ContentAIPrompt, collectionJSON,
		site.RefreshIntervalMin, site.MaxArticles, enabled,
		site.SortOrder, site.SortOrder, nowISO(), site.ID,
	)
	if err != nil {
		return Site{}, err
	}
	if site.Kind != SiteKindCollection && site.ExcludeKeywords != "" {
		_ = s.DeleteArticlesMatchingKeywords(site.ID, site.ExcludeKeywords)
	}
	return s.GetSite(site.ID)
}

// ParseExcludeKeywords splits comma-separated keywords into normalized lowercase terms.
func ParseExcludeKeywords(raw string) []string {
	parts := strings.Split(raw, ",")
	out := make([]string, 0, len(parts))
	for _, p := range parts {
		kw := strings.ToLower(strings.TrimSpace(p))
		if kw != "" {
			out = append(out, kw)
		}
	}
	return out
}

// TitleMatchesExcludeKeywords returns true if title contains any comma-separated keyword (case-insensitive).
func TitleMatchesExcludeKeywords(title string, keywords []string) bool {
	if len(keywords) == 0 {
		return false
	}
	lower := strings.ToLower(title)
	for _, kw := range keywords {
		if strings.Contains(lower, kw) {
			return true
		}
	}
	return false
}

// DeleteArticlesMatchingKeywords removes already-cached articles whose title matches any excluded keyword.
func (s *Store) DeleteArticlesMatchingKeywords(siteID int64, rawKeywords string) error {
	keywords := ParseExcludeKeywords(rawKeywords)
	if len(keywords) == 0 {
		return nil
	}
	rows, err := s.db.Query(`SELECT id, title FROM articles WHERE site_id = ?`, siteID)
	if err != nil {
		return err
	}
	defer rows.Close()
	var toDelete []int64
	for rows.Next() {
		var id int64
		var title string
		if err := rows.Scan(&id, &title); err != nil {
			return err
		}
		if TitleMatchesExcludeKeywords(title, keywords) {
			toDelete = append(toDelete, id)
		}
	}
	if err := rows.Err(); err != nil {
		return err
	}
	for _, id := range toDelete {
		if _, err := s.db.Exec(`DELETE FROM articles WHERE id = ?`, id); err != nil {
			return err
		}
	}
	return nil
}

func (s *Store) MoveSite(id int64, direction string) ([]Site, error) {
	dir := strings.ToLower(strings.TrimSpace(direction))
	if dir != "up" && dir != "down" {
		return nil, fmt.Errorf("invalid move direction %q (must be up or down)", direction)
	}
	sites, err := s.ListSites(false)
	if err != nil {
		return nil, err
	}
	idx := -1
	for i, site := range sites {
		if site.ID == id {
			idx = i
			break
		}
	}
	if idx < 0 {
		return nil, sql.ErrNoRows
	}
	swapIdx := idx
	if dir == "up" && idx > 0 {
		swapIdx = idx - 1
	} else if dir == "down" && idx < len(sites)-1 {
		swapIdx = idx + 1
	}
	if swapIdx != idx {
		sites[idx], sites[swapIdx] = sites[swapIdx], sites[idx]
	}

	tx, err := s.db.Begin()
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()

	now := nowISO()
	for i, site := range sites {
		if _, err := tx.Exec(`UPDATE sites SET sort_order = ?, updated_at = ? WHERE id = ?`, i+1, now, site.ID); err != nil {
			return nil, err
		}
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return s.ListSites(false)
}

// ReorderSites updates sort_order according to the given ordered site IDs.
// Any existing site IDs omitted from ids are preserved at the end in their current order.
func (s *Store) ReorderSites(ids []int64) ([]Site, error) {
	sites, err := s.ListSites(false)
	if err != nil {
		return nil, err
	}
	byID := make(map[int64]Site, len(sites))
	for _, site := range sites {
		byID[site.ID] = site
	}

	ordered := make([]int64, 0, len(sites))
	seen := make(map[int64]struct{}, len(sites))
	for _, id := range ids {
		if _, ok := byID[id]; !ok {
			continue
		}
		if _, dup := seen[id]; dup {
			continue
		}
		seen[id] = struct{}{}
		ordered = append(ordered, id)
	}
	for _, site := range sites {
		if _, ok := seen[site.ID]; !ok {
			ordered = append(ordered, site.ID)
		}
	}

	tx, err := s.db.Begin()
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()

	now := nowISO()
	for i, id := range ordered {
		if _, err := tx.Exec(`UPDATE sites SET sort_order = ?, updated_at = ? WHERE id = ?`, i+1, now, id); err != nil {
			return nil, err
		}
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return s.ListSites(false)
}

func (s *Store) DeleteSite(id int64) error {
	_, err := s.db.Exec(`DELETE FROM sites WHERE id=?`, id)
	return err
}

func (s *Store) UpdateSiteFetchStatus(id int64, fetchedAt string, lastError string) error {
	_, err := s.db.Exec(`UPDATE sites SET last_fetched_at=?, last_error=?, updated_at=? WHERE id=?`, fetchedAt, lastError, nowISO(), id)
	return err
}

func (s *Store) GetSite(id int64) (Site, error) {
	row := s.db.QueryRow(`
		SELECT s.id, s.name, s.url, s.kind, s.render_mode, s.user_agent, s.list_selector, s.title_selector, s.content_selector, s.exclude_keywords,
		       s.title_ai_prompt, s.content_ai_prompt, s.collection_config,
		       s.refresh_interval_min, s.max_articles, s.enabled, s.sort_order, s.last_fetched_at, s.last_error,
		       s.created_at, s.updated_at,
		       COUNT(a.id) AS article_count,
		       COALESCE(SUM(CASE WHEN a.is_read = 0 THEN 1 ELSE 0 END), 0) AS unread_count
		FROM sites s
		LEFT JOIN articles a ON a.site_id = s.id
		WHERE s.id = ?
		GROUP BY s.id`, id)
	site, err := scanSite(row)
	if err != nil {
		return Site{}, err
	}
	s.populateCollectionCounts(&site)
	return site, nil
}

func (s *Store) ListSites(enabledOnly bool) ([]Site, error) {
	query := `
		SELECT s.id, s.name, s.url, s.kind, s.render_mode, s.user_agent, s.list_selector, s.title_selector, s.content_selector, s.exclude_keywords,
		       s.title_ai_prompt, s.content_ai_prompt, s.collection_config,
		       s.refresh_interval_min, s.max_articles, s.enabled, s.sort_order, s.last_fetched_at, s.last_error,
		       s.created_at, s.updated_at,
		       COUNT(a.id) AS article_count,
		       COALESCE(SUM(CASE WHEN a.is_read = 0 THEN 1 ELSE 0 END), 0) AS unread_count
		FROM sites s
		LEFT JOIN articles a ON a.site_id = s.id`
	if enabledOnly {
		query += ` WHERE s.enabled = 1`
	}
	query += ` GROUP BY s.id ORDER BY s.sort_order ASC, s.id ASC`

	rows, err := s.db.Query(query)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	sites := make([]Site, 0)
	for rows.Next() {
		site, err := scanSite(rows)
		if err != nil {
			return nil, err
		}
		sites = append(sites, site)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	for i := range sites {
		s.populateCollectionCounts(&sites[i])
	}
	return sites, nil
}

type rowScanner interface {
	Scan(dest ...any) error
}

func scanSite(row rowScanner) (Site, error) {
	var site Site
	var kind, renderMode, collectionJSON string
	var enabled int
	err := row.Scan(
		&site.ID, &site.Name, &site.URL, &kind, &renderMode, &site.UserAgent,
		&site.ListSelector, &site.TitleSelector, &site.ContentSelector, &site.ExcludeKeywords,
		&site.TitleAIPrompt, &site.ContentAIPrompt, &collectionJSON,
		&site.RefreshIntervalMin, &site.MaxArticles, &enabled, &site.SortOrder,
		&site.LastFetchedAt, &site.LastError, &site.CreatedAt, &site.UpdatedAt,
		&site.ArticleCount, &site.UnreadCount,
	)
	if err != nil {
		return Site{}, err
	}
	site.Kind = SiteKind(kind)
	site.RenderMode = RenderMode(renderMode)
	site.Enabled = enabled != 0
	if site.Kind == SiteKindCollection {
		site.CollectionConfig = unmarshalCollectionConfig(collectionJSON)
	}
	return site, nil
}

func (s *Store) populateCollectionCounts(site *Site) {
	if site == nil || site.Kind != SiteKindCollection {
		return
	}
	opts := CollectionQueryOptions(*site, 0, 0)
	total, unread, err := s.countFilteredArticles(opts)
	if err != nil {
		return
	}
	site.ArticleCount = total
	site.UnreadCount = unread
}

// CollectionQueryOptions builds ArticleQueryOptions from a Collection site definition.
func CollectionQueryOptions(site Site, limit int, offset int) ArticleQueryOptions {
	cfg := NormalizeCollectionConfig(site.CollectionConfig)
	if limit <= 0 {
		limit = site.MaxArticles
	}
	if limit <= 0 || limit > 100 {
		limit = 40
	}
	since := ""
	if cfg.MaxAgeHours > 0 {
		since = time.Now().UTC().Add(-time.Duration(cfg.MaxAgeHours) * time.Hour).Format(time.RFC3339)
	}
	return ArticleQueryOptions{
		SiteIDs:                 cfg.SiteIDs,
		ReadFilter:              cfg.ReadFilter,
		IncludeKeywords:         cfg.IncludeKeywords,
		ExcludeKeywords:         cfg.ExcludeKeywords,
		MatchAllInclude:         cfg.MatchAllInclude,
		Since:                   since,
		Limit:                   limit,
		Offset:                  offset,
		CollectionTitlePrompt:   site.TitleAIPrompt,
		CollectionContentPrompt: site.ContentAIPrompt,
	}
}

func (s *Store) UpsertArticles(siteID int64, articles []Article, maxKeep int) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	now := nowISO()
	stmt, err := tx.Prepare(`
		INSERT INTO articles (site_id, external_key, title, url, author, published_at, summary, content_text, image_url, fetched_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(site_id, external_key) DO UPDATE SET
			title = excluded.title,
			url = excluded.url,
			author = CASE WHEN excluded.author != '' THEN excluded.author ELSE articles.author END,
			published_at = CASE WHEN excluded.published_at != '' THEN excluded.published_at ELSE articles.published_at END,
			summary = CASE WHEN excluded.summary != '' THEN excluded.summary ELSE articles.summary END,
			content_text = CASE WHEN excluded.content_text != '' THEN excluded.content_text ELSE articles.content_text END,
			image_url = CASE WHEN excluded.image_url != '' THEN excluded.image_url ELSE articles.image_url END,
			fetched_at = excluded.fetched_at
	`)
	if err != nil {
		return err
	}
	defer stmt.Close()

	// Insert in reverse order so the first item in the feed/page gets the highest id
	// when ordering newest-first by id DESC.
	for i := len(articles) - 1; i >= 0; i-- {
		a := articles[i]
		key := strings.TrimSpace(a.ExternalKey)
		if key == "" {
			key = strings.TrimSpace(a.URL)
		}
		if key == "" {
			key = strings.TrimSpace(a.Title)
		}
		if key == "" {
			continue
		}
		fetched := a.FetchedAt
		if fetched == "" {
			fetched = now
		}
		if _, err := stmt.Exec(siteID, key, a.Title, a.URL, a.Author, a.PublishedAt, a.Summary, a.ContentText, a.ImageURL, fetched); err != nil {
			return err
		}
	}

	if maxKeep > 0 {
		_, err = tx.Exec(`
			DELETE FROM articles
			WHERE site_id = ? AND id NOT IN (
				SELECT id FROM articles WHERE site_id = ? ORDER BY fetched_at DESC, id DESC LIMIT ?
			)`, siteID, siteID, maxKeep)
		if err != nil {
			return err
		}
	}

	return tx.Commit()
}

func (s *Store) ListArticles(siteID int64, limit int, offset int) ([]ArticleSummary, error) {
	if limit <= 0 || limit > 100 {
		limit = 40
	}
	if offset < 0 {
		offset = 0
	}
	rows, err := s.db.Query(`
		SELECT a.id, a.site_id, s.name, a.title,
		       CASE WHEN a.ai_title != '' AND (s.title_ai_prompt = '' OR a.ai_title_prompt = s.title_ai_prompt) THEN a.ai_title ELSE '' END,
		       a.url, a.author, a.published_at, a.fetched_at, a.summary,
		       CASE WHEN a.image_url != '' THEN 1 ELSE 0 END,
		       CASE WHEN a.content_text != '' THEN 1 ELSE 0 END,
		       CASE WHEN a.ai_content != '' AND (s.content_ai_prompt = '' OR a.ai_content_prompt = s.content_ai_prompt) THEN 1 ELSE 0 END,
		       a.is_read
		FROM articles a
		JOIN sites s ON s.id = a.site_id
		WHERE a.site_id = ?
		ORDER BY a.fetched_at DESC, a.id DESC
		LIMIT ? OFFSET ?`, siteID, limit, offset)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	items := make([]ArticleSummary, 0)
	for rows.Next() {
		var item ArticleSummary
		var hasImage, hasContent, hasAIContent, isRead int
		if err := rows.Scan(&item.ID, &item.SiteID, &item.SiteName, &item.Title, &item.AITitle, &item.URL, &item.Author, &item.PublishedAt, &item.FetchedAt, &item.Summary, &hasImage, &hasContent, &hasAIContent, &isRead); err != nil {
			return nil, err
		}
		item.HasImage = hasImage != 0
		item.HasContent = hasContent != 0
		item.HasAIContent = hasAIContent != 0
		item.IsRead = isRead != 0
		items = append(items, item)
	}
	return items, rows.Err()
}

func buildArticleFilterWhere(opts ArticleQueryOptions) (string, []any) {
	conds := []string{`s.kind != 'collection'`}
	args := make([]any, 0, 8)

	if opts.EnabledSitesOnly {
		conds = append(conds, `s.enabled = 1`)
	}
	if len(opts.SiteIDs) > 0 {
		placeholders := make([]string, 0, len(opts.SiteIDs))
		for _, id := range opts.SiteIDs {
			placeholders = append(placeholders, "?")
			args = append(args, id)
		}
		conds = append(conds, fmt.Sprintf(`a.site_id IN (%s)`, strings.Join(placeholders, ",")))
	}
	switch opts.ReadFilter {
	case CollectionReadUnread:
		conds = append(conds, `a.is_read = 0`)
	case CollectionReadRead:
		conds = append(conds, `a.is_read = 1`)
	}
	if since := strings.TrimSpace(opts.Since); since != "" {
		conds = append(conds, `a.fetched_at >= ?`)
		args = append(args, since)
	}

	articleMatchClause := `(LOWER(a.title) LIKE ? OR LOWER(a.ai_title) LIKE ? OR LOWER(a.summary) LIKE ? OR LOWER(a.content_text) LIKE ? OR LOWER(a.ai_content) LIKE ?)`
	addKeywordArgs := func(kw string) {
		pat := "%" + strings.ToLower(kw) + "%"
		args = append(args, pat, pat, pat, pat, pat)
	}

	if includeKWs := ParseExcludeKeywords(opts.IncludeKeywords); len(includeKWs) > 0 {
		parts := make([]string, 0, len(includeKWs))
		for _, kw := range includeKWs {
			parts = append(parts, articleMatchClause)
			addKeywordArgs(kw)
		}
		joiner := " OR "
		if opts.MatchAllInclude {
			joiner = " AND "
		}
		conds = append(conds, "("+strings.Join(parts, joiner)+")")
	}

	if excludeKWs := ParseExcludeKeywords(opts.ExcludeKeywords); len(excludeKWs) > 0 {
		for _, kw := range excludeKWs {
			conds = append(conds, "NOT "+articleMatchClause)
			addKeywordArgs(kw)
		}
	}

	if q := strings.TrimSpace(opts.Query); q != "" {
		for _, tok := range strings.Fields(q) {
			conds = append(conds, articleMatchClause)
			addKeywordArgs(tok)
		}
	}

	return "WHERE " + strings.Join(conds, " AND "), args
}

func (s *Store) countFilteredArticles(opts ArticleQueryOptions) (int, int, error) {
	// If a Collection has zero selected sites, return 0 matches instead of matching all sites.
	if opts.SiteIDs != nil && len(opts.SiteIDs) == 0 && opts.Query == "" && !opts.EnabledSitesOnly {
		return 0, 0, nil
	}
	whereSQL, args := buildArticleFilterWhere(opts)
	var total, unread int
	err := s.db.QueryRow(`
		SELECT COUNT(a.id),
		       COALESCE(SUM(CASE WHEN a.is_read = 0 THEN 1 ELSE 0 END), 0)
		FROM articles a
		JOIN sites s ON s.id = a.site_id
		`+whereSQL, args...).Scan(&total, &unread)
	return total, unread, err
}

// ListFilteredArticles queries articles across sites using Smart Playlist / search criteria,
// ordered newest-first by collection time (fetched_at DESC, id DESC).
func (s *Store) ListFilteredArticles(opts ArticleQueryOptions) ([]ArticleSummary, int, error) {
	// For a Collection with explicitly empty SiteIDs (not nil), return empty list.
	if opts.SiteIDs != nil && len(opts.SiteIDs) == 0 && opts.Query == "" && !opts.EnabledSitesOnly {
		return []ArticleSummary{}, 0, nil
	}
	limit := opts.Limit
	if limit <= 0 || limit > 100 {
		limit = 40
	}
	offset := opts.Offset
	if offset < 0 {
		offset = 0
	}

	total, _, err := s.countFilteredArticles(opts)
	if err != nil {
		return nil, 0, err
	}

	whereSQL, whereArgs := buildArticleFilterWhere(opts)
	colTitlePrompt := strings.TrimSpace(opts.CollectionTitlePrompt)
	colContentPrompt := strings.TrimSpace(opts.CollectionContentPrompt)

	queryArgs := make([]any, 0, len(whereArgs)+6)
	queryArgs = append(queryArgs, colTitlePrompt, colTitlePrompt, colContentPrompt, colContentPrompt)
	queryArgs = append(queryArgs, whereArgs...)
	queryArgs = append(queryArgs, limit, offset)

	rows, err := s.db.Query(`
		SELECT a.id, a.site_id, s.name, a.title,
		       CASE
		         WHEN a.ai_title != '' AND (
		           CASE WHEN ? != '' THEN a.ai_title_prompt = ?
		                ELSE (s.title_ai_prompt = '' OR a.ai_title_prompt = s.title_ai_prompt)
		           END
		         ) THEN a.ai_title
		         ELSE ''
		       END,
		       a.url, a.author, a.published_at, a.fetched_at, a.summary,
		       CASE WHEN a.image_url != '' THEN 1 ELSE 0 END,
		       CASE WHEN a.content_text != '' THEN 1 ELSE 0 END,
		       CASE
		         WHEN a.ai_content != '' AND (
		           CASE WHEN ? != '' THEN a.ai_content_prompt = ?
		                ELSE (s.content_ai_prompt = '' OR a.ai_content_prompt = s.content_ai_prompt)
		           END
		         ) THEN 1
		         ELSE 0
		       END,
		       a.is_read
		FROM articles a
		JOIN sites s ON s.id = a.site_id
		`+whereSQL+`
		ORDER BY a.fetched_at DESC, a.id DESC
		LIMIT ? OFFSET ?`, queryArgs...)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()

	items := make([]ArticleSummary, 0)
	for rows.Next() {
		var item ArticleSummary
		var hasImage, hasContent, hasAIContent, isRead int
		if err := rows.Scan(&item.ID, &item.SiteID, &item.SiteName, &item.Title, &item.AITitle, &item.URL, &item.Author, &item.PublishedAt, &item.FetchedAt, &item.Summary, &hasImage, &hasContent, &hasAIContent, &isRead); err != nil {
			return nil, 0, err
		}
		item.HasImage = hasImage != 0
		item.HasContent = hasContent != 0
		item.HasAIContent = hasAIContent != 0
		item.IsRead = isRead != 0
		items = append(items, item)
	}
	return items, total, rows.Err()
}

func (s *Store) GetArticle(id int64) (Article, error) {
	var a Article
	var isRead int
	err := s.db.QueryRow(`
		SELECT a.id, a.site_id, s.name, a.external_key, a.title, a.ai_title, a.url, a.author, a.published_at, a.summary,
		       a.content_text, a.ai_content, a.ai_title_prompt, a.ai_content_prompt, a.image_url, a.is_read, a.fetched_at
		FROM articles a
		JOIN sites s ON s.id = a.site_id
		WHERE a.id = ?`, id).Scan(
		&a.ID, &a.SiteID, &a.SiteName, &a.ExternalKey, &a.Title, &a.AITitle, &a.URL, &a.Author,
		&a.PublishedAt, &a.Summary, &a.ContentText, &a.AIContent, &a.AITitlePrompt, &a.AIContentPrompt,
		&a.ImageURL, &isRead, &a.FetchedAt,
	)
	if err != nil {
		return Article{}, err
	}
	a.IsRead = isRead != 0
	return a, nil
}

func (s *Store) UpdateArticleAITitle(id int64, aiTitle string, prompt string) error {
	_, err := s.db.Exec(`
		UPDATE articles
		SET ai_title = ?, ai_title_prompt = ?
		WHERE id = ?`, strings.TrimSpace(aiTitle), strings.TrimSpace(prompt), id)
	return err
}

func (s *Store) UpdateArticleAIContent(id int64, aiContent string, prompt string) error {
	_, err := s.db.Exec(`
		UPDATE articles
		SET ai_content = ?, ai_content_prompt = ?
		WHERE id = ?`, strings.TrimSpace(aiContent), strings.TrimSpace(prompt), id)
	return err
}

func (s *Store) ListArticlesNeedingAITitle(siteID int64, prompt string, limit int) ([]Article, error) {
	prompt = strings.TrimSpace(prompt)
	if prompt == "" {
		return nil, nil
	}
	if limit <= 0 || limit > 100 {
		limit = 30
	}
	rows, err := s.db.Query(`
		SELECT id, site_id, title
		FROM articles
		WHERE site_id = ? AND title != '' AND (ai_title = '' OR ai_title_prompt != ?)
		ORDER BY fetched_at DESC, id DESC
		LIMIT ?`, siteID, prompt, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]Article, 0)
	for rows.Next() {
		var a Article
		if err := rows.Scan(&a.ID, &a.SiteID, &a.Title); err != nil {
			return nil, err
		}
		out = append(out, a)
	}
	return out, rows.Err()
}

func (s *Store) UpdateArticleContent(id int64, contentText string, imageURL string) error {
	_, err := s.db.Exec(`
		UPDATE articles
		SET content_text = ?,
		    image_url = CASE WHEN ? != '' THEN ? ELSE image_url END
		WHERE id = ?`, contentText, imageURL, imageURL, id)
	return err
}

// IsRepeatedSiteImage returns true if the same image URL appears on 3 or more articles
// within the same site (strongly indicating a shared site-wide logo/default og:image).
func (s *Store) IsRepeatedSiteImage(siteID int64, imageURL string) bool {
	imageURL = strings.TrimSpace(imageURL)
	if imageURL == "" {
		return false
	}
	var count int
	if err := s.db.QueryRow(`SELECT COUNT(*) FROM articles WHERE site_id = ? AND image_url = ?`, siteID, imageURL).Scan(&count); err != nil {
		return false
	}
	return count >= 3
}

// ClearRepeatedSiteImages clears image_url for any URL shared by 3 or more articles in a site.
func (s *Store) ClearRepeatedSiteImages(siteID int64) error {
	_, err := s.db.Exec(`
		UPDATE articles
		SET image_url = ''
		WHERE site_id = ? AND image_url != '' AND image_url IN (
			SELECT image_url FROM articles
			WHERE site_id = ? AND image_url != ''
			GROUP BY image_url
			HAVING COUNT(*) >= 3
		)`, siteID, siteID)
	return err
}

func (s *Store) MarkArticleRead(id int64, read bool) error {
	v := 0
	if read {
		v = 1
	}
	_, err := s.db.Exec(`UPDATE articles SET is_read = ? WHERE id = ?`, v, id)
	return err
}

func (s *Store) GetServerConfig() (ServerConfig, error) {
	cfg := DefaultServerConfig()
	var raw string
	err := s.db.QueryRow(`SELECT value FROM config WHERE key = 'server_config'`).Scan(&raw)
	if errors.Is(err, sql.ErrNoRows) {
		return cfg, nil
	}
	if err != nil {
		return cfg, err
	}
	if err := json.Unmarshal([]byte(raw), &cfg); err != nil {
		return DefaultServerConfig(), nil
	}
	if cfg.Host == "" {
		cfg.Host = "0.0.0.0"
	}
	if cfg.Port <= 0 || cfg.Port > 65535 {
		cfg.Port = 4174
	}
	if cfg.IdlePauseMinutes < 0 {
		cfg.IdlePauseMinutes = 0
	}
	return cfg, nil
}

func (s *Store) SaveServerConfig(cfg ServerConfig) (ServerConfig, error) {
	if cfg.Host == "" {
		cfg.Host = "0.0.0.0"
	}
	if cfg.Port <= 0 || cfg.Port > 65535 {
		cfg.Port = 4174
	}
	if cfg.IdlePauseMinutes < 0 {
		cfg.IdlePauseMinutes = 0
	}
	raw, err := json.Marshal(cfg)
	if err != nil {
		return cfg, err
	}
	_, err = s.db.Exec(`
		INSERT INTO config (key, value) VALUES ('server_config', ?)
		ON CONFLICT(key) DO UPDATE SET value = excluded.value`, string(raw))
	return cfg, err
}

func normalizeAIConfig(cfg *AIConfig) {
	cfg.Endpoint = strings.TrimSpace(cfg.Endpoint)
	cfg.APIKey = strings.TrimSpace(cfg.APIKey)
	cfg.Model = strings.TrimSpace(cfg.Model)
	for i := range cfg.CustomPrompts {
		cfg.CustomPrompts[i].Index = i + 1
		cfg.CustomPrompts[i].Name = strings.TrimSpace(cfg.CustomPrompts[i].Name)
		cfg.CustomPrompts[i].Prompt = strings.TrimSpace(cfg.CustomPrompts[i].Prompt)
	}
}

func (s *Store) GetAIConfig() (AIConfig, error) {
	cfg := DefaultAIConfig()
	var raw string
	err := s.db.QueryRow(`SELECT value FROM config WHERE key = 'ai_config'`).Scan(&raw)
	if errors.Is(err, sql.ErrNoRows) {
		return cfg, nil
	}
	if err != nil {
		return cfg, err
	}
	if err := json.Unmarshal([]byte(raw), &cfg); err != nil {
		return DefaultAIConfig(), nil
	}
	normalizeAIConfig(&cfg)
	return cfg, nil
}

func (s *Store) SaveAIConfig(cfg AIConfig) (AIConfig, error) {
	normalizeAIConfig(&cfg)
	raw, err := json.Marshal(cfg)
	if err != nil {
		return cfg, err
	}
	_, err = s.db.Exec(`
		INSERT INTO config (key, value) VALUES ('ai_config', ?)
		ON CONFLICT(key) DO UPDATE SET value = excluded.value`, string(raw))
	return cfg, err
}

func (s *Store) UpdateSiteAIPrompts(id int64, titlePrompt string, contentPrompt string) (Site, error) {
	if id <= 0 {
		return Site{}, errors.New("invalid site id")
	}
	_, err := s.db.Exec(`
		UPDATE sites
		SET title_ai_prompt = ?, content_ai_prompt = ?, updated_at = ?
		WHERE id = ?`,
		strings.TrimSpace(titlePrompt), strings.TrimSpace(contentPrompt), nowISO(), id,
	)
	if err != nil {
		return Site{}, err
	}
	return s.GetSite(id)
}

func normalizeProxySlug(raw string) string {
	raw = strings.ToLower(strings.TrimSpace(raw))
	raw = strings.Trim(raw, "/")
	var b strings.Builder
	for _, r := range raw {
		if (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') || r == '-' || r == '_' {
			b.WriteRune(r)
		} else if r == ' ' {
			b.WriteByte('-')
		}
	}
	return strings.Trim(b.String(), "-_")
}

func normalizeProxyRoute(r *ProxyRoute) error {
	r.Name = strings.TrimSpace(r.Name)
	r.Slug = normalizeProxySlug(r.Slug)
	if r.Slug == "" && r.Name != "" {
		r.Slug = normalizeProxySlug(r.Name)
	}
	r.TargetURL = strings.TrimSpace(r.TargetURL)
	r.CustomHeaders = strings.TrimSpace(r.CustomHeaders)
	if r.Name == "" {
		return errors.New("proxy name is required")
	}
	if r.Slug == "" {
		return errors.New("short path (slug) is required (a-z, 0-9, -, _)")
	}
	if err := validateSiteURL(r.TargetURL); err != nil {
		return fmt.Errorf("invalid target URL: %w", err)
	}
	m := strings.ToUpper(strings.TrimSpace(r.Methods))
	switch m {
	case "GET", "GET,POST", "ALL":
		r.Methods = m
	default:
		r.Methods = "GET"
	}
	if r.CacheTTLSec < 0 {
		r.CacheTTLSec = 0
	}
	if r.CacheTTLSec > 3600 {
		r.CacheTTLSec = 3600
	}
	if r.MinIntervalMs < 0 {
		r.MinIntervalMs = 0
	}
	if r.MinIntervalMs > 60000 {
		r.MinIntervalMs = 60000
	}
	return nil
}

func scanProxyRoute(row rowScanner) (ProxyRoute, error) {
	var r ProxyRoute
	var enabled int
	err := row.Scan(
		&r.ID, &r.Name, &r.Slug, &r.TargetURL, &r.Methods,
		&r.CacheTTLSec, &r.MinIntervalMs, &r.CustomHeaders,
		&enabled, &r.CreatedAt, &r.UpdatedAt,
	)
	if err != nil {
		return ProxyRoute{}, err
	}
	r.Enabled = enabled != 0
	return r, nil
}

func (s *Store) ListProxyRoutes() ([]ProxyRoute, error) {
	rows, err := s.db.Query(`
		SELECT id, name, slug, target_url, methods, cache_ttl_sec, min_interval_ms, custom_headers, enabled, created_at, updated_at
		FROM proxy_routes
		ORDER BY id ASC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]ProxyRoute, 0)
	for rows.Next() {
		r, err := scanProxyRoute(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

func (s *Store) GetProxyRoute(id int64) (ProxyRoute, error) {
	row := s.db.QueryRow(`
		SELECT id, name, slug, target_url, methods, cache_ttl_sec, min_interval_ms, custom_headers, enabled, created_at, updated_at
		FROM proxy_routes
		WHERE id = ?`, id)
	return scanProxyRoute(row)
}

func (s *Store) GetProxyRouteBySlug(slug string) (ProxyRoute, error) {
	slug = normalizeProxySlug(slug)
	row := s.db.QueryRow(`
		SELECT id, name, slug, target_url, methods, cache_ttl_sec, min_interval_ms, custom_headers, enabled, created_at, updated_at
		FROM proxy_routes
		WHERE slug = ?`, slug)
	return scanProxyRoute(row)
}

func (s *Store) CreateProxyRoute(route ProxyRoute) (ProxyRoute, error) {
	if err := normalizeProxyRoute(&route); err != nil {
		return ProxyRoute{}, err
	}
	now := nowISO()
	enabled := 0
	if route.Enabled {
		enabled = 1
	}
	res, err := s.db.Exec(`
		INSERT INTO proxy_routes (name, slug, target_url, methods, cache_ttl_sec, min_interval_ms, custom_headers, enabled, created_at, updated_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		route.Name, route.Slug, route.TargetURL, route.Methods,
		route.CacheTTLSec, route.MinIntervalMs, route.CustomHeaders,
		enabled, now, now,
	)
	if err != nil {
		return ProxyRoute{}, err
	}
	id, err := res.LastInsertId()
	if err != nil {
		return ProxyRoute{}, err
	}
	return s.GetProxyRoute(id)
}

func (s *Store) UpdateProxyRoute(route ProxyRoute) (ProxyRoute, error) {
	if route.ID <= 0 {
		return ProxyRoute{}, errors.New("invalid proxy route id")
	}
	if err := normalizeProxyRoute(&route); err != nil {
		return ProxyRoute{}, err
	}
	enabled := 0
	if route.Enabled {
		enabled = 1
	}
	_, err := s.db.Exec(`
		UPDATE proxy_routes
		SET name = ?, slug = ?, target_url = ?, methods = ?,
		    cache_ttl_sec = ?, min_interval_ms = ?, custom_headers = ?,
		    enabled = ?, updated_at = ?
		WHERE id = ?`,
		route.Name, route.Slug, route.TargetURL, route.Methods,
		route.CacheTTLSec, route.MinIntervalMs, route.CustomHeaders,
		enabled, nowISO(), route.ID,
	)
	if err != nil {
		return ProxyRoute{}, err
	}
	return s.GetProxyRoute(route.ID)
}

func (s *Store) DeleteProxyRoute(id int64) error {
	_, err := s.db.Exec(`DELETE FROM proxy_routes WHERE id = ?`, id)
	return err
}
