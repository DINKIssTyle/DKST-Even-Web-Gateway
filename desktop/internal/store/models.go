package store

// SiteKind defines how a registered website should be parsed.
type SiteKind string

const (
	SiteKindAuto            SiteKind = "auto"
	SiteKindRSS             SiteKind = "rss"
	SiteKindHTMLList        SiteKind = "html_list"
	SiteKindSinglePage      SiteKind = "single_page"
	SiteKindWikipediaRandom SiteKind = "wikipedia_random"
	SiteKindCollection      SiteKind = "collection"
)

// CollectionReadFilter controls read-status filtering for a smart Collection or article query.
type CollectionReadFilter string

const (
	CollectionReadUnread CollectionReadFilter = "unread"
	CollectionReadRead   CollectionReadFilter = "read"
	CollectionReadAll    CollectionReadFilter = "all"
)

// CollectionConfig stores Smart Playlist-style rules for a Collection source.
type CollectionConfig struct {
	SiteIDs         []int64              `json:"siteIds"`
	ReadFilter      CollectionReadFilter `json:"readFilter"`
	IncludeKeywords string               `json:"includeKeywords,omitempty"`
	ExcludeKeywords string               `json:"excludeKeywords,omitempty"`
	MatchAllInclude bool                 `json:"matchAllInclude,omitempty"`
	MaxAgeHours     int                  `json:"maxAgeHours,omitempty"`
}

func DefaultCollectionConfig() *CollectionConfig {
	return &CollectionConfig{
		SiteIDs:    []int64{},
		ReadFilter: CollectionReadUnread,
	}
}

// ArticleQueryOptions defines unified filtering and search criteria across sites.
type ArticleQueryOptions struct {
	SiteIDs                 []int64
	ReadFilter              CollectionReadFilter
	IncludeKeywords         string
	ExcludeKeywords         string
	MatchAllInclude         bool
	Query                   string
	Since                   string
	Limit                   int
	Offset                  int
	EnabledSitesOnly        bool
	CollectionTitlePrompt   string
	CollectionContentPrompt string
}

// RenderMode defines whether a site is fetched with plain HTTP or headless Chrome.
type RenderMode string

const (
	RenderModeStatic  RenderMode = "static"
	RenderModeBrowser RenderMode = "browser"
)

type Site struct {
	ID                 int64      `json:"id"`
	Name               string     `json:"name"`
	URL                string     `json:"url"`
	Kind               SiteKind   `json:"kind"`
	RenderMode         RenderMode `json:"renderMode"`
	UserAgent          string     `json:"userAgent"`
	ListSelector       string     `json:"listSelector"`
	TitleSelector      string     `json:"titleSelector"`
	ContentSelector    string     `json:"contentSelector"`
	ExcludeKeywords    string     `json:"excludeKeywords"`
	TitleAIPrompt      string     `json:"titleAiPrompt"`
	ContentAIPrompt    string            `json:"contentAiPrompt"`
	CollectionConfig   *CollectionConfig `json:"collectionConfig,omitempty"`
	RefreshIntervalMin int               `json:"refreshIntervalMin"`
	MaxArticles        int        `json:"maxArticles"`
	Enabled            bool       `json:"enabled"`
	SortOrder          int        `json:"sortOrder"`
	LastFetchedAt      string     `json:"lastFetchedAt"`
	LastError          string     `json:"lastError"`
	ArticleCount       int        `json:"articleCount"`
	UnreadCount        int        `json:"unreadCount"`
	CreatedAt          string     `json:"createdAt"`
	UpdatedAt          string     `json:"updatedAt"`
}

type Article struct {
	ID              int64  `json:"id"`
	SiteID          int64  `json:"siteId"`
	SiteName        string `json:"siteName,omitempty"`
	ExternalKey     string `json:"externalKey"`
	Title           string `json:"title"`
	AITitle         string `json:"aiTitle,omitempty"`
	URL             string `json:"url"`
	Author          string `json:"author"`
	PublishedAt     string `json:"publishedAt"`
	Summary         string `json:"summary"`
	ContentText      string `json:"contentText"`
	AIContent        string `json:"aiContent,omitempty"`
	AIContentPending bool   `json:"aiContentPending,omitempty"`
	AITitlePrompt    string `json:"-"`
	AIContentPrompt  string `json:"-"`
	ImageURL         string `json:"imageUrl"`
	IsRead           bool   `json:"isRead"`
	FetchedAt        string `json:"fetchedAt"`
}

