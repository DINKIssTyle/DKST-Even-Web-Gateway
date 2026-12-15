/*
 * Browser/OS Web Speech API (`window.speechSynthesis`) TTS engine.
 * Replaces `chrome.tts` from DAMOANG-Sori with standard browser speechSynthesis
 * for cross-platform PWA support (iOS Safari, Android Chrome, macOS, Windows).
 */
import { hasKorean, normalizeOrdinals, stripHangulJamo } from "./normalize.js";

function getSynth() {
  if (typeof window === "undefined") return null;
  return window.speechSynthesis || null;
}

function getUtteranceCtor() {
  if (typeof window === "undefined") return null;
  return window.SpeechSynthesisUtterance || null;
}

function clamp(val, min, max, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

export class WebSpeechTTSEngine {
  constructor() {
    this.id = "webspeech";
    this._activeReject = null;
    this._currentUtterance = null;
    this._paused = false;
    this._unlocked = false;
  }

  supported() {
    return Boolean(getSynth() && getUtteranceCtor());
  }

  /**
   * Call inside a user gesture (click/tap) to unlock speechSynthesis on iOS Safari.
   */
  unlock() {
    const synth = getSynth();
    const Utterance = getUtteranceCtor();
    if (!synth || !Utterance || this._unlocked) return;
    this._unlocked = true;
    try {
      if (synth.paused) synth.resume();
      const silent = new Utterance("");
      silent.volume = 0;
      synth.speak(silent);
    } catch {
      // ignore
    }
  }

  /**
   * List available browser/OS voices, sorted with preferred language first.
   * @param {string} [preferLang]
   * @returns {Promise<Array<{id: string, name: string, lang: string, localService: boolean, default: boolean}>>}
   */
  async listVoices(preferLang = "") {
    const synth = getSynth();
    if (!synth) return [];

    let raw = synth.getVoices();
    if (!raw || raw.length === 0) {
      raw = await new Promise((resolve) => {
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          synth.removeEventListener?.("voiceschanged", onChanged);
          resolve(synth.getVoices() || []);
        };
        const onChanged = () => {
          const v = synth.getVoices();
          if (v && v.length > 0) finish();
        };
        const timer = setTimeout(finish, 800);
        synth.addEventListener?.("voiceschanged", onChanged);
      });
    }

    const pref = (preferLang || navigator.language || "ko").toLowerCase().split("-")[0];
    const seen = new Set();
    const mapped = [];
    for (const v of raw) {
      const id = v.voiceURI || v.name;
      if (!id || seen.has(id)) continue;
      seen.add(id);
      mapped.push({
        id,
        name: v.name || id,
        lang: v.lang || "",
        localService: Boolean(v.localService),
        default: Boolean(v.default),
      });
    }

    mapped.sort((a, b) => {
      const aMatch = a.lang.toLowerCase().startsWith(pref) ? 0 : 1;
      const bMatch = b.lang.toLowerCase().startsWith(pref) ? 0 : 1;
      if (aMatch !== bMatch) return aMatch - bMatch;
      const aKo = a.lang.toLowerCase().startsWith("ko") ? 0 : 1;
      const bKo = b.lang.toLowerCase().startsWith("ko") ? 0 : 1;
      if (aKo !== bKo) return aKo - bKo;
      if (a.default !== b.default) return a.default ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    return mapped;
  }

  _resolveVoice(voiceId, text, fallbackLang) {
    const synth = getSynth();
    if (!synth) return null;
    const voices = synth.getVoices() || [];
    if (!voices.length) return null;

    if (voiceId) {
      const exact = voices.find((v) => v.voiceURI === voiceId || v.name === voiceId);
      if (exact) return exact;
    }

    // Auto-select by text language when no explicit voice is chosen
    const targetPrefix = hasKorean(text)
      ? "ko"
      : (fallbackLang || navigator.language || "en").toLowerCase().split("-")[0];

    const langMatches = voices.filter((v) =>
      String(v.lang || "").toLowerCase().startsWith(targetPrefix)
    );
    if (langMatches.length > 0) {
      return langMatches.find((v) => v.default) || langMatches[0];
    }
    return voices.find((v) => v.default) || voices[0];
  }

  /**
   * Speak a single text segment. Resolves when playback ends, or rejects with AbortError on cancel.
   * @param {string} text
   * @param {{ voice?: string, lang?: string, rate?: number, pitch?: number, volume?: number, signal?: AbortSignal }} [opts]
   */
  async speak(text, { voice = "", lang = "", rate = 1.0, pitch = 1.0, volume = 1.0, signal } = {}) {
    const synth = getSynth();
    const Utterance = getUtteranceCtor();
    if (!synth || !Utterance) {
      throw new Error("Web Speech API is not supported in this browser.");
    }

    const clean = stripHangulJamo(normalizeOrdinals(text))
      .replace(/\s+([.,?!])/g, "$1")
      .replace(/\s+/g, " ")
      .trim();
    if (!clean) return;
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");

    const chosenVoice = this._resolveVoice(voice, clean, lang);

    return new Promise((resolve, reject) => {
      let settled = false;
      const done = (err) => {
        if (settled) return;
        settled = true;
        this._activeReject = null;
        this._currentUtterance = null;
        signal?.removeEventListener("abort", onAbort);
        if (err) reject(err);
        else resolve();
      };

      const onAbort = () => {
        try {
          synth.cancel();
        } catch {
          // ignore
        }
        done(new DOMException("Aborted", "AbortError"));
      };

      signal?.addEventListener("abort", onAbort, { once: true });
      this._activeReject = () => done(new DOMException("Aborted", "AbortError"));

      const utter = new Utterance(clean);
      if (chosenVoice) {
        utter.voice = chosenVoice;
        utter.lang = chosenVoice.lang || (hasKorean(clean) ? "ko-KR" : lang || "en-US");
      } else {
        utter.lang = hasKorean(clean) ? "ko-KR" : lang || navigator.language || "en-US";
      }
      utter.rate = clamp(rate, 0.5, 2.0, 1.0);
      utter.pitch = clamp(pitch, 0.5, 2.0, 1.0);
      utter.volume = clamp(volume, 0.0, 1.0, 1.0);

      utter.onend = () => done();
      utter.onerror = (ev) => {
        const errCode = ev?.error || "";
        if (errCode === "canceled" || errCode === "interrupted") {
          done(new DOMException("Cancelled", "AbortError"));
        } else {
          done(new Error(errCode ? `TTS error: ${errCode}` : "TTS playback error"));
        }
      };

      // Hold a reference on `this` to prevent GC from dropping onend in Safari/Chrome
      this._currentUtterance = utter;

      try {
        if (synth.paused) synth.resume();
        synth.speak(utter);
      } catch (e) {
        done(e);
      }
    });
  }

  pause() {
    this._paused = true;
    try {
      getSynth()?.pause();
    } catch {
      // ignore
    }
  }

  resume() {
    this._paused = false;
    try {
      getSynth()?.resume();
    } catch {
      // ignore
    }
  }

  cancel() {
    this._paused = false;
    try {
      getSynth()?.cancel();
    } catch {
      // ignore
    }
    this._activeReject?.();
    this._activeReject = null;
    this._currentUtterance = null;
  }

  dispose() {
    this.cancel();
  }
}
