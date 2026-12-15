/*
 * Gateway macOS Native TTS engine.
 * Lists voices from GET /api/tts/voices and synthesizes WAV audio via POST /api/tts/speak,
 * playing through a reused HTMLAudioElement so iOS/mobile autoplay stays unlocked across segments.
 */
import { hasKorean, normalizeOrdinals, stripHangulJamo } from "./normalize.js";

// Tiny valid silent WAV (44 bytes + 2 bytes of silence) used to unlock HTMLAudioElement on user gesture.
const SILENT_WAV_DATA_URI =
  "data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA";

export class GatewayTTSEngine {
  /**
   * @param {{ getAuthHeaders: () => Record<string, string> }} deps
   */
  constructor({ getAuthHeaders }) {
    this.id = "gateway";
    this._getAuthHeaders = getAuthHeaders;
    this._supported = false;
    this._voices = [];
    this._audios = [];
    this._activeSlot = 0;
    this._objectUrls = [null, null];
    this._activeReject = null;
    this._unlocked = false;
    this._prefetched = null; // { key: string, slot: number, controller: AbortController, promise: Promise<string> }
  }

  supported() {
    return this._supported && typeof Audio !== "undefined";
  }

  _ensureAudios() {
    if (this._audios.length === 0 && typeof Audio !== "undefined") {
      for (let i = 0; i < 2; i++) {
        const a = new Audio();
        a.preload = "auto";
        a.playsInline = true;
        this._audios.push(a);
      }
    }
    return this._audios;
  }

  _activeAudio() {
    const list = this._ensureAudios();
    return list[this._activeSlot] || null;
  }

  /**
   * Call inside a user gesture (click/tap) to unlock both double-buffered HTMLAudioElements on iOS Safari.
   */
  unlock() {
    const list = this._ensureAudios();
    if (!list.length || this._unlocked) return;
    this._unlocked = true;
    for (const audio of list) {
      try {
        audio.src = SILENT_WAV_DATA_URI;
        audio.volume = 0;
        const p = audio.play();
        if (p && typeof p.then === "function") {
          p.then(() => {
            audio.pause();
            audio.currentTime = 0;
          }).catch(() => {});
        }
      } catch {
        // ignore
      }
    }
  }

  /**
   * Fetch available macOS AVSpeechSynthesizer voices from the gateway server.
   */
  async listVoices() {
    try {
      const res = await fetch("/api/tts/voices", {
        method: "GET",
        headers: this._getAuthHeaders(),
        cache: "no-store",
      });
      if (!res.ok) {
        this._supported = false;
        this._voices = [];
        return [];
      }
      const data = await res.json();
      this._supported = Boolean(data && data.supported);
      this._voices = Array.isArray(data?.voices) ? data.voices : [];
      return this._voices;
    } catch {
      this._supported = false;
      this._voices = [];
      return [];
    }
  }

  _revokeSlotUrl(slot) {
    const u = this._objectUrls[slot];
    if (u) {
      try {
        URL.revokeObjectURL(u);
      } catch {
        // ignore
      }
      this._objectUrls[slot] = null;
    }
  }

  _revokeAllUrls() {
    this._revokeSlotUrl(0);
    this._revokeSlotUrl(1);
  }

  _normalizeSpeakText(text) {
    return stripHangulJamo(normalizeOrdinals(text))
      .replace(/\s+([.,?!])/g, "$1")
      .replace(/\s+/g, " ")
      .trim();
  }

  _buildRequestPayload(clean, { voice = "", lang = "", rate = 1.0, pitch = 1.0, volume = 1.0, quality = "high" } = {}) {
    const effectiveLang = lang || (hasKorean(clean) ? "ko-KR" : navigator.language || "en-US");
    return {
      text: clean,
      voice: voice || "",
      lang: effectiveLang,
      rate: Number(rate) || 1.0,
      pitch: Number(pitch) || 1.0,
      volume: Number(volume) || 1.0,
      quality: quality || "high",
    };
  }

  _clearPrefetch() {
    if (this._prefetched) {
      try {
        this._prefetched.controller.abort();
      } catch {
        // ignore
      }
      this._prefetched = null;
    }
  }

  async _fetchAudioBlob(payload, signal) {
    const headers = Object.assign(
      { "Content-Type": "application/json" },
      this._getAuthHeaders()
    );
    const res = await fetch("/api/tts/speak", {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
      signal,
    });
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    if (!res.ok) {
      let msg = `Gateway TTS error (${res.status})`;
      try {
        const errJson = await res.json();
        if (errJson?.error) msg = errJson.error;
      } catch {
        // ignore
      }
      throw new Error(msg);
    }
    const blob = await res.blob();
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    return blob;
  }

