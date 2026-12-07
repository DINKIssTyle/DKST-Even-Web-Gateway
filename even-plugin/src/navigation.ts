import type { AICustomPromptInfo, GatewayArticleDetail, GatewayArticleSummary, GatewaySite } from './api.ts';
import { visibleText, wrapLines } from './display-lines.ts';

export type ScreenMode = 'sites' | 'articles' | 'reader' | 'ai_menu' | 'end_of_list' | 'image_zoom';

export const VIRTUAL_LIST_ROWS = 7;

export interface ListEntry {
  kind: 'item' | 'help' | 'ai_action' | 'end_back' | 'end_refresh';
  label: string;
  itemIndex?: number;
  action?: string;
}

export interface VisibleListWindow {
  items: string[];
  selectedRow: number;
  index: number;
  scrollTop: number;
  total: number;
}

export interface NavigationSnapshot {
  screen: ScreenMode;
  sites: GatewaySite[];
  siteIndex: number;
  siteScrollTop: number;
  selectedSite?: GatewaySite;
  articles: GatewayArticleSummary[];
  articleIndex: number;
  articleScrollTop: number;
  currentArticle?: GatewayArticleDetail;
  bodyLines: string[];
  lineOffset: number;
  autoScrolling: boolean;
  loading: boolean;
  message: string;
}

export function ensureVisible(
  index: number,
  _scrollTop: number,
  total: number,
  rows = VIRTUAL_LIST_ROWS,
): { index: number; scrollTop: number } {
  if (total <= 0) return { index: 0, scrollTop: 0 };
  const clampedIndex = Math.max(0, Math.min(total - 1, index));
  const maxTop = Math.max(0, total - rows);
  const half = Math.floor(rows / 2);
  const centeredTop = Math.max(0, Math.min(maxTop, clampedIndex - half));
  return { index: clampedIndex, scrollTop: centeredTop };
}

export function sliceVisibleList(
  entries: ListEntry[],
  index: number,
  scrollTop: number,
  rows = VIRTUAL_LIST_ROWS,
): VisibleListWindow {
  const total = entries.length;
  if (total === 0) {
    return { items: [], selectedRow: 0, index: 0, scrollTop: 0, total: 0 };
  }
  const pos = ensureVisible(index, scrollTop, total, rows);
  const items = entries.slice(pos.scrollTop, pos.scrollTop + rows).map((e) => e.label);
  return {
    items,
    selectedRow: pos.index - pos.scrollTop,
    index: pos.index,
    scrollTop: pos.scrollTop,
    total,
  };
}

export class NavigationState {
  screen: ScreenMode = 'sites';
  sites: GatewaySite[] = [];
  siteIndex = 0;
  siteScrollTop = 0;
  selectedSite?: GatewaySite;
  articles: GatewayArticleSummary[] = [];
  articleIndex = 0;
  articleScrollTop = 0;
  aiMenuIndex = 0;
  aiMenuScrollTop = 0;
  endOfListIndex = 0;
  currentArticle?: GatewayArticleDetail;
  originalArticle?: GatewayArticleDetail;
  aiViewActive = false;
  aiViewLabel = '';
  helpMode = false;
  showingCover = false;
  zoomScrollY = 0;
  zoomMaxScrollY = 0;
  zoomFitMode: 'width' | 'height' = 'width';
  bodyLines: string[] = [];
  lineOffset = 0;
  autoScrolling = false;
  loading = false;
  refreshing = false;
  message = '';

  setSites(sites: GatewaySite[]) {
    this.sites = sites;
    this.message = '';
    // Account for optional Help entry appended at bottom (+1)
    const maxLen = Math.max(1, sites.length + 1);
    const pos = ensureVisible(this.siteIndex, this.siteScrollTop, maxLen);
    this.siteIndex = pos.index;
    this.siteScrollTop = pos.scrollTop;
  }

  enterSite(site: GatewaySite, articles: GatewayArticleSummary[]) {
    const sameSite = this.selectedSite?.id === site.id && this.screen === 'articles';
    this.selectedSite = site;
    this.articles = articles;
    if (sameSite) {
      const pos = ensureVisible(this.articleIndex, this.articleScrollTop, Math.max(1, articles.length));
      this.articleIndex = pos.index;
      this.articleScrollTop = pos.scrollTop;
    } else {
      this.articleIndex = 0;
      this.articleScrollTop = 0;
    }
    this.autoScrolling = false;
    this.message = '';
    this.screen = 'articles';
  }