type ArticleSummary struct {
	ID           int64  `json:"id"`
	SiteID       int64  `json:"siteId"`
	SiteName     string `json:"siteName,omitempty"`
	Title        string `json:"title"`
	AITitle      string `json:"aiTitle,omitempty"`
	URL          string `json:"url"`
	Author       string `json:"author"`
	PublishedAt  string `json:"publishedAt"`
	FetchedAt    string `json:"fetchedAt,omitempty"`
	Summary      string `json:"summary"`
	HasImage     bool   `json:"hasImage"`
	HasContent   bool   `json:"hasContent"`
	HasAIContent bool   `json:"hasAiContent,omitempty"`
	IsRead       bool   `json:"isRead"`
}

type AICustomPrompt struct {
	Index  int    `json:"index"`
	Name   string `json:"name"`
	Prompt string `json:"prompt"`
}

type AIConfig struct {
	Endpoint      string            `json:"endpoint"`
	APIKey        string            `json:"apiKey"`
	Model         string            `json:"model"`
	CustomPrompts [3]AICustomPrompt `json:"customPrompts"`
}

func DefaultAIConfig() AIConfig {
	return AIConfig{
		Endpoint: "",
		APIKey:   "",
		Model:    "",
		CustomPrompts: [3]AICustomPrompt{
			{
				Index:  1,
				Name:   "Language Learning",
				Prompt: "당신은 전문 [대상 언어] 강사입니다. 아래 기사를 한국어 화자가 학습하기 가장 좋은 형태로 가공해 주세요. [출력 형식] 1. 3줄 요약 (한국어): 기사의 핵심 내용을 먼저 파악할 수 있게 요약 2. 문장별 대조 및 구문 분석: • 원문 1문장씩 끊어서 제시하고, 바로 아래에 자연스러운 한국어 번역 배치 • 문장 구조가 복잡하거나 관용 표현이 쓰인 경우, 그 아래에 ↳ 구문/뉘앙스 해설: 형태로 짧게 설명 추가 3. 핵심 어휘 및 숙어 (5~10개): 기사 문맥에서의 정확한 뜻, 발음 기호(또는 읽기), 원형, 그리고 실생활 응용 예문 1개씩 제공",
			},
			{Index: 2, Name: "", Prompt: ""},
			{Index: 3, Name: "", Prompt: ""},
		},
	}
}

type ServerConfig struct {
	Host                string `json:"host"`
	Port                int    `json:"port"`
	APIToken            string `json:"apiToken"`
	AllowPrivateNetwork bool   `json:"allowPrivateNetwork"`
	ChromePath          string `json:"chromePath"`
	AutoStartServer     bool   `json:"autoStartServer"`
	LaunchAtLogin       bool   `json:"launchAtLogin"`
	IdlePauseMinutes    int    `json:"idlePauseMinutes"`
	EnablePWA           bool   `json:"enablePwa"`
}

func DefaultServerConfig() ServerConfig {
	return ServerConfig{
		Host:                "0.0.0.0",
		Port:                4174,
		APIToken:            "",
		AllowPrivateNetwork: false,
		ChromePath:          "",
		AutoStartServer:     true,
		LaunchAtLogin:       false,
		IdlePauseMinutes:    10,
		EnablePWA:           false,
	}
}

type ProxyRoute struct {
	ID            int64  `json:"id"`
	Name          string `json:"name"`
	Slug          string `json:"slug"`
	TargetURL     string `json:"targetUrl"`
	Methods       string `json:"methods"`
	CacheTTLSec   int    `json:"cacheTtlSec"`
	MinIntervalMs int    `json:"minIntervalMs"`
	CustomHeaders string `json:"customHeaders"`
	Enabled       bool   `json:"enabled"`
	CreatedAt     string `json:"createdAt"`
	UpdatedAt     string `json:"updatedAt"`
}
