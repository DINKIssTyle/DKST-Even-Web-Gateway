import './styles.css';
import { GatewayClient, type AIStatusResponse, type GatewaySite } from './api.ts';
import { BRIGHTNESS_STEPS, IMAGE_SCALE_STEPS, type Brightness, type ImageScale } from './appearance.ts';
import { GlassesDisplay, type GlassesFrame, type GlassesMenuItem, type GlassesStatusKey } from './glasses.ts';
import { t, type I18nKey } from './i18n.ts';
import { SettingsStore } from './native-settings.ts';
import { nativeTimers } from './native-timers.ts';
import { NavigationState, type ListEntry } from './navigation.ts';
import { blankImageBytes, coverPhotoGeometry, effectiveVisibleLines, photoGeometry, renderGrayscaleImage } from './render.ts';
import { DEFAULT_SETTINGS, normalizeServerUrl, sanitizeSettings, type ImageDisplayMode, type Language, type Settings } from './settings.ts';
import { installInteractionGuards } from './ui-interaction.ts';

const VERSION = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '0.1.1';

let settings: Settings = { ...DEFAULT_SETTINGS };
const settingsStore = new SettingsStore();
const nav = new NavigationState();
const api = new GatewayClient(() => ({ serverUrl: settings.serverUrl, apiToken: settings.apiToken }));

const MENU_ID_AI = 1;
const MENU_ID_ORIGINAL = 2;
const MENU_ID_STOP_AI = 3;

let serverConnected = false;
let serverMessage = '';
let aiStatus: AIStatusResponse = { enabled: false, model: '', customPrompts: [] };
let aiBusy = false;
let aiDotStep = 1;
let aiAnimTimer: ReturnType<typeof setInterval> | undefined;
let aiNoticeTimer: ReturnType<typeof setTimeout> | undefined;
let aiStreamSyncTimer: ReturnType<typeof setTimeout> | undefined;
let aiAbortController: AbortController | null = null;
let aiGeneration = 0;
let glassesStatus: GlassesStatusKey = 'glassesWaiting';
let glassesDiag = '';
let batteryLevel: number | undefined;
let currentPhotoBytes: number[] = [];
let currentPhotoBlob: Blob | null = null;
let currentPhotoPreviewUrl = '';
let currentPhotoArticleId = '';
let photoAbortController: AbortController | null = null;
let photoGeneration = 0;
let navAbortController: AbortController | null = null;
let navGeneration = 0;
let autoTimer: ReturnType<typeof setInterval> | undefined;
let listEntries: ListEntry[] = [];

let uiMounted = false;
let renderedLang: Language | null = null;
let serverInputsDirty = false;
let lastHudMarkup = '';

const glasses = new GlassesDisplay(
  {
    onListSelect: (index) => void handleListSelect(index),
    onListLongPress: (index) => void handleListLongPress(index),
    onMenuClick: (itemID) => handleMenuClick(itemID),
    onReaderTap: () => handleReaderTap(),
    onReaderScroll: (delta) => handleReaderScroll(delta),
    onBackOrExit: () => handleBackOrExit(),
    onPause: () => stopAutoScroll(),
  },
  (status) => {
    glassesStatus = status;
    syncStatusAndPreview();
  },
);

glasses.onBridgeReady = async (bridge) => {
  settingsStore.attachBridge(bridge);
  const loaded = await settingsStore.load();
  settings = loaded.settings;
  syncAllUI(true);
  // Start loading sites asynchronously so glasses startup container is created immediately.
  void loadSites();
};

glasses.onBeforeExit = async () => {
  stopAutoScroll();
  cancelAIRequest(false);
  cancelArticlePhoto(true);
  await settingsStore.flush();
};

glasses.onBatteryChanged = (level) => {
  batteryLevel = level;
  syncGlasses(false);
  syncStatusAndPreview();
};

glasses.onDiagnostic = (text) => {
  glassesDiag = text;
  syncStatusAndPreview();
};

function currentTimeStr(): string {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
}

function batteryStr(): string {
  return typeof batteryLevel === 'number' ? `${batteryLevel}%` : '--%';
}

function cancelArticlePhoto(clearBlob = false) {
  photoGeneration += 1;
  if (photoAbortController) {
    photoAbortController.abort();
    photoAbortController = null;
  }
  currentPhotoBytes = [];
  if (currentPhotoPreviewUrl) {
    URL.revokeObjectURL(currentPhotoPreviewUrl);
    currentPhotoPreviewUrl = '';
  }
  if (clearBlob) {
    currentPhotoBlob = null;
    currentPhotoArticleId = '';
  }
}

function stopAutoScroll() {
  if (autoTimer) {
    nativeTimers.clearInterval(autoTimer);
    autoTimer = undefined;
  }
  if (nav.autoScrolling) {
    nav.autoScrolling = false;
    syncGlasses();
    syncStatusAndPreview();
  }
}

function hasArticlePhoto(): boolean {
  return !nav.helpMode && Boolean(nav.currentArticle?.imageUrl);
}

function hasCoverPage(): boolean {
  return settings.imageMode === 'cover' && hasArticlePhoto();
}

function readerShowPhoto(): boolean {
  if (!hasArticlePhoto()) return false;
  if (settings.imageMode === 'off') return false;
  if (settings.imageMode === 'cover') return nav.showingCover;
  if (settings.imageMode === 'firstPage') return nav.lineOffset === 0;
  return true;
}

function currentVisibleLines(): number {
  const inlinePhoto =
    hasArticlePhoto() &&
    (settings.imageMode === 'always' || (settings.imageMode === 'firstPage' && nav.lineOffset === 0));
  return effectiveVisibleLines(settings.visibleLines, inlinePhoto, settings.imageScale);
}

function activePhotoGeometry() {
  if (settings.imageMode === 'cover') {
    return coverPhotoGeometry(settings.imageScale);
  }
  return photoGeometry(currentVisibleLines(), settings.imageScale);
}

function setPhotoPreviewBytes(bytes: number[]) {
  if (currentPhotoPreviewUrl) {
    URL.revokeObjectURL(currentPhotoPreviewUrl);
    currentPhotoPreviewUrl = '';
  }
  if (bytes.length > 0) {
    currentPhotoPreviewUrl = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: 'image/png' }));
  }
}