  openArticle(article: GatewayArticleDetail, startWithCover = false) {
    this.helpMode = false;
    this.aiViewActive = false;
    this.aiViewLabel = '';
    this.originalArticle = undefined;
    this.currentArticle = article;
    this.showingCover = startWithCover && Boolean(article.imageUrl);
    const displayTitle = article.aiTitle?.trim() || article.title;
    const body = article.aiContent?.trim() || article.contentText?.trim() || article.summary?.trim() || displayTitle;
    const prefix = article.publishedAt ? `${article.publishedAt} | ` : '';
    this.bodyLines = wrapLines(`${prefix}${body}`);
    this.lineOffset = 0;
    this.autoScrolling = false;
    this.message = '';
    if (this.screen !== 'image_zoom') {
      this.screen = 'reader';
    }
  }

  jumpToEnd(visibleLines: number) {
    if (this.screen !== 'reader') return;
    this.showingCover = false;
    this.lineOffset = Math.max(0, this.bodyLines.length - Math.max(1, visibleLines));
  }

  openAIMenu(): boolean {
    if (this.screen !== 'reader' || this.helpMode || !this.currentArticle) return false;
    this.autoScrolling = false;
    this.aiMenuIndex = 0;
    this.aiMenuScrollTop = 0;
    this.message = '';
    this.screen = 'ai_menu';
    return true;
  }

  openEndOfList(): boolean {
    if (this.screen !== 'reader' || this.helpMode || !this.selectedSite) return false;
    this.autoScrolling = false;
    this.aiViewActive = false;
    this.aiViewLabel = '';
    this.originalArticle = undefined;
    this.endOfListIndex = 0;
    this.message = '';
    this.screen = 'end_of_list';
    return true;
  }

  openImageZoom(defaultFit: 'width' | 'height' = 'width'): boolean {
    if (this.screen !== 'reader' || this.helpMode || !this.currentArticle?.imageUrl) return false;
    this.autoScrolling = false;
    this.zoomScrollY = 0;
    this.zoomMaxScrollY = 0;
    this.zoomFitMode = defaultFit;
    this.message = '';
    this.screen = 'image_zoom';
    return true;
  }

  closeImageZoom(): boolean {
    if (this.screen !== 'image_zoom') return false;
    this.zoomScrollY = 0;
    this.zoomMaxScrollY = 0;
    this.zoomFitMode = 'width';
    this.screen = 'reader';
    return true;
  }

  toggleImageZoomFit(): 'width' | 'height' | null {
    if (this.screen !== 'image_zoom') return null;
    this.zoomFitMode = this.zoomFitMode === 'width' ? 'height' : 'width';
    this.zoomScrollY = 0;
    return this.zoomFitMode;
  }

  scrollImageZoom(delta: -1 | 1, step = 144): boolean {
    if (this.screen !== 'image_zoom' || this.zoomMaxScrollY <= 0) return false;
    const next = Math.max(0, Math.min(this.zoomMaxScrollY, this.zoomScrollY + delta * Math.max(1, step)));
    if (next === this.zoomScrollY) return false;
    this.zoomScrollY = next;
    return true;
  }

  applyAIResult(label: string, title: string, contentText: string, preserveOffset = false, preserveCover = false) {
    if (!this.currentArticle) return;
    const wasAIView = this.aiViewActive;
    if (!this.originalArticle) {
      this.originalArticle = { ...this.currentArticle };
    }
    this.aiViewActive = true;
    this.aiViewLabel = label || 'AI';
    if (!preserveCover) {
      this.showingCover = false;
    }
    this.currentArticle = {
      ...this.currentArticle,
      title: title || this.currentArticle.title,
      aiTitle: undefined,
      contentText,
      aiContent: undefined,
    };
    this.bodyLines = wrapLines(contentText || title || ' ');
    if (preserveOffset && wasAIView) {
      this.lineOffset = Math.max(0, Math.min(this.lineOffset, Math.max(0, this.bodyLines.length - 1)));
    } else {
      this.lineOffset = 0;
    }
    this.autoScrolling = false;
    this.message = '';
    if (this.screen !== 'image_zoom') {
      this.screen = 'reader';
    }
  }

  restoreOriginalArticle(): boolean {
    if (!this.aiViewActive || !this.originalArticle) return false;
    const orig = this.originalArticle;
    this.originalArticle = undefined;
    this.aiViewActive = false;
    this.aiViewLabel = '';
    this.currentArticle = orig;
    this.showingCover = false;
    const displayTitle = orig.aiTitle?.trim() || orig.title;
    const body = orig.aiContent?.trim() || orig.contentText?.trim() || orig.summary?.trim() || displayTitle;
    const prefix = orig.publishedAt ? `${orig.publishedAt} | ` : '';
    this.bodyLines = wrapLines(`${prefix}${body}`);
    this.lineOffset = 0;
    this.autoScrolling = false;
    this.message = '';
    this.screen = 'reader';
    return true;
  }

