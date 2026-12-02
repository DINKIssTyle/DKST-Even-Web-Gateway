export type Brightness = 0 | 1 | 2 | 3 | 4;
export type ImageScale = 25 | 50 | 75 | 100;

export const BRIGHTNESS_STEPS: Brightness[] = [0, 1, 2, 3, 4];
export const IMAGE_SCALE_STEPS: ImageScale[] = [25, 50, 75, 100];

export function clampBrightness(value: unknown, fallback: Brightness = 4): Brightness {
  const n = Number(value);
  if (n === 0 || n === 1 || n === 2 || n === 3 || n === 4) return n;
  return fallback;
}

export function clampImageScale(value: unknown, fallback: ImageScale = 100): ImageScale {
  const n = Number(value);
  if (n === 25 || n === 50 || n === 75 || n === 100) return n;
  return fallback;
}

export function brightnessToRatio(level: Brightness): number {
  return level === 0 ? 1 / 15 : level / 4;
}