function startAutoScroll() {
  stopAutoScroll();
  if (nav.screen !== 'reader') return;
  nav.autoScrolling = true;
  autoTimer = nativeTimers.setInterval(() => {
    const moved = nav.advanceAutoScroll(currentVisibleLines());
    if (!moved) {
      const nextArt = nav.adjacentArticle(1);
      stopAutoScroll();
      if (nextArt) {
        void openArticle(nextArt.id, true);
      } else if (nav.isWikipediaRandom() && nav.selectedSite) {
        void openNextRandomWikipedia(nav.selectedSite, true);
      } else if (!nav.helpMode && nav.selectedSite && nav.openEndOfList()) {
        cancelAIRequest(false);
        cancelArticlePhoto(true);
        syncGlasses();
        syncStatusAndPreview();
      }
      return;
    }
    syncGlasses();
    syncStatusAndPreview();
  }, settings.autoScrollSeconds * 1000);
  syncGlasses();
  syncStatusAndPreview();
}

function handleReaderTap() {
  if (nav.screen !== 'reader') return;
  if (settings.tapAction === 'nextPage') {
    handleReaderScroll(1);
    return;
  }
  if (nav.autoScrolling) stopAutoScroll();
  else startAutoScroll();
}

function handleReaderScroll(delta: -1 | 1, forceForeground = false) {
  if (nav.screen !== 'reader') return;
  if (nav.autoScrolling) stopAutoScroll();
  if (nav.scrollReader(delta, currentVisibleLines(), settings.scrollUnit, hasCoverPage())) {
    syncGlasses(forceForeground);
    syncStatusAndPreview();
    return;
  }
  const adjacent = nav.adjacentArticle(delta);
  if (adjacent) {
    void openArticle(adjacent.id, false, forceForeground);
  } else if (delta === 1 && nav.isWikipediaRandom() && nav.selectedSite) {
    void openNextRandomWikipedia(nav.selectedSite, false, forceForeground);
  } else if (delta === 1 && !nav.helpMode && nav.selectedSite && nav.openEndOfList()) {
    cancelAIRequest(false);
    cancelArticlePhoto(true);
    syncGlasses(forceForeground);
    syncStatusAndPreview();
  }
}

function beginNavRequest(): { gen: number; signal: AbortSignal } {
  navGeneration += 1;
  if (navAbortController) {
    navAbortController.abort();
  }
  navAbortController = new AbortController();
  return { gen: navGeneration, signal: navAbortController.signal };
}

function cancelNavRequest() {
  navGeneration += 1;
  if (navAbortController) {
    navAbortController.abort();
    navAbortController = null;
  }
}

async function refreshAIStatus(signal?: AbortSignal) {
  try {
    const st = await api.getAIStatus(signal);
    aiStatus = {
      enabled: Boolean(st?.enabled),
      model: st?.model || '',
      customPrompts: Array.isArray(st?.customPrompts) ? st.customPrompts : [],
    };
  } catch {
    aiStatus = { enabled: false, model: '', customPrompts: [] };
  }
}

function stopAIAnimation() {
  if (aiAnimTimer) {
    nativeTimers.clearInterval(aiAnimTimer);
    aiAnimTimer = undefined;
  }
  if (aiStreamSyncTimer) {
    nativeTimers.clearTimeout(aiStreamSyncTimer);
    aiStreamSyncTimer = undefined;
  }
  aiBusy = false;
}

function startAIAnimation() {
  stopAIAnimation();
  if (aiNoticeTimer) {
    nativeTimers.clearTimeout(aiNoticeTimer);
    aiNoticeTimer = undefined;
  }
  aiBusy = true;
  aiDotStep = 1;
  aiAnimTimer = nativeTimers.setInterval(() => {
    if (!aiBusy) {
      stopAIAnimation();
      return;
    }
    aiDotStep = (aiDotStep % 3) + 1;
    syncGlasses(false);
    syncStatusAndPreview();
  }, 700);
}

function cancelAIRequest(showNotice = true, forceForeground = false) {
  const wasBusy = aiBusy || Boolean(aiAbortController);
  aiGeneration += 1;
  if (aiAbortController) {
    aiAbortController.abort();
    aiAbortController = null;
  }
  stopAIAnimation();
  if (!wasBusy) return;
  if (showNotice) {
    nav.message = t(settings.language, 'aiCancelled');
    if (aiNoticeTimer) nativeTimers.clearTimeout(aiNoticeTimer);
    aiNoticeTimer = nativeTimers.setTimeout(() => {
      aiNoticeTimer = undefined;
      if (nav.message === t(settings.language, 'aiCancelled')) {
        nav.message = '';
        syncGlasses(false);
        syncStatusAndPreview();
      }
    }, 2500);
  }
  syncGlasses(forceForeground);
  syncStatusAndPreview();
}

function handleMenuClick(itemID: number, forceForeground = false) {
  if (itemID === MENU_ID_STOP_AI) {
    cancelAIRequest(true, forceForeground);
    return;
  }
  if (itemID === MENU_ID_ORIGINAL) {
    if (nav.restoreOriginalArticle()) {
      syncGlasses(forceForeground);
      syncStatusAndPreview();
    }
    return;
  }
  if (itemID === MENU_ID_AI) {
    if (aiBusy) {
      cancelAIRequest(true, forceForeground);
      return;
    }
    if (!aiStatus.enabled) {
      nav.message = t(settings.language, 'aiNotConfigured');
      syncGlasses(forceForeground);
      syncStatusAndPreview();
      return;
    }
    if (nav.openAIMenu()) {
      syncGlasses(forceForeground);
      syncStatusAndPreview();
    }
  }
}

