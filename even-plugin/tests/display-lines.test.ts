import test from 'node:test';
import assert from 'node:assert/strict';
import { getTextWidth, LIST_ITEM_MAX_UTF8_BYTES, TEXT_WIDTH, truncateListItem, truncateToWidth, utf8ByteLength, wrapLines } from '../src/display-lines.ts';

test('wrapLines respects firmware width for Korean and English text', () => {
  const sample = 'Even Realities 안경에서 데스크탑 웹 게이트웨이의 아티클 본문을 정확하게 줄바꿈하여 표시합니다. Long English words and Korean 한글 mixed together should never overflow.';
  const lines = wrapLines(sample, TEXT_WIDTH);
  assert.ok(lines.length >= 2);
  for (const line of lines) {
    assert.ok(getTextWidth(line) <= TEXT_WIDTH, `Line overflow: ${line}`);
  }
});

test('truncateToWidth fits within maxWidth with ellipsis', () => {
  const longTitle = '아주 긴 뉴스 기사 제목입니다 '.repeat(10);
  const truncated = truncateToWidth(longTitle, 320);
  assert.ok(truncated.endsWith('...'));
  assert.ok(getTextWidth(truncated) <= 320);
});

test('truncateListItem enforces Even firmware 63-byte UTF-8 limit on Korean titles', () => {
  const longKorean = '오늘의 주요 기술 뉴스와 소프트웨어 업데이트 소식을 정리해 드립니다';
  assert.ok(utf8ByteLength(longKorean) > LIST_ITEM_MAX_UTF8_BYTES);
  const out = truncateListItem(longKorean);
  assert.ok(out.endsWith('...'));
  assert.ok(utf8ByteLength(out) <= LIST_ITEM_MAX_UTF8_BYTES, `Exceeded 63 bytes: ${utf8ByteLength(out)}`);
  assert.ok(getTextWidth(out) <= 540);
});
