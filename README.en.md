# DKST-Even-Web-Gateway

[한국어](README.md) | **English** | [简体中文](README.zh.md) | [日本語](README.ja.md)

<div align="center"><img src="docs/gateway-overview.webp" alt="Demo image" width="1200"><br><br></div>

<div align="center"><img src="docs/demo.webp" alt="Demo image" width="1200"><br><br></div>

<div align="center"><img src="docs/Main.png" alt="Demo image" width="1200"><br></div>

Run a local gateway server on your desktop and register your favorite web sources (RSS/Atom feeds, news/blog/forum lists, single web pages, **Wikipedia Random**), smart **Collections**, and **CORS Proxy routes**. Both the **Even Realities glasses plugin (EHPK)** and the built-in **PWA web app** connect to the gateway so you can browse and read cleanly. By connecting any OpenAI-compatible AI endpoint, you can automatically summarize or translate per site, or stream on-demand translations, summaries, and custom prompts for the full article you are reading.

## Architecture

- [`desktop/`](desktop/): Native Go + Wails v2 desktop gateway app (SQLite storage, Hybrid RSS/HTML/CSS/Headless/MediaWiki API scraper, built-in CORS Proxy engine, server-side image optimizer, OpenAI-compatible AI client, REST API server, embedded PWA web app, management GUI, and system tray)
- [`even-plugin/`](even-plugin/): Even Realities G1/G2 glasses plugin (Vite + TypeScript + `@evenrealities/even_hub_sdk` 0.0.16 + `@evenrealities/pretext`, `dkst-even-web-gateway.ehpk`)

## Key Features

### Desktop Gateway App (`desktop/`)