async function runAIAction(action: string, forceForeground = false) {
  if (!nav.currentArticle || nav.helpMode) return;
  const articleId = nav.currentArticle.id;
  stopAutoScroll();
  nav.screen = 'reader';
  nav.message = '';

  cancelAIRequest(false);
  const gen = ++aiGeneration;
  const controller = new AbortController();
  aiAbortController = controller;
  startAIAnimation();
  syncGlasses(forceForeground);
  syncStatusAndPreview();

  let streamTitle = nav.currentArticle.aiTitle?.trim() || nav.currentArticle.title;
  let streamLabel = 'AI';
  let streamStarted = false;
  let lastStreamFlushAt = 0;

  const flushStreamToDisplay = () => {
    if (gen !== aiGeneration) return;
    lastStreamFlushAt = Date.now();
    syncGlasses(false);
    syncStatusAndPreview();
  };

  try {
    const res = await api.runArticleAIStream(
      articleId,
      action,
      settings.language,
      {
        onMeta: (meta) => {
          if (gen !== aiGeneration) return;
          if (meta.title) streamTitle = meta.title;
          if (meta.label) streamLabel = meta.label;
        },
        onDelta: (_delta, accumulated) => {
          if (gen !== aiGeneration) return;
          const isFirst = !streamStarted;
          streamStarted = true;
          nav.applyAIResult(streamLabel, streamTitle, accumulated, !isFirst);

          const elapsed = Date.now() - lastStreamFlushAt;
          if (isFirst || elapsed >= 450) {
            if (aiStreamSyncTimer) {
              nativeTimers.clearTimeout(aiStreamSyncTimer);
              aiStreamSyncTimer = undefined;
            }
            flushStreamToDisplay();
          } else if (!aiStreamSyncTimer) {
            aiStreamSyncTimer = nativeTimers.setTimeout(() => {
              aiStreamSyncTimer = undefined;
              flushStreamToDisplay();
            }, 450 - elapsed);
          }
        },
      },
      controller.signal,
    );
    if (gen !== aiGeneration) return;
    stopAIAnimation();
    aiAbortController = null;
    if (action === 'site_content') {
      const summary = nav.articles.find((a) => a.id === articleId);
      if (summary) summary.hasAiContent = true;
    }
    nav.applyAIResult(res.label || streamLabel, res.title || streamTitle, res.contentText, streamStarted);
    syncGlasses(forceForeground);
    syncStatusAndPreview();
  } catch (err) {
    if (gen !== aiGeneration) return;
    stopAIAnimation();
    aiAbortController = null;
    const isAbort = err instanceof Error && err.name === 'AbortError';
    if (!isAbort) {
      const msg = err instanceof Error ? err.message : String(err);
      nav.message = msg;
      serverMessage = msg;
    }
    syncGlasses(forceForeground);
    syncStatusAndPreview();
  }
}

function handleBackOrExit(forceForeground = false): boolean {
  stopAutoScroll();
  cancelAIRequest(false);
  cancelNavRequest();
  nav.loading = false;
  nav.refreshing = false;
  nav.message = '';
  const wasReader = nav.screen === 'reader';
  const wentBack = nav.goBack();
  if (wentBack) {
    if (wasReader && nav.screen !== 'reader') cancelArticlePhoto(true);
    syncGlasses(forceForeground);
    syncStatusAndPreview();
  }
  return wentBack;
}

async function handleListSelect(listIndex: number) {
  const entry = listEntries[listIndex];
  if (!entry) return;

  if (nav.screen === 'sites') {
    if (entry.kind === 'prev') {
      nav.sitePage = Math.max(0, nav.sitePage - 1);
      syncGlasses();
      syncStatusAndPreview();
      return;
    }
    if (entry.kind === 'next') {
      nav.sitePage += 1;
      syncGlasses();
      syncStatusAndPreview();
      return;
    }
    if (entry.kind === 'help') {
      cancelArticlePhoto(true);
      nav.openHelp(t(settings.language, 'helpTitle'), t(settings.language, 'helpBody'));
      syncGlasses();
      syncStatusAndPreview();
      return;
    }
    if (entry.itemIndex === undefined || entry.itemIndex < 0) return;
    const site = nav.sites[entry.itemIndex];
    if (!site) return;
    if (site.kind === 'wikipedia_random') {
      nav.selectedSite = site;
      nav.articles = [];
      await openNextRandomWikipedia(site);
      return;
    }
    await openSite(site.id);
    return;
  }

  if (nav.screen === 'ai_menu') {
    if (entry.kind === 'ai_action' && entry.action) {
      await runAIAction(entry.action);
    }
    return;
  }

  if (nav.screen === 'end_of_list') {
    if (entry.kind === 'end_back') {
      nav.goBack();
      syncGlasses();
      syncStatusAndPreview();
    } else if (entry.kind === 'end_refresh') {
      await refreshCurrentSiteArticles();
    }
    return;
  }

  if (nav.screen === 'articles') {
    if (entry.kind === 'prev') {
      nav.prevArticlePage();
      syncGlasses();
      syncStatusAndPreview();
      return;
    }
    if (entry.kind === 'next') {
      nav.nextArticlePage();
      syncGlasses();
      syncStatusAndPreview();
      return;
    }
    if (entry.itemIndex === undefined || entry.itemIndex < 0) return;
    const art = nav.articles[entry.itemIndex];
    if (!art) return;
    await openArticle(art.id);
  }
}

async function handleListLongPress(listIndex: number) {
  if (nav.screen === 'sites') {
    const entry = listEntries[listIndex];
    if (!entry || entry.kind !== 'item' || entry.itemIndex === undefined || entry.itemIndex < 0) return;
    const site = nav.sites[entry.itemIndex];
    if (!site) return;
    await refreshSingleSiteFromList(site.id, site.name);
    return;
  }

  if (nav.screen === 'articles' && nav.selectedSite) {
    await refreshCurrentSiteArticles();
  }
}

async function refreshSingleSiteFromList(siteId: number, siteName: string) {
  const { gen, signal } = beginNavRequest();
  nav.loading = true;
  nav.refreshing = true;
  nav.message = '';
  serverMessage = `${siteName}: ${t(settings.language, 'statusRefreshing')}`;
  syncGlasses();
  syncStatusAndPreview();
  try {
    await api.refreshSite(siteId, signal);
    if (gen !== navGeneration) return;
    const sites = await api.listSites(signal);
    if (gen !== navGeneration) return;
    serverConnected = true;
    serverMessage = `${siteName} ✓ (${sites.find((s) => s.id === siteId)?.articleCount ?? 0})`;
    nav.setSites(sites);
  } catch (err) {
    if (gen !== navGeneration) return;
    const msg = err instanceof Error ? err.message : String(err);
    serverMessage = msg;
    nav.message = msg;
  } finally {
    if (gen === navGeneration) {
      nav.loading = false;
      nav.refreshing = false;
      syncGlasses();
      syncStatusAndPreview();
    }
  }
}

async function refreshCurrentSiteArticles() {
  if (!nav.selectedSite) return;
  const siteId = nav.selectedSite.id;
  const { gen, signal } = beginNavRequest();
  nav.loading = true;
  nav.refreshing = true;
  nav.message = '';
  serverMessage = `${nav.selectedSite.name}: ${t(settings.language, 'statusRefreshing')}`;
  syncGlasses();
  syncStatusAndPreview();
  try {
    const [res] = await Promise.all([api.refreshSite(siteId, signal), refreshAIStatus(signal)]);
    if (gen !== navGeneration) return;
    nav.enterSite(res.site, res.articles);
    serverConnected = true;
    serverMessage = `${res.site.name} ✓ (${res.articles.length})`;
  } catch (err) {
    if (gen !== navGeneration) return;
    const msg = err instanceof Error ? err.message : String(err);
    serverMessage = msg;
    nav.message = msg;
  } finally {
    if (gen === navGeneration) {
      nav.loading = false;
      nav.refreshing = false;
      syncGlasses();
      syncStatusAndPreview();
    }
  }
}

