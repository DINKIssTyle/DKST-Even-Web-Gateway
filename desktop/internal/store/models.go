package store

// SiteKind defines how a registered website should be parsed.
type SiteKind string

const (
	SiteKindAuto       SiteKind = "auto"
	SiteKindRSS        SiteKind = "rss"
	SiteKindHTMLList   SiteKind = "html_list"
	SiteKindSinglePage SiteKind = "single_page"
)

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
	ListSelector       string     `json:"listSelector"`
	TitleSelector      string     `json:"titleSelector"`
	ContentSelector    string     `json:"contentSelector"`
	ExcludeKeywords    string     `json:"excludeKeywords"`
	TitleAIPrompt      string     `json:"titleAiPrompt"`
	ContentAIPrompt    string     `json:"contentAiPrompt"`
	RefreshIntervalMin int        `json:"refreshIntervalMin"`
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
	Title        string `json:"title"`
	AITitle      string `json:"aiTitle,omitempty"`
	URL          string `json:"url"`
	Author       string `json:"author"`
	PublishedAt  string `json:"publishedAt"`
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
			{Index: 1, Name: "", Prompt: ""},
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