[Download Desktop Gateway App](https://github.com/DINKIssTyle/DKST-Even-Web-Gateway/releases)

- **Unified Sources Sidebar**: Organizes regular sites, Collections, and CORS Proxy routes into groups (`SITE`, `CORS PROXY`, showing only non-empty groups), with a single **`+`** menu to add **Site / Wikipedia Random / Collection / CORS Proxy** and per-group `Refresh All` controls
- **Flexible Web Collection**: Supports Auto (RSS → HTML list → single page), RSS/Atom feeds, HTML lists, single web pages, and **Wikipedia Random**, with selectable Static HTTP (fast) or Headless Chrome (JS/SPA) rendering
- **Wikipedia Random**:
  - Add via **`+` → `Wikipedia Random`** with a dedicated panel where you only pick a name and language (`ko`, `en`, `ja`, `zh`, `de`, `fr`, `es`)
  - Uses the official MediaWiki Action API (`explaintext=1`, 600px thumbnails) over fast Static HTTP for clean, infobox-free plain text and thumbnails while complying with Wikimedia's User-Agent policy
  - Shares the existing **`AI`** tab so you can read e.g. English or Japanese Wikipedia automatically translated into your preferred language
- **Smart Feeds (`Collection`)**:
  - Add via **`+` → `Collection`** to combine articles from multiple sites into a single timeline sorted newest-first by collection time (Smart Playlist style)
  - Configure editable **Collection Name**, **Included Sites** checkboxes (`Select All` / `Clear`), **Read Status** (`Unread only` / `Read only` / `All`), **Time Window**, **Include Keywords (OR/AND)**, **Exclude Keywords**, and live **`Preview Matches`**
  - Shares the **`AI`** tab identically: a Collection's AI prompt takes priority when set, falling back to the original site's AI prompt when left blank
- **Custom Parsing & Filtering**: CSS selectors for list items, titles, and bodies (comma-separated multi-selectors supported), automatic Readability extraction fallback, comma-separated title exclude keywords, drag-and-drop or up/down reordering, and pre-save parse test preview
- **Image Optimization**: Extracts main article images while filtering out shared site logos; server-side resize proxy (`288×144` default for glasses, up to `1200×1200` for PWA)
- **Host OS Native TTS (`internal/ostts`)**: Supports macOS (`AVSpeechSynthesizer` voice discovery + `/usr/bin/say` + `afconvert`, including 3rd-party Speech Synthesis Providers and Premium voices) and Windows (WinRT OneCore / `System.Speech` / COM `SAPI.SpVoice` with optional `ffmpeg` compression), with automatic leading/trailing silence trimming and 4-tier audio quality (AAC 24k/48k/64k M4A or lossless WAV)
- **Remote Access & System Integration**: Local LAN (Wi-Fi) and Cloudflare Quick Tunnel (HTTPS), optional API Bearer token auth, opt-in PWA toggle in `Server Settings`, system tray resident mode, and Launch at Login
- **Idle Power-Saving Auto-Refresh**: Starts in `RUNNING (IDLE)` when no client is connected, switches to `RUNNING` on client activity to refresh due sites in the background, and automatically returns to idle after inactivity (default 10 minutes; `0` keeps always active)
- **OpenAI-Compatible AI Integration**:
  - Top **`AI`** button modal auto-completes `http://` and `/v1` when entering `host:port`, with optional API key, model list discovery, connection test, and Custom Prompts 1–3
  - Per-site **`AI`** tab supports title AI (processed in background on refresh) and body AI (streamed on demand when opening an article and cached in SQLite while preserving original text)

### Even Realities Glasses Plugin (`even-plugin/`)

[Download Even Realities Glasses Plugin](https://hub.evenrealities.com/landing?package_id=com.dinkisstyle.webgateway)

- **3-Level Glasses Navigation**: `Sites` → `Articles` → `Reader` with 4 UI languages (Korean, English, Japanese, Simplified Chinese) and a built-in Help screen; AI-processed articles show an `[AI]` prefix in the list
- **Dedicated Wikipedia Random Flow**: Selecting a Wikipedia Random source skips the article list and opens a freshly fetched random article directly in the reader; scrolling past the end (or auto-scrolling) endlessly loads the next random article, scrolling back revisits earlier random articles from the session, and double-tapping returns directly to `Sites`
- **Glasses Gestures**:
  - Scroll to navigate lists and article text; scrolling past the end/start automatically moves to the next/previous article
  - Reaching the end of the last article in a regular site displays **`All caught up.`** with **`Go Back`** and **`Refresh`** actions
  - Long-press on a site or article list to refresh that site immediately
  - Single-tap in the reader toggles auto-scroll (or advances page); double-tap returns immediately to the article list at your current position
- **4 Image Display Modes**: Cover Page Only (`288×144` centered), 1st Page With Text, Always Show, and Off, with BT.601 16-level grayscale conversion and per-element brightness & image scale controls
- **In-Glasses AI Menu & Live Streaming**:
  - Open **`Menu` → `AI`** (or phone `AI` button) to run **Translate**, **Summarize**, or **Custom Prompts 1–3**; sites with a content AI prompt automatically open the reader and start streaming on demand
  - Streams the full server-cached article via OpenAI SSE (`stream: true`), strips `<think>` reasoning tags, and updates the glasses display at 450ms throttling while preserving your scroll offset
  - Shows an animated `AI processing.` → `..` → `...` status in the header; double-tap cancels an active AI stream and returns to the list, **`Stop AI`** cancels only the stream, and **`Menu` → `Original`** restores the original article

### Built-in PWA Web App (`desktop/internal/server/pwa/`)

- **Opt-In Browser Access & Home Screen Install**: Enable **Enable PWA Web App** in `Server Settings` to open the gateway URL (`/`) from any phone, tablet, or desktop browser and install it as a standalone app via `manifest.webmanifest` and `sw.js`
- **Persistent API Key Login**: Prompts for the API token when configured and persists it in `localStorage` for automatic sign-in (with logout in Settings; `/api/*` always enforces token auth)
- **Instant Wikipedia Random Reader**: Selecting a Wikipedia Random source opens the reader directly; swipe left or tap **`Next Random →`** for endless random articles, and go back to return straight to `Sites`
- **Themes & Typography**: **Auto / Light / Dark** themes and 4 font size levels
- **Gesture-First Controls**:
  - Lists: **Pull-to-Refresh**, left-edge swipe right to go back
  - Reader: **Left/Right swipe** (next/prev article), left-edge swipe or **double-tap** (return to list and cancel active AI stream), **long-press** or bottom `AI` button (AI action sheet), plus desktop keyboard shortcuts (`←`/`→`/`Esc`/`A`/`T`/`Shift+D`/`R`)
- **Live SSE Streaming AI**: Supports Translate, Summarize, Custom Prompts 1–3, automatic `site_content` streaming, `View Original`, and `Stop AI`
- **TTS Read Aloud & Continuous Playback**:
  - **Dual TTS Engines**: Switch between **Gateway OS TTS** (host macOS/Windows native, 3rd-party provider, and Premium voices with 4-tier AAC/WAV quality, silence trimming, next-segment prefetch, and double-buffered playback) and **Browser/OS Built-in TTS (`Web Speech API`)**
  - **Continuous Listening Controls**: Text normalization (URLs, emojis, jamo, units, acronyms), active paragraph highlight & auto-scroll, sentence/article skip, auto-advance to next article, skip already-read articles, sleep timer (3/5/10 articles), and Media Session API (lock-screen/headset controls)
  - **Real-Time AI + TTS Sync**: For auto-processed (`aiContentPending`) or manually translated/summarized articles, waits for the AI stream (`AIStreamTTSGate`) instead of reading untranslated text, speaks sentences incrementally as they complete, and seamlessly switches to the new AI stream if triggered mid-playback
  - **Screen Protection During TTS**: Keeps the screen awake via **Screen Wake Lock** while playing or waiting for AI (HTTPS/localhost), plus an optional **Minimum Screen Brightness** mode (pure-black OLED dimmer overlay with double-tap/button wake)

## Advanced: CORS Proxy

A built-in HTTP proxy engine that solves **CORS restrictions** when Even Realities WebView plugins call external APIs.

- **Easy Setup & One-Click Preset**: From **`+` → `CORS Proxy`** in the Sources sidebar, add the **DKST Aircraft (`adsb.fi`)** preset in one click or configure a custom proxy route for any external API.
- **Template & Pass-Through Modes**:
  - **Template Mode**: Include placeholders such as `{lat}`, `{lon}`, `{radius}` in the Target URL and pass them as query parameters from the client.
  - **Pass-Through Mode**: Requests to `/api/proxy/:slug/subpath?query` forward the subpath and query parameters directly to the target base URL.
- **Security & Performance**:
  - Reuses the main gateway API token (`Authorization: Bearer ...` or `?token=...`) and strips `?token=` before forwarding upstream.
  - Built-in HTTP method allowlist, response caching (TTL), rate limiting, private-network SSRF protection, one-click URL copy, and live proxy testing.

## Gateway Endpoints

| Endpoint | Description |
|---|---|
| `GET /` | Embedded PWA web app (served when `EnablePWA` is enabled; `404` otherwise) |
| `GET /api/health` | Server health status and registered site count |
| `GET /api/sites` | List enabled sites and smart Collections |
| `GET /api/sites/:id/articles` | List articles for a site or Collection (includes `aiTitle`, `hasAiContent`, `siteName`, `fetchedAt`) |
| `POST /api/sites/:id/refresh` | Immediately refresh a site (for a Collection, refreshes its included source sites) |
| `POST /api/sites/:id/next-random` | Fetch and cache the next random article for a Wikipedia Random source |
| `GET /api/articles` | Unified article feed across sites ordered by collection time (`read=unread\|read\|all`, `site_ids`, `include`, `exclude`, `match_all`, `hours`, `since`, `limit`, `offset`) |
| `GET /api/articles/search` | Full-text keyword search across articles (`q` required; optional `site_ids`, `read`, `hours`, `limit`, `offset`) |
| `GET /api/articles/:id` | Fetch full article content (extracts on demand if needed; includes `aiContentPending`; optional `?collection_id=` prioritizes Collection AI prompt) |
| `POST /api/articles/:id/read` | Mark an article as read or unread (defaults to read; pass `{"read": false}` to mark unread) |
| `GET /api/ai/status` | Check AI availability, active model, and custom prompt status |
| `POST /api/articles/:id/ai` | Run AI actions (`site_content`, `translate`, `summarize`, `custom1~3`) on cached article text (JSON & SSE streaming, optional `collectionId`) |
| `GET /api/image?url=...` | Image resize proxy (`288×144` default, up to `1200×1200` with `w`/`h`) |
| `GET /api/tts/voices` | List native TTS voices installed on the gateway host OS and support status |
| `POST /api/tts/speak` | Synthesize speech via host OS TTS (`text`, `voice`, `lang`, `rate`, `pitch`, `volume`, `quality`: `low`\|`medium`\|`high`\|`lossless`; returns `audio/mp4` or `audio/wav`) |
| `ANY /api/proxy/:slug` (`/*`) | Forward requests through a configured CORS Proxy route (`Access-Control-Allow-Origin: *`, caching, rate limiting, token auth) |

## Quick Start

### 1. Run & Build the Desktop Server

```sh
cd desktop
wails dev
# Production build:
wails build
# Tests:
go test -race ./...
```

### 2. Develop, Test & Package the Glasses Plugin (EHPK)

```sh
cd even-plugin
npm ci
npm run dev
# Unit & Playwright browser E2E tests:
npm test
npm run test:browser
# Build EHPK package (dkst-even-web-gateway.ehpk):
npm run build:ehpk
```

Copyright (C) 2026 DINKI'ssTyle. All rights reserved.