async function loadSites(isRefresh = false) {
  if (!settings.serverUrl) return;
  const { gen, signal } = beginNavRequest();
  cancelAIRequest(false);
  cancelArticlePhoto(true);
  nav.loading = true;
  nav.refreshing = isRefresh;
  nav.message = '';
  serverMessage = t(settings.language, isRefresh ? 'statusRefreshing' : 'statusLoading');
  syncGlasses();
  syncStatusAndPreview();
  try {
    const [sites] = await Promise.all([api.listSites(signal), refreshAIStatus(signal)]);
    if (gen !== navGeneration) return;
    serverConnected = true;
    serverMessage = `${t(settings.language, 'statusReady')} (${sites.length})`;
    nav.setSites(sites);
  } catch (err) {
    if (gen !== navGeneration) return;
    serverConnected = false;
    const msg = err instanceof Error ? err.message : String(err);
    serverMessage = msg;
    nav.message = msg;
  } finally {
    if (gen === navGeneration) {
      nav.loading = false;
      nav.refreshing = false;
      syncGlasses();
      syncStatusAndPreview();
    }
  }
}

async function openSite(siteId: number) {
  const { gen, signal } = beginNavRequest();
  cancelAIRequest(false);
  cancelArticlePhoto(true);
  nav.loading = true;
  nav.message = '';
  syncGlasses();
  syncStatusAndPreview();
  try {
    const [res] = await Promise.all([api.listArticles(siteId, 60, 0, signal), refreshAIStatus(signal)]);
    if (gen !== navGeneration) return;
    nav.enterSite(res.site, res.articles);
    serverConnected = true;
  } catch (err) {
    if (gen !== navGeneration) return;
    const msg = err instanceof Error ? err.message : String(err);
    serverMessage = msg;
    nav.message = msg;
  } finally {
    if (gen === navGeneration) {
      nav.loading = false;
      syncGlasses();
      syncStatusAndPreview();
    }
  }
}

async function openNextRandomWikipedia(site: GatewaySite, resumeAutoScroll = false, forceForeground = false) {
  const { gen, signal } = beginNavRequest();
  cancelAIRequest(false);
  cancelArticlePhoto(true);
  nav.selectedSite = site;
  nav.loading = true;
  nav.message = '';
  syncGlasses(forceForeground);
  syncStatusAndPreview();
  try {
    const [detail] = await Promise.all([api.nextRandomArticle(site.id, signal), refreshAIStatus(signal)]);
    if (gen !== navGeneration) return;
    if (!nav.articles.some((a) => a.id === detail.id)) {
      nav.articles.push({
        id: detail.id,
        siteId: detail.siteId,
        title: detail.title,
        aiTitle: detail.aiTitle,
        url: detail.url,
        author: detail.author,
        publishedAt: detail.publishedAt,
        summary: detail.summary,
        hasImage: Boolean(detail.imageUrl),
        hasContent: Boolean(detail.contentText),
        hasAiContent: Boolean(detail.aiContent),
        isRead: true,
      });
    }
    nav.openArticle(detail, settings.imageMode === 'cover');
    void api.markRead(detail.id).catch(() => {});
    void loadArticlePhoto(detail.id, detail.imageUrl);
    if (detail.aiContentPending) {
      void runAIAction('site_content', forceForeground);
    } else if (resumeAutoScroll) {
      startAutoScroll();
    }
  } catch (err) {
    if (gen !== navGeneration) return;
    const msg = err instanceof Error ? err.message : String(err);
    serverMessage = msg;
    nav.message = msg;
  } finally {
    if (gen === navGeneration) {
      nav.loading = false;
      syncGlasses(forceForeground);
      syncStatusAndPreview();
    }
  }
}

async function openArticle(articleId: number, resumeAutoScroll = false, forceForeground = false) {
  const { gen, signal } = beginNavRequest();
  cancelAIRequest(false);
  cancelArticlePhoto(true);
  nav.loading = true;
  nav.message = '';
  syncGlasses(forceForeground);
  syncStatusAndPreview();
  try {
    const [detail] = await Promise.all([api.getArticle(articleId, signal), refreshAIStatus(signal)]);
    if (gen !== navGeneration) return;
    nav.openArticle(detail, settings.imageMode === 'cover');
    void api.markRead(articleId).catch(() => {});
    const summary = nav.articles.find((a) => a.id === articleId);
    if (summary) {
      summary.isRead = true;
      if (detail.aiContent?.trim()) summary.hasAiContent = true;
    }
    void loadArticlePhoto(detail.id, detail.imageUrl);
    if (detail.aiContentPending) {
      void runAIAction('site_content', forceForeground);
    } else if (resumeAutoScroll) {
      startAutoScroll();
    }
  } catch (err) {
    if (gen !== navGeneration) return;
    const msg = err instanceof Error ? err.message : String(err);
    serverMessage = msg;
    nav.message = msg;
  } finally {
    if (gen === navGeneration) {
      nav.loading = false;
      syncGlasses(forceForeground);
      syncStatusAndPreview();
    }
  }
}

async function loadArticlePhoto(articleId: number, imageUrl: string) {
  cancelArticlePhoto(true);
  const idKey = String(articleId);
  const gen = photoGeneration;
  currentPhotoArticleId = idKey;

  if (!settings.showImages || nav.screen !== 'reader') {
    currentPhotoBytes = [];
    syncGlasses();
    return;
  }

  const geom = activePhotoGeometry();
  if (!imageUrl) {
    currentPhotoBytes = [];
    syncGlasses();
    return;
  }

  const controller = new AbortController();
  photoAbortController = controller;
  try {
    const blob = await api.fetchImageBlob(imageUrl, controller.signal);
    if (gen !== photoGeneration || !settings.showImages || nav.screen !== 'reader') return;
    currentPhotoBlob = blob;
    const rendered = await renderGrayscaleImage(blob, geom.width, geom.height, settings.imageBrightness);
    if (gen !== photoGeneration || !settings.showImages || nav.screen !== 'reader') return;
    currentPhotoBytes = rendered;
    setPhotoPreviewBytes(rendered);
    syncGlasses();
    syncStatusAndPreview();
  } catch {
    if (gen !== photoGeneration || !settings.showImages || nav.screen !== 'reader') return;
    const blank = await blankImageBytes(geom.width, geom.height);
    if (gen !== photoGeneration || !settings.showImages || nav.screen !== 'reader') return;
    currentPhotoBytes = blank;
    setPhotoPreviewBytes([]);
    syncGlasses();
    syncStatusAndPreview();
  } finally {
    if (photoAbortController === controller) {
      photoAbortController = null;
    }
  }
}

