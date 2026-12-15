/*
 * ArticleTTSPlayer: DAMOANG-Sori & DINKIssTyle-Wiki-Viewer inspired continuous article
 * playback controller with real-time AIStreamTTSGate synchronization.
 */
import { buildArticleSegments } from "./segmenter.js";

function sleep(ms, signal) {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("Aborted", "AbortError"));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException("Aborted", "AbortError"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export class ArticleTTSPlayer {
  /**
   * @param {{
   *   engine: { supported:()=>boolean, unlock:()=>void, speak:(text:string,opts:object)=>Promise<void>, pause:()=>void, resume:()=>void, cancel:()=>void },
   *   getSettings: () => { voice: string, rate: number, pitch: number, volume: number, quality?: string, continuousPlay: boolean, skipRead: boolean, sleepAfterArticles: number, postPauseMs: number },
   *   getCurrentArticleData: () => { id: number|string, title: string, siteName: string, bodyText: string } | null,
   *   getActiveAIGate?: () => import('./ai-stream-gate.js').AIStreamTTSGate | null,
   *   loadAdjacentArticle: (delta: number, opts?: { skipRead?: boolean }) => Promise<boolean>,
   *   onArticleCompleted?: (articleId: number|string) => void,
   *   onStateChange?: (state: object) => void,
   *   onSegmentChange?: (segment: object|null, index: number, total: number) => void,
   *   onNotice?: (message: string, kind?: string) => void
   * }} deps
   */
  constructor(deps) {
    this.engine = deps.engine;
    this.getSettings = deps.getSettings;
    this.getCurrentArticleData = deps.getCurrentArticleData;
    this.getActiveAIGate = deps.getActiveAIGate || (() => null);
    this.loadAdjacentArticle = deps.loadAdjacentArticle;
    this.onArticleCompleted = deps.onArticleCompleted || (() => {});
    this.onStateChange = deps.onStateChange || (() => {});
    this.onSegmentChange = deps.onSegmentChange || (() => {});
    this.onNotice = deps.onNotice || (() => {});

    this.state = {
      status: "idle", // "idle" | "loading" | "waiting_ai" | "playing" | "paused"
      articleId: null,
      articleTitle: "",
      siteName: "",
      segments: [],
      segmentIndex: -1,
      streaming: false,
      articlesPlayed: 0,
    };

    this._runAbort = null;
    this._segAbort = null;
    this._waitAbort = null;
    this._pauseGate = null;
    this._pauseResolve = null;
    this._jumpRequest = null; // { type: 'seg', index: number } | { type: 'article', delta: number } | { type: 'reload-current' }
    this._mediaSessionBound = false;
  }

  isActive() {
    return this.state.status !== "idle";
  }

  _emit(patch = {}) {
    Object.assign(this.state, patch);
    this.onStateChange({ ...this.state });
    this._syncMediaSession();
  }

  _bindMediaSession() {
    if (this._mediaSessionBound) return;
    if (typeof navigator === "undefined" || !("mediaSession" in navigator)) return;
    this._mediaSessionBound = true;
    const ms = navigator.mediaSession;
    const safeSet = (action, handler) => {
      try {
        ms.setActionHandler(action, handler);
      } catch {
        // unsupported action on this browser
      }
    };
    safeSet("play", () => {
      if (this.state.status === "paused") this.resume();
      else if (this.state.status === "idle") void this.start();
    });
    safeSet("pause", () => this.pause());
    safeSet("stop", () => this.stop());
    safeSet("previoustrack", () => this.skipArticle(-1));
    safeSet("nexttrack", () => this.skipArticle(1));
  }

  _syncMediaSession() {
    if (typeof navigator === "undefined" || !("mediaSession" in navigator)) return;
    const ms = navigator.mediaSession;
    try {
      if (this.state.status === "idle") {
        ms.playbackState = "none";
        return;
      }
      ms.playbackState = this.state.status === "paused" ? "paused" : "playing";
      if (typeof MediaMetadata !== "undefined" && this.state.articleTitle) {
        ms.metadata = new MediaMetadata({
          title: this.state.articleTitle,
          artist: this.state.siteName || "DKST Even Web Gateway",
          artwork: [
            { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
            { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
          ],
        });
      }
    } catch {
      // ignore
    }
  }

  async start() {
    if (this.state.status === "paused") {
      this.resume();
      return;
    }
    if (!this.engine.supported()) {
      this.onNotice("ttsUnsupported", "error");
      return;
    }

    this.stop();
    this.engine.unlock();
    this._bindMediaSession();

    const abort = new AbortController();
    this._runAbort = abort;
    this._emit({ status: "loading", streaming: false, articlesPlayed: 0 });

    try {
      await this._loop(abort.signal);
    } catch (err) {
      if (err?.name !== "AbortError") {
        this.onNotice(err?.message || "TTS error", "error");
      }
    } finally {
      if (this._runAbort === abort) {
        this._runAbort = null;
        this.onSegmentChange(null, -1, 0);
        this._emit({
          status: "idle",
          segments: [],
          segmentIndex: -1,
          streaming: false,
        });
      }
    }
  }

  pause() {
    if (this.state.status !== "playing" && this.state.status !== "waiting_ai") return;
    this.engine.pause();
    this._pauseGate = new Promise((resolve) => {
      this._pauseResolve = resolve;
    });
    this._emit({ status: "paused" });
  }

  resume() {
    if (this.state.status !== "paused") return;
    this.engine.resume();
    this._pauseResolve?.();
    this._pauseResolve = null;
    this._pauseGate = null;
    this._emit({ status: "playing" });
  }

  togglePlayPause() {
    if (this.state.status === "playing" || this.state.status === "waiting_ai") {
      this.pause();
    } else if (this.state.status === "paused") {
      this.resume();
    } else if (this.state.status === "idle") {
      void this.start();
    }
  }

  stop() {
    this._pauseResolve?.();
    this._pauseResolve = null;
    this._pauseGate = null;
    this._waitAbort?.abort();
    this._segAbort?.abort();
    this._runAbort?.abort();
    this._jumpRequest = null;
    this._runAbort = null;
    this._segAbort = null;
    this._waitAbort = null;
    this.engine.cancel();
    this.onSegmentChange(null, -1, 0);
    this._emit({
      status: "idle",
      segments: [],
      segmentIndex: -1,
      streaming: false,
    });
  }

  /**
   * Called when the current article's displayed content switches (e.g. user triggers
   * AI Translate/Summarize while TTS is already playing). Seamlessly restarts playback
   * against the newly started AI stream without dropping the session.
   */
  restartForContentChange() {
    if (
      this.state.status !== "playing" &&
      this.state.status !== "loading" &&
      this.state.status !== "waiting_ai"
    ) {
      return;
    }
    this._jumpRequest = { type: "reload-current" };
    this._waitAbort?.abort();
    this._segAbort?.abort();
    this.engine.cancel();
  }

  skipSegment(delta) {
    if (
      this.state.status !== "playing" &&
      this.state.status !== "paused" &&
      this.state.status !== "waiting_ai"
    ) {
      return;
    }
    const total = this.state.segments.length;
    if (total === 0) return;
    const nextIdx = Math.max(0, Math.min(total - 1, this.state.segmentIndex + delta));
    this._jumpRequest = { type: "seg", index: nextIdx };
    if (this.state.status === "paused") this.resume();
    this._waitAbort?.abort();
    this._segAbort?.abort();
    this.engine.cancel();
  }

  skipArticle(delta) {
    if (
      this.state.status !== "playing" &&
      this.state.status !== "paused" &&
      this.state.status !== "waiting_ai"
    ) {
      return;
    }
    this._jumpRequest = { type: "article", delta: delta < 0 ? -1 : 1 };
    if (this.state.status === "paused") this.resume();
    this._waitAbort?.abort();
    this._segAbort?.abort();
    this.engine.cancel();
  }

  async _waitIfPaused(signal) {
    if (!this._pauseGate) return;
    if (signal.aborted) throw new DOMException("Aborted", "AbortError");
    let onAbort;
    try {
      await Promise.race([
        this._pauseGate,
        new Promise((_, reject) => {
          onAbort = () => reject(new DOMException("Aborted", "AbortError"));
          signal.addEventListener("abort", onAbort, { once: true });
        }),
      ]);
    } finally {
      if (onAbort) signal.removeEventListener("abort", onAbort);
    }
  }

  async _loop(signal) {
    while (!signal.aborted) {
      const article = this.getCurrentArticleData();
      if (!article) {
        this.onNotice("noContent", "warn");
        return;
      }

      const gate = this.getActiveAIGate();
      const useGate = Boolean(gate && gate.articleId === article.id && !gate.done);

      let outcome;
      if (useGate) {
        outcome = await this._playFromAIGate(article, gate, signal);
      } else {
        // If AI gate for this article already failed/aborted with no content, do NOT read original text.
        if (gate && gate.articleId === article.id && gate.failed && gate.segments.length === 0) {
          if (!gate.aborted) {
            this.onNotice(gate.errorMessage || "ttsAIFailed", "error");
          }
          return;
        }

        const segments = buildArticleSegments({
          title: article.title,
          bodyText: article.bodyText,
          maxLen: 220,
        });

        if (!segments.length) {
          this.onNotice("noContent", "warn");
          return;
        }

        this._emit({
          status: "playing",
          articleId: article.id,
          articleTitle: article.title,
          siteName: article.siteName || "",
          segments,
          segmentIndex: 0,
          streaming: false,
        });

        outcome = await this._playSegments(segments, signal);
      }

      if (signal.aborted) return;

      if (outcome.type === "reload-current") {
        continue;
      }

      if (outcome.type === "stop") {
        return;
      }

      if (outcome.type === "jump-article") {
        this._emit({ status: "loading", streaming: false });
        const moved = await this.loadAdjacentArticle(outcome.delta, { skipRead: false });
        if (signal.aborted) return;
        if (!moved) {
          this.onNotice(outcome.delta < 0 ? "firstArticle" : "lastArticle", "info");
          return;
        }
        continue;
      }

      // Article finished naturally
      const playedCount = this.state.articlesPlayed + 1;
      this.onArticleCompleted(article.id);
      this._emit({ articlesPlayed: playedCount });

      const settings = this.getSettings();
      if (settings.sleepAfterArticles > 0 && playedCount >= settings.sleepAfterArticles) {
        this.onNotice("ttsSleepReached", "info");
        return;
      }

      if (!settings.continuousPlay) {
        return;
      }

      const pauseMs = Number(settings.postPauseMs ?? 1500);
      if (pauseMs > 0) {
        await sleep(pauseMs, signal);
      }
      if (signal.aborted) return;

      this._emit({ status: "loading", streaming: false });
      const moved = await this.loadAdjacentArticle(1, { skipRead: Boolean(settings.skipRead) });
      if (signal.aborted) return;
      if (!moved) {
        this.onNotice("ttsQueueFinished", "info");
        return;
      }
    }
  }

  async _playFromAIGate(article, gate, signal) {
    this._emit({
      status: "waiting_ai",
      articleId: article.id,
      articleTitle: gate.title || article.title,
      siteName: article.siteName || "",
      segments: [...gate.segments],
      segmentIndex: -1,
      streaming: !gate.done,
    });

    let i = 0;
    while (!signal.aborted) {
      await this._waitIfPaused(signal);
      if (signal.aborted) return { type: "aborted" };

      if (this._jumpRequest) {
        const req = this._jumpRequest;
        this._jumpRequest = null;
        if (req.type === "reload-current") return { type: "reload-current" };
        if (req.type === "article") return { type: "jump-article", delta: req.delta };
        if (req.type === "seg" && gate.segments.length > 0) {
          i = Math.max(0, Math.min(req.index, gate.segments.length - 1));
        }
      }

      if (i >= gate.segments.length) {
        if (gate.done) {
          if (gate.failed && gate.segments.length === 0) {
            if (!gate.aborted) {
              this.onNotice(gate.errorMessage || "ttsAIFailed", "error");
            }
            return { type: "stop" };
          }
          if (gate.aborted) {
            return { type: "stop" };
          }
          if (gate.segments.length === 0) {
            this.onNotice("noContent", "warn");
            return { type: "stop" };
          }
          return { type: "finished" };
        }

        // Wait for more AI-streamed segments (never fall back to original text!)
        this._emit({
          status: "waiting_ai",
          articleTitle: gate.title || article.title,
          segments: [...gate.segments],
          streaming: true,
        });

        const waitAbort = new AbortController();
        this._waitAbort = waitAbort;
        const forwardAbort = () => waitAbort.abort();
        signal.addEventListener("abort", forwardAbort, { once: true });
        if (signal.aborted) waitAbort.abort();

        try {
          await gate.waitForUpdate(waitAbort.signal);
        } catch (err) {
          if (err?.name !== "AbortError") throw err;
          if (this._jumpRequest) continue;
          if (signal.aborted) return { type: "aborted" };
        } finally {
          signal.removeEventListener("abort", forwardAbort);
          if (this._waitAbort === waitAbort) this._waitAbort = null;
        }
        continue;
      }

      const seg = gate.segments[i];
      this._emit({
        status: "playing",
        articleTitle: gate.title || article.title,
        segments: [...gate.segments],
        segmentIndex: i,
        streaming: !gate.done,
      });
      this.onSegmentChange(seg, i, gate.segments.length);

      const spoke = await this._speakOneSegment(seg, signal, gate.segments[i + 1] || null);
      if (spoke === "aborted") return { type: "aborted" };
      if (spoke === "jump") continue;
      i++;
    }
    return { type: "aborted" };
  }

  async _playSegments(segments, signal) {
    let i = 0;
    while (!signal.aborted) {
      await this._waitIfPaused(signal);
      if (signal.aborted) return { type: "aborted" };

      if (this._jumpRequest) {
        const req = this._jumpRequest;
        this._jumpRequest = null;
        if (req.type === "reload-current") {
          return { type: "reload-current" };
        }
        if (req.type === "article") {
          return { type: "jump-article", delta: req.delta };
        }
        if (req.type === "seg") {
          i = Math.max(0, Math.min(req.index, segments.length - 1));
        }
      }

      if (i >= segments.length) {
        return { type: "finished" };
      }

      const seg = segments[i];
      this._emit({ segmentIndex: i, streaming: false });
      this.onSegmentChange(seg, i, segments.length);

      const spoke = await this._speakOneSegment(seg, signal, segments[i + 1] || null);
      if (spoke === "aborted") return { type: "aborted" };
      if (spoke === "jump") continue;
      i++;
    }
    return { type: "aborted" };
  }

  async _speakOneSegment(seg, signal, nextSeg = null) {
    const settings = this.getSettings();
    const segAbort = new AbortController();
    this._segAbort = segAbort;
    const forwardAbort = () => segAbort.abort();
    signal.addEventListener("abort", forwardAbort, { once: true });
    if (signal.aborted) segAbort.abort();

    const triggerNextPrefetch = () => {
      if (!nextSeg || typeof this.engine.prefetch !== "function" || segAbort.signal.aborted) {
        return;
      }
      try {
        this.engine.prefetch(nextSeg.text, {
          voice: settings.voice,
          rate: settings.rate,
          pitch: settings.pitch,
          volume: settings.volume,
          quality: settings.quality,
        });
      } catch {
        // best effort
      }
    };

    try {
      await this.engine.speak(seg.text, {
        voice: settings.voice,
        rate: settings.rate,
        pitch: settings.pitch,
        volume: settings.volume,
        quality: settings.quality,
        signal: segAbort.signal,
        onPlaybackStart: triggerNextPrefetch,
      });
    } catch (err) {
      if (err?.name !== "AbortError") throw err;
      if (this._jumpRequest) return "jump";
      if (signal.aborted) return "aborted";
    } finally {
      signal.removeEventListener("abort", forwardAbort);
      if (this._segAbort === segAbort) this._segAbort = null;
    }

    if (!this._jumpRequest && seg.pauseAfterMs > 0) {
      try {
        await sleep(seg.pauseAfterMs, signal);
      } catch {
        if (this._jumpRequest) return "jump";
        return "aborted";
      }
    }

    return this._jumpRequest ? "jump" : "next";
  }
}
