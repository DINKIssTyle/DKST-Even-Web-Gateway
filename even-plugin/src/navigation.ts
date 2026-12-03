import type { AICustomPromptInfo, GatewayArticleDetail, GatewayArticleSummary, GatewaySite } from './api.ts';
import { truncateListItem, visibleText, wrapLines } from './display-lines.ts';

export type ScreenMode = 'sites' | 'articles' | 'reader' | 'ai_menu' | 'end_of_list';

export const PAGE_SIZE = 16;

export interface ListEntry {
  kind: 'item' | 'prev' | 'next' | 'help' | 'ai_action' | 'end_back' | 'end_refresh';
  label: string;
  itemIndex?: number;
  action?: string;
}

export interface NavigationSnapshot {
  screen: ScreenMode;
  sites: GatewaySite[];
  sitePage: number;
  selectedSite?: GatewaySite;
  articles: GatewayArticleSummary[];
  articleOffset: number;
  currentArticle?: GatewayArticleDetail;
  bodyLines: string[];
  lineOffset: number;
  autoScrolling: boolean;
  loading: boolean;
  message: string;
}

export class NavigationState {
  screen: ScreenMode = 'sites';
  sites: GatewaySite[] = [];
  sitePage = 0;
  selectedSite?: GatewaySite;
  articles: GatewayArticleSummary[] = [];
  articleOffset = 0;
  currentArticle?: GatewayArticleDetail;
  originalArticle?: GatewayArticleDetail;
  aiViewActive = false;
  aiViewLabel = '';
  helpMode = false;
  showingCover = false;
  bodyLines: string[] = [];
  lineOffset = 0;
  autoScrolling = false;
  loading = false;
  refreshing = false;
  message = '';

  setSites(sites: GatewaySite[]) {
    this.sites = sites;
    this.message = '';
    const maxPage = Math.max(0, Math.ceil(sites.length / PAGE_SIZE) - 1);
    if (this.sitePage > maxPage) this.sitePage = maxPage;
  }

  enterSite(site: GatewaySite, articles: GatewayArticleSummary[]) {
    this.selectedSite = site;
    this.articles = articles;
    this.articleOffset = 0;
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
    this.screen = 'reader';
  }

  openAIMenu(): boolean {
    if (this.screen !== 'reader' || this.helpMode || !this.currentArticle) return false;
    this.autoScrolling = false;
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
    this.message = '';
    this.screen = 'end_of_list';
    return true;
  }

  applyAIResult(label: string, title: string, contentText: string, preserveOffset = false) {
    if (!this.currentArticle) return;
    const wasAIView = this.aiViewActive;
    if (!this.originalArticle) {
      this.originalArticle = { ...this.currentArticle };
    }
    this.aiViewActive = true;
    this.aiViewLabel = label || 'AI';
    this.showingCover = false;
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
    this.screen = 'reader';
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
    this.screen = 'reader';
  }

  isWikipediaRandom(): boolean {
    return this.selectedSite?.kind === 'wikipedia_random';
  }

