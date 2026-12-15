/*
 * ScreenGuard: manages Screen Wake Lock (prevent screen sleep during TTS)
 * and optional OLED Minimum-Brightness Dimmer overlay during TTS playback.
 */

export class ScreenGuard {
  /**
   * @param {{
   *   onWakeLockChange?: (info: { supported: boolean, active: boolean, reason: string }) => void,
   *   onDimChange?: (dimmed: boolean) => void
   * }} [callbacks]
   */
  constructor({ onWakeLockChange = null, onDimChange = null } = {}) {
    this._onWakeLockChange = onWakeLockChange;
    this._onDimChange = onDimChange;

    this._sentinel = null;
    this._wantWakeLock = false;
    this._wantDim = false;
    this._playing = false;
    this._dimmed = false;
    this._dimTimer = null;
    this._lastWakeError = "";

    this._handleVisibilityChange = () => {
      if (document.visibilityState === "visible" && this._playing && this._wantWakeLock) {
        void this._acquireWakeLock();
      }
    };
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", this._handleVisibilityChange);
    }
  }

  wakeLockSupported() {
    return (
      typeof navigator !== "undefined" &&
      "wakeLock" in navigator &&
      typeof navigator.wakeLock?.request === "function" &&
      (typeof window === "undefined" || window.isSecureContext !== false)
    );
  }

  getWakeLockStatus() {
    const supported = this.wakeLockSupported();
    const isSecure = typeof window === "undefined" ? true : Boolean(window.isSecureContext);
    let reason = "";
    if (!supported) {
      reason = !isSecure ? "insecure" : "unsupported";
    } else if (this._lastWakeError) {
      reason = this._lastWakeError;
    }
    return {
      supported,
      active: Boolean(this._sentinel && !this._sentinel.released),
      reason,
    };
  }

  isDimmed() {
    return this._dimmed;
  }

  /**
   * Update active playback state and user options.
   * @param {{ playing: boolean, wakeLock: boolean, dimScreen: boolean }} opts
   */
  sync({ playing, wakeLock, dimScreen }) {
    const wasPlaying = this._playing;
    this._playing = Boolean(playing);
    this._wantWakeLock = Boolean(wakeLock);
    this._wantDim = Boolean(dimScreen);

    if (this._playing && this._wantWakeLock) {
      void this._acquireWakeLock();
    } else {
      void this._releaseWakeLock();
    }

    if (this._playing && this._wantDim) {
      if (!this._dimmed && !this._dimTimer) {
        this._scheduleDim(wasPlaying ? 400 : 2000);
      }
    } else {
      this._clearDimTimer();
      this._setDimmed(false);
    }
  }

  /** Immediately activate dimmer overlay (e.g., from quick toggle button). */
  dimNow() {
    if (!this._playing) return;
    this._clearDimTimer();
    this._setDimmed(true);
  }

  /** Temporarily brighten screen; re-dims automatically after `reDimDelayMs` if still playing with dimScreen ON. */
  wakeScreenTemporarily(reDimDelayMs = 15000) {
    this._clearDimTimer();
    this._setDimmed(false);
    if (this._playing && this._wantDim && reDimDelayMs > 0) {
      this._scheduleDim(reDimDelayMs);
    }
  }

  /** Completely release wake lock and dimmer (on stop / pause / logout). */
  deactivate() {
    this._playing = false;
    this._clearDimTimer();
    this._setDimmed(false);
    void this._releaseWakeLock();
  }

  _scheduleDim(delayMs) {
    this._clearDimTimer();
    this._dimTimer = setTimeout(() => {
      this._dimTimer = null;
      if (this._playing && this._wantDim) {
        this._setDimmed(true);
      }
    }, delayMs);
  }

  _clearDimTimer() {
    if (this._dimTimer) {
      clearTimeout(this._dimTimer);
      this._dimTimer = null;
    }
  }

  _setDimmed(dimmed) {
    const next = Boolean(dimmed);
    if (this._dimmed === next) return;
    this._dimmed = next;
    this._onDimChange?.(next);
  }

  async _acquireWakeLock() {
    if (!this.wakeLockSupported()) {
      this._notifyWakeLock();
      return;
    }
    if (this._sentinel && !this._sentinel.released) {
      this._notifyWakeLock();
      return;
    }
    try {
      const sentinel = await navigator.wakeLock.request("screen");
      this._lastWakeError = "";
      if (!this._playing || !this._wantWakeLock) {
        try {
          await sentinel.release();
        } catch {
          // ignore
        }
        this._notifyWakeLock();
        return;
      }
      this._sentinel = sentinel;
      sentinel.addEventListener(
        "release",
        () => {
          if (this._sentinel === sentinel) {
            this._sentinel = null;
            this._notifyWakeLock();
          }
        },
        { once: true }
      );
      this._notifyWakeLock();
    } catch (err) {
      this._lastWakeError = err?.name || "error";
      this._notifyWakeLock();
    }
  }

  async _releaseWakeLock() {
    const sentinel = this._sentinel;
    this._sentinel = null;
    if (sentinel && !sentinel.released) {
      try {
        await sentinel.release();
      } catch {
        // ignore
      }
    }
    this._notifyWakeLock();
  }

  _notifyWakeLock() {
    this._onWakeLockChange?.(this.getWakeLockStatus());
  }

  dispose() {
    this.deactivate();
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", this._handleVisibilityChange);
    }
  }
}
