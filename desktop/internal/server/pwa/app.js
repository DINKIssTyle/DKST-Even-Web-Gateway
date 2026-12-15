import { WebSpeechTTSEngine } from "/tts/engine-webspeech.js";
import { GatewayTTSEngine } from "/tts/engine-gateway.js";
import { AIStreamTTSGate } from "/tts/ai-stream-gate.js";
import { ArticleTTSPlayer } from "/tts/player.js";
import { ScreenGuard } from "/tts/screen-guard.js";

(() => {
  "use strict";

  const STORAGE_TOKEN_KEY = "dkst_pwa_api_token";
  const STORAGE_THEME_KEY = "dkst_pwa_theme";
  const STORAGE_FONT_KEY = "dkst_pwa_font_size";
  const STORAGE_RECENT_SEARCH_KEY = "dkst_pwa_recent_searches";
  const STORAGE_TTS_SETTINGS_KEY = "dkst_pwa_tts_settings";
  const SEARCH_PAGE_LIMIT = 20;
  const MAX_RECENT_SEARCHES = 8;

  const DEFAULT_TTS_SETTINGS = {
    engine: "gateway", // "gateway" | "webspeech"
    voice: "",
    gatewayVoice: "",
    browserVoice: "",
    quality: "high", // "low" | "medium" | "high" | "lossless"
    rate: 1.0,
    pitch: 1.0,
    volume: 1.0,
    continuousPlay: true,
    skipRead: false,
    sleepAfterArticles: 0,
    postPauseMs: 1500,
    wakeLock: true,
    dimScreen: false,
  };

  function detectLang() {
    const raw = (navigator.language || "en").toLowerCase();
    if (raw.startsWith("ko")) return "ko";
    if (raw.startsWith("ja")) return "ja";
    if (raw.startsWith("zh")) return "zh";
    return "en";
  }

  const APP_LANG = detectLang();
  const IS_KO = APP_LANG === "ko";

  const STRINGS = {
    ko: {
      appName: "DKST Even Web Gateway",
      connecting: "게이트웨이에 연결 중...",
      retry: "다시 시도",
      enterApiKey: "API 키 입력",
      loginSubtitle: "게이트웨이에 접속하려면 API 키를 입력하세요.",
      apiKeyLabel: "API 키",
      apiKeyPlaceholder: "API 토큰을 입력하세요",
      saveAndSignIn: "저장 및 로그인",
      signingIn: "확인 중...",
      invalidToken: "API 키가 올바르지 않습니다.",
      networkError: "서버에 연결할 수 없습니다.",
      sitesTitle: "사이트",
      sitesEmpty: "등록된 사이트가 없습니다. 데스크톱 앱에서 사이트를 추가해 주세요.",
      articlesEmpty: "표시할 기사가 없습니다.",
      articlesCount: (total, unread) =>
        unread > 0 ? `기사 ${total} · 안 읽음 ${unread}` : `기사 ${total}`,
      pullToRefresh: "당겨서 새로고침",
      releaseToRefresh: "놓으면 새로고침",
      refreshing: "새로고침 중...",
      refreshed: "새로고침 완료",
      openOriginal: "원문 열기",
      prevArticle: "← 이전 글",
      nextArticle: "다음 글 →",
      nextRandom: "다음 랜덤 →",
      backToList: "목록",
      backToSites: "사이트",
      backToSearch: "검색",
      searchTitle: "검색",
      searchPlaceholder: "전체 기사 검색...",
      searchInSitePlaceholder: (name) => `${name} 내 검색...`,
      searchAllSites: "전체",
      searchUnreadOnly: "안 읽음만",
      searchAnyTime: "전체 기간",
      search24h: "24시간",
      search7d: "7일",
      search30d: "30일",
      searchRecent: "최근 검색어",
      searchClearAll: "전체 삭제",
      searchHint: "제목, 요약, 본문에서 키워드를 검색하세요.",
      searching: "검색 중...",
      searchTotalCount: (total) => `총 ${total}건`,
      searchNoResults: "검색 결과가 없습니다.",
      searchLoadMore: (remaining) => `더 보기 (${remaining}건 남음)`,
      searchLoadingMore: "불러오는 중...",
      wikiRandomSubtitle: "위키백과 랜덤 문서",
      noContent: "본문 내용이 없습니다.",
      aiSheetTitle: "AI 작업",
      aiTranslate: "사용자 언어로 번역",
      aiSummarize: "내용 요약",
      aiCustomDefault: (idx) => `커스텀 프롬프트 ${idx}`,
      aiViewOriginal: "원문 보기",
      aiStop: "AI 중지",
      aiProcessing: "AI 처리 중...",
      aiStopped: "AI 처리를 중지했습니다.",
      aiNotConfigured: "AI가 설정되지 않았습니다. 데스크톱 앱 설정에서 LLM 엔드포인트와 모델을 설정해 주세요.",
      aiReady: (model) => `AI 연결됨 (${model})`,
      aiDisabledShort: "AI 미설정",
      aiBadge: "AI",
      aiProcessedLabel: "AI 가공 본문",
      settingsTitle: "설정",
      themeLabel: "테마",
      themeAuto: "자동",
      themeLight: "라이트",
      themeDark: "다크",
      fontSizeLabel: "글자 크기",
      gesturesLabel: "제스처 및 단축키",
      gestureHints:
        "• 목록: 아래로 당겨 새로고침, 왼쪽 가장자리 스와이프로 뒤로\n• 리더: 좌/우 스와이프(이전/다음 글), 왼쪽 가장자리 스와이프 또는 두 번 탭(목록으로)\n• 키보드: / 또는 ⌘K(검색), ←/→(이동), Esc(뒤로), A(AI), T(TTS), Shift+D(화면 어둡게), R(새로고침)",
      ttsSectionLabel: "TTS 음성 읽기",
      ttsEngineLabel: "TTS 엔진",
      ttsEngineGateway: "게이트웨이 macOS TTS (Phonon · 프리미엄 지원)",
      ttsEngineGatewayUnavailable: "게이트웨이 macOS TTS (미지원)",
      ttsEngineWebSpeech: "브라우저/OS 내장 TTS",
      ttsVoiceLabel: "음성",
      ttsQualityLabel: "음질 (압축)",
      ttsQualityHigh: "고음질 (AAC 64k · 추천)",
      ttsQualityMedium: "표준 (AAC 48k)",
      ttsQualityLow: "저용량 (AAC 24k)",
      ttsQualityLossless: "무손실 (WAV 원본)",
      ttsVoiceAuto: "자동 (언어에 맞춤)",
      ttsTestBtn: "미리듣기",
      ttsTestSample: "안녕하세요. 이븐 웹 게이트웨이 음성 읽기 테스트입니다.",
      ttsRateLabel: "읽기 속도",
      ttsContinuousLabel: "연속 재생",
      ttsContinuousDesc: "기사가 끝나면 다음 기사로 자동 이동하여 이어 읽습니다.",
      ttsSkipReadLabel: "이미 읽은 기사 건너뛰기",
      ttsSleepLabel: "수면 타이머",
      ttsSleepOff: "끄기",
      ttsSleepCount: (n) => `${n}편 후 정지`,
      ttsScreenLabel: "재생 중 화면 보호",
      ttsWakeLockLabel: "화면 꺼짐 방지",
      ttsWakeLockDescActive: "재생 중 화면 자동 꺼짐 방지 활성됨",
      ttsWakeLockDescReady: "TTS 재생 중 화면이 자동으로 꺼지지 않도록 유지합니다.",
      ttsWakeLockDescInsecure: "HTTPS(터널) 또는 localhost 환경에서만 동작합니다.",
      ttsWakeLockDescUnsupported: "현재 브라우저에서는 Wake Lock을 지원하지 않습니다.",
      ttsDimLabel: "재생 중 화면 최소 밝기",
      ttsDimDesc: "재생 중 화면을 순흑색(OLED 최소 밝기)으로 어둡게 전환합니다.",
      ttsPlaying: "읽는 중",
      ttsPaused: "일시정지",
      ttsLoading: "준비 중...",
      ttsWaitingAI: "AI 처리 대기 중...",
      ttsAIFailed: "AI 가공에 실패하여 음성 읽기를 중지했습니다.",
      ttsUnsupported: "이 브라우저에서는 음성 읽기(Web Speech API)를 지원하지 않습니다.",
      ttsSleepReached: "설정한 수면 타이머에 도달해 재생을 마쳤습니다.",
      ttsQueueFinished: "마지막 기사까지 모두 읽어 재생을 마쳤습니다.",
      ttsDimStatus: "TTS 재생 중 · 최소 밝기 모드",
      ttsDimPause: "일시정지",
      ttsDimResume: "재개",
      ttsDimNext: "다음 글",
      ttsDimStop: "정지",
      ttsDimWakeBtn: "화면 밝히기",
      ttsDimHint: "화면을 두 번 탭하거나 위 버튼을 눌러 밝히세요",
      logout: "로그아웃",
      loggedOut: "로그아웃되었습니다.",
      firstArticle: "첫 번째 기사입니다.",
      lastArticle: "마지막 기사입니다.",
      unknownDate: "",
    },
    en: {
      appName: "DKST Even Web Gateway",
      connecting: "Connecting to gateway...",
      retry: "Retry",
      enterApiKey: "Enter API Key",
      loginSubtitle: "Enter your Gateway API Key to sign in.",
      apiKeyLabel: "API Key",
      apiKeyPlaceholder: "Enter API token",
      saveAndSignIn: "Save & Sign In",
      signingIn: "Signing in...",
      invalidToken: "Invalid API key. Please check and try again.",
      networkError: "Unable to reach the gateway server.",
      sitesTitle: "Sites",
      sitesEmpty: "No sites registered yet. Add sites in the Desktop Gateway app.",
      articlesEmpty: "No articles available.",
      articlesCount: (total, unread) =>
        unread > 0 ? `${total} articles · ${unread} unread` : `${total} articles`,
      pullToRefresh: "Pull to refresh",
      releaseToRefresh: "Release to refresh",
      refreshing: "Refreshing...",
      refreshed: "Refreshed",
      openOriginal: "Open Original",
      prevArticle: "← Prev",
      nextArticle: "Next →",
      nextRandom: "Next Random →",
      backToList: "List",
      backToSites: "Sites",
      backToSearch: "Search",
      searchTitle: "Search",
      searchPlaceholder: "Search all articles...",
      searchInSitePlaceholder: (name) => `Search in ${name}...`,
      searchAllSites: "All",
      searchUnreadOnly: "Unread only",
      searchAnyTime: "Any time",
      search24h: "24h",
      search7d: "7d",
      search30d: "30d",
      searchRecent: "Recent searches",
      searchClearAll: "Clear all",
      searchHint: "Search keywords across titles, summaries, and content.",
      searching: "Searching...",
      searchTotalCount: (total) => `${total} results`,
      searchNoResults: "No matching articles found.",
      searchLoadMore: (remaining) => `Load more (${remaining} left)`,
      searchLoadingMore: "Loading...",
      wikiRandomSubtitle: "Wikipedia Random",
      noContent: "No content available.",
      aiSheetTitle: "AI Actions",
      aiTranslate: "Translate to My Language",
      aiSummarize: "Summarize Content",
      aiCustomDefault: (idx) => `Custom Prompt ${idx}`,
      aiViewOriginal: "View Original",
      aiStop: "Stop AI",
      aiProcessing: "AI processing...",
      aiStopped: "AI processing stopped.",
      aiNotConfigured: "AI is not configured. Set up an LLM endpoint and model in Desktop Gateway settings.",
      aiReady: (model) => `AI Ready (${model})`,
      aiDisabledShort: "AI Not Configured",
      aiBadge: "AI",
      aiProcessedLabel: "AI Content",
      settingsTitle: "Settings",
      themeLabel: "Theme",
      themeAuto: "Auto",
      themeLight: "Light",
      themeDark: "Dark",
      fontSizeLabel: "Font Size",
      gesturesLabel: "Gestures & Shortcuts",
      gestureHints:
        "• Lists: Pull down to refresh, swipe right from left edge to go back\n• Reader: Swipe left/right (next/prev), left-edge swipe or double-tap (back to list)\n• Keyboard: / or ⌘K (search), ←/→ (prev/next), Esc (back), A (AI), T (TTS), Shift+D (dim screen), R (refresh)",
      ttsSectionLabel: "TTS Read Aloud",
      ttsEngineLabel: "TTS Engine",
      ttsEngineGateway: "Gateway macOS TTS (Phonon & Premium)",
      ttsEngineGatewayUnavailable: "Gateway macOS TTS (Unavailable)",
      ttsEngineWebSpeech: "Browser/OS Built-in TTS",
      ttsVoiceLabel: "Voice",
      ttsQualityLabel: "Audio Quality",
      ttsQualityHigh: "High (AAC 64k · Rec.)",
      ttsQualityMedium: "Standard (AAC 48k)",
      ttsQualityLow: "Low (AAC 24k · Data Saver)",
      ttsQualityLossless: "Lossless (WAV)",
      ttsVoiceAuto: "Auto (match language)",
      ttsTestBtn: "Preview",
      ttsTestSample: "Hello. This is a read aloud preview for Even Web Gateway.",
      ttsRateLabel: "Speech Speed",
      ttsContinuousLabel: "Continuous Play",
      ttsContinuousDesc: "Automatically advance to the next article when finished.",
      ttsSkipReadLabel: "Skip already-read articles",
      ttsSleepLabel: "Sleep Timer",
      ttsSleepOff: "Off",
      ttsSleepCount: (n) => `Stop after ${n}`,
      ttsScreenLabel: "Screen Protection During TTS",
      ttsWakeLockLabel: "Prevent Screen Sleep",
      ttsWakeLockDescActive: "Wake Lock active during playback",
      ttsWakeLockDescReady: "Keep the screen awake while TTS is playing.",
      ttsWakeLockDescInsecure: "Requires HTTPS (tunnel) or localhost.",
      ttsWakeLockDescUnsupported: "Wake Lock API is not supported in this browser.",
      ttsDimLabel: "Minimum Screen Brightness",
      ttsDimDesc: "Dim to a pure black OLED overlay while TTS is playing.",
      ttsPlaying: "Reading",
      ttsPaused: "Paused",
      ttsLoading: "Preparing...",
      ttsWaitingAI: "Waiting for AI...",
      ttsAIFailed: "AI processing failed. Read aloud stopped.",
      ttsUnsupported: "Web Speech API is not supported in this browser.",
      ttsSleepReached: "Sleep timer reached. Playback stopped.",
      ttsQueueFinished: "Reached the last article. Playback finished.",
      ttsDimStatus: "TTS Playing · Minimum Brightness",
      ttsDimPause: "Pause",
      ttsDimResume: "Resume",
      ttsDimNext: "Next",
      ttsDimStop: "Stop",
      ttsDimWakeBtn: "Brighten Screen",
      ttsDimHint: "Double-tap anywhere or press the button to brighten",
      logout: "Logout",
      loggedOut: "Logged out.",
      firstArticle: "Already at the first article.",
      lastArticle: "Already at the last article.",
      unknownDate: "",
    },
  };

  function t(key, ...args) {
    const dict = IS_KO ? STRINGS.ko : STRINGS.en;
    const val = dict[key];
    return typeof val === "function" ? val(...args) : val || key;
  }

  const state = {
    token: "",
    theme: "auto",
    fontSize: "md",
    view: "sites", // "sites" | "articles" | "search" | "reader"
    readerOrigin: "articles", // "articles" | "search"
    searchOrigin: "sites", // "sites" | "articles"
    sites: [],
    currentSite: null,
    articles: [],
    currentArticleIndex: -1,
    currentArticle: null,
    search: {
      query: "",
      contextSiteId: null,
      contextSiteName: "",
      scopeSiteId: null,
      unreadOnly: false,
      since: "",
      results: [],
      total: 0,
      loading: false,
      loadingMore: false,
      hasSearched: false,
      controller: null,
      debounceTimer: null,
      composing: false,
      recent: [],
    },
    viewingAI: {
      active: false,
      label: "",
      title: "",
      text: "",
    },
    aiStatus: {
      enabled: false,
      model: "",
      customPrompts: [],
    },
    aiStreaming: false,
    aiStreamController: null,
    aiTTSGate: null,
    currentTTSSegment: null,
    articleLoadSeq: 0,
    scrollPositions: {
      sites: 0,
      articles: 0,
      search: 0,
    },
    refreshing: false,
    openSheet: null, // null | "ai" | "settings"
    toastTimer: null,
    ttsSettings: Object.assign({}, DEFAULT_TTS_SETTINGS),
    ttsVoices: [],
    gatewayTTSSupported: false,
  };

  // DOM references
  const $ = (id) => document.getElementById(id);
  const el = {
    metaThemeColor: $("meta-theme-color"),
    viewBoot: $("view-boot"),
    bootStatus: $("boot-status"),
    bootActions: $("boot-actions"),
    btnBootRetry: $("btn-boot-retry"),
    btnBootLogin: $("btn-boot-login"),

    viewLogin: $("view-login"),
    loginSubtitle: $("login-subtitle"),
    loginTokenLabel: $("login-token-label"),
    loginForm: $("login-form"),
    inputApiToken: $("input-api-token"),
    btnToggleToken: $("btn-toggle-token"),
    loginError: $("login-error"),
    btnLoginSubmit: $("btn-login-submit"),

    appShell: $("app-shell"),
    btnBack: $("btn-back"),
    topbarTitleWrap: $("topbar-title-wrap"),
    topbarTitle: $("topbar-title"),
    topbarSubtitle: $("topbar-subtitle"),
    topbarSearch: $("topbar-search"),
    inputSearch: $("input-search"),
    btnSearchClear: $("btn-search-clear"),
    topbarActions: $("topbar-actions"),
    btnSearch: $("btn-search"),
    btnRefresh: $("btn-refresh"),
    btnReaderTTS: $("btn-reader-tts"),
    btnReaderAI: $("btn-reader-ai"),
    btnOpenOriginal: $("btn-open-original"),
    btnSettings: $("btn-settings"),
    readingProgress: $("reading-progress"),
    readingProgressFill: $("reading-progress-fill"),

    ptrIndicator: $("ptr-indicator"),
    ptrLabel: $("ptr-label"),
    mainScroll: $("main-scroll"),

    viewSites: $("view-sites"),
    sitesList: $("sites-list"),
    sitesEmpty: $("sites-empty"),

    viewArticles: $("view-articles"),
    articlesList: $("articles-list"),
    articlesEmpty: $("articles-empty"),

    viewSearch: $("view-search"),
    searchFilters: $("search-filters"),
    searchRecent: $("search-recent"),
    searchStatus: $("search-status"),
    searchResults: $("search-results"),
    searchEmpty: $("search-empty"),
    searchMoreWrap: $("search-more-wrap"),
    btnSearchMore: $("btn-search-more"),

    viewReader: $("view-reader"),
    aiStreamBanner: $("ai-stream-banner"),
    aiBannerText: $("ai-banner-text"),
    btnAiStop: $("btn-ai-stop"),
    readerArticle: $("reader-article"),
    readerBadges: $("reader-badges"),
    readerTitle: $("reader-title"),
    readerMetaInfo: $("reader-meta-info"),
    readerOriginalLink: $("reader-original-link"),
    readerHeroWrap: $("reader-hero-wrap"),
    readerHero: $("reader-hero"),
    readerLoading: $("reader-loading"),
    readerBody: $("reader-body"),
    readerFooter: $("reader-footer"),
    ttsPlayerBar: $("tts-player-bar"),
    ttsProgressFill: $("tts-progress-fill"),
    ttsStatusDot: $("tts-status-dot"),
    ttsStatusLabel: $("tts-status-label"),
    ttsSegCounter: $("tts-seg-counter"),
    btnTTSPrevSeg: $("btn-tts-prev-seg"),
    btnTTSPlayPause: $("btn-tts-play-pause"),
    iconTTSPlay: $("icon-tts-play"),
    iconTTSPause: $("icon-tts-pause"),
    btnTTSStop: $("btn-tts-stop"),
    btnTTSNextSeg: $("btn-tts-next-seg"),
    btnTTSDimNow: $("btn-tts-dim-now"),
    btnPrevArticle: $("btn-prev-article"),
    btnBackListFooter: $("btn-back-list-footer"),
    btnNextArticle: $("btn-next-article"),

    sheetBackdrop: $("sheet-backdrop"),
    sheetAI: $("sheet-ai"),
    sheetAITitle: $("sheet-ai-title"),
    sheetAINote: $("sheet-ai-note"),
    sheetAIActions: $("sheet-ai-actions"),

    sheetSettings: $("sheet-settings"),
    sheetSettingsTitle: $("sheet-settings-title"),
    labelTheme: $("label-theme"),
    themeOptAuto: $("theme-opt-auto"),
    themeOptLight: $("theme-opt-light"),
    themeOptDark: $("theme-opt-dark"),
    labelFontSize: $("label-font-size"),
    labelTTSSection: $("label-tts-section"),
    labelTTSEngine: $("label-tts-engine"),
    selectTTSEngine: $("select-tts-engine"),
    optTTSEngineGateway: $("opt-tts-engine-gateway"),
    optTTSEngineWebSpeech: $("opt-tts-engine-webspeech"),
    labelTTSVoice: $("label-tts-voice"),
    selectTTSVoice: $("select-tts-voice"),
    btnTTSTest: $("btn-tts-test"),
    ttsQualityField: $("tts-quality-field"),
    labelTTSQuality: $("label-tts-quality"),
    selectTTSQuality: $("select-tts-quality"),
    optTTSQualityHigh: $("opt-tts-quality-high"),
    optTTSQualityMedium: $("opt-tts-quality-medium"),
    optTTSQualityLow: $("opt-tts-quality-low"),
    optTTSQualityLossless: $("opt-tts-quality-lossless"),
    labelTTSRate: $("label-tts-rate"),
    ttsRateValue: $("tts-rate-value"),
    inputTTSRate: $("input-tts-rate"),
    labelTTSContinuous: $("label-tts-continuous"),
    descTTSContinuous: $("desc-tts-continuous"),
    toggleTTSContinuous: $("toggle-tts-continuous"),
    labelTTSSkipRead: $("label-tts-skip-read"),
    toggleTTSSkipRead: $("toggle-tts-skip-read"),
    labelTTSSleep: $("label-tts-sleep"),
    selectTTSSleep: $("select-tts-sleep"),
    optTTSSleep0: $("opt-tts-sleep-0"),
    optTTSSleep3: $("opt-tts-sleep-3"),
    optTTSSleep5: $("opt-tts-sleep-5"),
    optTTSSleep10: $("opt-tts-sleep-10"),
    labelTTSScreen: $("label-tts-screen"),
    labelTTSWakeLock: $("label-tts-wakelock"),
    descTTSWakeLock: $("desc-tts-wakelock"),
    toggleTTSWakeLock: $("toggle-tts-wakelock"),
    labelTTSDim: $("label-tts-dim"),
    descTTSDim: $("desc-tts-dim"),
    toggleTTSDim: $("toggle-tts-dim"),
    labelGestures: $("label-gestures"),
    gestureHints: $("gesture-hints"),
    settingsAiInfo: $("settings-ai-info"),
    btnLogout: $("btn-logout"),

    ttsDimmerOverlay: $("tts-dimmer-overlay"),
    ttsDimmerStatus: $("tts-dimmer-status"),
    ttsDimmerTitle: $("tts-dimmer-title"),
    ttsDimmerProgress: $("tts-dimmer-progress"),
    btnDimmerPause: $("btn-dimmer-pause"),
    btnDimmerNext: $("btn-dimmer-next"),
    btnDimmerStop: $("btn-dimmer-stop"),
    btnDimmerWake: $("btn-dimmer-wake"),
    ttsDimmerHint: $("tts-dimmer-hint"),

    toast: $("toast"),
  };

  // --- Storage & Theme Helpers ---

  function storageGet(key, fallback = "") {
    try {
      const v = localStorage.getItem(key);
      return v === null ? fallback : v;
    } catch (_) {
      return fallback;
    }
  }

  function storageSet(key, value) {
    try {
      localStorage.setItem(key, value);
    } catch (_) {}
  }

  function storageRemove(key) {
    try {
      localStorage.removeItem(key);
    } catch (_) {}
  }

  const darkMedia = window.matchMedia
    ? window.matchMedia("(prefers-color-scheme: dark)")
    : null;

  function updateThemeColorMeta() {
    const isDark =
      state.theme === "dark" ||
      (state.theme === "auto" && darkMedia && darkMedia.matches);
    if (el.metaThemeColor) {
      el.metaThemeColor.setAttribute("content", isDark ? "#0b0d10" : "#f6f7f9");
    }
  }

  function applyTheme(theme) {
    const valid = ["auto", "light", "dark"].includes(theme) ? theme : "auto";
    state.theme = valid;
    document.documentElement.setAttribute("data-theme", valid);
    storageSet(STORAGE_THEME_KEY, valid);
    updateThemeColorMeta();
    document.querySelectorAll("[data-theme-val]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.themeVal === valid);
    });
  }

  function applyFontSize(size) {
    const valid = ["sm", "md", "lg", "xl"].includes(size) ? size : "md";
    state.fontSize = valid;
    document.documentElement.setAttribute("data-font", valid);
    storageSet(STORAGE_FONT_KEY, valid);
    document.querySelectorAll("[data-font-val]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.fontVal === valid);
    });
  }

  // --- Toast ---

  function showToast(msg, duration = 2200) {
    if (!msg) return;
    el.toast.textContent = msg;
    el.toast.classList.remove("hidden");
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => {
      el.toast.classList.add("hidden");
    }, duration);
  }

  // --- Formatting Helpers ---

  function formatDate(raw) {
    if (!raw) return "";
    const d = new Date(raw);
    if (Number.isNaN(d.getTime())) return raw;
    try {
      return new Intl.DateTimeFormat(IS_KO ? "ko-KR" : "en-US", {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      }).format(d);
    } catch (_) {
      return raw;
    }
  }

  function buildImageUrl(rawUrl) {
    if (!rawUrl) return "";
    const params = new URLSearchParams({
      url: rawUrl,
      w: "960",
      h: "960",
    });
    if (state.token) {
      params.set("token", state.token);
    }
    return `/api/image?${params.toString()}`;
  }

  function renderTextParagraphs(container, text) {
    container.textContent = "";
    const cleaned = (text || "").replace(/\r\n/g, "\n").trim();
    if (!cleaned) {
      const p = document.createElement("p");
      p.className = "muted";
      p.textContent = t("noContent");
      container.appendChild(p);
      return;
    }
    const blocks = cleaned.split(/\n{2,}/);
    const frag = document.createDocumentFragment();
    let paraIdx = 0;
    for (const block of blocks) {
      const trimmed = block.trim();
      if (!trimmed) continue;
      const p = document.createElement("p");
      p.dataset.paraIdx = String(paraIdx++);
      const lines = trimmed.split("\n");
      lines.forEach((line, idx) => {
        if (idx > 0) p.appendChild(document.createElement("br"));
        p.appendChild(document.createTextNode(line));
      });
      frag.appendChild(p);
    }
    container.appendChild(frag);
  }

  // --- API Helpers ---

  function authHeaders(extra = {}, tokenOverride = null) {
    const headers = Object.assign({}, extra);
    const tok = tokenOverride !== null ? tokenOverride : state.token;
    if (tok) {
      headers["Authorization"] = `Bearer ${tok}`;
    }
    return headers;
  }

  async function apiRequest(path, options = {}) {
    const opts = Object.assign({}, options);
    opts.headers = authHeaders(opts.headers || {});
    const res = await fetch(path, opts);
    if (res.status === 401) {
      handleUnauthorized();
      const err = new Error(t("invalidToken"));
      err.status = 401;
      throw err;
    }
    if (!res.ok) {
      let msg = `HTTP ${res.status}`;
      try {
        const data = await res.json();
        if (data && data.error) msg = data.error;
      } catch (_) {}
      const err = new Error(msg);
      err.status = res.status;
      throw err;
    }
    return res.json();
  }

  function handleUnauthorized() {
    abortAIStream();
    abortSearchRequest();
    closeSheets();
    showLoginScreen(t("invalidToken"));
  }

  // --- Screen & View Management ---

  function showBootScreen(message, showActions = false) {
    el.viewBoot.classList.remove("hidden");
    el.viewLogin.classList.add("hidden");
    el.appShell.classList.add("hidden");
    el.bootStatus.textContent = message;
    el.bootActions.classList.toggle("hidden", !showActions);
  }

  function showLoginScreen(errorMsg = "") {
    el.viewBoot.classList.add("hidden");
    el.appShell.classList.add("hidden");
    el.viewLogin.classList.remove("hidden");
    el.inputApiToken.value = state.token || "";
    if (errorMsg) {
      el.loginError.textContent = errorMsg;
      el.loginError.classList.remove("hidden");
    } else {
      el.loginError.classList.add("hidden");
    }
    setTimeout(() => {
      try {
        el.inputApiToken.focus();
      } catch (_) {}
    }, 50);
  }

  function showAppShell() {
    el.viewBoot.classList.add("hidden");
    el.viewLogin.classList.add("hidden");
    el.appShell.classList.remove("hidden");
  }

  function setView(viewName) {
    // Save scroll position before leaving list views
    if (state.view === "sites") {
      state.scrollPositions.sites = el.mainScroll.scrollTop;
    } else if (state.view === "articles") {
      state.scrollPositions.articles = el.mainScroll.scrollTop;
    } else if (state.view === "search") {
      state.scrollPositions.search = el.mainScroll.scrollTop;
    }

    if (state.view === "reader" && viewName !== "reader") {
      abortAIStream();
      stopTTS();
    }

    state.view = viewName;
    const isSearch = viewName === "search";
    el.viewSites.classList.toggle("hidden", viewName !== "sites");
    el.viewArticles.classList.toggle("hidden", viewName !== "articles");
    el.viewSearch.classList.toggle("hidden", !isSearch);
    el.viewReader.classList.toggle("hidden", viewName !== "reader");

    el.topbarTitleWrap.classList.toggle("hidden", isSearch);
    el.topbarSearch.classList.toggle("hidden", !isSearch);
    el.topbarActions.classList.toggle("hidden", isSearch);

    el.btnBack.classList.toggle("hidden", viewName === "sites");
    el.btnSearch.classList.toggle("hidden", viewName !== "sites" && viewName !== "articles");
    el.btnRefresh.classList.toggle("hidden", viewName === "reader" || isSearch);
    el.btnReaderTTS.classList.toggle("hidden", viewName !== "reader");
    el.btnReaderAI.classList.toggle("hidden", viewName !== "reader");
    el.readerFooter.classList.toggle("hidden", viewName !== "reader");
    el.readingProgress.classList.toggle("hidden", viewName !== "reader");
    if (viewName !== "articles") {
      stopAITitlePoll();
    }

    const hasOriginalUrl =
      viewName === "reader" &&
      state.currentArticle &&
      Boolean(state.currentArticle.url);
    el.btnOpenOriginal.classList.toggle("hidden", !hasOriginalUrl);
    if (hasOriginalUrl) {
      el.btnOpenOriginal.href = state.currentArticle.url;
    }

    updateTopbarTitle();

    if (viewName === "sites") {
      el.mainScroll.scrollTop = state.scrollPositions.sites || 0;
    } else if (viewName === "articles") {
      el.mainScroll.scrollTop = state.scrollPositions.articles || 0;
    } else if (isSearch) {
      el.mainScroll.scrollTop = state.scrollPositions.search || 0;
    } else {
      el.mainScroll.scrollTop = 0;
      updateReadingProgress();
    }
  }

  function isWikipediaRandomSite(site) {
    return Boolean(site && site.kind === "wikipedia_random");
  }

  function getActiveArticleList() {
    return state.readerOrigin === "search" ? state.search.results : state.articles;
  }

  function getSiteNameById(siteId) {
    if (!siteId) return "";
    const found = state.sites.find((s) => s.id === siteId);
    return found ? found.name || "" : "";
  }

  function updateTopbarTitle() {
    if (state.view === "sites") {
      el.topbarTitle.textContent = t("appName");
      el.topbarSubtitle.classList.add("hidden");
    } else if (state.view === "articles") {
      el.topbarTitle.textContent = state.currentSite
        ? state.currentSite.name
        : t("sitesTitle");
      el.topbarSubtitle.textContent = t(
        "articlesCount",
        state.articles.length,
        state.articles.filter((a) => !a.isRead).length
      );
      el.topbarSubtitle.classList.remove("hidden");
    } else if (state.view === "reader") {
      const fromSearch = state.readerOrigin === "search";
      const activeList = getActiveArticleList();
      if (fromSearch) {
        const siteName =
          state.currentArticle && state.currentArticle.siteId
            ? getSiteNameById(state.currentArticle.siteId)
            : "";
        el.topbarTitle.textContent = siteName || t("searchTitle");
      } else {
        el.topbarTitle.textContent = state.currentSite
          ? state.currentSite.name
          : t("appName");
      }
      if (!fromSearch && isWikipediaRandomSite(state.currentSite)) {
        if (state.currentArticleIndex >= 0) {
          el.topbarSubtitle.textContent = `#${state.currentArticleIndex + 1}`;
          el.topbarSubtitle.classList.remove("hidden");
        } else {
          el.topbarSubtitle.classList.add("hidden");
        }
      } else if (state.currentArticleIndex >= 0 && activeList.length > 0) {
        el.topbarSubtitle.textContent = `${state.currentArticleIndex + 1} / ${activeList.length}`;
        el.topbarSubtitle.classList.remove("hidden");
      } else {
        el.topbarSubtitle.classList.add("hidden");
      }
    }
  }

  function updateReadingProgress() {
    if (state.view !== "reader") return;
    const maxScroll = el.mainScroll.scrollHeight - el.mainScroll.clientHeight;
    const ratio = maxScroll > 0 ? Math.min(1, Math.max(0, el.mainScroll.scrollTop / maxScroll)) : 1;
    el.readingProgressFill.style.width = `${(ratio * 100).toFixed(1)}%`;
  }

  // --- Boot & Login ---

  function extractHashToken() {
    try {
      const raw = (window.location.hash || "").replace(/^#/, "");
      if (!raw) return "";
      const params = new URLSearchParams(raw);
      const tok = (params.get("token") || "").trim();
      if (tok) {
        const cleanUrl = window.location.pathname + window.location.search;
        window.history.replaceState(null, "", cleanUrl);
      }
      return tok;
    } catch (_) {
      return "";
    }
  }

  async function checkAuthAndBoot() {
    const hashToken = extractHashToken();
    if (hashToken) {
      state.token = hashToken;
      storageSet(STORAGE_TOKEN_KEY, hashToken);
    } else {
      state.token = storageGet(STORAGE_TOKEN_KEY, "").trim();
    }
    showBootScreen(t("connecting"), false);
    try {
      const res = await fetch("/api/health", {
        headers: authHeaders(),
      });
      if (res.status === 401) {
        showLoginScreen("");
        return;
      }
      if (!res.ok) {
        showBootScreen(`${t("networkError")} (HTTP ${res.status})`, true);
        return;
      }
      await enterAuthenticatedApp();
    } catch (_) {
      showBootScreen(t("networkError"), true);
    }
  }

  async function enterAuthenticatedApp() {
    showAppShell();
    setView("sites");
    await Promise.all([loadSites(false), loadAIStatus(), populateTTSVoices()]);
  }

  async function handleLoginSubmit(ev) {
    ev.preventDefault();
    const candidate = el.inputApiToken.value.trim();
    el.loginError.classList.add("hidden");
    el.btnLoginSubmit.disabled = true;
    el.btnLoginSubmit.textContent = t("signingIn");

    try {
      const res = await fetch("/api/health", {
        headers: authHeaders({}, candidate),
      });
      if (res.status === 401) {
        el.loginError.textContent = t("invalidToken");
        el.loginError.classList.remove("hidden");
        return;
      }
      if (!res.ok) {
        el.loginError.textContent = `${t("networkError")} (HTTP ${res.status})`;
        el.loginError.classList.remove("hidden");
        return;
      }
      state.token = candidate;
      storageSet(STORAGE_TOKEN_KEY, candidate);
      await enterAuthenticatedApp();
    } catch (_) {
      el.loginError.textContent = t("networkError");
      el.loginError.classList.remove("hidden");
    } finally {
      el.btnLoginSubmit.disabled = false;
      el.btnLoginSubmit.textContent = t("saveAndSignIn");
    }
  }

  function handleLogout() {
    abortAIStream();
    stopTTS();
    abortSearchRequest();
    closeSheets();
    storageRemove(STORAGE_TOKEN_KEY);
    state.token = "";
    state.sites = [];
    state.articles = [];
    state.currentSite = null;
    state.currentArticle = null;
    state.currentArticleIndex = -1;
    state.readerOrigin = "articles";
    state.search.query = "";
    state.search.results = [];
    state.search.total = 0;
    state.search.hasSearched = false;
    showLoginScreen("");
    showToast(t("loggedOut"));
  }

  // --- Data Loading ---

  async function loadAIStatus() {
    try {
      const data = await apiRequest("/api/ai/status");
      state.aiStatus = {
        enabled: Boolean(data.enabled),
        model: data.model || "",
        customPrompts: Array.isArray(data.customPrompts) ? data.customPrompts : [],
      };
      updateSettingsAIInfo();
    } catch (_) {
      // Non-fatal
    }
  }

  function updateSettingsAIInfo() {
    if (state.aiStatus.enabled) {
      el.settingsAiInfo.textContent = t("aiReady", state.aiStatus.model || "LLM");
    } else {
      el.settingsAiInfo.textContent = t("aiDisabledShort");
    }
  }

  async function loadSites(showFeedback = false) {
    if (state.refreshing) return;
    state.refreshing = true;
    el.btnRefresh.classList.add("spinning");
    try {
      const data = await apiRequest("/api/sites");
      state.sites = Array.isArray(data.sites) ? data.sites : [];
      renderSites();
      if (showFeedback) {
        showToast(t("refreshed"));
      }
    } catch (err) {
      if (err.status !== 401) {
        showToast(err.message || t("networkError"));
      }
    } finally {
      state.refreshing = false;
      el.btnRefresh.classList.remove("spinning");
    }
  }

  function renderSites() {
    el.sitesList.textContent = "";
    if (!state.sites.length) {
      el.sitesEmpty.textContent = t("sitesEmpty");
      el.sitesEmpty.classList.remove("hidden");
      return;
    }
    el.sitesEmpty.classList.add("hidden");

    const frag = document.createDocumentFragment();
    for (const site of state.sites) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "site-card";
      btn.setAttribute("role", "listitem");
      btn.addEventListener("click", () => openSite(site));

      const main = document.createElement("div");
      main.className = "site-main";

      const nameRow = document.createElement("div");
      nameRow.className = "site-name-row";

      const nameEl = document.createElement("span");
      nameEl.className = "site-name";
      nameEl.textContent = site.name || site.url;
      nameRow.appendChild(nameEl);

      if (site.titleAiPrompt || site.contentAiPrompt) {
        const aiTag = document.createElement("span");
        aiTag.className = "tag tag-ai";
        aiTag.textContent = t("aiBadge");
        nameRow.appendChild(aiTag);
      }

      const isWiki = isWikipediaRandomSite(site);
      const meta = document.createElement("div");
      meta.className = "site-meta";
      const countSpan = document.createElement("span");
      countSpan.textContent = isWiki
        ? t("wikiRandomSubtitle")
        : t("articlesCount", site.articleCount || 0, site.unreadCount || 0);
      meta.appendChild(countSpan);

      if (site.lastFetchedAt) {
        const timeSpan = document.createElement("span");
        timeSpan.textContent = formatDate(site.lastFetchedAt);
        meta.appendChild(timeSpan);
      }
      if (site.lastError) {
        const errSpan = document.createElement("span");
        errSpan.className = "site-error";
        errSpan.textContent = site.lastError;
        meta.appendChild(errSpan);
      }

      main.appendChild(nameRow);
      main.appendChild(meta);

      const right = document.createElement("div");
      right.className = "site-right";

      const badge = document.createElement("span");
      const unread = site.unreadCount || 0;
      if (isWiki) {
        badge.className = "count-badge";
        badge.textContent = "∞";
      } else {
        badge.className = "count-badge" + (unread > 0 ? " has-unread" : "");
        badge.textContent = String(unread > 0 ? unread : site.articleCount || 0);
      }
      right.appendChild(badge);

      const chev = document.createElement("span");
      chev.className = "chevron";
      chev.setAttribute("aria-hidden", "true");
      chev.textContent = "›";
      right.appendChild(chev);

      btn.appendChild(main);
      btn.appendChild(right);
      frag.appendChild(btn);
    }
    el.sitesList.appendChild(frag);
  }

  async function openSite(site) {
    state.currentSite = site;
    state.articles = [];
    state.currentArticleIndex = -1;
    state.scrollPositions.articles = 0;
    if (isWikipediaRandomSite(site)) {
      await openNextRandomWikipedia();
      return;
    }
    setView("articles");
    renderArticles();
    await loadArticles(site.id, false);
  }

  async function openNextRandomWikipedia({ keepTTS = false } = {}) {
    const site = state.currentSite;
    if (!site || !isWikipediaRandomSite(site)) return false;
    if (!keepTTS) stopTTS();
    abortAIStream();
    closeSheets();

    const loadSeq = ++state.articleLoadSeq;
    state.readerOrigin = "articles";
    state.viewingAI = { active: false, label: "", title: "", text: "" };
    state.currentArticle = {
      id: 0,
      siteId: site.id,
      title: site.name || t("wikiRandomSubtitle"),
      url: "",
      author: "",
      publishedAt: "",
      summary: "",
      contentText: "",
      imageUrl: "",
    };

    setView("reader");
    renderReaderShell(state.currentArticle, true);

    try {
      const data = await apiRequest(`/api/sites/${site.id}/next-random`, {
        method: "POST",
      });
      if (loadSeq !== state.articleLoadSeq) return;
      const full = data.article;
      if (!full) throw new Error(t("noContent"));

      const existingIdx = state.articles.findIndex((a) => a.id === full.id);
      if (existingIdx >= 0) {
        state.articles[existingIdx] = full;
        state.currentArticleIndex = existingIdx;
      } else {
        state.articles.push(full);
        state.currentArticleIndex = state.articles.length - 1;
      }
      state.currentArticle = full;

      if (full.aiContent) {
        state.viewingAI = {
          active: true,
          label: t("aiProcessedLabel"),
          title: full.aiTitle || full.title,
          text: full.aiContent,
        };
      }

      renderReaderShell(full, false);
      markArticleRead(full.id);

      if (full.aiContentPending) {
        startArticleAI("site_content");
      }
      return true;
    } catch (err) {
      if (loadSeq !== state.articleLoadSeq) return false;
      el.readerLoading.classList.add("hidden");
      el.btnNextArticle.disabled = false;
      if (err.status !== 401) {
        showToast(err.message || t("networkError"));
      }
      return false;
    }
  }

  let aiTitlePollTimer = null;

  function stopAITitlePoll() {
    if (aiTitlePollTimer) {
      clearTimeout(aiTitlePollTimer);
      aiTitlePollTimer = null;
    }
  }

  function scheduleAITitlePoll(siteId, remaining = 12) {
    stopAITitlePoll();
    if (remaining <= 0) return;
    if (state.view !== "articles" || !state.currentSite || state.currentSite.id !== siteId) return;
    if (!state.currentSite.titleAiPrompt) return;
    if (!state.articles.some((a) => !a.aiTitle)) return;

    aiTitlePollTimer = setTimeout(async () => {
      aiTitlePollTimer = null;
      if (state.view !== "articles" || !state.currentSite || state.currentSite.id !== siteId) return;
      try {
        const data = await apiRequest(`/api/sites/${siteId}/articles?limit=50&offset=0`, { method: "GET" });
        if (state.view !== "articles" || !state.currentSite || state.currentSite.id !== siteId) return;
        const fresh = Array.isArray(data.articles) ? data.articles : [];
        const changed =
          fresh.length !== state.articles.length ||
          fresh.some((a, i) => a.id !== state.articles[i]?.id || (a.aiTitle || "") !== (state.articles[i]?.aiTitle || "") || Boolean(a.hasAiContent) !== Boolean(state.articles[i]?.hasAiContent));
        if (changed) {
          const prevScroll = el.mainScroll.scrollTop;
          state.articles = fresh;
          renderArticles();
          el.mainScroll.scrollTop = prevScroll;
        }
        if (state.articles.some((a) => !a.aiTitle)) {
          scheduleAITitlePoll(siteId, remaining - 1);
        }
      } catch (_) {
        // Ignore transient poll errors
      }
    }, 2500);
  }

  async function loadArticles(siteId, forceRefresh = false) {
    if (state.refreshing) return;
    stopAITitlePoll();
    state.refreshing = true;
    el.btnRefresh.classList.add("spinning");
    try {
      const endpoint = forceRefresh
        ? `/api/sites/${siteId}/refresh`
        : `/api/sites/${siteId}/articles?limit=50&offset=0`;
      const data = await apiRequest(endpoint, {
        method: forceRefresh ? "POST" : "GET",
      });
      if (data.site) {
        state.currentSite = data.site;
        const idx = state.sites.findIndex((s) => s.id === data.site.id);
        if (idx >= 0) state.sites[idx] = data.site;
      }
      state.articles = Array.isArray(data.articles) ? data.articles : [];
      renderArticles();
      updateTopbarTitle();
      if (forceRefresh) {
        showToast(t("refreshed"));
      }
      scheduleAITitlePoll(siteId);
    } catch (err) {
      if (err.status !== 401) {
        showToast(err.message || t("networkError"));
      }
    } finally {
      state.refreshing = false;
      el.btnRefresh.classList.remove("spinning");
    }
  }

  function renderArticles() {
    el.articlesList.textContent = "";
    if (!state.articles.length) {
      el.articlesEmpty.textContent = state.refreshing ? t("refreshing") : t("articlesEmpty");
      el.articlesEmpty.classList.remove("hidden");
      return;
    }
    el.articlesEmpty.classList.add("hidden");

    const frag = document.createDocumentFragment();
    const isCollection = Boolean(state.currentSite && state.currentSite.kind === "collection");
    state.articles.forEach((article, idx) => {
      const item = document.createElement("button");
      item.type = "button";
      item.className = "article-item" + (article.isRead ? " is-read" : "");
      item.setAttribute("role", "listitem");
      item.addEventListener("click", () => openArticleByIndex(idx, "articles"));

      const top = document.createElement("div");
      top.className = "article-top";

      const dot = document.createElement("span");
      dot.className = "read-dot";
      dot.setAttribute("aria-hidden", "true");
      top.appendChild(dot);

      const title = document.createElement("span");
      title.className = "article-title";
      title.textContent = article.aiTitle || article.title || "(Untitled)";
      top.appendChild(title);
      item.appendChild(top);

      if (article.summary) {
        const sum = document.createElement("p");
        sum.className = "article-summary";
        sum.textContent = article.summary;
        item.appendChild(sum);
      }

      const metaRow = document.createElement("div");
      metaRow.className = "article-meta-row";

      if (isCollection) {
        const siteName = article.siteName || getSiteNameById(article.siteId);
        if (siteName) {
          const siteBadge = document.createElement("span");
          siteBadge.className = "tag tag-site";
          siteBadge.textContent = siteName;
          metaRow.appendChild(siteBadge);
        }
      }

      if (article.aiTitle || article.hasAiContent) {
        const aiBadge = document.createElement("span");
        aiBadge.className = "tag tag-ai";
        aiBadge.textContent = `[${t("aiBadge")}]`;
        metaRow.appendChild(aiBadge);
      }

      if (article.hasImage) {
        const imgBadge = document.createElement("span");
        imgBadge.className = "tag tag-img";
        imgBadge.textContent = "IMG";
        metaRow.appendChild(imgBadge);
      }

      if (article.publishedAt) {
        const dt = document.createElement("span");
        dt.textContent = formatDate(article.publishedAt);
        metaRow.appendChild(dt);
      }

      if (article.author) {
        const author = document.createElement("span");
        author.textContent = article.author;
        metaRow.appendChild(author);
      }

      item.appendChild(metaRow);
      frag.appendChild(item);
    });

    el.articlesList.appendChild(frag);
  }

  // --- Search ---

  function loadRecentSearches() {
    try {
      const raw = storageGet(STORAGE_RECENT_SEARCH_KEY, "[]");
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        state.search.recent = parsed
          .filter((item) => typeof item === "string" && item.trim().length > 0)
          .slice(0, MAX_RECENT_SEARCHES);
      }
    } catch (_) {
      state.search.recent = [];
    }
  }

  function persistRecentSearches() {
    storageSet(STORAGE_RECENT_SEARCH_KEY, JSON.stringify(state.search.recent));
  }

  function saveRecentSearch(query) {
    const trimmed = (query || "").trim();
    if (!trimmed) return;
    const filtered = state.search.recent.filter(
      (item) => item.toLowerCase() !== trimmed.toLowerCase()
    );
    state.search.recent = [trimmed, ...filtered].slice(0, MAX_RECENT_SEARCHES);
    persistRecentSearches();
  }

  function removeRecentSearch(query) {
    state.search.recent = state.search.recent.filter((item) => item !== query);
    persistRecentSearches();
    renderRecentSearches();
  }

  function clearRecentSearches() {
    state.search.recent = [];
    persistRecentSearches();
    renderRecentSearches();
  }

  function abortSearchRequest() {
    if (state.search.debounceTimer) {
      clearTimeout(state.search.debounceTimer);
      state.search.debounceTimer = null;
    }
    if (state.search.controller) {
      try {
        state.search.controller.abort();
      } catch (_) {}
      state.search.controller = null;
    }
    state.search.loading = false;
    state.search.loadingMore = false;
  }

  function escapeRegExp(str) {
    return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  function appendHighlightedText(parent, text, query) {
    const content = text || "";
    const terms = Array.from(
      new Set(
        (query || "")
          .trim()
          .split(/\s+/)
          .filter((w) => w.length > 0)
      )
    )
      .slice(0, 8)
      .sort((a, b) => b.length - a.length);

    if (!terms.length || !content) {
      parent.textContent = content;
      return;
    }

    const regex = new RegExp(`(${terms.map(escapeRegExp).join("|")})`, "gi");
    let lastIndex = 0;
    let match;
    while ((match = regex.exec(content)) !== null) {
      if (match.index > lastIndex) {
        parent.appendChild(document.createTextNode(content.slice(lastIndex, match.index)));
      }
      const mark = document.createElement("mark");
      mark.className = "search-highlight";
      mark.textContent = match[0];
      parent.appendChild(mark);
      lastIndex = regex.lastIndex;
      if (match[0].length === 0) {
        regex.lastIndex += 1;
      }
    }
    if (lastIndex < content.length) {
      parent.appendChild(document.createTextNode(content.slice(lastIndex)));
    }
  }

  function updateSearchInputPlaceholder() {
    if (state.search.scopeSiteId && state.search.contextSiteName) {
      el.inputSearch.placeholder = t("searchInSitePlaceholder", state.search.contextSiteName);
    } else {
      el.inputSearch.placeholder = t("searchPlaceholder");
    }
  }

  function openSearchView() {
    closeSheets();
    if (state.view === "search") {
      try {
        el.inputSearch.focus();
        el.inputSearch.select();
      } catch (_) {}
      return;
    }

    abortSearchRequest();
    state.searchOrigin = state.view === "articles" ? "articles" : "sites";

    const canScopeToSite =
      state.view === "articles" &&
      state.currentSite &&
      state.currentSite.kind !== "collection" &&
      !isWikipediaRandomSite(state.currentSite);

    state.search.contextSiteId = canScopeToSite ? state.currentSite.id : null;
    state.search.contextSiteName = canScopeToSite ? state.currentSite.name || "" : "";
    state.search.scopeSiteId = canScopeToSite ? state.currentSite.id : null;
    state.search.query = "";
    state.search.results = [];
    state.search.total = 0;
    state.search.hasSearched = false;
    state.scrollPositions.search = 0;

    el.inputSearch.value = "";
    el.btnSearchClear.classList.add("hidden");
    updateSearchInputPlaceholder();

    renderSearchFilters();
    renderRecentSearches();
    renderSearchResults();
    setView("search");

    setTimeout(() => {
      try {
        el.inputSearch.focus();
      } catch (_) {}
    }, 30);
  }

  function renderSearchFilters() {
    el.searchFilters.textContent = "";
    const frag = document.createDocumentFragment();

    const addChip = (label, isActive, onClick) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "chip" + (isActive ? " active" : "");
      btn.setAttribute("aria-pressed", isActive ? "true" : "false");
      btn.textContent = label;
      btn.addEventListener("click", onClick);
      frag.appendChild(btn);
    };

    const addDivider = () => {
      const div = document.createElement("span");
      div.className = "chip-divider";
      div.setAttribute("aria-hidden", "true");
      frag.appendChild(div);
    };

    if (state.search.contextSiteId) {
      addChip(state.search.contextSiteName, state.search.scopeSiteId === state.search.contextSiteId, () => {
        if (state.search.scopeSiteId === state.search.contextSiteId) return;
        state.search.scopeSiteId = state.search.contextSiteId;
        updateSearchInputPlaceholder();
        renderSearchFilters();
        if (state.search.query.trim()) runSearch(false);
      });
      addChip(t("searchAllSites"), state.search.scopeSiteId === null, () => {
        if (state.search.scopeSiteId === null) return;
        state.search.scopeSiteId = null;
        updateSearchInputPlaceholder();
        renderSearchFilters();
        if (state.search.query.trim()) runSearch(false);
      });
      addDivider();
    }

    addChip(t("searchUnreadOnly"), state.search.unreadOnly, () => {
      state.search.unreadOnly = !state.search.unreadOnly;
      renderSearchFilters();
      if (state.search.query.trim()) runSearch(false);
    });

    addDivider();

    const timeOptions = [
      { value: "", label: t("searchAnyTime") },
      { value: "24h", label: t("search24h") },
      { value: "7d", label: t("search7d") },
      { value: "30d", label: t("search30d") },
    ];
    for (const opt of timeOptions) {
      addChip(opt.label, state.search.since === opt.value, () => {
        if (state.search.since === opt.value) return;
        state.search.since = opt.value;
        renderSearchFilters();
        if (state.search.query.trim()) runSearch(false);
      });
    }

    el.searchFilters.appendChild(frag);
  }

  function renderRecentSearches() {
    el.searchRecent.textContent = "";
    const showRecent = !state.search.query.trim() && state.search.recent.length > 0;
    el.searchRecent.classList.toggle("hidden", !showRecent);
    if (!showRecent) return;

    const header = document.createElement("div");
    header.className = "recent-header";

    const title = document.createElement("span");
    title.className = "recent-title";
    title.textContent = t("searchRecent");
    header.appendChild(title);

    const clearBtn = document.createElement("button");
    clearBtn.type = "button";
    clearBtn.className = "recent-clear-all";
    clearBtn.textContent = t("searchClearAll");
    clearBtn.addEventListener("click", clearRecentSearches);
    header.appendChild(clearBtn);

    const chips = document.createElement("div");
    chips.className = "recent-chips";

    for (const item of state.search.recent) {
      const wrap = document.createElement("span");
      wrap.className = "recent-chip";

      const queryBtn = document.createElement("button");
      queryBtn.type = "button";
      queryBtn.className = "recent-chip-btn";
      queryBtn.textContent = item;
      queryBtn.addEventListener("click", () => {
        el.inputSearch.value = item;
        state.search.query = item;
        el.btnSearchClear.classList.remove("hidden");
        renderRecentSearches();
        runSearch(false);
      });
      wrap.appendChild(queryBtn);

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "recent-chip-remove";
      delBtn.setAttribute("aria-label", `Remove ${item}`);
      delBtn.textContent = "×";
      delBtn.addEventListener("click", () => removeRecentSearch(item));
      wrap.appendChild(delBtn);

      chips.appendChild(wrap);
    }

    el.searchRecent.appendChild(header);
    el.searchRecent.appendChild(chips);
  }

  function scheduleSearch(immediate = false) {
    if (state.search.debounceTimer) {
      clearTimeout(state.search.debounceTimer);
      state.search.debounceTimer = null;
    }

    const q = el.inputSearch.value.trim();
    state.search.query = q;
    el.btnSearchClear.classList.toggle("hidden", el.inputSearch.value.length === 0);

    if (!q) {
      abortSearchRequest();
      state.search.results = [];
      state.search.total = 0;
      state.search.hasSearched = false;
      renderRecentSearches();
      renderSearchResults();
      return;
    }

    renderRecentSearches();
    if (immediate) {
      runSearch(false);
    } else {
      state.search.debounceTimer = setTimeout(() => {
        state.search.debounceTimer = null;
        runSearch(false);
      }, 250);
    }
  }

  async function runSearch(append = false) {
    const q = state.search.query.trim();
    if (!q) return;

    if (!append) {
      abortSearchRequest();
      state.search.loading = true;
      state.search.loadingMore = false;
    } else {
      if (state.search.loading || state.search.loadingMore) return;
      state.search.loadingMore = true;
    }

    const controller = new AbortController();
    state.search.controller = controller;
    renderSearchStatus();
    renderSearchMoreButton();

    const offset = append ? state.search.results.length : 0;
    const params = new URLSearchParams({
      q,
      limit: String(SEARCH_PAGE_LIMIT),
      offset: String(offset),
    });
    if (state.search.scopeSiteId) {
      params.set("sites", String(state.search.scopeSiteId));
    }
    if (state.search.unreadOnly) {
      params.set("read", "unread");
    }
    if (state.search.since) {
      params.set("since", state.search.since);
    }

    try {
      const data = await apiRequest(`/api/articles/search?${params.toString()}`, {
        signal: controller.signal,
      });
      if (state.search.controller !== controller) return;

      const batch = Array.isArray(data.articles) ? data.articles : [];
      state.search.total = typeof data.total === "number" ? data.total : batch.length;
      state.search.results = append ? state.search.results.concat(batch) : batch;
      state.search.hasSearched = true;
    } catch (err) {
      if (err && err.name === "AbortError") return;
      if (err && err.status !== 401) {
        showToast(err.message || t("networkError"));
      }
    } finally {
      if (state.search.controller === controller) {
        state.search.controller = null;
        state.search.loading = false;
        state.search.loadingMore = false;
        renderSearchResults();
      }
    }
  }

  function renderSearchStatus() {
    el.searchStatus.textContent = "";
    if (!state.search.query.trim()) {
      el.searchStatus.classList.add("hidden");
      return;
    }
    if (state.search.loading) {
      el.searchStatus.classList.remove("hidden");
      const sp = document.createElement("span");
      sp.className = "mini-spinner";
      sp.setAttribute("aria-hidden", "true");
      el.searchStatus.appendChild(sp);
      el.searchStatus.appendChild(document.createTextNode(t("searching")));
      return;
    }
    if (state.search.hasSearched) {
      el.searchStatus.classList.remove("hidden");
      el.searchStatus.textContent = t("searchTotalCount", state.search.total);
      return;
    }
    el.searchStatus.classList.add("hidden");
  }

  function renderSearchMoreButton() {
    const remaining = Math.max(0, state.search.total - state.search.results.length);
    const showMore =
      state.search.hasSearched &&
      !state.search.loading &&
      state.search.results.length > 0 &&
      remaining > 0;
    el.searchMoreWrap.classList.toggle("hidden", !showMore);
    if (showMore) {
      el.btnSearchMore.disabled = state.search.loadingMore;
      el.btnSearchMore.textContent = state.search.loadingMore
        ? t("searchLoadingMore")
        : t("searchLoadMore", remaining);
    }
  }

  function renderSearchResults() {
    renderSearchStatus();
    el.searchResults.textContent = "";

    const q = state.search.query.trim();
    if (!q) {
      el.searchMoreWrap.classList.add("hidden");
      if (state.search.recent.length === 0) {
        el.searchEmpty.textContent = t("searchHint");
        el.searchEmpty.classList.remove("hidden");
      } else {
        el.searchEmpty.classList.add("hidden");
      }
      return;
    }

    if (state.search.loading && state.search.results.length === 0) {
      el.searchEmpty.classList.add("hidden");
      el.searchMoreWrap.classList.add("hidden");
      return;
    }

    if (!state.search.results.length) {
      el.searchEmpty.textContent = t("searchNoResults");
      el.searchEmpty.classList.remove("hidden");
      el.searchMoreWrap.classList.add("hidden");
      return;
    }

    el.searchEmpty.classList.add("hidden");
    const frag = document.createDocumentFragment();
    const showSiteBadge = !state.search.scopeSiteId;

    state.search.results.forEach((article, idx) => {
      const item = document.createElement("button");
      item.type = "button";
      item.className = "article-item" + (article.isRead ? " is-read" : "");
      item.setAttribute("role", "listitem");
      item.addEventListener("click", () => {
        saveRecentSearch(q);
        openArticleByIndex(idx, "search");
      });

      const top = document.createElement("div");
      top.className = "article-top";

      const dot = document.createElement("span");
      dot.className = "read-dot";
      dot.setAttribute("aria-hidden", "true");
      top.appendChild(dot);

      const title = document.createElement("span");
      title.className = "article-title";
      appendHighlightedText(title, article.aiTitle || article.title || "(Untitled)", q);
      top.appendChild(title);
      item.appendChild(top);

      if (article.summary) {
        const sum = document.createElement("p");
        sum.className = "article-summary";
        appendHighlightedText(sum, article.summary, q);
        item.appendChild(sum);
      }

      const metaRow = document.createElement("div");
      metaRow.className = "article-meta-row";

      if (showSiteBadge) {
        const siteName = article.siteName || getSiteNameById(article.siteId);
        if (siteName) {
          const siteBadge = document.createElement("span");
          siteBadge.className = "tag tag-site";
          siteBadge.textContent = siteName;
          metaRow.appendChild(siteBadge);
        }
      }

      if (article.aiTitle || article.hasAiContent) {
        const aiBadge = document.createElement("span");
        aiBadge.className = "tag tag-ai";
        aiBadge.textContent = `[${t("aiBadge")}]`;
        metaRow.appendChild(aiBadge);
      }

      if (article.hasImage) {
        const imgBadge = document.createElement("span");
        imgBadge.className = "tag tag-img";
        imgBadge.textContent = "IMG";
        metaRow.appendChild(imgBadge);
      }

      if (article.publishedAt) {
        const dt = document.createElement("span");
        dt.textContent = formatDate(article.publishedAt);
        metaRow.appendChild(dt);
      }

      if (article.author) {
        const author = document.createElement("span");
        author.textContent = article.author;
        metaRow.appendChild(author);
      }

      item.appendChild(metaRow);
      frag.appendChild(item);
    });

    el.searchResults.appendChild(frag);
    renderSearchMoreButton();
  }

  // --- Reader & Article Loading ---

  async function openArticleByIndex(index, origin = null, { keepTTS = false } = {}) {
    if (origin) {
      state.readerOrigin = origin;
    }
    const list = getActiveArticleList();
    if (index < 0 || index >= list.length) return false;
    if (!keepTTS) stopTTS();
    abortAIStream();
    closeSheets();

    const loadSeq = ++state.articleLoadSeq;
    const summaryItem = list[index];
    state.currentArticleIndex = index;
    state.currentArticle = Object.assign({}, summaryItem);
    state.viewingAI = { active: false, label: "", title: "", text: "" };

    setView("reader");
    renderReaderShell(state.currentArticle, true);

    try {
      const colParam =
        state.readerOrigin !== "search" &&
        state.currentSite &&
        state.currentSite.kind === "collection"
          ? `?collection_id=${encodeURIComponent(state.currentSite.id)}`
          : "";
      const data = await apiRequest(`/api/articles/${summaryItem.id}${colParam}`);
      if (loadSeq !== state.articleLoadSeq) return;

      const full = data.article || summaryItem;
      state.currentArticle = full;

      if (full.aiContent) {
        state.viewingAI = {
          active: true,
          label: t("aiProcessedLabel"),
          title: full.aiTitle || full.title,
          text: full.aiContent,
        };
      }

      renderReaderShell(full, false);
      markArticleRead(full.id);

      if (full.aiContentPending) {
        startArticleAI("site_content");
      }
      return true;
    } catch (err) {
      if (loadSeq !== state.articleLoadSeq) return false;
      el.readerLoading.classList.add("hidden");
      if (err.status !== 401) {
        showToast(err.message || t("networkError"));
      }
      return false;
    }
  }

  function renderReaderBadges(article) {
    el.readerBadges.textContent = "";
    const showSiteChip =
      state.readerOrigin === "search" ||
      Boolean(state.currentSite && state.currentSite.kind === "collection");
    if (showSiteChip && article) {
      const siteName = article.siteName || getSiteNameById(article.siteId);
      if (siteName) {
        const siteBadge = document.createElement("span");
        siteBadge.className = "tag tag-site";
        siteBadge.textContent = siteName;
        el.readerBadges.appendChild(siteBadge);
      }
    }
    if (state.viewingAI.active) {
      const badge = document.createElement("span");
      badge.className = "tag tag-ai";
      badge.textContent = state.viewingAI.label || t("aiProcessedLabel");
      el.readerBadges.appendChild(badge);
    }
  }

  function renderReaderShell(article, isLoading) {
    const showAI = state.viewingAI.active;
    const displayTitle = showAI
      ? state.viewingAI.title || article.aiTitle || article.title
      : article.aiTitle || article.title || "(Untitled)";

    el.readerTitle.textContent = displayTitle;

    // Badges
    renderReaderBadges(article);

    // Meta info
    const metaParts = [];
    if (article.publishedAt) metaParts.push(formatDate(article.publishedAt));
    if (article.author) metaParts.push(article.author);
    el.readerMetaInfo.textContent = metaParts.join(" · ");

    if (article.url) {
      el.readerOriginalLink.href = article.url;
      el.readerOriginalLink.textContent = `${t("openOriginal")} ↗`;
      el.readerOriginalLink.classList.remove("hidden");
      el.btnOpenOriginal.href = article.url;
      el.btnOpenOriginal.classList.remove("hidden");
    } else {
      el.readerOriginalLink.classList.add("hidden");
      el.btnOpenOriginal.classList.add("hidden");
    }

    // Hero image
    if (article.imageUrl) {
      el.readerHero.src = buildImageUrl(article.imageUrl);
      el.readerHero.alt = displayTitle;
      el.readerHeroWrap.classList.remove("hidden");
    } else {
      el.readerHeroWrap.classList.add("hidden");
      el.readerHero.removeAttribute("src");
    }

    el.readerLoading.classList.toggle("hidden", !isLoading);

    const bodyText = showAI
      ? state.viewingAI.text
      : article.aiContent || article.contentText || article.summary || "";

    if (!isLoading || bodyText) {
      renderTextParagraphs(el.readerBody, bodyText);
    } else {
      el.readerBody.textContent = "";
    }

    // Footer prev/next buttons
    const fromSearch = state.readerOrigin === "search";
    const activeList = getActiveArticleList();
    const isWiki = !fromSearch && isWikipediaRandomSite(state.currentSite);
    el.btnPrevArticle.disabled = state.currentArticleIndex <= 0;
    el.btnNextArticle.disabled = isWiki
      ? isLoading
      : state.currentArticleIndex < 0 ||
        state.currentArticleIndex >= activeList.length - 1;
    el.btnNextArticle.textContent = isWiki ? t("nextRandom") : t("nextArticle");
    el.btnBackListFooter.textContent = fromSearch
      ? t("backToSearch")
      : isWiki
      ? t("backToSites")
      : t("backToList");

    updateTopbarTitle();
    updateReadingProgress();
  }

  function markArticleRead(articleId) {
    let changedUnreadSiteId = null;
    const item = state.articles.find((a) => a.id === articleId);
    if (item && !item.isRead) {
      item.isRead = true;
      changedUnreadSiteId = item.siteId || (state.currentSite && state.currentSite.id) || null;
      renderArticles();
    }
    const searchItem = state.search.results.find((a) => a.id === articleId);
    if (searchItem && !searchItem.isRead) {
      searchItem.isRead = true;
      if (!changedUnreadSiteId) {
        changedUnreadSiteId = searchItem.siteId || null;
      }
      renderSearchResults();
    }
    if (changedUnreadSiteId) {
      const site = state.sites.find((s) => s.id === changedUnreadSiteId);
      if (site && site.unreadCount > 0) {
        site.unreadCount -= 1;
      } else if (state.currentSite && state.currentSite.id === changedUnreadSiteId && state.currentSite.unreadCount > 0) {
        state.currentSite.unreadCount -= 1;
      }
      renderSites();
    }
    fetch(`/api/articles/${articleId}/read`, {
      method: "POST",
      headers: authHeaders(),
    }).catch(() => {});
  }

  function openAdjacentArticle(delta) {
    if (state.view !== "reader") return;
    const activeList = getActiveArticleList();
    const target = state.currentArticleIndex + delta;
    if (target < 0) {
      showToast(t("firstArticle"), 1500);
      return;
    }
    if (target >= activeList.length) {
      if (state.readerOrigin !== "search" && isWikipediaRandomSite(state.currentSite)) {
        openNextRandomWikipedia();
        return;
      }
      showToast(t("lastArticle"), 1500);
      return;
    }
    openArticleByIndex(target);
  }

  function goBack() {
    if (state.openSheet) {
      closeSheets();
      return;
    }
    if (state.view === "reader") {
      abortAIStream();
      if (state.readerOrigin === "search") {
        setView("search");
      } else if (isWikipediaRandomSite(state.currentSite)) {
        setView("sites");
        renderSites();
      } else {
        setView("articles");
      }
    } else if (state.view === "search") {
      abortSearchRequest();
      if (state.searchOrigin === "articles" && state.currentSite) {
        setView("articles");
      } else {
        setView("sites");
        renderSites();
      }
    } else if (state.view === "articles") {
      setView("sites");
      renderSites();
    }
  }

  // --- AI Streaming (SSE) ---

  function setAIStreamingUI(active, label = "") {
    state.aiStreaming = active;
    el.aiStreamBanner.classList.toggle("hidden", !active);
    const cleanLabel = (label || "").trim();
    const showLabel = cleanLabel && cleanLabel.toUpperCase() !== "AI";
    el.aiBannerText.textContent = showLabel ? `${cleanLabel} · ${t("aiProcessing")}` : t("aiProcessing");
  }

  function abortAIStream(notify = false) {
    if (state.aiTTSGate && !state.aiTTSGate.done) {
      state.aiTTSGate.abort();
    }
    state.aiTTSGate = null;
    if (state.aiStreamController) {
      try {
        state.aiStreamController.abort();
      } catch (_) {}
      state.aiStreamController = null;
    }
    if (state.aiStreaming) {
      setAIStreamingUI(false);
      if (notify) {
        showToast(t("aiStopped"), 1600);
      }
    }
  }

  function showOriginalArticleContent() {
    abortAIStream();
    stopTTS();
    if (!state.currentArticle) return;
    state.viewingAI = { active: false, label: "", title: "", text: "" };
    const savedScroll = el.mainScroll.scrollTop;
    const orig = state.currentArticle;
    el.readerTitle.textContent = orig.title || "(Untitled)";
    renderReaderBadges(orig);
    renderTextParagraphs(el.readerBody, orig.contentText || orig.summary || "");
    el.mainScroll.scrollTop = savedScroll;
    updateReadingProgress();
  }

  async function startArticleAI(action) {
    const article = state.currentArticle;
    if (!article) return;

    abortAIStream();
    closeSheets();

    const controller = new AbortController();
    state.aiStreamController = controller;
    setAIStreamingUI(true);

    let streamTitle = article.aiTitle || article.title || "";
    let streamLabel = t("aiProcessedLabel");
    let accumulated = "";

    const gate = new AIStreamTTSGate({
      articleId: article.id,
      action,
      title: streamTitle,
    });
    state.aiTTSGate = gate;

    // If TTS is currently reading (e.g. original text), seamlessly switch to this AI stream.
    if (ttsPlayer.isActive() && action !== "site_content") {
      ttsPlayer.restartForContentChange();
    }

    const applyStreamFrame = () => {
      const savedScroll = el.mainScroll.scrollTop;
      state.viewingAI = {
        active: true,
        label: streamLabel,
        title: streamTitle,
        text: accumulated,
      };
      el.readerTitle.textContent = streamTitle || article.title;
      renderReaderBadges(article);
      renderTextParagraphs(el.readerBody, accumulated);
      reapplyCurrentTTSHighlight({ scroll: false });
      el.mainScroll.scrollTop = savedScroll;
      updateReadingProgress();
    };

    try {
      const colId =
        state.readerOrigin !== "search" &&
        state.currentSite &&
        state.currentSite.kind === "collection"
          ? state.currentSite.id
          : 0;
      const res = await fetch(`/api/articles/${article.id}/ai`, {
        method: "POST",
        headers: authHeaders({
          "Content-Type": "application/json",
          Accept: "text/event-stream, application/json",
        }),
        body: JSON.stringify({
          action,
          lang: APP_LANG,
          stream: true,
          ...(colId ? { collectionId: colId } : {}),
        }),
        signal: controller.signal,
      });

      if (res.status === 401) {
        handleUnauthorized();
        return;
      }

      if (!res.ok) {
        let msg = `HTTP ${res.status}`;
        try {
          const errJson = await res.json();
          if (errJson && errJson.error) msg = errJson.error;
        } catch (_) {}
        throw new Error(msg);
      }

      const contentType = (res.headers.get("content-type") || "").toLowerCase();

      if (contentType.includes("text/event-stream") && res.body) {
        const reader = res.body.getReader();
        const decoder = new TextDecoder("utf-8");
        let buffer = "";

        const handleEventBlock = (block) => {
          const lines = block.split("\n");
          const dataLines = [];
          for (const line of lines) {
            if (line.startsWith("data:")) {
              dataLines.push(line.slice(5).trimStart());
            }
          }
          if (!dataLines.length) return;
          const payloadStr = dataLines.join("\n").trim();
          if (!payloadStr) return;

          let ev;
          try {
            ev = JSON.parse(payloadStr);
          } catch (_) {
            return;
          }

          if (ev.type === "meta") {
            if (ev.title) {
              streamTitle = ev.title;
              gate.setTitle(streamTitle);
            }
            if (ev.label) {
              streamLabel = ev.label;
              setAIStreamingUI(true, streamLabel);
            }
            applyStreamFrame();
          } else if (ev.type === "delta") {
            if (typeof ev.text === "string" && ev.text.length > 0) {
              accumulated += ev.text;
              gate.pushDelta(ev.text);
              applyStreamFrame();
            }
          } else if (ev.type === "done") {
            if (ev.title) {
              streamTitle = ev.title;
              gate.setTitle(streamTitle);
            }
            if (ev.label) streamLabel = ev.label;
            if (typeof ev.contentText === "string" && ev.contentText.length > 0) {
              accumulated = ev.contentText;
            }
            gate.complete(accumulated);
            applyStreamFrame();
            if (action === "site_content" && state.currentArticle && state.currentArticle.id === article.id) {
              state.currentArticle.aiContent = accumulated;
              state.currentArticle.aiContentPending = false;
              const listItem = state.articles.find((a) => a.id === article.id);
              if (listItem) {
                listItem.hasAiContent = true;
                renderArticles();
              }
              const searchItem = state.search.results.find((a) => a.id === article.id);
              if (searchItem) {
                searchItem.hasAiContent = true;
                renderSearchResults();
              }
            }
          } else if (ev.type === "error") {
            gate.fail(ev.error || "AI error");
            showToast(ev.error || "AI error", 3000);
          }
        };

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");
          let sepIdx;
          while ((sepIdx = buffer.indexOf("\n\n")) !== -1) {
            const block = buffer.slice(0, sepIdx);
            buffer = buffer.slice(sepIdx + 2);
            handleEventBlock(block);
          }
        }
        buffer += decoder.decode().replace(/\r\n/g, "\n");
        if (buffer.trim()) {
          handleEventBlock(buffer);
        }
      } else {
        // Non-streaming JSON fallback
        const data = await res.json();
        streamTitle = data.title || streamTitle;
        streamLabel = data.label || streamLabel;
        accumulated = data.contentText || "";
        gate.setTitle(streamTitle);
        gate.complete(accumulated);
        applyStreamFrame();
      }
    } catch (err) {
      if (err && err.name === "AbortError") {
        gate.abort();
        return;
      }
      gate.fail(err?.message || "AI error");
      showToast(err.message || "AI error", 3000);
    } finally {
      if (!gate.done) {
        gate.complete(accumulated);
      }
      if (state.aiStreamController === controller) {
        state.aiStreamController = null;
        setAIStreamingUI(false);
      }
    }
  }

  // --- Bottom Sheets (AI & Settings) ---

  function openAISheet() {
    if (state.view !== "reader" || !state.currentArticle) return;
    closeSheets();
    state.openSheet = "ai";

    el.sheetAITitle.textContent = t("aiSheetTitle");
    el.sheetAIActions.textContent = "";

    const aiReady = state.aiStatus.enabled;
    if (!aiReady) {
      el.sheetAINote.textContent = t("aiNotConfigured");
      el.sheetAINote.classList.remove("hidden");
    } else {
      el.sheetAINote.classList.add("hidden");
    }

    const addAction = (label, opts, onClick) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "sheet-action-btn" + (opts.variant ? ` ${opts.variant}` : "");
      btn.disabled = Boolean(opts.disabled);
      const left = document.createElement("span");
      left.textContent = label;
      btn.appendChild(left);
      if (opts.tag) {
        const right = document.createElement("span");
        right.className = "muted small";
        right.textContent = opts.tag;
        btn.appendChild(right);
      }
      btn.addEventListener("click", onClick);
      el.sheetAIActions.appendChild(btn);
    };

    if (state.aiStreaming) {
      addAction(t("aiStop"), { variant: "danger" }, () => {
        closeSheets();
        abortAIStream(true);
      });
    }

    addAction(
      t("aiTranslate"),
      { disabled: !aiReady, tag: APP_LANG.toUpperCase() },
      () => startArticleAI("translate")
    );

    addAction(
      t("aiSummarize"),
      { disabled: !aiReady },
      () => startArticleAI("summarize")
    );

    const customPrompts = Array.isArray(state.aiStatus.customPrompts)
      ? state.aiStatus.customPrompts
      : [];
    for (const cp of customPrompts) {
      if (!cp || !cp.enabled) continue;
      const idx = cp.index;
      const name = (cp.name || "").trim() || t("aiCustomDefault", idx);
      addAction(
        name,
        { disabled: !aiReady, tag: `P${idx}` },
        () => startArticleAI(`custom${idx}`)
      );
    }

    if (state.viewingAI.active) {
      addAction(t("aiViewOriginal"), { variant: "accent" }, () => {
        closeSheets();
        showOriginalArticleContent();
      });
    }

    el.sheetBackdrop.classList.remove("hidden");
    el.sheetAI.classList.remove("hidden");
  }

  function openSettingsSheet() {
    closeSheets();
    state.openSheet = "settings";
    updateSettingsAIInfo();
    syncTTSSettingsUI();
    void populateTTSVoices();
    el.sheetBackdrop.classList.remove("hidden");
    el.sheetSettings.classList.remove("hidden");
  }

  function closeSheets() {
    state.openSheet = null;
    el.sheetBackdrop.classList.add("hidden");
    el.sheetAI.classList.add("hidden");
    el.sheetSettings.classList.add("hidden");
  }

  // --- Gestures (Pull-to-Refresh, Swipe, Double-Tap, Long-Press) ---

  function initGestures() {
    const EDGE_THRESHOLD = 36;
    const PTR_THRESHOLD = 70;
    const SWIPE_THRESHOLD = 65;
    const DOUBLE_TAP_MS = 300;

    let touchStartX = 0;
    let touchStartY = 0;
    let touchActive = false;
    let ptrPulling = false;
    let ptrDistance = 0;

    let lastTapTime = 0;
    let lastTapX = 0;
    let lastTapY = 0;

    function resetPTR() {
      ptrPulling = false;
      ptrDistance = 0;
      el.ptrIndicator.classList.remove("visible", "loading");
      el.ptrIndicator.style.transform = "";
    }

    function isInteractiveTarget(target) {
      return Boolean(
        target &&
          target.closest &&
          target.closest("button, a, input, textarea, select, [role='button']")
      );
    }

    el.mainScroll.addEventListener(
      "touchstart",
      (ev) => {
        if (state.openSheet || ev.touches.length !== 1) return;
        const touch = ev.touches[0];
        touchStartX = touch.clientX;
        touchStartY = touch.clientY;
        touchActive = true;
        ptrPulling = false;
        ptrDistance = 0;
      },
      { passive: true }
    );

    el.mainScroll.addEventListener(
      "touchmove",
      (ev) => {
        if (!touchActive || ev.touches.length !== 1) return;
        const touch = ev.touches[0];
        const dx = touch.clientX - touchStartX;
        const dy = touch.clientY - touchStartY;

        // Pull-to-refresh on Sites & Articles when at top
        if (
          (state.view === "sites" || state.view === "articles") &&
          !state.refreshing &&
          el.mainScroll.scrollTop <= 0 &&
          dy > 10 &&
          Math.abs(dy) > Math.abs(dx) * 1.2
        ) {
          ptrPulling = true;
          ptrDistance = Math.min(110, dy * 0.65);
          el.ptrIndicator.classList.add("visible");
          el.ptrIndicator.style.transform = `translateY(${Math.round(ptrDistance * 0.45)}px)`;
          el.ptrLabel.textContent =
            dy >= PTR_THRESHOLD ? t("releaseToRefresh") : t("pullToRefresh");
        } else if (ptrPulling && dy <= 0) {
          resetPTR();
        }
      },
      { passive: true }
    );

    el.mainScroll.addEventListener(
      "touchend",
      (ev) => {
        if (!touchActive) return;
        touchActive = false;

        const touch = ev.changedTouches && ev.changedTouches[0];
        if (!touch) {
          resetPTR();
          return;
        }

        const dx = touch.clientX - touchStartX;
        const dy = touch.clientY - touchStartY;

        // Pull-to-refresh trigger
        if (ptrPulling) {
          const shouldRefresh = dy >= PTR_THRESHOLD && el.mainScroll.scrollTop <= 0;
          if (shouldRefresh) {
            el.ptrIndicator.classList.add("loading");
            el.ptrLabel.textContent = t("refreshing");
            const promise =
              state.view === "sites"
                ? loadSites(true)
                : state.currentSite
                ? loadArticles(state.currentSite.id, true)
                : Promise.resolve();
            promise.finally(() => resetPTR());
          } else {
            resetPTR();
          }
          return;
        }

        // Horizontal swipe navigation
        const isHorizontalSwipe =
          Math.abs(dx) >= SWIPE_THRESHOLD && Math.abs(dx) > Math.abs(dy) * 1.4;

        if (isHorizontalSwipe) {
          if (
            (state.view === "articles" || state.view === "search") &&
            touchStartX <= EDGE_THRESHOLD &&
            dx > 0
          ) {
            goBack();
            return;
          }
          if (state.view === "reader") {
            if (dx > 0) {
              if (touchStartX <= EDGE_THRESHOLD) {
                goBack();
              } else {
                openAdjacentArticle(-1);
              }
            } else {
              openAdjacentArticle(1);
            }
            return;
          }
        }

        // Double-tap anywhere in reader viewport -> immediately back to article list
        if (
          state.view === "reader" &&
          Math.abs(dx) < 12 &&
          Math.abs(dy) < 12 &&
          !isInteractiveTarget(ev.target)
        ) {
          const sel = window.getSelection ? window.getSelection().toString() : "";
          if (sel && sel.length > 0) return;

          const now = Date.now();
          const dist = Math.hypot(touch.clientX - lastTapX, touch.clientY - lastTapY);
          if (now - lastTapTime <= DOUBLE_TAP_MS && dist <= 34) {
            lastTapTime = 0;
            goBack();
          } else {
            lastTapTime = now;
            lastTapX = touch.clientX;
            lastTapY = touch.clientY;
          }
        }
      },
      { passive: true }
    );

    el.mainScroll.addEventListener(
      "touchcancel",
      () => {
        touchActive = false;
        resetPTR();
      },
      { passive: true }
    );

    // Desktop mouse double-click anywhere in reader viewport also returns to list
    el.mainScroll.addEventListener("dblclick", (ev) => {
      if (state.view !== "reader" || state.openSheet) return;
      if (isInteractiveTarget(ev.target)) return;
      const sel = window.getSelection ? window.getSelection().toString() : "";
      if (sel && sel.trim().length > 0) return;
      goBack();
    });
  }

  // --- Keyboard Shortcuts ---

  function initKeyboardShortcuts() {
    document.addEventListener("keydown", (ev) => {
      if (el.appShell.classList.contains("hidden")) return;

      // Cmd+K / Ctrl+K opens search from anywhere in authenticated app
      if ((ev.metaKey || ev.ctrlKey) && (ev.key === "k" || ev.key === "K")) {
        if (state.view === "sites" || state.view === "articles" || state.view === "search") {
          ev.preventDefault();
          openSearchView();
        }
        return;
      }

      const tag = ev.target && ev.target.tagName;
      if (
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        tag === "SELECT" ||
        (ev.target && ev.target.isContentEditable)
      ) {
        if (ev.key === "Escape" && ev.target === el.inputSearch) {
          ev.preventDefault();
          if (el.inputSearch.value.length > 0) {
            el.inputSearch.value = "";
            scheduleSearch(true);
            el.inputSearch.focus();
          } else {
            goBack();
          }
        }
        return;
      }

      if (ev.key === "Escape") {
        ev.preventDefault();
        if (screenGuard.isDimmed()) {
          screenGuard.wakeScreenTemporarily(15000);
          return;
        }
        goBack();
        return;
      }

      if (state.openSheet) {
        if ((ev.key === "a" || ev.key === "A") && state.openSheet === "ai") {
          ev.preventDefault();
          closeSheets();
        }
        return;
      }

      if (ev.key === "/" && (state.view === "sites" || state.view === "articles")) {
        ev.preventDefault();
        openSearchView();
        return;
      }

      if (state.view === "reader") {
        if (ev.key === "ArrowLeft") {
          ev.preventDefault();
          openAdjacentArticle(-1);
        } else if (ev.key === "ArrowRight") {
          ev.preventDefault();
          openAdjacentArticle(1);
        } else if (ev.key === "a" || ev.key === "A") {
          ev.preventDefault();
          openAISheet();
        } else if (ev.key === "t" || ev.key === "T") {
          ev.preventDefault();
          toggleReaderTTS();
        } else if (ev.shiftKey && (ev.key === "d" || ev.key === "D")) {
          ev.preventDefault();
          toggleManualDimmer();
        }
      } else if (ev.key === "r" || ev.key === "R") {
        ev.preventDefault();
        triggerCurrentRefresh();
      }
    });
  }

  function triggerCurrentRefresh() {
    if (state.view === "sites") {
      loadSites(true);
    } else if (state.view === "articles" && state.currentSite) {
      loadArticles(state.currentSite.id, true);
    }
  }

  // --- Static UI Text & Event Binding ---

  function applyLocalizedStaticUI() {
    document.documentElement.lang = APP_LANG;
    el.btnBootRetry.textContent = t("retry");
    el.btnBootLogin.textContent = t("enterApiKey");
    el.loginSubtitle.textContent = t("loginSubtitle");
    el.loginTokenLabel.textContent = t("apiKeyLabel");
    el.inputApiToken.placeholder = t("apiKeyPlaceholder");
    el.btnLoginSubmit.textContent = t("saveAndSignIn");

    el.btnAiStop.textContent = t("aiStop");
    el.btnPrevArticle.textContent = t("prevArticle");
    el.btnBackListFooter.textContent = t("backToList");
    el.btnNextArticle.textContent = t("nextArticle");

    el.sheetSettingsTitle.textContent = t("settingsTitle");
    el.labelTheme.textContent = t("themeLabel");
    el.themeOptAuto.textContent = t("themeAuto");
    el.themeOptLight.textContent = t("themeLight");
    el.themeOptDark.textContent = t("themeDark");
    el.labelFontSize.textContent = t("fontSizeLabel");
    el.labelTTSSection.textContent = t("ttsSectionLabel");
    el.labelTTSEngine.textContent = t("ttsEngineLabel");
    el.optTTSEngineGateway.textContent = t("ttsEngineGateway");
    el.optTTSEngineWebSpeech.textContent = t("ttsEngineWebSpeech");
    el.labelTTSVoice.textContent = t("ttsVoiceLabel");
    el.btnTTSTest.textContent = t("ttsTestBtn");
    el.labelTTSQuality.textContent = t("ttsQualityLabel");
    el.optTTSQualityHigh.textContent = t("ttsQualityHigh");
    el.optTTSQualityMedium.textContent = t("ttsQualityMedium");
    el.optTTSQualityLow.textContent = t("ttsQualityLow");
    el.optTTSQualityLossless.textContent = t("ttsQualityLossless");
    el.labelTTSRate.textContent = t("ttsRateLabel");
    el.labelTTSContinuous.textContent = t("ttsContinuousLabel");
    el.descTTSContinuous.textContent = t("ttsContinuousDesc");
    el.labelTTSSkipRead.textContent = t("ttsSkipReadLabel");
    el.labelTTSSleep.textContent = t("ttsSleepLabel");
    el.optTTSSleep0.textContent = t("ttsSleepOff");
    el.optTTSSleep3.textContent = t("ttsSleepCount", 3);
    el.optTTSSleep5.textContent = t("ttsSleepCount", 5);
    el.optTTSSleep10.textContent = t("ttsSleepCount", 10);
    el.labelTTSScreen.textContent = t("ttsScreenLabel");
    el.labelTTSWakeLock.textContent = t("ttsWakeLockLabel");
    el.labelTTSDim.textContent = t("ttsDimLabel");
    el.descTTSDim.textContent = t("ttsDimDesc");
    el.ttsDimmerStatus.textContent = t("ttsDimStatus");
    el.btnDimmerPause.textContent = t("ttsDimPause");
    el.btnDimmerNext.textContent = t("ttsDimNext");
    el.btnDimmerStop.textContent = t("ttsDimStop");
    el.btnDimmerWake.textContent = t("ttsDimWakeBtn");
    el.ttsDimmerHint.textContent = t("ttsDimHint");
    el.labelGestures.textContent = t("gesturesLabel");
    el.gestureHints.textContent = "";
    t("gestureHints")
      .split("\n")
      .forEach((line, idx) => {
        if (idx > 0) el.gestureHints.appendChild(document.createElement("br"));
        el.gestureHints.appendChild(document.createTextNode(line));
      });
    el.btnLogout.textContent = t("logout");
  }

  function bindEvents() {
    el.btnBootRetry.addEventListener("click", checkAuthAndBoot);
    el.btnBootLogin.addEventListener("click", () => showLoginScreen(""));
    el.loginForm.addEventListener("submit", handleLoginSubmit);

    el.btnToggleToken.addEventListener("click", () => {
      const isPwd = el.inputApiToken.type === "password";
      el.inputApiToken.type = isPwd ? "text" : "password";
    });

    el.btnBack.addEventListener("click", goBack);
    el.btnSearch.addEventListener("click", openSearchView);
    el.btnRefresh.addEventListener("click", triggerCurrentRefresh);
    el.btnReaderTTS.addEventListener("click", toggleReaderTTS);
    el.btnReaderAI.addEventListener("click", openAISheet);
    el.btnSettings.addEventListener("click", openSettingsSheet);
    el.btnAiStop.addEventListener("click", () => abortAIStream(true));

    // TTS player bar controls
    el.btnTTSPlayPause.addEventListener("click", () => ttsPlayer.togglePlayPause());
    el.btnTTSStop.addEventListener("click", stopTTS);
    el.btnTTSPrevSeg.addEventListener("click", () => ttsPlayer.skipSegment(-1));
    el.btnTTSNextSeg.addEventListener("click", () => ttsPlayer.skipSegment(1));
    el.btnTTSDimNow.addEventListener("click", toggleManualDimmer);

    // TTS settings controls
    el.selectTTSEngine.addEventListener("change", () => {
      const nextEngine = el.selectTTSEngine.value === "gateway" ? "gateway" : "webspeech";
      stopTTS();
      updateTTSSettings({ engine: nextEngine });
      void populateTTSVoices();
    });
    el.selectTTSVoice.addEventListener("change", () => {
      const val = el.selectTTSVoice.value;
      if (getEffectiveTTSEngineId() === "gateway") {
        updateTTSSettings({ gatewayVoice: val, voice: val });
      } else {
        updateTTSSettings({ browserVoice: val, voice: val });
      }
    });
    el.btnTTSTest.addEventListener("click", previewTTSVoice);
    el.selectTTSQuality.addEventListener("change", () => {
      updateTTSSettings({ quality: el.selectTTSQuality.value || "high" });
    });
    el.inputTTSRate.addEventListener("input", () => {
      const rate = Number(el.inputTTSRate.value) || 1.0;
      el.ttsRateValue.textContent = `${rate.toFixed(1)}x`;
      updateTTSSettings({ rate });
    });
    el.toggleTTSContinuous.addEventListener("change", () => {
      updateTTSSettings({ continuousPlay: el.toggleTTSContinuous.checked });
    });
    el.toggleTTSSkipRead.addEventListener("change", () => {
      updateTTSSettings({ skipRead: el.toggleTTSSkipRead.checked });
    });
    el.selectTTSSleep.addEventListener("change", () => {
      updateTTSSettings({ sleepAfterArticles: Number(el.selectTTSSleep.value) || 0 });
    });
    el.toggleTTSWakeLock.addEventListener("change", () => {
      updateTTSSettings({ wakeLock: el.toggleTTSWakeLock.checked });
    });
    el.toggleTTSDim.addEventListener("change", () => {
      updateTTSSettings({ dimScreen: el.toggleTTSDim.checked });
    });

    // OLED Dimmer overlay controls (double-tap anywhere or tap Brighten button)
    let lastDimTap = 0;
    el.ttsDimmerOverlay.addEventListener("click", (ev) => {
      if (ev.target && ev.target.closest("button")) return;
      const now = Date.now();
      if (now - lastDimTap < 350) {
        lastDimTap = 0;
        screenGuard.wakeScreenTemporarily(15000);
      } else {
        lastDimTap = now;
      }
    });
    el.btnDimmerWake.addEventListener("click", () => {
      screenGuard.wakeScreenTemporarily(15000);
    });
    el.btnDimmerPause.addEventListener("click", () => {
      ttsPlayer.togglePlayPause();
    });
    el.btnDimmerNext.addEventListener("click", () => {
      ttsPlayer.skipArticle(1);
    });
    el.btnDimmerStop.addEventListener("click", stopTTS);

    // Search input bindings (with IME composition guard)
    el.inputSearch.addEventListener("compositionstart", () => {
      state.search.composing = true;
    });
    el.inputSearch.addEventListener("compositionend", () => {
      state.search.composing = false;
      scheduleSearch(false);
    });
    el.inputSearch.addEventListener("input", () => {
      el.btnSearchClear.classList.toggle("hidden", el.inputSearch.value.length === 0);
      if (!state.search.composing) {
        scheduleSearch(false);
      }
    });
    el.inputSearch.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter" && !state.search.composing) {
        ev.preventDefault();
        const q = el.inputSearch.value.trim();
        if (q) {
          saveRecentSearch(q);
          scheduleSearch(true);
        }
      }
    });
    el.btnSearchClear.addEventListener("click", () => {
      el.inputSearch.value = "";
      scheduleSearch(true);
      try {
        el.inputSearch.focus();
      } catch (_) {}
    });
    el.btnSearchMore.addEventListener("click", () => runSearch(true));

    // Prevent iOS Safari pinch-to-zoom / zoom-out from breaking the PWA layout.
    const preventZoom = (e) => e.preventDefault();
    document.addEventListener("gesturestart", preventZoom, { passive: false });
    document.addEventListener("gesturechange", preventZoom, { passive: false });
    document.addEventListener("gestureend", preventZoom, { passive: false });
    document.addEventListener(
      "touchmove",
      (e) => {
        if (e.touches && e.touches.length > 1) e.preventDefault();
      },
      { passive: false }
    );

    el.btnPrevArticle.addEventListener("click", () => openAdjacentArticle(-1));
    el.btnNextArticle.addEventListener("click", () => openAdjacentArticle(1));
    el.btnBackListFooter.addEventListener("click", goBack);

    el.readerHero.addEventListener("error", () => {
      el.readerHeroWrap.classList.add("hidden");
    });

    el.mainScroll.addEventListener("scroll", updateReadingProgress, { passive: true });

    el.sheetBackdrop.addEventListener("click", closeSheets);
    document.querySelectorAll("[data-close-sheet]").forEach((btn) => {
      btn.addEventListener("click", closeSheets);
    });

    document.querySelectorAll("[data-theme-val]").forEach((btn) => {
      btn.addEventListener("click", () => applyTheme(btn.dataset.themeVal));
    });

    document.querySelectorAll("[data-font-val]").forEach((btn) => {
      btn.addEventListener("click", () => applyFontSize(btn.dataset.fontVal));
    });

    el.btnLogout.addEventListener("click", handleLogout);

    if (darkMedia && darkMedia.addEventListener) {
      darkMedia.addEventListener("change", updateThemeColorMeta);
    }
  }

  function registerServiceWorker() {
    if ("serviceWorker" in navigator) {
      let reloadedForSW = false;
      navigator.serviceWorker.addEventListener("controllerchange", () => {
        if (reloadedForSW) return;
        reloadedForSW = true;
        window.location.reload();
      });
      window.addEventListener("load", () => {
        navigator.serviceWorker
          .register("/sw.js", { updateViaCache: "none" })
          .then((reg) => {
            reg.update().catch(() => {});
          })
          .catch(() => {});
      });
    }
  }

  // --- TTS & Screen Guard Integration ---

  const webSpeechEngine = new WebSpeechTTSEngine();
  const gatewayTTSEngine = new GatewayTTSEngine({
    getAuthHeaders: () => authHeaders(),
  });

  function getEffectiveTTSEngineId() {
    if (state.ttsSettings.engine === "gateway" && state.gatewayTTSSupported) {
      return "gateway";
    }
    return "webspeech";
  }

  function getActiveTTSEngine() {
    return getEffectiveTTSEngineId() === "gateway" ? gatewayTTSEngine : webSpeechEngine;
  }

  function getActiveTTSVoice() {
    return getEffectiveTTSEngineId() === "gateway"
      ? state.ttsSettings.gatewayVoice || ""
      : state.ttsSettings.browserVoice || state.ttsSettings.voice || "";
  }

  const ttsEngineRouter = {
    supported: () => getActiveTTSEngine().supported(),
    unlock: () => {
      webSpeechEngine.unlock();
      gatewayTTSEngine.unlock();
    },
    speak: (text, opts) => getActiveTTSEngine().speak(text, opts),
    prefetch: (text, opts) => getActiveTTSEngine().prefetch?.(text, opts),
    pause: () => getActiveTTSEngine().pause(),
    resume: () => getActiveTTSEngine().resume(),
    cancel: () => {
      webSpeechEngine.cancel();
      gatewayTTSEngine.cancel();
    },
  };

  const screenGuard = new ScreenGuard({
    onWakeLockChange: (info) => updateWakeLockDescription(info),
    onDimChange: (dimmed) => applyDimmerOverlay(dimmed),
  });

  function loadTTSSettings() {
    try {
      const raw = storageGet(STORAGE_TTS_SETTINGS_KEY, "");
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object") {
          state.ttsSettings = Object.assign({}, DEFAULT_TTS_SETTINGS, parsed);
          if (!state.ttsSettings.browserVoice && parsed.voice && parsed.engine !== "gateway") {
            state.ttsSettings.browserVoice = parsed.voice;
          }
          return;
        }
      }
    } catch (_) {}
    state.ttsSettings = Object.assign({}, DEFAULT_TTS_SETTINGS);
  }

  function saveTTSSettings() {
    storageSet(STORAGE_TTS_SETTINGS_KEY, JSON.stringify(state.ttsSettings));
  }

  function syncTTSSettingsUI() {
    const s = state.ttsSettings;
    el.optTTSEngineGateway.disabled = !state.gatewayTTSSupported;
    el.optTTSEngineGateway.textContent = state.gatewayTTSSupported
      ? t("ttsEngineGateway")
      : t("ttsEngineGatewayUnavailable");
    el.selectTTSEngine.value = getEffectiveTTSEngineId();
    el.ttsQualityField.classList.toggle("hidden", getEffectiveTTSEngineId() !== "gateway");
    el.selectTTSQuality.value = s.quality || "high";
    el.inputTTSRate.value = String(s.rate);
    el.ttsRateValue.textContent = `${Number(s.rate).toFixed(1)}x`;
    el.toggleTTSContinuous.checked = Boolean(s.continuousPlay);
    el.toggleTTSSkipRead.checked = Boolean(s.skipRead);
    el.selectTTSSleep.value = String(s.sleepAfterArticles || 0);
    el.toggleTTSWakeLock.checked = Boolean(s.wakeLock);
    el.toggleTTSDim.checked = Boolean(s.dimScreen);
    el.btnTTSDimNow.classList.toggle("active", Boolean(s.dimScreen));
    updateWakeLockDescription(screenGuard.getWakeLockStatus());
  }

  function updateTTSSettings(patch) {
    Object.assign(state.ttsSettings, patch);
    saveTTSSettings();
    syncTTSSettingsUI();
    screenGuard.sync({
      playing: ttsPlayer.state.status === "playing",
      wakeLock: state.ttsSettings.wakeLock,
      dimScreen: state.ttsSettings.dimScreen,
    });
  }

  function updateWakeLockDescription(info) {
    if (!el.descTTSWakeLock) return;
    if (!info.supported) {
      el.descTTSWakeLock.textContent =
        info.reason === "insecure"
          ? t("ttsWakeLockDescInsecure")
          : t("ttsWakeLockDescUnsupported");
    } else if (info.active) {
      el.descTTSWakeLock.textContent = t("ttsWakeLockDescActive");
    } else {
      el.descTTSWakeLock.textContent = t("ttsWakeLockDescReady");
    }
  }

  function applyDimmerOverlay(dimmed) {
    el.ttsDimmerOverlay.classList.toggle("hidden", !dimmed);
    if (el.metaThemeColor) {
      if (dimmed) {
        el.metaThemeColor.setAttribute("content", "#000000");
      } else {
        updateThemeColorMeta();
      }
    }
  }

  function formatGatewayVoiceLabel(v) {
    const parts = [];
    if (v.provider) {
      parts.push(`★ ${v.name}`);
    } else {
      parts.push(v.name);
    }
    const lowerName = String(v.name || "").toLowerCase();
    if (v.quality === "premium" && !lowerName.includes("premium")) {
      parts.push("Premium");
    } else if (v.quality === "enhanced" && !lowerName.includes("enhanced")) {
      parts.push("Enhanced");
    }
    const base = parts.join(" · ");
    return v.lang ? `${base} (${v.lang})` : base;
  }

  async function populateTTSVoices() {
    let gwVoices = [];
    if (state.token || !el.appShell.classList.contains("hidden")) {
      gwVoices = await gatewayTTSEngine.listVoices();
      state.gatewayTTSSupported = gatewayTTSEngine.supported();
    }
    syncTTSSettingsUI();

    const engineId = getEffectiveTTSEngineId();
    const voices =
      engineId === "gateway" ? gwVoices : await webSpeechEngine.listVoices(APP_LANG);
    state.ttsVoices = voices;

    el.selectTTSVoice.textContent = "";
    const autoOpt = document.createElement("option");
    autoOpt.value = "";
    autoOpt.textContent = t("ttsVoiceAuto");
    el.selectTTSVoice.appendChild(autoOpt);

    for (const v of voices) {
      const opt = document.createElement("option");
      opt.value = v.id;
      opt.textContent =
        engineId === "gateway"
          ? formatGatewayVoiceLabel(v)
          : v.lang
          ? `${v.name} (${v.lang})`
          : v.name;
      el.selectTTSVoice.appendChild(opt);
    }

    const savedVoice = getActiveTTSVoice();
    if (savedVoice && voices.some((v) => v.id === savedVoice)) {
      el.selectTTSVoice.value = savedVoice;
    } else {
      el.selectTTSVoice.value = "";
    }
  }

  function previewTTSVoice() {
    const engine = getActiveTTSEngine();
    if (!engine.supported()) {
      showToast(t("ttsUnsupported"));
      return;
    }
    ttsEngineRouter.unlock();
    ttsEngineRouter.cancel();
    void engine
      .speak(t("ttsTestSample"), {
        voice: getActiveTTSVoice(),
        rate: state.ttsSettings.rate,
        pitch: state.ttsSettings.pitch,
        volume: state.ttsSettings.volume,
        quality: state.ttsSettings.quality,
      })
      .catch((err) => {
        if (err?.name !== "AbortError") {
          showToast(err?.message || "TTS error");
        }
      });
  }

  function clearTTSHighlight() {
    state.currentTTSSegment = null;
    el.readerTitle.classList.remove("tts-active-para");
    el.readerBody
      .querySelectorAll(".tts-active-para")
      .forEach((node) => node.classList.remove("tts-active-para"));
  }

  function reapplyCurrentTTSHighlight({ scroll = false } = {}) {
    const seg = state.currentTTSSegment;
    el.readerTitle.classList.remove("tts-active-para");
    el.readerBody
      .querySelectorAll(".tts-active-para")
      .forEach((node) => node.classList.remove("tts-active-para"));
    if (!seg || state.view !== "reader") return;
    let target = null;
    if (seg.section === "title") {
      target = el.readerTitle;
    } else if (seg.paraIdx >= 0) {
      target = el.readerBody.querySelector(`p[data-para-idx="${seg.paraIdx}"]`);
    }
    if (target) {
      target.classList.add("tts-active-para");
      if (scroll && !screenGuard.isDimmed()) {
        try {
          target.scrollIntoView({ behavior: "smooth", block: "center" });
        } catch (_) {}
      }
    }
  }

  function highlightTTSSegment(seg) {
    state.currentTTSSegment = seg || null;
    reapplyCurrentTTSHighlight({ scroll: true });
  }

  function getCurrentArticleForTTS() {
    const article = state.currentArticle;
    if (!article) return null;
    const showAI = state.viewingAI.active;
    const title = showAI
      ? state.viewingAI.title || article.aiTitle || article.title || ""
      : article.aiTitle || article.title || "";
    const bodyText = showAI
      ? state.viewingAI.text || ""
      : article.aiContent || article.contentText || article.summary || "";
    const siteName =
      article.siteName ||
      getSiteNameById(article.siteId) ||
      (state.currentSite && state.currentSite.name) ||
      "";
    return { id: article.id, title, siteName, bodyText };
  }

  async function loadAdjacentArticleForTTS(delta, { skipRead = false } = {}) {
    if (state.view !== "reader") return false;
    const activeList = getActiveArticleList();
    const isWiki =
      state.readerOrigin !== "search" && isWikipediaRandomSite(state.currentSite);

    let target = state.currentArticleIndex + delta;
    if (delta > 0 && skipRead && !isWiki) {
      while (target < activeList.length && activeList[target]?.isRead) {
        target++;
      }
    }

    if (target < 0) return false;
    if (target >= activeList.length) {
      if (delta > 0 && isWiki) {
        return openNextRandomWikipedia({ keepTTS: true });
      }
      return false;
    }
    return openArticleByIndex(target, null, { keepTTS: true });
  }

  function updateTTSUI(ttsState) {
    const active = ttsState.status !== "idle";
    const playing = ttsState.status === "playing";
    const waitingAI = ttsState.status === "waiting_ai";
    const paused = ttsState.status === "paused";
    const livePlaying = playing || waitingAI;

    el.btnReaderTTS.classList.toggle("tts-active", active);
    el.ttsPlayerBar.classList.toggle("hidden", !active || state.view !== "reader");

    el.iconTTSPlay.classList.toggle("hidden", livePlaying);
    el.iconTTSPause.classList.toggle("hidden", !livePlaying);

    el.ttsStatusDot.classList.toggle("playing", livePlaying);
    el.ttsStatusDot.classList.toggle("paused", paused);
    el.ttsStatusLabel.textContent = waitingAI
      ? t("ttsWaitingAI")
      : playing
      ? t("ttsPlaying")
      : paused
      ? t("ttsPaused")
      : t("ttsLoading");

    const total = ttsState.segments.length;
    const current = ttsState.segmentIndex >= 0 ? ttsState.segmentIndex + 1 : 0;
    const pct = total > 0 ? Math.min(100, Math.round((current / total) * 100)) : 0;
    el.ttsProgressFill.style.width = `${pct}%`;
    const totalStr = ttsState.streaming ? `${total}+` : String(total);
    el.ttsSegCounter.textContent = total > 0 ? `${current} / ${totalStr}` : "";

    // Sync dimmer overlay metadata
    el.ttsDimmerTitle.textContent = ttsState.articleTitle || "";
    el.ttsDimmerProgress.textContent = waitingAI
      ? t("ttsWaitingAI")
      : total > 0
      ? `${current} / ${totalStr}`
      : "";
    el.btnDimmerPause.textContent = livePlaying ? t("ttsDimPause") : t("ttsDimResume");

    screenGuard.sync({
      playing: livePlaying,
      wakeLock: state.ttsSettings.wakeLock,
      dimScreen: state.ttsSettings.dimScreen,
    });
  }

  const ttsPlayer = new ArticleTTSPlayer({
    engine: ttsEngineRouter,
    getSettings: () =>
      Object.assign({}, state.ttsSettings, {
        voice: getActiveTTSVoice(),
      }),
    getCurrentArticleData: getCurrentArticleForTTS,
    getActiveAIGate: () => state.aiTTSGate,
    loadAdjacentArticle: loadAdjacentArticleForTTS,
    onArticleCompleted: (articleId) => {
      if (articleId) markArticleRead(articleId);
    },
    onStateChange: updateTTSUI,
    onSegmentChange: (seg) => highlightTTSSegment(seg),
    onNotice: (keyOrMsg) => {
      const translated = t(keyOrMsg);
      showToast(translated !== keyOrMsg ? translated : keyOrMsg, 2600);
    },
  });

  function toggleReaderTTS() {
    if (state.view !== "reader") return;
    if (ttsPlayer.isActive()) {
      ttsPlayer.togglePlayPause();
    } else {
      void ttsPlayer.start();
    }
  }

  function stopTTS() {
    ttsPlayer.stop();
    screenGuard.deactivate();
    clearTTSHighlight();
  }

  function toggleManualDimmer() {
    if (ttsPlayer.state.status !== "playing") return;
    if (screenGuard.isDimmed()) {
      screenGuard.wakeScreenTemporarily(15000);
    } else {
      screenGuard.dimNow();
    }
  }

  // --- Init ---

  function init() {
    applyTheme(storageGet(STORAGE_THEME_KEY, "auto"));
    applyFontSize(storageGet(STORAGE_FONT_KEY, "md"));
    loadTTSSettings();
    loadRecentSearches();
    applyLocalizedStaticUI();
    syncTTSSettingsUI();
    void populateTTSVoices();
    if (typeof window !== "undefined" && window.speechSynthesis?.addEventListener) {
      window.speechSynthesis.addEventListener("voiceschanged", () => {
        void populateTTSVoices();
      });
    }
    bindEvents();
    initGestures();
    initKeyboardShortcuts();
    registerServiceWorker();
    checkAuthAndBoot();
  }

  init();
})();
