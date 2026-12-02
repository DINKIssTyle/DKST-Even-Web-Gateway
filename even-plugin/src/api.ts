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

  async refreshSite(siteId: number, signal?: AbortSignal): Promise<{ site: GatewaySite; articles: GatewayArticleSummary[] }> {
    return this.requestJson(`/api/sites/${siteId}/refresh`, 'POST', signal, 25000);
  }

  async getArticle(articleId: number, signal?: AbortSignal): Promise<GatewayArticleDetail> {
    const data = await this.requestJson<{ article: GatewayArticleDetail }>(`/api/articles/${articleId}`, 'GET', signal, 15000);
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

  async fetchImageBlob(imageUrl: string, signal?: AbortSignal): Promise<Blob> {
    const { apiToken } = this.getConfig();
    const params = new URLSearchParams({ url: imageUrl });
    if (apiToken) params.set('token', apiToken);
    const res = await fetch(`${this.baseUrl()}/api/image?${params.toString()}`, {
      headers: apiToken ? { Authorization: `Bearer ${apiToken}` } : undefined,
      signal,
    });
    if (!res.ok) throw new Error(`Image proxy HTTP ${res.status}`);
    return res.blob();
  }
}
