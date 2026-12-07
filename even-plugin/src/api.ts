import { normalizeServerUrl } from './settings.ts';

export interface GatewaySite {
  id: number;
  name: string;
  url: string;
  kind: string;
  articleCount: number;
  unreadCount: number;
  lastFetchedAt: string;
  lastError: string;
}

export interface GatewayArticleSummary {
  id: number;
  siteId: number;
  title: string;
  aiTitle?: string;
  url: string;
  author: string;
  publishedAt: string;
  summary: string;
  hasImage: boolean;
  hasContent: boolean;
  hasAiContent?: boolean;
  isRead: boolean;
}

export interface GatewayArticleDetail {
  id: number;
  siteId: number;
  siteName?: string;
  title: string;
  aiTitle?: string;
  url: string;
  author: string;
  publishedAt: string;
  summary: string;
  contentText: string;
  aiContent?: string;
  aiContentPending?: boolean;
  imageUrl: string;
  isRead: boolean;
}

export interface AICustomPromptInfo {
  index: number;
  name: string;
  enabled: boolean;
}

export interface AIStatusResponse {
  enabled: boolean;
  model: string;
  customPrompts: AICustomPromptInfo[];
}

export interface AIArticleResult {
  title: string;
  contentText: string;
  label: string;
}

export interface AIStreamCallbacks {
  onMeta?: (meta: { title: string; label: string }) => void;
  onDelta?: (delta: string, accumulated: string) => void;
}

export interface HealthResponse {
  ok: boolean;
  name: string;
  version: string;
  siteCount: number;
}

export class GatewayClient {
  constructor(private getConfig: () => { serverUrl: string; apiToken: string }) {}

  private headers(): Record<string, string> {
    const { apiToken } = this.getConfig();
    const h: Record<string, string> = { Accept: 'application/json' };
    if (apiToken) h.Authorization = `Bearer ${apiToken}`;
    return h;
  }

  private baseUrl(): string {
    const url = normalizeServerUrl(this.getConfig().serverUrl);
    if (!url) throw new Error('Server URL is not configured');
    return url;
  }

