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

export const ZOOM_TILE_W = 288;
export const ZOOM_TILE_H = 144;
export const ZOOM_SCROLL_STEP = 144;
export type ZoomFitMode = 'width' | 'height';

export interface ZoomImageSurface {
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
  maxScrollY: number;
}

/**
 * Scales an article image to either full glasses width (576px, scrollable vertically)
 * or full glasses height/contain (576x288, entire image visible), preserving original aspect ratio,
 * applies BT.601 16-level grayscale + brightness quantization, and returns an offscreen canvas
 * ready for fast 2x2 tile slicing.
 */
export async function prepareZoomImageSurface(
  blob: Blob,
  brightness: Brightness,
  fitMode: ZoomFitMode = 'width',
): Promise<ZoomImageSurface> {
  const bitmap = await createImageBitmap(blob);
  try {
    const srcW = Math.max(1, bitmap.width);
    const srcH = Math.max(1, bitmap.height);
    let canvasW = VIEW_WIDTH;
    let canvasH = VIEW_HEIGHT;
    let drawX = 0;
    let drawY = 0;
    let drawW = VIEW_WIDTH;
    let drawH = VIEW_HEIGHT;

    if (fitMode === 'height') {
      const ratio = Math.min(VIEW_WIDTH / srcW, VIEW_HEIGHT / srcH);
      drawW = Math.max(1, Math.round(srcW * ratio));
      drawH = Math.max(1, Math.round(srcH * ratio));
      drawX = Math.floor((VIEW_WIDTH - drawW) / 2);
      drawY = Math.floor((VIEW_HEIGHT - drawH) / 2);
      canvasH = VIEW_HEIGHT;
    } else {
      drawW = VIEW_WIDTH;
      drawH = Math.max(1, Math.round(srcH * (VIEW_WIDTH / srcW)));
      canvasH = Math.max(VIEW_HEIGHT, drawH);
      drawX = 0;
      drawY = drawH < VIEW_HEIGHT ? Math.floor((VIEW_HEIGHT - drawH) / 2) : 0;
    }

    const canvas = document.createElement('canvas');
    canvas.width = canvasW;
    canvas.height = canvasH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return { canvas, width: canvasW, height: canvasH, maxScrollY: 0 };
    }
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, canvasW, canvasH);
    ctx.drawImage(bitmap, drawX, drawY, drawW, drawH);

    const imgData = ctx.getImageData(0, 0, canvasW, canvasH);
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

    return {
      canvas,
      width: canvasW,
      height: canvasH,
      maxScrollY: Math.max(0, canvasH - VIEW_HEIGHT),
    };
  } finally {
    bitmap.close();
  }
}

/** Slices the 576x288 viewport at scrollY into 4 PNG tiles (288x144 each: TL, TR, BL, BR). */
export async function sliceZoomTiles(surface: ZoomImageSurface, scrollY: number): Promise<number[][]> {
  const clampedY = Math.max(0, Math.min(surface.maxScrollY, Math.round(scrollY)));
  const coords: Array<[number, number]> = [
    [0, clampedY],
    [ZOOM_TILE_W, clampedY],
    [0, clampedY + ZOOM_TILE_H],
    [ZOOM_TILE_W, clampedY + ZOOM_TILE_H],
  ];
  const tileCanvas = document.createElement('canvas');
  tileCanvas.width = ZOOM_TILE_W;
  tileCanvas.height = ZOOM_TILE_H;
  const ctx = tileCanvas.getContext('2d');
  if (!ctx) return [[], [], [], []];

  const tiles: number[][] = [];
  for (const [sx, sy] of coords) {
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, ZOOM_TILE_W, ZOOM_TILE_H);
    ctx.drawImage(surface.canvas, sx, sy, ZOOM_TILE_W, ZOOM_TILE_H, 0, 0, ZOOM_TILE_W, ZOOM_TILE_H);
    const pngBlob = await new Promise<Blob | null>((resolve) => tileCanvas.toBlob(resolve, 'image/png'));
    if (!pngBlob) {
      tiles.push([]);
    } else {
      tiles.push(Array.from(new Uint8Array(await pngBlob.arrayBuffer())));
    }
  }
  return tiles;
}
