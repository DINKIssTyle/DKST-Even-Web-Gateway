import test from "node:test";
import assert from "node:assert/strict";
import { normalizeText, normalizeOrdinals, stripHangulJamo } from "./normalize.js";
import { splitIntoChunks, buildArticleSegments } from "./segmenter.js";
import { AIStreamTTSGate } from "./ai-stream-gate.js";
import { ArticleTTSPlayer } from "./player.js";
import { ScreenGuard } from "./screen-guard.js";

test("normalizeText handles Korean URLs, jamo, units, ordinals, and acronyms", () => {
  assert.equal(normalizeOrdinals("1번째, 3번째, 20번째"), "첫 번째, 세 번째, 스무 번째");
  assert.equal(stripHangulJamo("정말 재밌다ㅋㅋㅋ ㅠㅠ").replace(/\s+/g, " ").trim(), "정말 재밌다");

  const out = normalizeText("AI 10GB 테스트 https://github.com/test ㅋㅋㅋ 12:30");
  assert.match(out, /에이아이/);
  assert.match(out, /십 기가바이트/);
  assert.match(out, /깃허브 링크/);
  assert.match(out, /십이시 삼십분/);
  assert.doesNotMatch(out, /ㅋ/);
});

test("splitIntoChunks and buildArticleSegments preserve paraIdx and maxLen", () => {
  const longText = "첫 번째 문장입니다. 두 번째 문장입니다. 세 번째 문장이 이어집니다.";
  const chunks = splitIntoChunks(longText, 25);
  assert.ok(chunks.length >= 3);
  for (const c of chunks) {
    assert.ok(c.length <= 25, `chunk exceeded maxLen: ${c}`);
  }

  const segs = buildArticleSegments({
    title: "테스트 기사 제목",
    bodyText: "첫 번째 문단입니다.\n\n두 번째 문단입니다.",
    maxLen: 220,
  });
  assert.equal(segs.length, 3);
  assert.deepEqual(
    segs.map((s) => [s.section, s.paraIdx]),
    [
      ["title", -1],
      ["body", 0],
      ["body", 1],
    ]
  );
});

test("ArticleTTSPlayer plays through segments, auto-advances, and respects sleep timer", async () => {
  const spoken = [];
  const fakeEngine = {
    supported: () => true,
    unlock: () => {},
    pause: () => {},
    resume: () => {},
    cancel: () => {},
    speak: async (text) => {
      spoken.push(text);
    },
  };

  const articles = [
    { id: 1, title: "기사 1", siteName: "테스트", bodyText: "본문 1입니다." },
    { id: 2, title: "기사 2", siteName: "테스트", bodyText: "본문 2입니다." },
    { id: 3, title: "기사 3", siteName: "테스트", bodyText: "본문 3입니다." },
  ];
  let idx = 0;
  const completed = [];
  const notices = [];

  const player = new ArticleTTSPlayer({
    engine: fakeEngine,
    getSettings: () => ({
      voice: "",
      rate: 1.0,
      pitch: 1.0,
      volume: 1.0,
      continuousPlay: true,
      skipRead: false,
      sleepAfterArticles: 2,
      postPauseMs: 0,
    }),
    getCurrentArticleData: () => articles[idx],
    loadAdjacentArticle: async (delta) => {
      const next = idx + delta;
      if (next < 0 || next >= articles.length) return false;
      idx = next;
      return true;
    },
    onArticleCompleted: (id) => completed.push(id),
    onNotice: (msg) => notices.push(msg),
  });

  await player.start();

  assert.deepEqual(completed, [1, 2]);
  assert.deepEqual(spoken, ["기사 1", "본문 1입니다.", "기사 2", "본문 2입니다."]);
  assert.equal(notices[0], "ttsSleepReached");
  assert.equal(player.state.status, "idle");
});

test("ScreenGuard activates and releases OLED dimmer cleanly", async () => {
  const dimEvents = [];
  const guard = new ScreenGuard({
    onDimChange: (dimmed) => dimEvents.push(dimmed),
  });

  guard.sync({ playing: true, wakeLock: false, dimScreen: true });
  guard.dimNow();
  assert.equal(guard.isDimmed(), true);

  guard.wakeScreenTemporarily(0);
  assert.equal(guard.isDimmed(), false);

  guard.dimNow();
  assert.equal(guard.isDimmed(), true);

  guard.deactivate();
  assert.equal(guard.isDimmed(), false);
  assert.deepEqual(dimEvents, [true, false, true, false]);
  guard.dispose();
});

test("AIStreamTTSGate emits sentences incrementally with accurate paraIdx", () => {
  const gate = new AIStreamTTSGate({ articleId: 10, action: "translate", title: "번역 제목" });
  assert.equal(gate.segments.length, 1);
  assert.deepEqual([gate.segments[0].section, gate.segments[0].paraIdx], ["title", -1]);

  gate.pushDelta("첫 문장입");
  assert.equal(gate.segments.length, 1); // incomplete sentence stays buffered

  gate.pushDelta("니다. 두 번째 ");
  assert.equal(gate.segments.length, 2);
  assert.equal(gate.segments[1].text, "첫 문장입니다.");
  assert.equal(gate.segments[1].paraIdx, 0);

  gate.pushDelta("문장입니다.\n\n두 번째 문단");
  assert.equal(gate.segments.length, 3);
  assert.equal(gate.segments[2].text, "두 번째 문장입니다.");
  assert.equal(gate.segments[2].paraIdx, 0);

  gate.complete();
  assert.equal(gate.done, true);
  assert.equal(gate.segments.length, 4);
  assert.equal(gate.segments[3].text, "두 번째 문단");
  assert.equal(gate.segments[3].paraIdx, 1);
});