async function rerenderCurrentPhoto() {
  if (settings.imageMode === 'off') {
    cancelArticlePhoto(false);
    nav.showingCover = false;
    syncGlasses();
    syncStatusAndPreview();
    return;
  }
  if (nav.screen !== 'reader') return;
  if (settings.imageMode === 'cover' && hasArticlePhoto() && nav.lineOffset === 0) {
    nav.showingCover = true;
  } else if (settings.imageMode !== 'cover') {
    nav.showingCover = false;
  }
  if (!currentPhotoBlob && nav.currentArticle?.imageUrl) {
    await loadArticlePhoto(nav.currentArticle.id, nav.currentArticle.imageUrl);
    return;
  }
  const gen = ++photoGeneration;
  const geom = activePhotoGeometry();
  const bytes = currentPhotoBlob
    ? await renderGrayscaleImage(currentPhotoBlob, geom.width, geom.height, settings.imageBrightness)
    : await blankImageBytes(geom.width, geom.height);
  if (gen !== photoGeneration || !settings.showImages || nav.screen !== 'reader') return;
  currentPhotoBytes = bytes;
  setPhotoPreviewBytes(bytes);
  syncGlasses();
  syncStatusAndPreview();
}

function buildFrame(): GlassesFrame {
  const lang = settings.language;
  const time = currentTimeStr();
  const battery = batteryStr();

  const busyLabel = t(lang, nav.refreshing ? 'statusRefreshing' : 'statusLoading');

  if (nav.screen === 'sites') {
    const emptyLabel = nav.loading ? busyLabel : nav.message || t(lang, 'noSites');
    const headerLeft = nav.loading
      ? busyLabel
      : nav.message
        ? nav.message
        : `${t(lang, 'sitesHeader')} (${nav.sites.length})`;
    listEntries = nav.buildSiteListEntries(t(lang, 'prevPage'), t(lang, 'nextPage'), emptyLabel, t(lang, 'helpMenu'));
    const stateTag = nav.sites.length === 0 ? `:${nav.loading ? (nav.refreshing ? 'refreshing' : 'loading') : nav.message || 'empty'}` : '';
    return {
      mode: 'sites',
      headerLeft,
      time,
      battery,
      listKey: `sites:${lang}:${nav.sitePage}:${nav.sites.map((s) => `${s.id}:${s.articleCount}`).join(',')}${stateTag}`,
      listItems: listEntries.map((e) => e.label),
      visibleLines: settings.visibleLines,
      showImages: settings.showImages,
      imageScale: settings.imageScale,
      photo: [],
      headerBrightness: settings.headerBrightness,
      titleBrightness: settings.titleBrightness,
      bodyBrightness: settings.bodyBrightness,
    };
  }

  if (nav.screen === 'ai_menu') {
    listEntries = nav.buildAIMenuEntries(
      t(lang, 'aiTranslate'),
      t(lang, 'aiSummarize'),
      aiStatus.customPrompts,
      t(lang, 'aiCustomPrompt'),
    );
    return {
      mode: 'ai_menu',
      headerLeft: t(lang, 'aiMenuTitle'),
      time,
      battery,
      listKey: `ai_menu:${lang}:${listEntries.map((e) => e.label).join('|')}`,
      listItems: listEntries.map((e) => e.label),
      visibleLines: settings.visibleLines,
      showImages: settings.showImages,
      imageScale: settings.imageScale,
      photo: [],
      headerBrightness: settings.headerBrightness,
      titleBrightness: settings.titleBrightness,
      bodyBrightness: settings.bodyBrightness,
    };
  }

  if (nav.screen === 'end_of_list') {
    listEntries = nav.buildEndOfListEntries(t(lang, 'endOfListBack'), t(lang, 'endOfListRefresh'));
    return {
      mode: 'end_of_list',
      headerLeft: nav.loading ? busyLabel : t(lang, 'endOfListTitle'),
      time,
      battery,
      listKey: `end_of_list:${lang}:${nav.selectedSite?.id ?? 0}:${nav.loading ? 'loading' : 'ready'}`,
      listItems: listEntries.map((e) => e.label),
      visibleLines: settings.visibleLines,
      showImages: settings.showImages,
      imageScale: settings.imageScale,
      photo: [],
      headerBrightness: settings.headerBrightness,
      titleBrightness: settings.titleBrightness,
      bodyBrightness: settings.bodyBrightness,
    };
  }

  if (nav.screen === 'articles') {
    const emptyLabel = nav.loading ? busyLabel : nav.message || t(lang, 'noArticles');
    const headerLeft = nav.loading
      ? busyLabel
      : nav.message
        ? nav.message
        : nav.selectedSite?.name || t(lang, 'sitesHeader');
    listEntries = nav.buildArticleListEntries(t(lang, 'prevPage'), t(lang, 'nextPage'), emptyLabel);
    const stateTag = nav.articles.length === 0 ? `:${nav.loading ? (nav.refreshing ? 'refreshing' : 'loading') : nav.message || 'empty'}` : '';
    return {
      mode: 'articles',
      headerLeft,
      time,
      battery,
      listKey: `articles:${nav.selectedSite?.id}:${nav.articleOffset}:${nav.articles.map((a) => `${a.id}:${a.isRead ? 1 : 0}:${a.hasAiContent ? 1 : 0}:${a.aiTitle || ''}`).join(',')}${stateTag}`,
      listItems: listEntries.map((e) => e.label),
      visibleLines: settings.visibleLines,
      showImages: settings.showImages,
      imageScale: settings.imageScale,
      photo: [],
      headerBrightness: settings.headerBrightness,
      titleBrightness: settings.titleBrightness,
      bodyBrightness: settings.bodyBrightness,
    };
  }

  const showPhoto = readerShowPhoto();
  const coverOnly = settings.imageMode === 'cover' && nav.showingCover && showPhoto;
  const linesCount = currentVisibleLines();
  const progress = nav.readerProgress(linesCount, hasCoverPage());
  const autoTag = nav.autoScrolling ? ` ${t(lang, 'autoOn')}` : '';
  const aiPrefix = nav.aiViewActive ? `[${nav.aiViewLabel || 'AI'}] ` : '';
  const readerHeaderLeft = aiBusy
    ? `${t(lang, 'aiProcessing')}${'.'.repeat(aiDotStep)}`
    : nav.message
      ? nav.message
      : `${aiPrefix}${progress}${autoTag}`;
  const menuItems: GlassesMenuItem[] = [];
  if (!nav.helpMode && aiStatus.enabled) {
    if (aiBusy) {
      menuItems.push({ itemID: MENU_ID_STOP_AI, itemName: t(lang, 'aiStop') });
    } else {
      menuItems.push({ itemID: MENU_ID_AI, itemName: t(lang, 'aiBtn') });
      if (nav.aiViewActive) {
        menuItems.push({ itemID: MENU_ID_ORIGINAL, itemName: t(lang, 'aiOriginal') });
      }
    }
  }
  return {
    mode: 'reader',
    headerLeft: readerHeaderLeft,
    time,
    battery,
    articleId: String(nav.currentArticle?.id ?? ''),
    title: nav.currentArticle?.aiTitle?.trim() || nav.currentArticle?.title || '',
    body: coverOnly ? '' : nav.readerBodyText(linesCount),
    menuItems,
    visibleLines: linesCount,
    coverOnly,
    showImages: showPhoto,
    imageScale: settings.imageScale,
    photo: showPhoto ? currentPhotoBytes : [],
    headerBrightness: settings.headerBrightness,
    titleBrightness: settings.titleBrightness,
    bodyBrightness: settings.bodyBrightness,
  };
}