  private async requestJson<T>(
    path: string,
    method: 'GET' | 'POST' = 'GET',
    signal?: AbortSignal,
    timeoutMs = 10000,
    body?: unknown,
  ): Promise<T> {
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
    const onExternalAbort = () => controller.abort();
    if (signal) {
      if (signal.aborted) controller.abort();
      else signal.addEventListener('abort', onExternalAbort, { once: true });
    }
    try {
      const headers = this.headers();
      let payload: string | undefined;
      if (body !== undefined) {
        headers['Content-Type'] = 'application/json';
        payload = JSON.stringify(body);
      }
      const res = await fetch(`${this.baseUrl()}${path}`, {
        method,
        headers,
        body: payload,
        signal: controller.signal,
      });
      const text = await res.text();
      let data: unknown;
      try {
        data = JSON.parse(text);
      } catch {
        throw new Error(`Invalid response from gateway (HTTP ${res.status})`);
      }
      if (!res.ok) {
        const msg = (data as { error?: string })?.error || `HTTP ${res.status}`;
        throw new Error(msg);
      }
      return data as T;
    } catch (err) {
      if (timedOut) {
        throw new Error(`Gateway timeout (${Math.round(timeoutMs / 1000)}s)`);
      }
      throw err;
    } finally {
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onExternalAbort);
    }
  }

  health(signal?: AbortSignal): Promise<HealthResponse> {
    return this.requestJson<HealthResponse>('/api/health', 'GET', signal, 6000);
  }

  async listSites(signal?: AbortSignal): Promise<GatewaySite[]> {
    const data = await this.requestJson<{ sites: GatewaySite[] }>('/api/sites', 'GET', signal, 8000);
    return data.sites ?? [];
  }

  async listArticles(siteId: number, limit = 60, offset = 0, signal?: AbortSignal): Promise<{ site: GatewaySite; articles: GatewayArticleSummary[] }> {
    return this.requestJson(`/api/sites/${siteId}/articles?limit=${limit}&offset=${offset}`, 'GET', signal, 15000);
  }

  async refreshSite(
    siteId: number,
    signal?: AbortSignal,
    waitAiTitles = false,
  ): Promise<{ site: GatewaySite; articles: GatewayArticleSummary[] }> {
    const query = waitAiTitles ? '?waitAiTitles=1' : '';
    const timeoutMs = waitAiTitles ? 90000 : 25000;
    return this.requestJson(`/api/sites/${siteId}/refresh${query}`, 'POST', signal, timeoutMs);
  }

  async nextRandomArticle(siteId: number, signal?: AbortSignal): Promise<GatewayArticleDetail> {
    const data = await this.requestJson<{ article: GatewayArticleDetail }>(`/api/sites/${siteId}/next-random`, 'POST', signal, 15000);
    return data.article;
  }

  async getArticle(articleId: number, signal?: AbortSignal, collectionId?: number): Promise<GatewayArticleDetail> {
    const q = collectionId && collectionId > 0 ? `?collection_id=${collectionId}` : '';
    const data = await this.requestJson<{ article: GatewayArticleDetail }>(`/api/articles/${articleId}${q}`, 'GET', signal, 15000);
    return data.article;
  }

  async markRead(articleId: number): Promise<void> {
    await this.requestJson(`/api/articles/${articleId}/read`, 'POST', undefined, 6000);
  }

  async getAIStatus(signal?: AbortSignal): Promise<AIStatusResponse> {
    return this.requestJson<AIStatusResponse>('/api/ai/status', 'GET', signal, 6000);
  }

  async runArticleAI(
    articleId: number,
    action: string,
    lang: string,
    signal?: AbortSignal,
  ): Promise<AIArticleResult> {
    return this.requestJson<AIArticleResult>(
      `/api/articles/${articleId}/ai`,
      'POST',
      signal,
      60000,
      { action, lang },
    );
  }

  async runArticleAIStream(
    articleId: number,
    action: string,
    lang: string,
    callbacks: AIStreamCallbacks,
    signal?: AbortSignal,
    idleTimeoutMs = 45000,
    collectionId?: number,
  ): Promise<AIArticleResult> {
    const controller = new AbortController();
    let timedOut = false;
    let idleTimer: ReturnType<typeof setTimeout> | undefined;
    const resetIdleTimer = () => {
      if (idleTimer) clearTimeout(idleTimer);
      idleTimer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, idleTimeoutMs);
    };
    const onExternalAbort = () => controller.abort();
    if (signal) {
      if (signal.aborted) controller.abort();
      else signal.addEventListener('abort', onExternalAbort, { once: true });
    }
    resetIdleTimer();

    try {
      const headers: Record<string, string> = {
        ...this.headers(),
        Accept: 'text/event-stream, application/json',
        'Content-Type': 'application/json',
      };
      const res = await fetch(`${this.baseUrl()}/api/articles/${articleId}/ai`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          action,
          lang,
          stream: true,
          ...(collectionId && collectionId > 0 ? { collectionId } : {}),
        }),
        signal: controller.signal,
      });

      const ct = (res.headers.get('content-type') || '').toLowerCase();
      if (!res.ok) {
        const text = await res.text();
        let msg = `HTTP ${res.status}`;
        try {
          const parsed = JSON.parse(text) as { error?: string };
          if (parsed?.error) msg = parsed.error;
        } catch {
          if (text.trim()) msg = text.trim();
        }
        throw new Error(msg);
      }

      // Fallback when gateway returns plain JSON (e.g. older server or mock)
      if (!ct.includes('text/event-stream') || !res.body) {
        const data = (await res.json()) as AIArticleResult;
        callbacks.onMeta?.({ title: data.title, label: data.label || 'AI' });
        if (data.contentText) callbacks.onDelta?.(data.contentText, data.contentText);
        return data;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let accumulated = '';
      let metaTitle = '';
      let metaLabel = 'AI';
      let finalResult: AIArticleResult | null = null;

      const processLine = (rawLine: string) => {
        const line = rawLine.trim();
        if (!line || !line.startsWith('data:')) return;
        const jsonText = line.slice(5).trim();
        if (!jsonText || jsonText === '[DONE]') return;
        let ev: { type?: string; title?: string; label?: string; text?: string; contentText?: string; error?: string };
        try {
          ev = JSON.parse(jsonText);
        } catch {
          return;
        }
        if (ev.type === 'meta') {
          metaTitle = ev.title || metaTitle;
          metaLabel = ev.label || metaLabel;
          callbacks.onMeta?.({ title: metaTitle, label: metaLabel });
        } else if (ev.type === 'delta' && ev.text) {
          accumulated += ev.text;
          callbacks.onDelta?.(ev.text, accumulated);
        } else if (ev.type === 'done') {
          finalResult = {
            title: ev.title || metaTitle,
            contentText: ev.contentText ?? accumulated,
            label: ev.label || metaLabel,
          };
        } else if (ev.type === 'error') {
          throw new Error(ev.error || 'AI streaming failed');
        }
      };

      while (true) {
        const { done, value } = await reader.read();
        resetIdleTimer();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() ?? '';
        for (const line of lines) {
          processLine(line);
        }
      }
      buffer += decoder.decode();
      if (buffer.trim()) {
        for (const line of buffer.split(/\r?\n/)) {
          processLine(line);
        }
      }

      if (finalResult) return finalResult;
      if (accumulated.trim()) {
        return { title: metaTitle, contentText: accumulated.trim(), label: metaLabel };
      }
      throw new Error('AI returned empty stream');
    } catch (err) {
      if (timedOut) {
        throw new Error(`AI stream timeout (${Math.round(idleTimeoutMs / 1000)}s)`);
      }
      throw err;
    } finally {
      if (idleTimer) clearTimeout(idleTimer);
      if (signal) signal.removeEventListener('abort', onExternalAbort);
    }
  }

  async fetchImageBlob(imageUrl: string, signal?: AbortSignal, width?: number, height?: number): Promise<Blob> {
    const { apiToken } = this.getConfig();
    const params = new URLSearchParams({ url: imageUrl });
    if (width && width > 0) params.set('w', String(Math.round(width)));
    if (height && height > 0) params.set('h', String(Math.round(height)));
    if (apiToken) params.set('token', apiToken);
    const res = await fetch(`${this.baseUrl()}/api/image?${params.toString()}`, {
      headers: apiToken ? { Authorization: `Bearer ${apiToken}` } : undefined,
      signal,
    });
    if (!res.ok) throw new Error(`Image proxy HTTP ${res.status}`);
    return res.blob();
  }
}