  /**
   * Prefetch synthesized audio for the upcoming segment and pre-load it into the standby
   * audio slot so playback starts immediately without decoder re-initialization delay.
   */
  prefetch(text, opts = {}) {
    if (!this.supported()) return;
    const clean = this._normalizeSpeakText(text);
    if (!clean) return;
    const payload = this._buildRequestPayload(clean, opts);
    const key = JSON.stringify(payload);
    if (this._prefetched && this._prefetched.key === key) return;

    this._clearPrefetch();
    const list = this._ensureAudios();
    const standbySlot = this._activeSlot === 0 ? 1 : 0;
    const standbyAudio = list[standbySlot];

    const controller = new AbortController();
    const promise = this._fetchAudioBlob(payload, controller.signal).then((blob) => {
      if (controller.signal.aborted) throw new DOMException("Aborted", "AbortError");
      this._revokeSlotUrl(standbySlot);
      const url = URL.createObjectURL(blob);
      this._objectUrls[standbySlot] = url;
      if (standbyAudio) {
        standbyAudio.src = url;
        standbyAudio.load();
      }
      return url;
    });
    // Prevent unhandled rejection if prefetch is later discarded or fails before speak() consumes it
    void promise.catch(() => {});
    this._prefetched = { key, slot: standbySlot, controller, promise };
  }

  async speak(text, { voice = "", lang = "", rate = 1.0, pitch = 1.0, volume = 1.0, quality = "high", signal, onPlaybackStart } = {}) {
    if (!this.supported()) {
      throw new Error("Gateway native TTS is not available.");
    }
    const clean = this._normalizeSpeakText(text);
    if (!clean) return;
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");

    const payload = this._buildRequestPayload(clean, { voice, lang, rate, pitch, volume, quality });
    const key = JSON.stringify(payload);
    const list = this._ensureAudios();

    let targetSlot = this._activeSlot;
    let url = null;
    let preloaded = false;

    if (this._prefetched && this._prefetched.key === key) {
      const hit = this._prefetched;
      this._prefetched = null;
      const onAbort = () => hit.controller.abort();
      signal?.addEventListener("abort", onAbort, { once: true });
      try {
        url = await hit.promise;
        targetSlot = hit.slot;
        preloaded = true;
      } finally {
        signal?.removeEventListener("abort", onAbort);
      }
    } else {
      const blob = await this._fetchAudioBlob(payload, signal);
      this._revokeSlotUrl(targetSlot);
      url = URL.createObjectURL(blob);
      this._objectUrls[targetSlot] = url;
    }
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");

    this._activeSlot = targetSlot;
    const audio = list[targetSlot];

    return new Promise((resolve, reject) => {
      let settled = false;
      const cleanup = () => {
        audio.onended = null;
        audio.onerror = null;
        signal?.removeEventListener("abort", onAbort);
        this._activeReject = null;
      };
      const done = (err) => {
        if (settled) return;
        settled = true;
        cleanup();
        if (err) {
          try {
            audio.pause();
          } catch {
            // ignore
          }
          reject(err);
        } else {
          resolve();
        }
      };

      const onAbort = () => {
        done(new DOMException("Aborted", "AbortError"));
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      this._activeReject = () => done(new DOMException("Aborted", "AbortError"));

      audio.onended = () => done();
      audio.onerror = () => done(new Error("Audio playback failed"));
      audio.volume = Math.max(0, Math.min(1, Number(volume) ?? 1));
      if (!preloaded || audio.src !== url) {
        audio.src = url;
      }

      const playPromise = audio.play();
      if (typeof onPlaybackStart === "function") {
        try {
          onPlaybackStart();
        } catch {
          // ignore
        }
      }
      if (playPromise && typeof playPromise.catch === "function") {
        playPromise.catch((err) => {
          if (signal?.aborted) {
            done(new DOMException("Aborted", "AbortError"));
          } else {
            done(err);
          }
        });
      }
    });
  }

  pause() {
    try {
      this._activeAudio()?.pause();
    } catch {
      // ignore
    }
  }

  resume() {
    try {
      const p = this._activeAudio()?.play();
      if (p && typeof p.catch === "function") p.catch(() => {});
    } catch {
      // ignore
    }
  }

  cancel() {
    this._clearPrefetch();
    for (const audio of this._audios) {
      try {
        audio.pause();
        audio.currentTime = 0;
      } catch {
        // ignore
      }
    }
    this._activeReject?.();
    this._activeReject = null;
    this._revokeAllUrls();
  }

  dispose() {
    this.cancel();
    this._audios = [];
  }
}
