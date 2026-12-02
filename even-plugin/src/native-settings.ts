import type { EvenAppBridge } from '@evenrealities/even_hub_sdk';
import { DEFAULT_SETTINGS, sanitizeSettings, type Settings } from './settings.ts';

const STORAGE_KEY = 'dkst_even_web_gateway_settings_v1';

export class SettingsStore {
  private bridge?: EvenAppBridge;
  private queue: Promise<void> = Promise.resolve();

  attachBridge(bridge: EvenAppBridge) {
    this.bridge = bridge;
  }

  async load(): Promise<{ settings: Settings; error?: string }> {
    try {
      let raw = '';
      if (this.bridge) {
        raw = (await this.bridge.getLocalStorage(STORAGE_KEY)) || '';
      }
      if (!raw && typeof localStorage !== 'undefined') {
        raw = localStorage.getItem(STORAGE_KEY) || '';
        if (raw && this.bridge) {
          await this.bridge.setLocalStorage(STORAGE_KEY, raw);
        }
      }
      if (!raw) return { settings: { ...DEFAULT_SETTINGS } };
      const parsed = JSON.parse(raw) as Partial<Settings>;
      return { settings: sanitizeSettings(parsed) };
    } catch (err) {
      return {
        settings: { ...DEFAULT_SETTINGS },
        error: err instanceof Error ? err.message : 'Failed to load settings',
      };
    }
  }

  save(settings: Settings): Promise<void> {
    const normalized = sanitizeSettings(settings);
    const payload = JSON.stringify(normalized);
    this.queue = this.queue.then(async () => {
      if (typeof localStorage !== 'undefined') {
        try {
          localStorage.setItem(STORAGE_KEY, payload);
        } catch {
          /* ignore storage quota in preview */
        }
      }
      if (this.bridge) {
        await this.bridge.setLocalStorage(STORAGE_KEY, payload);
        const verified = await this.bridge.getLocalStorage(STORAGE_KEY);
        if (verified !== payload) {
          throw new Error('Settings verification mismatch');
        }
      }
    });
    return this.queue;
  }

  async flush(): Promise<void> {
    await this.queue;
  }
}
