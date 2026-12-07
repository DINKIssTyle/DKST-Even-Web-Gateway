import { clampBrightness, clampImageScale, type Brightness, type ImageScale } from './appearance.ts';

export type Language = 'ko' | 'en' | 'ja' | 'zh';
export type ScrollUnit = 'page' | 'line';
export type TapAction = 'autoScroll' | 'nextPage' | 'nextArticle';
export type ImageDisplayMode = 'cover' | 'firstPage' | 'always' | 'off';
export type ZoomFitMode = 'width' | 'height';

export interface Settings {
  serverUrl: string;
  apiToken: string;
  language: Language;
  listLines: number;
  visibleLines: number;
  scrollUnit: ScrollUnit;
  tapAction: TapAction;
  autoScrollSeconds: number;
  imageMode: ImageDisplayMode;
  zoomFitMode: ZoomFitMode;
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
  listLines: 7,
  visibleLines: 8,
  scrollUnit: 'page',
  tapAction: 'autoScroll',
  autoScrollSeconds: 4,
  imageMode: 'cover',
  zoomFitMode: 'width',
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

function normalizeImageMode(raw: Partial<Settings>): ImageDisplayMode {
  if (raw.imageMode === 'cover' || raw.imageMode === 'firstPage' || raw.imageMode === 'always' || raw.imageMode === 'off') {
    return raw.imageMode;
  }
  if (raw.showImages === false) return 'off';
  return DEFAULT_SETTINGS.imageMode;
}

export function sanitizeSettings(raw: Partial<Settings> | null | undefined): Settings {
  const s = raw ?? {};
  const lang: Language = s.language === 'en' || s.language === 'ja' || s.language === 'zh' ? s.language : 'ko';
  const listLines = Math.max(3, Math.min(9, Math.round(Number(s.listLines ?? DEFAULT_SETTINGS.listLines)) || 7));
  const visibleLines = Math.max(1, Math.min(8, Math.round(Number(s.visibleLines ?? DEFAULT_SETTINGS.visibleLines)) || 8));
  const autoScrollSeconds = Math.max(1, Math.min(15, Math.round(Number(s.autoScrollSeconds ?? DEFAULT_SETTINGS.autoScrollSeconds)) || 4));
  const imageMode = normalizeImageMode(s);
  const tapAction: TapAction =
    s.tapAction === 'nextPage' || s.tapAction === 'nextArticle' ? s.tapAction : 'autoScroll';
  return {
    serverUrl: typeof s.serverUrl === 'string' ? normalizeServerUrl(s.serverUrl) : DEFAULT_SETTINGS.serverUrl,
    apiToken: typeof s.apiToken === 'string' ? s.apiToken.trim() : '',
    language: lang,
    listLines,
    visibleLines,
    scrollUnit: s.scrollUnit === 'line' ? 'line' : 'page',
    tapAction,
    autoScrollSeconds,
    imageMode,
    zoomFitMode: s.zoomFitMode === 'height' ? 'height' : 'width',
    showImages: imageMode !== 'off',
    imageScale: clampImageScale(s.imageScale, 100),
    headerBrightness: clampBrightness(s.headerBrightness, 4),
    titleBrightness: clampBrightness(s.titleBrightness, 4),
    bodyBrightness: clampBrightness(s.bodyBrightness, 4),
    imageBrightness: clampBrightness(s.imageBrightness, 4),
  };
}
