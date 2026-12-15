/*
 * AIStreamTTSGate: incremental streaming gate between SSE AI processing
 * (site_content / translate / summarize / custom) and ArticleTTSPlayer.
 * Inspired by DINKIssTyle-Wiki-Viewer's TranslationTTSGate and DAMOANG-Sori's StreamingSegmenter.
 *
 * Ensures TTS never reads untranslated/unprocessed original text while AI is streaming,
 * releases completed sentences immediately with accurate paragraph indices (`paraIdx`),
 * and wakes waiting TTS playback whenever new segments or completion/failure arrive.
 */
import { normalizeText } from "./normalize.js";
import { buildArticleSegments, splitIntoChunks } from "./segmenter.js";

const COMPLETE_SENTENCE_RE = /^([\s\S]*?[.?!…。！？])\s+/;
const BLANK_LINE_RE = /\n{2,}/;

let nextGateSessionId = 1;

export class AIStreamTTSGate {
  /**
   * @param {{ articleId: number|string, action?: string, title?: string, maxLen?: number }} opts
   */
  constructor({ articleId, action = "", title = "", maxLen = 220 } = {}) {
    this.session = nextGateSessionId++;
    this.articleId = articleId;
    this.action = action;
    this.maxLen = maxLen;

    this.title = "";
    this._titleEmitted = false;
    this._buf = "";
    this._paraIdx = 0;
    this._paraHasContent = false;
    this._receivedDelta = false;

    /** @type {Array<{ section: 'title'|'body', paraIdx: number, text: string, pauseAfterMs: number }>} */
    this.segments = [];
    this.done = false;
    this.failed = false;
    this.aborted = false;
    this.errorMessage = "";

    this._waiters = new Set();

    if (title) {
      this.setTitle(title);
    }
  }

  /** Set or update the AI-processed title (emits title segment once if not yet emitted). */
  setTitle(title) {
    const clean = String(title || "").trim();
    if (!clean) return;
    this.title = clean;
    if (!this._titleEmitted) {
      this._titleEmitted = true;
      const normTitle = normalizeText(clean);
      if (normTitle) {
        const chunks = splitIntoChunks(normTitle, this.maxLen);
        chunks.forEach((chunk, i) => {
          this.segments.push({
            section: "title",
            paraIdx: -1,
            text: chunk,
            pauseAfterMs: i === chunks.length - 1 ? 300 : 0,
          });
        });
        this._wakeAll();
      }
    }
  }

  /** Push an SSE text delta and release any newly completed paragraphs or sentences. */
  pushDelta(delta) {
    if (this.done || !delta) return;
    const normalizedDelta = String(delta).replace(/\r\n/g, "\n");
    if (!normalizedDelta) return;
    this._receivedDelta = true;
    this._buf += normalizedDelta;

    const beforeCount = this.segments.length;
    this._drainBuffer(false);
    if (this.segments.length > beforeCount) {
      this._wakeAll();
    }
  }

  /** Mark AI stream as completed; flushes any trailing buffered text. */
  complete(finalText = null) {
    if (this.done) return;
    if (!this._receivedDelta && typeof finalText === "string" && finalText.trim()) {
      // Non-streaming JSON fallback where no delta events were emitted.
      const built = buildArticleSegments({
        title: this._titleEmitted ? "" : this.title,
        bodyText: finalText,
        maxLen: this.maxLen,
      });
      if (!this._titleEmitted && this.title) {
        this._titleEmitted = true;
      }
      this.segments.push(...built);
    } else {
      this._drainBuffer(true);
    }
    this.done = true;
    this._wakeAll();
  }

  /** Mark AI stream as failed (or aborted by user). */
  fail(errorMessage = "", { aborted = false } = {}) {
    if (this.done) return;
    this.failed = true;
    this.aborted = Boolean(aborted);
    this.errorMessage = String(errorMessage || "");
    this.done = true;
    this._wakeAll();
  }

  abort() {
    this.fail("", { aborted: true });
  }

  /**
   * Wait until new segments arrive, the stream completes/fails, or `signal` aborts.
   * @param {AbortSignal} [signal]
   */
  waitForUpdate(signal) {
    if (this.done) return Promise.resolve();
    if (signal?.aborted) return Promise.reject(new DOMException("Aborted", "AbortError"));

    return new Promise((resolve, reject) => {
      const cleanup = () => {
        this._waiters.delete(onWake);
        signal?.removeEventListener("abort", onAbort);
      };
      const onWake = () => {
        cleanup();
        resolve();
      };
      const onAbort = () => {
        cleanup();
        reject(new DOMException("Aborted", "AbortError"));
      };
      this._waiters.add(onWake);
      signal?.addEventListener("abort", onAbort, { once: true });
    });
  }

  _wakeAll() {
    if (!this._waiters.size) return;
    const waiters = Array.from(this._waiters);
    this._waiters.clear();
    for (const wake of waiters) {
      try {
        wake();
      } catch {
        // ignore
      }
    }
  }

  _emitPiece(raw, paraIdx, isParagraphEnd) {
    const norm = normalizeText(raw);
    if (!norm) return false;
    const chunks = splitIntoChunks(norm, this.maxLen);
    chunks.forEach((chunk, i) => {
      const isLast = i === chunks.length - 1;
      this.segments.push({
        section: "body",
        paraIdx,
        text: chunk,
        pauseAfterMs: isLast && isParagraphEnd ? 350 : 0,
      });
    });
    return chunks.length > 0;
  }

  _drainBuffer(flushAll) {
    // 1. Drain any completed paragraphs separated by blank lines (\n{2,})
    while (true) {
      const match = BLANK_LINE_RE.exec(this._buf);
      if (!match) break;
      const before = this._buf.slice(0, match.index);
      this._buf = this._buf.slice(match.index + match[0].length);

      const trimmed = before.trim();
      if (trimmed) {
        this._emitPiece(trimmed, this._paraIdx, true);
        this._paraIdx++;
        this._paraHasContent = false;
      } else if (this._paraHasContent) {
        this._paraIdx++;
        this._paraHasContent = false;
      }
    }

    // 2. Drain complete sentences within the current in-progress paragraph
    while (true) {
      // Strip leading whitespace before checking sentence boundaries
      const leadingTrimmed = this._buf.replace(/^\s+/, "");
      if (leadingTrimmed.length !== this._buf.length) {
        this._buf = leadingTrimmed;
      }
      if (!this._buf) break;

      const sentMatch = COMPLETE_SENTENCE_RE.exec(this._buf);
      if (sentMatch) {
        const piece = sentMatch[1];
        this._buf = this._buf.slice(sentMatch[0].length);
        if (this._emitPiece(piece, this._paraIdx, false)) {
          this._paraHasContent = true;
        }
        continue;
      }

      // If current buffer grew very long without punctuation, split at a word boundary
      if (!flushAll && this._buf.length >= this.maxLen + 40) {
        const cut = this._buf.lastIndexOf(" ", this.maxLen);
        const pos = cut > 40 ? cut : this.maxLen;
        const piece = this._buf.slice(0, pos);
        this._buf = this._buf.slice(pos).trimStart();
        if (this._emitPiece(piece, this._paraIdx, false)) {
          this._paraHasContent = true;
        }
        continue;
      }
      break;
    }

    // 3. Flush any remaining trailing text at stream end
    if (flushAll && this._buf.trim()) {
      const rest = this._buf.trim();
      this._buf = "";
      if (this._emitPiece(rest, this._paraIdx, true)) {
        this._paraIdx++;
        this._paraHasContent = false;
      }
    }
  }
}
