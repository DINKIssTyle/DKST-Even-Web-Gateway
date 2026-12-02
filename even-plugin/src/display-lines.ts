import { getTextWidth } from '@evenrealities/pretext';

export const TEXT_WIDTH = 576;
export const NATIVE_LINE_HEIGHT = 27;
export const LIST_ITEM_MAX_UTF8_BYTES = 63;

export { getTextWidth };

const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
const encoder = new TextEncoder();
const glyphs = (text: string) => Array.from(segmenter.segment(text), (item) => item.segment);
const cjk = /[\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff]/u;

export function utf8ByteLength(text: string): number {
  return encoder.encode(text).length;
}

/** Wrap text using Even firmware glyph advances/kerning, preserving paragraph breaks. */
export function wrapLines(text: string, maxWidth = TEXT_WIDTH): string[] {
  const paragraphs = text.replace(/\r\n/g, '\n').split(/\n+/).map((p) => p.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const lines: string[] = [];

  for (const para of paragraphs) {
    const chars = glyphs(para);
    let start = 0;
    while (start < chars.length) {
      let end = start;
      let lastBreak = -1;
      let candidate = '';
      while (end < chars.length && getTextWidth(candidate + chars[end]) <= maxWidth) {
        candidate += chars[end];
        if (chars[end] === ' ') lastBreak = end;
        else if (chars[end] === '-' || cjk.test(chars[end])) lastBreak = end + 1;
        end++;
      }
      if (end === start) end++;
      else if (end < chars.length && lastBreak > start) end = lastBreak;
      const line = chars.slice(start, end).join('').trim();
      if (line) lines.push(line);
      start = end;
      while (chars[start] === ' ') start++;
    }
  }
  return lines;
}

export function truncateToWidth(text: string, maxWidth = TEXT_WIDTH): string {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (getTextWidth(cleaned) <= maxWidth) return cleaned;
  const chars = glyphs(cleaned);
  const ellipsis = '...';
  let low = 0;
  let high = chars.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (getTextWidth(chars.slice(0, mid).join('') + ellipsis) <= maxWidth) low = mid;
    else high = mid - 1;
  }
  return chars.slice(0, low).join('').trimEnd() + ellipsis;
}

/**
 * Truncates text to satisfy BOTH pixel width and Even firmware's UTF-8 byte limit
 * (e.g. 63 bytes max per ListItemContainerProperty.itemName entry).
 */
export function truncateListItem(text: string, maxWidth = 540, maxBytes = LIST_ITEM_MAX_UTF8_BYTES): string {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (!cleaned) return ' ';
  if (getTextWidth(cleaned) <= maxWidth && utf8ByteLength(cleaned) <= maxBytes) {
    return cleaned;
  }
  const chars = glyphs(cleaned);
  const ellipsis = '...';
  let low = 0;
  let high = chars.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    const candidate = chars.slice(0, mid).join('').trimEnd() + ellipsis;
    if (getTextWidth(candidate) <= maxWidth && utf8ByteLength(candidate) <= maxBytes) {
      low = mid;
    } else {
      high = mid - 1;
    }
  }
  const result = chars.slice(0, low).join('').trimEnd() + ellipsis;
  return utf8ByteLength(result) <= maxBytes ? result : ellipsis;
}

export function visibleText(lines: string[], startLine: number, count: number): string {
  const start = Math.max(0, Math.min(startLine, Math.max(0, lines.length - count)));
  return lines.slice(start, start + count).join('\n');
}