function syncGlasses(forceForeground = false) {
  glasses.present(buildFrame(), forceForeground);
}

async function persistSettings(patch: Partial<Settings>, reconnect = false) {
  settings = sanitizeSettings({ ...settings, ...patch });
  if (patch.language && nav.helpMode && nav.screen === 'reader') {
    nav.openHelp(t(settings.language, 'helpTitle'), t(settings.language, 'helpBody'));
  }
  try {
    await settingsStore.save(settings);
  } catch (err) {
    serverMessage = err instanceof Error ? err.message : 'Save failed';
  }
  if (reconnect) {
    syncAllUI(true);
    await loadSites();
  } else {
    syncGlasses();
    syncAllUI(false);
  }
}

function escapeHtml(str: string): string {
  return String(str || '').replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m] || m));
}

function brightnessOptions(): string {
  return BRIGHTNESS_STEPS.map((b) => `<option value="${b}">${b * 25}%</option>`).join('');
}

function mountUI() {
  if (uiMounted) return;
  const root = document.getElementById('app');
  if (!root) return;

  root.innerHTML = `
    <div class="page">
      <header class="header">
        <h1 data-i18n="appTitle"></h1>
        <div class="pills">
          <span id="pill-server" class="pill"></span>
          <span id="pill-glasses" class="pill"></span>
        </div>
      </header>

      <section class="card">
        <h2 data-i18n="serverCard"></h2>
        <label class="field">
          <span data-i18n="serverUrl"></span>
          <input id="inp-server-url" type="url" placeholder="https://xxx.trycloudflare.com or http://192.168.0.10:4174" />
        </label>
        <label class="field">
          <span data-i18n="apiToken"></span>
          <input id="inp-api-token" type="password" placeholder="Optional bearer token" />
        </label>
        <div class="row">
          <button id="btn-save-server" class="btn primary" data-i18n="saveAndConnect"></button>
          <button id="btn-test-server" class="btn" data-i18n="testConnection"></button>
        </div>
        <div id="server-message" class="hint" hidden></div>
      </section>

      <section class="card">
        <div class="row">
          <h2 style="flex:2;" data-i18n="previewCard"></h2>
          <button id="btn-refresh" class="btn" style="flex:0 0 auto;padding:6px 10px;" data-i18n="refresh"></button>
        </div>
        <div id="hud-preview" class="hud-preview" data-screen="sites">
          <div class="hud-top">
            <span id="hud-top-left"></span>
            <span id="hud-top-right"></span>
          </div>
          <div id="hud-content"></div>
        </div>
        <div class="row">
          <button id="btn-back" class="btn"></button>
          <button id="btn-prev" class="btn">▲</button>
          <button id="btn-auto" class="btn"></button>
          <button id="btn-ai" class="btn"></button>
          <button id="btn-next" class="btn">▼</button>
        </div>
        <div id="glasses-diag" class="hint" hidden></div>
      </section>

      <section class="card">
        <h2 data-i18n="settingsCard"></h2>
        <div class="row">
          <label class="field">
            <span data-i18n="language"></span>
            <select id="sel-lang">
              <option value="ko">한국어</option>
              <option value="en">English</option>
              <option value="ja">日本語</option>
              <option value="zh">简体中文</option>
            </select>
          </label>
          <label class="field">
            <span data-i18n="visibleLines"></span>
            <select id="sel-lines">
              ${[1, 2, 3, 4, 5, 6, 7, 8].map((n) => `<option value="${n}">${n}</option>`).join('')}
            </select>
          </label>
        </div>
        <div class="row">
          <label class="field">
            <span data-i18n="scrollUnit"></span>
            <select id="sel-scroll-unit">
              <option value="page" data-i18n="scrollPage"></option>
              <option value="line" data-i18n="scrollLine"></option>
            </select>
          </label>
          <label class="field">
            <span data-i18n="tapAction"></span>
            <select id="sel-tap-action">
              <option value="autoScroll" data-i18n="tapAutoScroll"></option>
              <option value="nextPage" data-i18n="tapNextPage"></option>
            </select>
          </label>
        </div>
        <div class="row">
          <label class="field">
            <span data-i18n="autoScrollSec"></span>
            <input id="inp-auto-sec" type="number" min="1" max="15" />
          </label>
          <label class="field">
            <span data-i18n="showImages"></span>
            <select id="sel-show-img">
              <option value="cover" data-i18n="imageModeCover"></option>
              <option value="firstPage" data-i18n="imageModeFirstPage"></option>
              <option value="always" data-i18n="imageModeAlways"></option>
              <option value="off" data-i18n="imageModeOff"></option>
            </select>
          </label>
          <label class="field">
            <span data-i18n="imageScale"></span>
            <select id="sel-img-scale">
              ${IMAGE_SCALE_STEPS.map((s) => `<option value="${s}">${s}%</option>`).join('')}
            </select>
          </label>
        </div>
        <div class="row">
          <label class="field"><span data-i18n="brightnessHeader"></span><select id="sel-b-head">${brightnessOptions()}</select></label>
          <label class="field"><span data-i18n="brightnessTitle"></span><select id="sel-b-title">${brightnessOptions()}</select></label>
        </div>
        <div class="row">
          <label class="field"><span data-i18n="brightnessBody"></span><select id="sel-b-body">${brightnessOptions()}</select></label>
          <label class="field"><span data-i18n="brightnessImage"></span><select id="sel-b-img">${brightnessOptions()}</select></label>
        </div>
      </section>

      <footer class="footer">DKST Even Web Gateway v${escapeHtml(VERSION)} · Copyright (C) 2026 DINKI'ssTyle</footer>
    </div>
  `;

  const inpUrl = root.querySelector<HTMLInputElement>('#inp-server-url');
  const inpToken = root.querySelector<HTMLInputElement>('#inp-api-token');
  const markServerDirty = () => {
    serverInputsDirty = true;
  };
  inpUrl?.addEventListener('input', markServerDirty);
  inpToken?.addEventListener('input', markServerDirty);

  root.querySelector('#btn-save-server')?.addEventListener('click', () => {
    const url = normalizeServerUrl(inpUrl?.value ?? '');
    const token = (inpToken?.value ?? '').trim();
    serverInputsDirty = false;
    void persistSettings({ serverUrl: url, apiToken: token }, true);
  });

  root.querySelector('#btn-test-server')?.addEventListener('click', async () => {
    const url = normalizeServerUrl(inpUrl?.value ?? '');
    const token = (inpToken?.value ?? '').trim();
    settings = sanitizeSettings({ ...settings, serverUrl: url, apiToken: token });
    try {
      const [h] = await Promise.all([api.health(), refreshAIStatus()]);
      serverConnected = true;
      serverMessage = `${h.name} v${h.version} · ${h.siteCount} sites`;
      syncGlasses();
    } catch (err) {
      serverConnected = false;
      serverMessage = err instanceof Error ? err.message : String(err);
    }
    syncStatusAndPreview();
  });

  root.querySelector('#btn-refresh')?.addEventListener('click', async () => {
    if (nav.screen === 'articles' && nav.selectedSite) {
      await refreshCurrentSiteArticles();
    } else {
      await loadSites(true);
    }
    glasses.forceResync();
  });

  root.querySelector('#hud-content')?.addEventListener('click', (event) => {
    const btn = (event.target as Element | null)?.closest<HTMLElement>('[data-hud-idx]');
    if (!btn) return;
    const idx = Number(btn.dataset.hudIdx);
    if (Number.isFinite(idx)) {
      syncGlasses(true);
      void handleListSelect(idx);
    }
  });

  root.querySelector('#btn-back')?.addEventListener('click', () => handleBackOrExit(true));
  root.querySelector('#btn-prev')?.addEventListener('click', () => handleReaderScroll(-1, true));
  root.querySelector('#btn-next')?.addEventListener('click', () => handleReaderScroll(1, true));
  root.querySelector('#btn-auto')?.addEventListener('click', () => {
    if (nav.autoScrolling) stopAutoScroll();
    else startAutoScroll();
  });
  root.querySelector('#btn-ai')?.addEventListener('click', () => {
    if (aiBusy) {
      cancelAIRequest(true, true);
    } else {
      handleMenuClick(MENU_ID_AI, true);
    }
  });

  root.querySelector('#sel-lang')?.addEventListener('change', (e) => {
    void persistSettings({ language: (e.target as HTMLSelectElement).value as Language });
  });
  root.querySelector('#sel-lines')?.addEventListener('change', (e) => {
    void persistSettings({ visibleLines: Number((e.target as HTMLSelectElement).value) });
  });
  root.querySelector('#sel-scroll-unit')?.addEventListener('change', (e) => {
    void persistSettings({ scrollUnit: (e.target as HTMLSelectElement).value as 'page' | 'line' });
  });
  root.querySelector('#sel-tap-action')?.addEventListener('change', (e) => {
    void persistSettings({ tapAction: (e.target as HTMLSelectElement).value as 'autoScroll' | 'nextPage' });
  });
  root.querySelector('#inp-auto-sec')?.addEventListener('change', (e) => {
    void persistSettings({ autoScrollSeconds: Number((e.target as HTMLInputElement).value) });
  });
  root.querySelector('#sel-show-img')?.addEventListener('change', (e) => {
    const imageMode = (e.target as HTMLSelectElement).value as ImageDisplayMode;
    const showImages = imageMode !== 'off';
    if (!showImages) {
      cancelArticlePhoto(false);
      nav.showingCover = false;
    }
    void persistSettings({ imageMode, showImages }).then(() => rerenderCurrentPhoto());
  });
  root.querySelector('#sel-img-scale')?.addEventListener('change', (e) => {
    const imageScale = Number((e.target as HTMLSelectElement).value) as ImageScale;
    void persistSettings({ imageScale }).then(() => rerenderCurrentPhoto());
  });
  root.querySelector('#sel-b-head')?.addEventListener('change', (e) => {
    void persistSettings({ headerBrightness: Number((e.target as HTMLSelectElement).value) as Brightness });
  });
  root.querySelector('#sel-b-title')?.addEventListener('change', (e) => {
    void persistSettings({ titleBrightness: Number((e.target as HTMLSelectElement).value) as Brightness });
  });
  root.querySelector('#sel-b-body')?.addEventListener('change', (e) => {
    void persistSettings({ bodyBrightness: Number((e.target as HTMLSelectElement).value) as Brightness });
  });
  root.querySelector('#sel-b-img')?.addEventListener('change', (e) => {
    const imageBrightness = Number((e.target as HTMLSelectElement).value) as Brightness;
    void persistSettings({ imageBrightness }).then(() => rerenderCurrentPhoto());
  });

  uiMounted = true;
}