test("ArticleTTSPlayer waits for AIStreamTTSGate instead of reading original text", async () => {
  const spoken = [];
  const statuses = [];
  const fakeEngine = {
    supported: () => true,
    unlock: () => {},
    pause: () => {},
    resume: () => {},
    cancel: () => {},
    speak: async (text) => {
      spoken.push(text);
    },
  };

  const gate = new AIStreamTTSGate({ articleId: 42, action: "site_content" });
  const player = new ArticleTTSPlayer({
    engine: fakeEngine,
    getSettings: () => ({
      voice: "",
      rate: 1.0,
      pitch: 1.0,
      volume: 1.0,
      continuousPlay: false,
      skipRead: false,
      sleepAfterArticles: 0,
      postPauseMs: 0,
    }),
    getCurrentArticleData: () => ({
      id: 42,
      title: "Original English Title",
      siteName: "News",
      bodyText: "Original untranslated body that must NOT be spoken.",
    }),
    getActiveAIGate: () => gate,
    loadAdjacentArticle: async () => false,
    onStateChange: (s) => statuses.push(s.status),
  });

  const playPromise = player.start();
  setTimeout(() => {
    gate.setTitle("번역된 제목");
    gate.pushDelta("첫 번째 번역 문장입니다. ");
  }, 30);
  setTimeout(() => {
    gate.pushDelta("마지막 번역 문장입니다.");
    gate.complete();
  }, 90);

  await playPromise;

  assert.ok(statuses.includes("waiting_ai"), "should enter waiting_ai status");
  assert.deepEqual(spoken, ["번역된 제목", "첫 번째 번역 문장입니다.", "마지막 번역 문장입니다."]);
});

test("ArticleTTSPlayer stops without reading original text when AI gate fails empty", async () => {
  const spoken = [];
  const notices = [];
  const fakeEngine = {
    supported: () => true,
    unlock: () => {},
    pause: () => {},
    resume: () => {},
    cancel: () => {},
    speak: async (text) => spoken.push(text),
  };

  const gate = new AIStreamTTSGate({ articleId: 99, action: "translate" });
  const player = new ArticleTTSPlayer({
    engine: fakeEngine,
    getSettings: () => ({
      voice: "",
      rate: 1.0,
      pitch: 1.0,
      volume: 1.0,
      continuousPlay: false,
      skipRead: false,
      sleepAfterArticles: 0,
      postPauseMs: 0,
    }),
    getCurrentArticleData: () => ({
      id: 99,
      title: "Original Title",
      siteName: "News",
      bodyText: "Original body must not be spoken on AI failure.",
    }),
    getActiveAIGate: () => gate,
    loadAdjacentArticle: async () => false,
    onNotice: (msg) => notices.push(msg),
  });

  const playPromise = player.start();
  setTimeout(() => gate.fail("LLM timeout"), 30);
  await playPromise;

  assert.deepEqual(spoken, []);
  assert.deepEqual(notices, ["LLM timeout"]);
});

test("ArticleTTSPlayer prefetches next segment and pauses only between paragraphs", async () => {
  const prefetched = [];
  const fakeEngine = {
    supported: () => true,
    unlock: () => {},
    pause: () => {},
    resume: () => {},
    cancel: () => {},
    prefetch: (text) => prefetched.push(text),
    speak: async (_text, opts) => {
      opts?.onPlaybackStart?.();
    },
  };

  const segs = buildArticleSegments({
    title: "제목",
    bodyText: "첫 문장입니다. 두 번째 문장입니다.\n\n두 번째 문단입니다.",
    maxLen: 15,
  });
  // First sentence inside paragraph 0 -> 0ms; last sentence of paragraph 0 -> 350ms
  assert.equal(segs[1].pauseAfterMs, 0);
  assert.equal(segs[2].pauseAfterMs, 350);
  assert.equal(segs[3].pauseAfterMs, 350);

  const player = new ArticleTTSPlayer({
    engine: fakeEngine,
    getSettings: () => ({
      voice: "",
      rate: 1.0,
      pitch: 1.0,
      volume: 1.0,
      quality: "high",
      continuousPlay: false,
      skipRead: false,
      sleepAfterArticles: 0,
      postPauseMs: 0,
    }),
    getCurrentArticleData: () => ({
      id: 7,
      title: "제목",
      siteName: "뉴스",
      bodyText: "첫 문장입니다.\n\n두 번째 문장입니다.",
    }),
    loadAdjacentArticle: async () => false,
  });

  await player.start();
  assert.deepEqual(prefetched, ["첫 문장입니다.", "두 번째 문장입니다."]);
});
