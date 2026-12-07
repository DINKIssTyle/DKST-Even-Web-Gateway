import './styles.css';
import { GatewayClient, type AIStatusResponse, type GatewaySite } from './api.ts';
import { BRIGHTNESS_STEPS, IMAGE_SCALE_STEPS, type Brightness, type ImageScale } from './appearance.ts';
import { GlassesDisplay, type GlassesFrame, type GlassesMenuItem, type GlassesStatusKey } from './glasses.ts';
import { t, type I18nKey } from './i18n.ts';
import { SettingsStore } from './native-settings.ts';
import { nativeTimers } from './native-timers.ts';
import { NavigationState, sliceVisibleList, type ListEntry } from './navigation.ts';
import {
  blankImageBytes,
  coverPhotoGeometry,
  effectiveVisibleLines,
  photoGeometry,
  prepareZoomImageSurface,
  renderGrayscaleImage,
  sliceZoomTiles,
  ZOOM_SCROLL_STEP,
  type ZoomImageSurface,
} from './render.ts';
import { DEFAULT_SETTINGS, normalizeServerUrl, sanitizeSettings, type ImageDisplayMode, type Language, type Settings } from './settings.ts';
import { installInteractionGuards } from './ui-interaction.ts';

const VERSION = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '0.1.1';
const DESKTOP_RELEASES_URL = 'https://github.com/DINKIssTyle/DKST-Even-Web-Gateway/releases';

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
let currentPhotoArticleId = '';
let photoAbortController: AbortController | null = null;
let photoGeneration = 0;
let zoomBlob: Blob | null = null;
let zoomSurface: ZoomImageSurface | null = null;
let zoomTiles: number[][] = [];
let zoomAbortController: AbortController | null = null;
let zoomGeneration = 0;
let navAbortController: AbortController | null = null;
let navGeneration = 0;
let autoTimer: ReturnType<typeof setInterval> | undefined;
let listEntries: ListEntry[] = [];

let uiMounted = false;
let renderedLang: Language | null = null;
let serverInputsDirty = false;