function syncLabels() {
  if (!uiMounted || renderedLang === settings.language) return;
  const root = document.getElementById('app');
  if (!root) return;
  const lang = settings.language;
  document.documentElement.lang = lang;
  root.querySelectorAll<HTMLElement>('[data-i18n]').forEach((el) => {
    const key = el.dataset.i18n as I18nKey | undefined;
    if (key) el.textContent = t(lang, key);
  });
  renderedLang = lang;
}

function syncServerInputs(force = false) {
  if (!uiMounted) return;
  if (!force && serverInputsDirty) return;
  const inpUrl = document.getElementById('inp-server-url') as HTMLInputElement | null;
  const inpToken = document.getElementById('inp-api-token') as HTMLInputElement | null;
  if (inpUrl && document.activeElement !== inpUrl) {
    inpUrl.value = settings.serverUrl;
  }
  if (inpToken && document.activeElement !== inpToken) {
    inpToken.value = settings.apiToken;
  }
  if (force) serverInputsDirty = false;
}

function syncSettingsControls() {
  if (!uiMounted) return;
  const setVal = (id: string, value: string) => {
    const el = document.getElementById(id) as HTMLInputElement | HTMLSelectElement | null;
    if (el && document.activeElement !== el && el.value !== value) {
      el.value = value;
    }
  };
  setVal('sel-lang', settings.language);
  setVal('sel-lines', String(settings.visibleLines));
  setVal('sel-scroll-unit', settings.scrollUnit);
  setVal('sel-tap-action', settings.tapAction);
  setVal('inp-auto-sec', String(settings.autoScrollSeconds));
  setVal('sel-show-img', settings.imageMode);
  setVal('sel-img-scale', String(settings.imageScale));
  setVal('sel-b-head', String(settings.headerBrightness));
  setVal('sel-b-title', String(settings.titleBrightness));
  setVal('sel-b-body', String(settings.bodyBrightness));
  setVal('sel-b-img', String(settings.imageBrightness));
}

