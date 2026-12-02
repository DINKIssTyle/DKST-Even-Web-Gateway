import { brightnessToRatio, type Brightness, type ImageScale } from './appearance.ts';
import { HEADER_HEIGHT } from './hud-status.ts';
import { NATIVE_LINE_HEIGHT, TEXT_WIDTH } from './display-lines.ts';

export const VIEW_WIDTH = TEXT_WIDTH;
export const VIEW_HEIGHT = 288;
export const TITLE_HEIGHT = NATIVE_LINE_HEIGHT + 4;
export const TITLE_MAX_WIDTH = VIEW_WIDTH - 52;
export const BODY_Y = HEADER_HEIGHT + TITLE_HEIGHT + 4;
export const MAX_BODY_LINES = Math.floor((VIEW_HEIGHT - BODY_Y) / NATIVE_LINE_HEIGHT);

export function photoGeometry(_visibleLines: number, scale: ImageScale) {
  const width = Math.round((160 * scale) / 100);
  const height = Math.round((96 * scale) / 100);
  return {
    x: Math.floor((VIEW_WIDTH - width) / 2),
    y: BODY_Y,
    width,
    height,
  };
}

export function inlineBodyY(showPhoto: boolean, scale: ImageScale): number {
  if (!showPhoto) return BODY_Y;
  const height = Math.round((96 * scale) / 100);
  return BODY_Y + height + 6;
}

/** Centered large photo geometry for cover-only first page (SDK max 288x144). */
export function coverPhotoGeometry(scale: ImageScale) {
  const width = Math.round((288 * scale) / 100);
  const height = Math.round((144 * scale) / 100);
  const availHeight = VIEW_HEIGHT - BODY_Y;
  return {
    x: Math.floor((VIEW_WIDTH - width) / 2),
    y: BODY_Y + Math.floor((availHeight - height) / 2),
    width,
    height,
  };
}

/** Computes how many body lines fit without overlapping the article photo when shown. */
export function effectiveVisibleLines(requestedLines: number, showPhoto: boolean, scale: ImageScale): number {
  const clamped = Math.max(1, Math.min(MAX_BODY_LINES, requestedLines));
  if (!showPhoto) return clamped;
  const photoHeight = Math.round((96 * scale) / 100);
  const available = VIEW_HEIGHT - BODY_Y - photoHeight - 6;
  const maxWithPhoto = Math.max(1, Math.floor(available / NATIVE_LINE_HEIGHT));
  return Math.min(clamped, maxWithPhoto);
}

export async function renderGrayscaleImage(blob: Blob, width: number, height: number, brightness: Brightness): Promise<number[]> {
  const bitmap = await createImageBitmap(blob);
  try {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return [];
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, width, height);

    const ratio = Math.min(width / bitmap.width, height / bitmap.height);
    const drawW = Math.round(bitmap.width * ratio);
    const drawH = Math.round(bitmap.height * ratio);
    const offsetX = Math.floor((width - drawW) / 2);
    const offsetY = Math.floor((height - drawH) / 2);
    ctx.drawImage(bitmap, offsetX, offsetY, drawW, drawH);

    const imgData = ctx.getImageData(0, 0, width, height);
    const gain = brightnessToRatio(brightness);
    const data = imgData.data;
    for (let i = 0; i < data.length; i += 4) {
      const lum = (0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]) * gain;
      const quantized = Math.round((Math.max(0, Math.min(255, lum)) / 255) * 15) * 17;
      data[i] = quantized;
      data[i + 1] = quantized;
      data[i + 2] = quantized;
      data[i + 3] = 255;
    }
    ctx.putImageData(imgData, 0, 0);

    const pngBlob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!pngBlob) return [];
    return Array.from(new Uint8Array(await pngBlob.arrayBuffer()));
  } finally {
    bitmap.close();
  }
}

export async function blankImageBytes(width: number, height: number): Promise<number[]> {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return [];
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, width, height);
  const pngBlob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!pngBlob) return [];
  return Array.from(new Uint8Array(await pngBlob.arrayBuffer()));
}