const glasses = new GlassesDisplay(
  {
    onListScroll: (delta) => handleListScroll(delta),
    onListSelect: () => void handleListSelect(),
    onListLongPress: () => void handleListLongPress(),
    onMenuClick: (itemID) => handleMenuClick(itemID),
    onReaderTap: () => handleReaderTap(),
    onReaderScroll: (delta) => handleReaderScroll(delta),
    onReaderLongPress: () => void openImageZoom(),
    onZoomTap: () => void handleZoomTap(),
    onZoomScroll: (delta) => void handleZoomScroll(delta),
    onZoomClose: () => closeImageZoom(),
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
  cancelImageZoomState();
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

function cancelImageZoomState() {
  zoomGeneration += 1;
  if (zoomAbortController) {
    zoomAbortController.abort();
    zoomAbortController = null;
  }
  zoomBlob = null;
  zoomSurface = null;
  zoomTiles = [];
}

async function openImageZoom() {
  const imageUrl = nav.currentArticle?.imageUrl;
  if (!imageUrl || !nav.openImageZoom(settings.zoomFitMode)) return;
  stopAutoScroll();
  cancelImageZoomState();
  const gen = zoomGeneration;
  const controller = new AbortController();
  zoomAbortController = controller;
  syncGlasses();
  syncStatusAndPreview();

  try {
    let blob: Blob | null = null;
    try {
      blob = await api.fetchImageBlob(imageUrl, controller.signal, 576, 1200);
    } catch {
      blob = currentPhotoBlob;
    }
    if (gen !== zoomGeneration || nav.screen !== 'image_zoom' || !blob) return;
    zoomBlob = blob;
    const surface = await prepareZoomImageSurface(blob, settings.imageBrightness, nav.zoomFitMode);
    if (gen !== zoomGeneration || nav.screen !== 'image_zoom') return;
    zoomSurface = surface;
    nav.zoomMaxScrollY = surface.maxScrollY;
    nav.zoomScrollY = 0;
    const tiles = await sliceZoomTiles(surface, 0);
    if (gen !== zoomGeneration || nav.screen !== 'image_zoom') return;
    zoomTiles = tiles;
    syncGlasses();
    syncStatusAndPreview();
  } catch {
    if (gen !== zoomGeneration) return;
    closeImageZoom();
  } finally {
    if (zoomAbortController === controller) {
      zoomAbortController = null;
    }
  }
}

async function handleZoomTap() {
  if (!zoomBlob || nav.screen !== 'image_zoom') return;
  const nextFit = nav.toggleImageZoomFit();
  if (!nextFit) return;
  const gen = zoomGeneration;
  const surface = await prepareZoomImageSurface(zoomBlob, settings.imageBrightness, nextFit);
  if (gen !== zoomGeneration || nav.screen !== 'image_zoom' || nav.zoomFitMode !== nextFit) return;
  zoomSurface = surface;
  nav.zoomMaxScrollY = surface.maxScrollY;
  nav.zoomScrollY = 0;
  const tiles = await sliceZoomTiles(surface, 0);
  if (gen !== zoomGeneration || nav.screen !== 'image_zoom' || nav.zoomFitMode !== nextFit) return;
  zoomTiles = tiles;
  syncGlasses();
}

async function handleZoomScroll(delta: -1 | 1) {
  if (!zoomSurface || !nav.scrollImageZoom(delta, ZOOM_SCROLL_STEP)) return;
  const gen = zoomGeneration;
  const targetY = nav.zoomScrollY;
  const tiles = await sliceZoomTiles(zoomSurface, targetY);
  if (gen !== zoomGeneration || nav.screen !== 'image_zoom' || nav.zoomScrollY !== targetY) return;
  zoomTiles = tiles;
  syncGlasses();
}

function closeImageZoom() {
  cancelImageZoomState();
  if (nav.closeImageZoom()) {
    syncGlasses();
    syncStatusAndPreview();
  }
}

function cancelArticlePhoto(clearBlob = false) {
  photoGeneration += 1;
  if (photoAbortController) {
    photoAbortController.abort();
    photoAbortController = null;
  }
  currentPhotoBytes = [];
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

function handleNextArticle(forceForeground = false) {
  if (nav.screen !== 'reader') return;
  if (nav.autoScrolling) stopAutoScroll();
  const next = nav.adjacentArticle(1);
  if (next) {
    void openArticle(next.id, false, forceForeground);
  } else if (nav.isWikipediaRandom() && nav.selectedSite) {
    void openNextRandomWikipedia(nav.selectedSite, false, forceForeground);
  } else if (!nav.helpMode && nav.selectedSite && nav.openEndOfList()) {
    cancelAIRequest(false);
    cancelArticlePhoto(true);
    syncGlasses(forceForeground);
    syncStatusAndPreview();
  }
}

function handleReaderTap() {
  if (nav.screen !== 'reader') return;
  if (settings.tapAction === 'nextPage') {
    handleReaderScroll(1);
    return;
  }
  if (settings.tapAction === 'nextArticle') {
    handleNextArticle();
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
    void openArticle(adjacent.id, false, forceForeground, delta === -1);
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
    if (aiBusy) {
      cancelAIRequest(false, forceForeground);
    }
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
  if (nav.screen !== 'image_zoom') {
    nav.screen = 'reader';
  }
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

  const activeCollectionId = nav.selectedSite?.kind === 'collection' ? nav.selectedSite.id : undefined;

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
          const preserveCover = action === 'site_content' || !isFirst;
          nav.applyAIResult(streamLabel, streamTitle, accumulated, !isFirst, preserveCover);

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
      45000,
      activeCollectionId,
    );
    if (gen !== aiGeneration) return;
    stopAIAnimation();
    aiAbortController = null;
    if (action === 'site_content') {
      const summary = nav.articles.find((a) => a.id === articleId);
      if (summary) summary.hasAiContent = true;
    }
    const preserveCover = action === 'site_content' || streamStarted;
    nav.applyAIResult(res.label || streamLabel, res.title || streamTitle, res.contentText, streamStarted, preserveCover);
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
  if (nav.screen === 'image_zoom') {
    cancelImageZoomState();
    nav.goBack(settings.listLines);
    syncGlasses(forceForeground);
    syncStatusAndPreview();
    return true;
  }
  stopAutoScroll();
  cancelAIRequest(false);
  cancelNavRequest();
  nav.loading = false;
  nav.refreshing = false;
  nav.message = '';
  const wasReader = nav.screen === 'reader';
  const wentBack = nav.goBack(settings.listLines);
  if (wentBack) {
    if (wasReader && nav.screen !== 'reader') cancelArticlePhoto(true);
    syncGlasses(forceForeground);
    syncStatusAndPreview();
  }
  return wentBack;
}

function handleListScroll(delta: -1 | 1) {
  if (nav.scrollList(delta, listEntries.length, settings.listLines)) {
    syncGlasses();
    syncStatusAndPreview();
  }
}

async function handleListSelect() {
  const listIndex = nav.activeListIndex(listEntries.length);
  const entry = listEntries[listIndex];
  if (!entry) return;

  if (nav.screen === 'sites') {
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
    if (entry.itemIndex === undefined || entry.itemIndex < 0) return;
    const art = nav.articles[entry.itemIndex];
    if (!art) return;
    await openArticle(art.id);
  }
}

async function handleListLongPress() {
  if (nav.screen === 'sites') {
    const listIndex = nav.activeListIndex(listEntries.length);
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
    const [res] = await Promise.all([api.refreshSite(siteId, signal, true), refreshAIStatus(signal)]);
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
    if (detail.aiContentPending) {
      void runAIAction('site_content', forceForeground);
    } else if (resumeAutoScroll) {
      startAutoScroll();
    }
    void loadArticlePhoto(detail.id, detail.imageUrl);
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

async function openArticle(articleId: number, resumeAutoScroll = false, forceForeground = false, startAtEnd = false) {
  const { gen, signal } = beginNavRequest();
  cancelAIRequest(false);
  cancelArticlePhoto(true);
  nav.loading = true;
  nav.message = '';
  syncGlasses(forceForeground);
  syncStatusAndPreview();
  try {
    const activeCollectionId = nav.selectedSite?.kind === 'collection' ? nav.selectedSite.id : undefined;
    const [detail] = await Promise.all([api.getArticle(articleId, signal, activeCollectionId), refreshAIStatus(signal)]);
    if (gen !== navGeneration) return;
    nav.openArticle(detail, !startAtEnd && settings.imageMode === 'cover');
    if (startAtEnd) {
      const hasPhoto = Boolean(detail.imageUrl);
      const inlineAlways = hasPhoto && settings.imageMode === 'always';
      const endLines = effectiveVisibleLines(settings.visibleLines, inlineAlways, settings.imageScale);
      nav.jumpToEnd(endLines);
      if (nav.lineOffset === 0 && hasPhoto && settings.imageMode === 'firstPage') {
        const withPhotoLines = effectiveVisibleLines(settings.visibleLines, true, settings.imageScale);
        if (nav.bodyLines.length > withPhotoLines) {
          nav.jumpToEnd(withPhotoLines);
        }
      }
    }
    void api.markRead(articleId).catch(() => {});
    const summary = nav.articles.find((a) => a.id === articleId);
    if (summary) {
      summary.isRead = true;
      if (detail.aiContent?.trim()) summary.hasAiContent = true;
    }
    if (detail.aiContentPending) {
      void runAIAction('site_content', forceForeground);
    } else if (resumeAutoScroll) {
      startAutoScroll();
    }
    void loadArticlePhoto(detail.id, detail.imageUrl);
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
    syncGlasses();
    syncStatusAndPreview();
  } catch {
    if (gen !== photoGeneration || !settings.showImages || nav.screen !== 'reader') return;
    const blank = await blankImageBytes(geom.width, geom.height);
    if (gen !== photoGeneration || !settings.showImages || nav.screen !== 'reader') return;
    currentPhotoBytes = blank;
    syncGlasses();
    syncStatusAndPreview();
  } finally {
    if (photoAbortController === controller) {
      photoAbortController = null;
    }
  }
}

async function rerenderCurrentPhoto() {
  if (nav.screen === 'image_zoom' && zoomBlob) {
    const gen = zoomGeneration;
    const surface = await prepareZoomImageSurface(zoomBlob, settings.imageBrightness, nav.zoomFitMode);
    if (gen !== zoomGeneration || nav.screen !== 'image_zoom') return;
    zoomSurface = surface;
    nav.zoomMaxScrollY = surface.maxScrollY;
    nav.zoomScrollY = Math.min(nav.zoomScrollY, surface.maxScrollY);
    const tiles = await sliceZoomTiles(surface, nav.zoomScrollY);
    if (gen !== zoomGeneration || nav.screen !== 'image_zoom') return;
    zoomTiles = tiles;
    syncGlasses();
    return;
  }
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
    listEntries = nav.buildSiteEntries(emptyLabel, t(lang, 'helpMenu'));
    const win = sliceVisibleList(listEntries, nav.siteIndex, nav.siteScrollTop, settings.listLines);
    nav.siteIndex = win.index;
    nav.siteScrollTop = win.scrollTop;
    const headerLeft = nav.loading
      ? busyLabel
      : nav.message
        ? nav.message
        : nav.sites.length > 0
          ? `${t(lang, 'sitesHeader')} (${win.index + 1}/${win.total})`
          : `${t(lang, 'sitesHeader')} (0)`;
    return {
      mode: 'sites',
      headerLeft,
      time,
      battery,
      listItems: win.items,
      selectedRow: win.selectedRow,
      listRows: settings.listLines,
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
    const win = sliceVisibleList(listEntries, nav.aiMenuIndex, nav.aiMenuScrollTop, settings.listLines);
    nav.aiMenuIndex = win.index;
    nav.aiMenuScrollTop = win.scrollTop;
    return {
      mode: 'ai_menu',
      headerLeft: t(lang, 'aiMenuTitle'),
      time,
      battery,
      listItems: win.items,
      selectedRow: win.selectedRow,
      listRows: settings.listLines,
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
    const win = sliceVisibleList(listEntries, nav.endOfListIndex, 0, settings.listLines);
    nav.endOfListIndex = win.index;
    return {
      mode: 'end_of_list',
      headerLeft: nav.loading ? busyLabel : t(lang, 'endOfListTitle'),
      time,
      battery,
      listItems: win.items,
      selectedRow: win.selectedRow,
      listRows: settings.listLines,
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
    listEntries = nav.buildArticleEntries(emptyLabel);
    const win = sliceVisibleList(listEntries, nav.articleIndex, nav.articleScrollTop, settings.listLines);
    nav.articleIndex = win.index;
    nav.articleScrollTop = win.scrollTop;
    const siteName = nav.selectedSite?.name || t(lang, 'sitesHeader');
    const headerLeft = nav.loading
      ? busyLabel
      : nav.message
        ? nav.message
        : nav.articles.length > 0
          ? `${siteName} (${win.index + 1}/${win.total})`
          : siteName;
    return {
      mode: 'articles',
      headerLeft,
      time,
      battery,
      listItems: win.items,
      selectedRow: win.selectedRow,
      listRows: settings.listLines,
      visibleLines: settings.visibleLines,
      showImages: settings.showImages,
      imageScale: settings.imageScale,
      photo: [],
      headerBrightness: settings.headerBrightness,
      titleBrightness: settings.titleBrightness,
      bodyBrightness: settings.bodyBrightness,
    };
  }

  if (nav.screen === 'image_zoom') {
    return {
      mode: 'image_zoom',
      headerLeft: '',
      time,
      battery,
      articleId: String(nav.currentArticle?.id ?? ''),
      visibleLines: settings.visibleLines,
      showImages: true,
      imageScale: settings.imageScale,
      photo: [],
      zoomTiles,
      zoomKey: `${nav.currentArticle?.id ?? ''}:${nav.zoomFitMode}:${nav.zoomScrollY}:${settings.imageBrightness}:${zoomTiles.length}`,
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
    // Keep menu signature stable across AI start/streaming/done so rebuildPageContainer
    // does not wipe and reload the article photo mid-processing.
    menuItems.push({ itemID: MENU_ID_AI, itemName: t(lang, 'aiBtn') });
    if (nav.aiViewActive || aiBusy) {
      menuItems.push({ itemID: MENU_ID_ORIGINAL, itemName: t(lang, 'aiOriginal') });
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

function buildPwaUrl(): string {
  const base = normalizeServerUrl(settings.serverUrl);
  if (!base) return '';
  const token = (settings.apiToken || '').trim();
  return token ? `${base}/#token=${encodeURIComponent(token)}` : `${base}/`;
}

async function copyTextWithFeedback(text: string, btn: HTMLButtonElement | null) {
  if (!text) return;
  let ok = false;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      ok = true;
    }
  } catch {
    ok = false;
  }
  if (!ok) {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      ok = document.execCommand('copy');
      document.body.removeChild(ta);
    } catch {
      ok = false;
    }
  }
  if (ok && btn) {
    const prevKey = btn.dataset.i18n as I18nKey | undefined;
    btn.textContent = t(settings.language, 'copied');
    nativeTimers.setTimeout(() => {
      if (prevKey) btn.textContent = t(settings.language, prevKey);
    }, 1800);
  }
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
        <div id="glasses-diag" class="hint" hidden></div>
      </section>

      <section id="card-pwa" class="card" hidden>
        <h2 data-i18n="pwaCard"></h2>
        <p class="info-desc" data-i18n="pwaDesc"></p>
        <a id="pwa-url-display" class="url-box" href="#" target="_blank" rel="noopener noreferrer"></a>
        <div class="row">
          <a id="btn-open-pwa" class="btn primary link-btn" href="#" target="_blank" rel="noopener noreferrer" data-i18n="openExternalBrowser"></a>
          <button id="btn-copy-pwa" class="btn" type="button" data-i18n="copyUrl"></button>
        </div>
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
            <span data-i18n="listLines"></span>
            <select id="sel-list-lines">
              ${[3, 4, 5, 6, 7, 8, 9].map((n) => `<option value="${n}">${n}</option>`).join('')}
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
              <option value="nextArticle" data-i18n="tapNextArticle"></option>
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
          <label class="field">
            <span data-i18n="zoomFitMode"></span>
            <select id="sel-zoom-fit">
              <option value="width" data-i18n="zoomFitWidth"></option>
              <option value="height" data-i18n="zoomFitHeight"></option>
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

      <section id="card-desktop-app" class="card">
        <h2 data-i18n="desktopAppCard"></h2>
        <p class="info-desc" data-i18n="desktopAppDesc"></p>
        <a id="releases-url-link" class="url-box" href="${DESKTOP_RELEASES_URL}" target="_blank" rel="noopener noreferrer">${DESKTOP_RELEASES_URL}</a>
        <div class="row">
          <a id="btn-open-releases" class="btn primary link-btn" href="${DESKTOP_RELEASES_URL}" target="_blank" rel="noopener noreferrer" data-i18n="openDownloadPage"></a>
          <button id="btn-copy-releases" class="btn" type="button" data-i18n="copyUrl"></button>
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

  root.querySelector<HTMLButtonElement>('#btn-copy-pwa')?.addEventListener('click', (e) => {
    void copyTextWithFeedback(buildPwaUrl(), e.currentTarget as HTMLButtonElement);
  });

  root.querySelector<HTMLButtonElement>('#btn-copy-releases')?.addEventListener('click', (e) => {
    void copyTextWithFeedback(DESKTOP_RELEASES_URL, e.currentTarget as HTMLButtonElement);
  });

  root.querySelector('#sel-lang')?.addEventListener('change', (e) => {
    void persistSettings({ language: (e.target as HTMLSelectElement).value as Language });
  });
  root.querySelector('#sel-list-lines')?.addEventListener('change', (e) => {
    void persistSettings({ listLines: Number((e.target as HTMLSelectElement).value) });
  });
  root.querySelector('#sel-lines')?.addEventListener('change', (e) => {
    void persistSettings({ visibleLines: Number((e.target as HTMLSelectElement).value) });
  });
  root.querySelector('#sel-scroll-unit')?.addEventListener('change', (e) => {
    void persistSettings({ scrollUnit: (e.target as HTMLSelectElement).value as 'page' | 'line' });
  });
  root.querySelector('#sel-tap-action')?.addEventListener('change', (e) => {
    void persistSettings({ tapAction: (e.target as HTMLSelectElement).value as 'autoScroll' | 'nextPage' | 'nextArticle' });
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
  root.querySelector('#sel-zoom-fit')?.addEventListener('change', (e) => {
    const zoomFitMode = (e.target as HTMLSelectElement).value === 'height' ? 'height' : 'width';
    void persistSettings({ zoomFitMode });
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
  setVal('sel-list-lines', String(settings.listLines));
  setVal('sel-lines', String(settings.visibleLines));
  setVal('sel-scroll-unit', settings.scrollUnit);
  setVal('sel-tap-action', settings.tapAction);
  setVal('inp-auto-sec', String(settings.autoScrollSeconds));
  setVal('sel-show-img', settings.imageMode);
  setVal('sel-img-scale', String(settings.imageScale));
  setVal('sel-zoom-fit', settings.zoomFitMode);
  setVal('sel-b-head', String(settings.headerBrightness));
  setVal('sel-b-title', String(settings.titleBrightness));
  setVal('sel-b-body', String(settings.bodyBrightness));
  setVal('sel-b-img', String(settings.imageBrightness));
}

function syncStatusAndPreview() {
  if (!uiMounted) return;
  const lang = settings.language;
  const tr = (k: I18nKey) => t(lang, k);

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

  const pwaCard = document.getElementById('card-pwa');
  const pwaUrl = buildPwaUrl();
  const baseUrl = normalizeServerUrl(settings.serverUrl);
  if (pwaCard) {
    const showPwa = serverConnected && Boolean(pwaUrl);
    pwaCard.hidden = !showPwa;
    if (showPwa) {
      const pwaDisplay = document.getElementById('pwa-url-display') as HTMLAnchorElement | null;
      if (pwaDisplay) {
        pwaDisplay.href = pwaUrl;
        pwaDisplay.textContent = `${baseUrl}/`;
      }
      const btnOpenPwa = document.getElementById('btn-open-pwa') as HTMLAnchorElement | null;
      if (btnOpenPwa) {
        btnOpenPwa.href = pwaUrl;
      }
    }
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