function syncStatusAndPreview() {
  if (!uiMounted) return;
  const lang = settings.language;
  const tr = (k: I18nKey) => t(lang, k);
  const frame = buildFrame();

  const pillServer = document.getElementById('pill-server');
  if (pillServer) {
    pillServer.textContent = serverConnected ? tr('statusReady') : tr('statusDisconnected');
    pillServer.className = `pill ${serverConnected ? 'ok' : ''}`.trim();
  }

  const pillGlasses = document.getElementById('pill-glasses');
  if (pillGlasses) {
    pillGlasses.textContent = tr(glassesStatus);
    const stateClass = glassesStatus === 'glassesConnected' ? 'ok' : glassesStatus === 'glassesError' ? 'err' : '';
    pillGlasses.className = `pill ${stateClass}`.trim();
  }

  const msgEl = document.getElementById('server-message');
  if (msgEl) {
    if (serverMessage) {
      msgEl.hidden = false;
      msgEl.textContent = serverMessage;
      msgEl.className = serverConnected ? 'hint' : 'err-text';
    } else {
      msgEl.hidden = true;
      msgEl.textContent = '';
    }
  }

  const hudPreview = document.getElementById('hud-preview');
  if (hudPreview) hudPreview.dataset.screen = frame.mode;

  const topLeft = document.getElementById('hud-top-left');
  if (topLeft) topLeft.textContent = frame.headerLeft;

  const topRight = document.getElementById('hud-top-right');
  if (topRight) topRight.textContent = `${frame.time} | ${frame.battery}`;

  const inlineImgHtml =
    frame.mode === 'reader' && !frame.coverOnly && frame.showImages && currentPhotoPreviewUrl
      ? `<div class="hud-reader-inline-img"><img src="${currentPhotoPreviewUrl}" alt="photo" /></div>`
      : '';
  const hudMarkup =
    frame.mode === 'reader'
      ? frame.coverOnly
        ? `<div class="hud-reader-title">${escapeHtml(frame.title || '')}</div><div class="hud-reader-cover">${currentPhotoPreviewUrl ? `<img src="${currentPhotoPreviewUrl}" alt="cover" />` : '<span>[IMAGE]</span>'}</div>`
        : `<div class="hud-reader-title">${escapeHtml(frame.title || '')}</div>${inlineImgHtml}<div class="hud-reader-body">${escapeHtml(frame.body || '')}</div>`
      : `<div class="hud-list">${(frame.listItems || [])
          .map((item, idx) => `<button class="hud-list-item" data-hud-idx="${idx}">${escapeHtml(item)}</button>`)
          .join('')}</div>`;

  const hudContent = document.getElementById('hud-content');
  if (hudContent && hudMarkup !== lastHudMarkup) {
    hudContent.innerHTML = hudMarkup;
    lastHudMarkup = hudMarkup;
  }

  const btnBack = document.getElementById('btn-back') as HTMLButtonElement | null;
  if (btnBack) {
    btnBack.textContent = `← ${tr('back')}`;
    btnBack.disabled = nav.screen === 'sites';
  }
  const btnPrev = document.getElementById('btn-prev') as HTMLButtonElement | null;
  if (btnPrev) btnPrev.disabled = nav.screen !== 'reader';

  const btnNext = document.getElementById('btn-next') as HTMLButtonElement | null;
  if (btnNext) btnNext.disabled = nav.screen !== 'reader';

  const btnAuto = document.getElementById('btn-auto') as HTMLButtonElement | null;
  if (btnAuto) {
    btnAuto.textContent = nav.autoScrolling ? tr('autoOn') : tr('autoOff');
    btnAuto.className = `btn ${nav.autoScrolling ? 'active' : ''}`.trim();
    btnAuto.disabled = nav.screen !== 'reader';
  }

  const btnAI = document.getElementById('btn-ai') as HTMLButtonElement | null;
  if (btnAI) {
    btnAI.textContent = aiBusy ? tr('aiStop') : tr('aiBtn');
    btnAI.className = `btn ${aiBusy ? 'active' : ''}`.trim();
    btnAI.disabled = !aiBusy && (nav.screen !== 'reader' || nav.helpMode || !aiStatus.enabled);
  }

  const diagEl = document.getElementById('glasses-diag');
  if (diagEl) {
    if (glassesDiag) {
      diagEl.hidden = false;
      diagEl.textContent = `HUD: ${glassesDiag}`;
    } else {
      diagEl.hidden = true;
      diagEl.textContent = '';
    }
  }
}

function syncAllUI(forceServerInputs = false) {
  mountUI();
  syncLabels();
  syncServerInputs(forceServerInputs);
  syncSettingsControls();
  syncStatusAndPreview();
}

async function boot() {
  installInteractionGuards();
  mountUI();
  const loaded = await settingsStore.load();
  settings = loaded.settings;
  syncAllUI(true);
  glasses.start();
  if (!glasses.hasHost) {
    await loadSites();
  }
  nativeTimers.setInterval(() => {
    syncGlasses(false);
    syncStatusAndPreview();
  }, 30000);
}

void boot();