  /** Returns true if navigated back, false if already at root (caller may exit glasses app). */
  goBack(): boolean {
    this.autoScrolling = false;
    this.message = '';
    if (this.screen === 'ai_menu') {
      this.screen = 'reader';
      return true;
    }
    if (this.screen === 'end_of_list') {
      if (this.currentArticle) {
        const idx = this.articles.findIndex((a) => a.id === this.currentArticle?.id);
        if (idx >= 0) {
          this.articleOffset = idx;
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
          this.articleOffset = idx;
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

  prevArticlePage() {
    this.articleOffset = Math.max(0, this.articleOffset - PAGE_SIZE);
  }

  nextArticlePage() {
    if (this.articles.length === 0) return;
    const next = this.articleOffset + PAGE_SIZE;
    if (next < this.articles.length) {
      this.articleOffset = next;
    }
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
    // Reached end of article; stop auto-scroll cleanly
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

  buildSiteListEntries(prevLabel: string, nextLabel: string, emptyLabel: string, helpLabel?: string): ListEntry[] {
    const entries = paginateEntries(
      this.sites.map((s) => (s.kind === 'wikipedia_random' ? s.name : `${s.name} (${s.articleCount})`)),
      this.sitePage,
      prevLabel,
      nextLabel,
      emptyLabel,
    );
    if (helpLabel) {
      entries.push({ kind: 'help', label: truncateListItem(helpLabel) });
    }
    return entries;
  }

  buildArticleListEntries(prevLabel: string, nextLabel: string, emptyLabel: string): ListEntry[] {
    return paginateFromOffset(
      this.articles.map((a) => {
        const readPrefix = a.isRead ? '* ' : '';
        const aiPrefix = a.aiTitle?.trim() || a.hasAiContent ? '[AI] ' : '';
        return `${readPrefix}${aiPrefix}${a.aiTitle?.trim() || a.title}`;
      }),
      this.articleOffset,
      prevLabel,
      nextLabel,
      emptyLabel,
    );
  }

  buildAIMenuEntries(
    translateLabel: string,
    summarizeLabel: string,
    customPrompts: AICustomPromptInfo[],
    customFallbackPrefix: string,
  ): ListEntry[] {
    const entries: ListEntry[] = [
      { kind: 'ai_action', action: 'translate', label: truncateListItem(translateLabel) },
      { kind: 'ai_action', action: 'summarize', label: truncateListItem(summarizeLabel) },
    ];
    for (const cp of customPrompts) {
      if (!cp.enabled) continue;
      const name = cp.name?.trim() || `${customFallbackPrefix} ${cp.index}`;
      entries.push({
        kind: 'ai_action',
        action: `custom${cp.index}`,
        label: truncateListItem(name),
      });
    }
    return entries;
  }

  buildEndOfListEntries(backLabel: string, refreshLabel: string): ListEntry[] {
    return [
      { kind: 'end_back', label: truncateListItem(backLabel) },
      { kind: 'end_refresh', label: truncateListItem(refreshLabel) },
    ];
  }

  snapshot(): NavigationSnapshot {
    return {
      screen: this.screen,
      sites: this.sites,
      sitePage: this.sitePage,
      selectedSite: this.selectedSite,
      articles: this.articles,
      articleOffset: this.articleOffset,
      currentArticle: this.currentArticle,
      bodyLines: this.bodyLines,
      lineOffset: this.lineOffset,
      autoScrolling: this.autoScrolling,
      loading: this.loading,
      message: this.message,
    };
  }
}

export function paginateFromOffset(
  labels: string[],
  offset: number,
  prevLabel: string,
  nextLabel: string,
  emptyLabel: string,
): ListEntry[] {
  if (labels.length === 0) {
    return [{ kind: 'item', label: truncateListItem(emptyLabel), itemIndex: -1 }];
  }
  const start = Math.max(0, Math.min(offset, labels.length - 1));
  const end = Math.min(labels.length, start + PAGE_SIZE);
  const entries: ListEntry[] = [];
  for (let i = start; i < end; i++) {
    entries.push({ kind: 'item', label: truncateListItem(labels[i]), itemIndex: i });
  }
  if (end < labels.length) {
    entries.push({ kind: 'next', label: truncateListItem(nextLabel) });
  }
  if (start > 0) {
    entries.push({ kind: 'prev', label: truncateListItem(prevLabel) });
  }
  return entries;
}

export function paginateEntries(
  labels: string[],
  page: number,
  prevLabel: string,
  nextLabel: string,
  emptyLabel: string,
): ListEntry[] {
  if (labels.length === 0) {
    return [{ kind: 'item', label: truncateListItem(emptyLabel), itemIndex: -1 }];
  }
  const start = page * PAGE_SIZE;
  const end = Math.min(labels.length, start + PAGE_SIZE);
  const entries: ListEntry[] = [];
  if (page > 0) {
    entries.push({ kind: 'prev', label: truncateListItem(prevLabel) });
  }
  for (let i = start; i < end; i++) {
    entries.push({ kind: 'item', label: truncateListItem(labels[i]), itemIndex: i });
  }
  if (end < labels.length) {
    entries.push({ kind: 'next', label: truncateListItem(nextLabel) });
  }
  return entries;
}
