import { clampBrightness, clampImageScale, type Brightness, type ImageScale } from './appearance.ts';

export type Language = 'ko' | 'en' | 'ja' | 'zh';
export type ScrollUnit = 'page' | 'line';
export type TapAction = 'autoScroll' | 'nextPage';

export interface Settings {
  serverUrl: string;
  apiToken: string;
  language: Language;
  visibleLines: number;
  scrollUnit: ScrollUnit;
  tapAction: TapAction;
  autoScrollSeconds: number;
  showImages: boolean;
  imageScale: ImageScale;
  headerBrightness: Brightness;
  titleBrightness: Brightness;
  bodyBrightness: Brightness;
  imageBrightness: Brightness;
}

export const DEFAULT_SETTINGS: Settings = {
  serverUrl: 'http://127.0.0.1:4174',
  apiToken: '',
  language: 'ko',
  visibleLines: 4,
  scrollUnit: 'page',
  tapAction: 'autoScroll',
  autoScrollSeconds: 4,
  showImages: true,
  imageScale: 100,
  headerBrightness: 4,
  titleBrightness: 4,
  bodyBrightness: 4,
  imageBrightness: 4,
};

export function normalizeServerUrl(raw: string): string {
  const trimmed = String(raw || '').trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (!/^https?:\/\//i.test(trimmed)) return `http://${trimmed}`;
  return trimmed;
}

export function sanitizeSettings(raw: Partial<Settings> | null | undefined): Settings {
  const s = raw ?? {};
  const lang: Language = s.language === 'en' || s.language === 'ja' || s.language === 'zh' ? s.language : 'ko';
  const visibleLines = Math.max(1, Math.min(5, Math.round(Number(s.visibleLines ?? DEFAULT_SETTINGS.visibleLines)) || 4));
  const autoScrollSeconds = Math.max(1, Math.min(15, Math.round(Number(s.autoScrollSeconds ?? DEFAULT_SETTINGS.autoScrollSeconds)) || 4));
  return {
    serverUrl: typeof s.serverUrl === 'string' ? normalizeServerUrl(s.serverUrl) : DEFAULT_SETTINGS.serverUrl,
    apiToken: typeof s.apiToken === 'string' ? s.apiToken.trim() : '',
    language: lang,
    visibleLines,
    scrollUnit: s.scrollUnit === 'line' ? 'line' : 'page',
    tapAction: s.tapAction === 'nextPage' ? 'nextPage' : 'autoScroll',
    autoScrollSeconds,
    showImages: s.showImages !== false,
    imageScale: clampImageScale(s.imageScale, 100),
    headerBrightness: clampBrightness(s.headerBrightness, 4),
    titleBrightness: clampBrightness(s.titleBrightness, 4),
    bodyBrightness: clampBrightness(s.bodyBrightness, 4),
    imageBrightness: clampBrightness(s.imageBrightness, 4),
  };
}