  openHelp(title: string, body: string) {
    this.helpMode = true;
    this.showingCover = false;
    this.currentArticle = {
      id: -1,
      siteId: -1,
      title,
      url: '',
      author: '',
      publishedAt: '',
      summary: '',
      contentText: body,
      imageUrl: '',
      isRead: true,
    };
    this.bodyLines = wrapLines(body);
    this.lineOffset = 0;
    this.autoScrolling = false;
    this.message = '';
    if (this.screen !== 'image_zoom') {
      this.screen = 'reader';
    }
  }

  isWikipediaRandom(): boolean {
    return this.selectedSite?.kind === 'wikipedia_random';
  }

  scrollList(delta: -1 | 1, totalItems: number, rows = VIRTUAL_LIST_ROWS): boolean {
    if (totalItems <= 0) return false;
    if (this.screen === 'sites') {
      const wrapped = (this.siteIndex + delta + totalItems) % totalItems;
      const next = ensureVisible(wrapped, this.siteScrollTop, totalItems, rows);
      const changed = next.index !== this.siteIndex || next.scrollTop !== this.siteScrollTop;
      this.siteIndex = next.index;
      this.siteScrollTop = next.scrollTop;
      return changed;
    }
    if (this.screen === 'articles') {
      const next = ensureVisible(this.articleIndex + delta, this.articleScrollTop, totalItems, rows);
      const changed = next.index !== this.articleIndex || next.scrollTop !== this.articleScrollTop;
      this.articleIndex = next.index;
      this.articleScrollTop = next.scrollTop;
      return changed;
    }
    if (this.screen === 'ai_menu') {
      const next = ensureVisible(this.aiMenuIndex + delta, this.aiMenuScrollTop, totalItems, rows);
      const changed = next.index !== this.aiMenuIndex || next.scrollTop !== this.aiMenuScrollTop;
      this.aiMenuIndex = next.index;
      this.aiMenuScrollTop = next.scrollTop;
      return changed;
    }
    if (this.screen === 'end_of_list') {
      const next = Math.max(0, Math.min(totalItems - 1, this.endOfListIndex + delta));
      const changed = next !== this.endOfListIndex;
      this.endOfListIndex = next;
      return changed;
    }
    return false;
  }

  activeListIndex(totalItems: number): number {
    if (totalItems <= 0) return -1;
    let idx = 0;
    if (this.screen === 'sites') idx = this.siteIndex;
    else if (this.screen === 'articles') idx = this.articleIndex;
    else if (this.screen === 'ai_menu') idx = this.aiMenuIndex;
    else if (this.screen === 'end_of_list') idx = this.endOfListIndex;
    return Math.max(0, Math.min(totalItems - 1, idx));
  }

  /** Returns true if navigated back, false if already at root (caller may exit glasses app). */
  goBack(rows = VIRTUAL_LIST_ROWS): boolean {
    this.autoScrolling = false;
    this.message = '';
    if (this.screen === 'image_zoom') {
      return this.closeImageZoom();
    }
    if (this.screen === 'ai_menu') {
      this.screen = 'reader';
      return true;
    }
    if (this.screen === 'end_of_list') {
      if (this.currentArticle) {
        const idx = this.articles.findIndex((a) => a.id === this.currentArticle?.id);
        if (idx >= 0) {
          const pos = ensureVisible(idx, this.articleScrollTop, this.articles.length, rows);
          this.articleIndex = pos.index;
          this.articleScrollTop = pos.scrollTop;
        }
      }
      this.screen = 'articles';
      return true;
    }
    if (this.screen === 'reader') {
      if (this.helpMode || this.isWikipediaRandom()) {
        this.helpMode = false;
        this.aiViewActive = false;
        this.aiViewLabel = '';
        this.originalArticle = undefined;
        this.currentArticle = undefined;
        this.screen = 'sites';
        return true;
      }
      this.aiViewActive = false;
      this.aiViewLabel = '';
      this.originalArticle = undefined;
      if (this.currentArticle) {
        const idx = this.articles.findIndex((a) => a.id === this.currentArticle?.id);
        if (idx >= 0) {
          const pos = ensureVisible(idx, this.articleScrollTop, this.articles.length, rows);
          this.articleIndex = pos.index;
          this.articleScrollTop = pos.scrollTop;
        }
      }
      this.screen = 'articles';
      return true;
    }
    if (this.screen === 'articles') {
      this.screen = 'sites';
      return true;
    }
    return false;
  }

  scrollReader(delta: number, visibleLines: number, stepMode: 'page' | 'line', hasCoverPage = false): boolean {
    if (this.screen !== 'reader') return false;
    if (this.showingCover) {
      if (delta > 0) {
        this.showingCover = false;
        this.lineOffset = 0;
        return true;
      }
      return false;
    }
    if (delta < 0 && this.lineOffset === 0 && hasCoverPage) {
      this.showingCover = true;
      return true;
    }
    const step = stepMode === 'page' ? Math.max(1, visibleLines) : 1;
    const maxStart = Math.max(0, this.bodyLines.length - visibleLines);
    if (delta > 0) {
      if (this.lineOffset >= maxStart) return false;
      this.lineOffset = Math.min(maxStart, this.lineOffset + step);
      return true;
    }
    if (this.lineOffset <= 0) return false;
    this.lineOffset = Math.max(0, this.lineOffset - step);
    return true;
  }

  advanceAutoScroll(visibleLines: number): boolean {
    if (this.screen !== 'reader' || !this.autoScrolling) return false;
    if (this.showingCover) {
      this.showingCover = false;
      this.lineOffset = 0;
      return true;
    }
    const maxStart = Math.max(0, this.bodyLines.length - visibleLines);
    if (this.lineOffset < maxStart) {
      this.lineOffset += 1;
      return true;
    }
    this.autoScrolling = false;
    return false;
  }

  readerBodyText(visibleLines: number): string {
    return visibleText(this.bodyLines, this.lineOffset, visibleLines);
  }

  readerProgress(visibleLines: number, hasCoverPage = false): string {
    const textPages = Math.max(1, Math.ceil(this.bodyLines.length / Math.max(1, visibleLines)));
    if (hasCoverPage) {
      const total = textPages + 1;
      if (this.showingCover) return `1/${total}`;
      const currentTextPage = Math.min(textPages, Math.floor(this.lineOffset / Math.max(1, visibleLines)) + 1);
      return `${currentTextPage + 1}/${total}`;
    }
    const currentPage = Math.min(textPages, Math.floor(this.lineOffset / Math.max(1, visibleLines)) + 1);
    return `${currentPage}/${textPages}`;
  }

  adjacentArticle(delta: -1 | 1): GatewayArticleSummary | undefined {
    if (this.helpMode || !this.currentArticle || this.articles.length === 0) return undefined;
    const idx = this.articles.findIndex((a) => a.id === this.currentArticle?.id);
    if (idx < 0) return undefined;
    const nextIdx = idx + delta;
    if (nextIdx < 0 || nextIdx >= this.articles.length) return undefined;
    return this.articles[nextIdx];
  }

  buildSiteEntries(emptyLabel: string, helpLabel?: string): ListEntry[] {
    const entries: ListEntry[] =
      this.sites.length === 0
        ? [{ kind: 'item', label: emptyLabel, itemIndex: -1 }]
        : this.sites.map((s, i) => ({
            kind: 'item',
            label: s.kind === 'wikipedia_random' ? s.name : `${s.name} (${s.articleCount})`,
            itemIndex: i,
          }));
    if (helpLabel) {
      entries.push({ kind: 'help', label: helpLabel });
    }
    return entries;
  }

  buildArticleEntries(emptyLabel: string): ListEntry[] {
    if (this.articles.length === 0) {
      return [{ kind: 'item', label: emptyLabel, itemIndex: -1 }];
    }
    return this.articles.map((a, i) => {
      const readPrefix = a.isRead ? '* ' : '';
      const aiPrefix = a.aiTitle?.trim() || a.hasAiContent ? '[AI] ' : '';
      return {
        kind: 'item',
        label: `${readPrefix}${aiPrefix}${a.aiTitle?.trim() || a.title}`,
        itemIndex: i,
      };
    });
  }

  buildAIMenuEntries(
    translateLabel: string,
    summarizeLabel: string,
    customPrompts: AICustomPromptInfo[],
    customFallbackPrefix: string,
  ): ListEntry[] {
    const entries: ListEntry[] = [
      { kind: 'ai_action', action: 'translate', label: translateLabel },
      { kind: 'ai_action', action: 'summarize', label: summarizeLabel },
    ];
    for (const cp of customPrompts) {
      if (!cp.enabled) continue;
      const name = cp.name?.trim() || `${customFallbackPrefix} ${cp.index}`;
      entries.push({
        kind: 'ai_action',
        action: `custom${cp.index}`,
        label: name,
      });
    }
    return entries;
  }

  buildEndOfListEntries(backLabel: string, refreshLabel: string): ListEntry[] {
    return [
      { kind: 'end_back', label: backLabel },
      { kind: 'end_refresh', label: refreshLabel },
    ];
  }

  snapshot(): NavigationSnapshot {
    return {
      screen: this.screen,
      sites: this.sites,
      siteIndex: this.siteIndex,
      siteScrollTop: this.siteScrollTop,
      selectedSite: this.selectedSite,
      articles: this.articles,
      articleIndex: this.articleIndex,
      articleScrollTop: this.articleScrollTop,
      currentArticle: this.currentArticle,
      bodyLines: this.bodyLines,
      lineOffset: this.lineOffset,
      autoScrolling: this.autoScrolling,
      loading: this.loading,
      message: this.message,
    };
  }
}
