import {
  CreateStartUpPageContainer,
  DeviceConnectType,
  ImageRawDataUpdate,
  ListContainerProperty,
  ListItemContainerProperty,
  MenuContainerProperty,
  MenuItemProperty,
  OsEventTypeList,
  RebuildPageContainer,
  TextContainerProperty,
  TextContainerUpgrade,
  waitForEvenAppBridge,
  type DeviceStatus,
  type EvenAppBridge,
} from '@evenrealities/even_hub_sdk';
import { brightnessToRatio, type Brightness, type ImageScale } from './appearance.ts';
import { NATIVE_LINE_HEIGHT, truncateListItem, truncateToWidth } from './display-lines.ts';
import { buildHeaderLayout, HEADER_HEIGHT } from './hud-status.ts';
import { nativeTimers } from './native-timers.ts';
import { BODY_Y, coverPhotoGeometry, inlineBodyY, photoGeometry, TITLE_HEIGHT, TITLE_MAX_WIDTH, VIEW_HEIGHT, VIEW_WIDTH } from './render.ts';
import type { ScreenMode } from './navigation.ts';

export interface GlassesMenuItem {
  itemID: number;
  itemName: string;
}

export interface GlassesFrame {
  mode: ScreenMode;
  headerLeft: string;
  time: string;
  battery: string;
  // List mode fields
  listKey?: string;
  listItems?: string[];
  // Reader mode fields
  articleId?: string;
  title?: string;
  body?: string;
  menuItems?: GlassesMenuItem[];
  visibleLines: number;
  coverOnly?: boolean;
  showImages: boolean;
  imageScale: ImageScale;
  photo: number[];
  headerBrightness: Brightness;
  titleBrightness: Brightness;
  bodyBrightness: Brightness;
}

export interface GlassesActions {
  onListSelect(index: number): void;
  onListLongPress(index: number): void;
  onMenuClick?(itemID: number): void;
  onReaderTap(): void;
  onReaderScroll(delta: -1 | 1): void;
  onBackOrExit(): boolean; // returns true if handled as back, false to exit app
  onPause(): void;
}

export type GlassesStatusKey = 'glassesWaiting' | 'glassesConnecting' | 'glassesConnected' | 'glassesError';

const utf8Encoder = new TextEncoder();

function truncateMenuItemName(name: string, maxBytes = 32): string {
  const clean = (name || 'Menu').trim();
  if (utf8Encoder.encode(clean).length <= maxBytes) return clean;
  let out = '';
  for (const ch of clean) {
    if (utf8Encoder.encode(out + ch).length > maxBytes) break;
    out += ch;
  }
  return out || 'AI';
}

export class GlassesDisplay {
  onBridgeReady?: (bridge: EvenAppBridge) => Promise<void>;
  onBeforeExit?: () => Promise<void>;
  onBatteryChanged?: (level?: number) => void;
  onDiagnostic?: (text: string) => void;

  private bridge?: EvenAppBridge;
  private glassesSN?: string;
  private batteryBusy = false;
  private batteryPoll?: ReturnType<typeof setInterval>;

  private ready = false;
  private starting = false;
  private attempted = false;
  private busy = false;
  private broken = false;
  private foreground = true;

  private latest?: GlassesFrame;
  private tail: Promise<void> = Promise.resolve();
  private layoutSignature = '';
  private headerLeftKey = '';
  private headerRightKey = '';
  private titleKey = '';
  private bodyKey = '';
  private articlePhotoKey = '';
  private photoRef?: number[];
  private lastListIndex = 0;

  constructor(private actions: GlassesActions, private onStatus: (status: GlassesStatusKey) => void) {}

  get hasHost(): boolean {
    return typeof (window as unknown as { flutter_inappwebview?: { callHandler?: unknown } }).flutter_inappwebview?.callHandler === 'function';
  }

  start() {
    this.onStatus('glassesWaiting');
    let attempts = 0;
    const check = () => {
      if (this.hasHost) void this.connect();
    };
    check();
    const poll = nativeTimers.setInterval(() => {
      check();
      if (this.ready || ++attempts >= 50) nativeTimers.clearInterval(poll);
    }, 300);
    window.addEventListener('flutterInAppWebViewPlatformReady', check, { once: true });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && this.bridge) {
        this.forceResync();
      }
    });
  }

  /** Forces a full page rebuild on the glasses to recover from system interrupts (calls/notifications). */
  forceResync() {
    this.foreground = true;
    this.layoutSignature = '';
    this.resetCache();
    if (this.ready && this.latest) {
      this.present(this.latest);
    } else if (!this.ready && !this.starting && (this.bridge || this.hasHost)) {
      this.broken = false;
      void this.connect();
    }
  }

  private async timed<T>(promise: Promise<T>, fatal = true): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        promise,
        new Promise<never>((_, reject) => {
          timer = nativeTimers.setTimeout(() => {
            if (fatal) this.broken = true;
            reject(new Error('Bridge timeout'));
          }, 12000);
        }),
      ]);
    } finally {
      nativeTimers.clearTimeout(timer);
    }
  }

  private reportDiag(msg: string) {
    this.onDiagnostic?.(msg);
  }

  async connect() {
    if (this.starting || this.ready || this.broken) return;
    this.starting = true;
    this.onStatus('glassesConnecting');
    this.reportDiag(`connecting (host=${this.hasHost ? 'Y' : 'N'})`);
    try {
      if (!this.bridge) {
        this.bridge = await this.timed(waitForEvenAppBridge());
        this.reportDiag('bridge ready');
        await this.onBridgeReady?.(this.bridge);
        this.bridge.onEvenHubEvent((event) => {
          const input = event.sysEvent ?? event.textEvent ?? event.listEvent;
          const type = input ? input.eventType ?? OsEventTypeList.CLICK_EVENT : undefined;

          if (
            type === OsEventTypeList.FOREGROUND_EXIT_EVENT ||
            type === OsEventTypeList.ABNORMAL_EXIT_EVENT ||
            type === OsEventTypeList.SYSTEM_EXIT_EVENT
          ) {
            this.foreground = false;
            this.actions.onPause();
            return;
          }
          if (type === OsEventTypeList.FOREGROUND_ENTER_EVENT) {
            this.reportDiag('fg enter -> resync');
            this.forceResync();
            return;
          }

          // Any user interaction from glasses proves the app is active in foreground again
          // (Even OS may resume after a call/notification without firing FOREGROUND_ENTER_EVENT).
          if (!this.foreground) {
            this.foreground = true;
            this.layoutSignature = '';
            this.resetCache();
            this.reportDiag('input recovered fg');
          }

          if (event.menuItemClickEvent && typeof event.menuItemClickEvent.itemID === 'number') {
            this.actions.onMenuClick?.(event.menuItemClickEvent.itemID);
            return;
          }

          if (type === OsEventTypeList.DOUBLE_CLICK_EVENT) {
            const handledBack = this.actions.onBackOrExit();
            if (!handledBack) {
              this.actions.onPause();
              void this.exit();
            }
            return;
          }

          const currentMode = this.latest?.mode ?? 'sites';
          if (currentMode === 'sites' || currentMode === 'articles' || currentMode === 'ai_menu' || currentMode === 'end_of_list') {
            if (typeof event.listEvent?.currentSelectItemIndex === 'number') {
              this.lastListIndex = event.listEvent.currentSelectItemIndex;
            }
            if (type === OsEventTypeList.CLICK_EVENT) {
              const idx = event.listEvent?.currentSelectItemIndex ?? this.lastListIndex;
              this.actions.onListSelect(idx);
            } else if (type === OsEventTypeList.LONG_PRESS_EVENT) {
              const idx = event.listEvent?.currentSelectItemIndex ?? this.lastListIndex;
              this.actions.onListLongPress(idx);
            }
            return;
          }

          // Reader mode
          if (type === OsEventTypeList.CLICK_EVENT) this.actions.onReaderTap();
          if (type === OsEventTypeList.SCROLL_TOP_EVENT) this.actions.onReaderScroll(-1);
          if (type === OsEventTypeList.SCROLL_BOTTOM_EVENT) this.actions.onReaderScroll(1);
        });

        this.bridge.onDeviceStatusChanged((status) => {
          if (!this.glassesSN) {
            void this.refreshBattery();
            return;
          }
          if (status.sn !== this.glassesSN) return;
          this.applyDeviceStatus(status);
        });
        void this.refreshBattery();
        this.batteryPoll = nativeTimers.setInterval(() => void this.refreshBattery(), 60000);
      }

      const frame = this.latest ?? this.defaultFrame();
      const layout = this.buildLayout(frame);
      if (!this.attempted) {
        this.attempted = true;
        const code = await this.timed(this.bridge.createStartUpPageContainer(CreateStartUpPageContainer.fromJson(layout)));
        this.reportDiag(`startup=${code} mode=${frame.mode}`);
        if (code !== 0) throw new Error(`Startup failed (${code})`);
      } else {
        const ok = await this.timed(this.bridge.rebuildPageContainer(RebuildPageContainer.fromJson(layout)));
        this.reportDiag(`reconnect rebuild=${ok} mode=${frame.mode}`);
        if (!ok) throw new Error('Rebuild failed');
      }
      this.ready = true;
      this.layoutSignature = this.signatureOf(frame);
      this.syncCacheFromFrame(frame);
      this.onStatus('glassesConnected');
      if (this.latest && (this.latest !== frame || (this.latest.mode === 'reader' && this.latest.showImages && this.latest.photo.length > 0))) {
        this.present(this.latest);
      }
    } catch (err) {
      this.reportDiag(`connect err: ${err instanceof Error ? err.message : String(err)}`);
      this.onStatus('glassesError');
      this.actions.onPause();
      this.broken = true;
    } finally {
      this.starting = false;
    }
  }

  private resetCache() {
    this.headerLeftKey = '';
    this.headerRightKey = '';
    this.titleKey = '';
    this.bodyKey = '';
    this.articlePhotoKey = '';
    this.photoRef = undefined;
  }

  private syncCacheFromFrame(frame: GlassesFrame) {
    const header = buildHeaderLayout(frame.headerLeft, frame.time, frame.battery);
    this.headerLeftKey = `${header.left.content}:${frame.headerBrightness}`;
    this.headerRightKey = `${header.right.content}:${frame.headerBrightness}`;
    if (frame.mode === 'reader') {
      const title = truncateToWidth(frame.title || 'DKST Even Web Gateway', TITLE_MAX_WIDTH);
      this.titleKey = `${title}:${frame.titleBrightness}`;
      this.bodyKey = `${frame.body || ' '}:${frame.bodyBrightness}`;
    } else {
      this.titleKey = '';
      this.bodyKey = '';
    }
    this.articlePhotoKey = '';
    this.photoRef = undefined;
  }

  private defaultFrame(): GlassesFrame {
    return {
      mode: 'sites',
      headerLeft: 'DKST-Even-Web-Gateway',
      time: '--:--',
      battery: '--%',
      listKey: 'init',
      listItems: ['Loading...'],
      visibleLines: 4,
      showImages: true,
      imageScale: 100,
      photo: [],
      headerBrightness: 4,
      titleBrightness: 4,
      bodyBrightness: 4,
    };
  }

  present(frame: GlassesFrame, forceForeground = false) {
    this.latest = frame;
    if (forceForeground && !this.foreground) {
      this.foreground = true;
      this.layoutSignature = '';
      this.resetCache();
    }
    if (!this.foreground) return;
    if (!this.ready) {
      if ((this.bridge || this.hasHost) && !this.starting) {
        this.broken = false;
        void this.connect();
      }
      return;
    }
    if (this.busy) return;
    this.busy = true;
    this.tail = this.send(frame)
      .catch((err) => {
        this.reportDiag(`send err: ${err instanceof Error ? err.message : String(err)}`);
        this.ready = false;
        this.actions.onPause();
        this.onStatus('glassesError');
      })
      .finally(() => {
        this.busy = false;
        if (this.ready && this.latest && this.latest !== frame) {
          this.present(this.latest);
        }
      });
  }

  private signatureOf(frame: GlassesFrame): string {
    if (frame.mode === 'reader') {
      const menuSig = (frame.menuItems || []).map((m) => `${m.itemID}:${m.itemName}`).join(',');
      return `reader:${frame.coverOnly ? 'cover' : frame.visibleLines}:${frame.showImages}:${frame.imageScale}:${menuSig}`;
    }
    return `list:${frame.mode}:${frame.listKey ?? ''}`;
  }

  private buildLayout(frame: GlassesFrame) {
    const header = buildHeaderLayout(frame.headerLeft, frame.time, frame.battery);

    if (frame.mode === 'sites' || frame.mode === 'articles' || frame.mode === 'ai_menu' || frame.mode === 'end_of_list') {
      const items = (frame.listItems?.length ? frame.listItems : [' '])
        .slice(0, 20)
        .map((label) => truncateListItem(label));
      return {
        containerTotalNum: 3,
        textObject: [
          new TextContainerProperty({
            containerID: 10,
            containerName: 'gw-head-left',
            xPosition: header.left.x,
            yPosition: 0,
            width: header.left.width,
            height: HEADER_HEIGHT,
            paddingLength: 0,
            borderWidth: 0,
            content: header.left.content,
            textColor: frame.headerBrightness,
            isEventCapture: 0,
            zOrderIndex: 2,
          }).toJson(),
          new TextContainerProperty({
            containerID: 11,
            containerName: 'gw-head-right',
            xPosition: header.right.x,
            yPosition: 0,
            width: header.right.width,
            height: HEADER_HEIGHT,
            paddingLength: 0,
            borderWidth: 0,
            content: header.right.content,
            textColor: frame.headerBrightness,
            isEventCapture: 0,
            zOrderIndex: 3,
          }).toJson(),
        ],
        listObject: [
          new ListContainerProperty({
            containerID: 1,
            containerName: 'gw-list',
            xPosition: 0,
            yPosition: HEADER_HEIGHT + 2,
            width: VIEW_WIDTH,
            height: VIEW_HEIGHT - (HEADER_HEIGHT + 2),
            borderWidth: 0,
            paddingLength: 0,
            isEventCapture: 1,
            zOrderIndex: 1,
            itemContainer: new ListItemContainerProperty({
              itemCount: items.length,
              itemWidth: 0,
              isItemSelectBorderEn: 1,
              itemName: items,
            }),
          }).toJson(),
        ],
      };
    }

    // Reader mode
    const coverMode = Boolean(frame.coverOnly && frame.showImages);
    const photo = coverMode ? coverPhotoGeometry(frame.imageScale) : photoGeometry(frame.visibleLines, frame.imageScale);
    const title = truncateToWidth(frame.title || 'DKST Even Web Gateway', TITLE_MAX_WIDTH);
    // Match DINKIssTyle even-realities plugin: Gray4 (4..15) border on title box.
    const borderColor = Math.max(4, Math.round(15 * brightnessToRatio(frame.titleBrightness)));
    const textObjects = [
      new TextContainerProperty({
        containerID: 10,
        containerName: 'gw-head-left',
        xPosition: header.left.x,
        yPosition: 0,
        width: header.left.width,
        height: HEADER_HEIGHT,
        paddingLength: 0,
        borderWidth: 0,
        content: header.left.content,
        textColor: frame.headerBrightness,
        isEventCapture: 0,
        zOrderIndex: 4,
      }).toJson(),
      new TextContainerProperty({
        containerID: 11,
        containerName: 'gw-head-right',
        xPosition: header.right.x,
        yPosition: 0,
        width: header.right.width,
        height: HEADER_HEIGHT,
        paddingLength: 0,
        borderWidth: 0,
        content: header.right.content,
        textColor: frame.headerBrightness,
        isEventCapture: 0,
        zOrderIndex: 5,
      }).toJson(),
      new TextContainerProperty({
        containerID: 1,
        containerName: 'gw-title',
        xPosition: 0,
        yPosition: HEADER_HEIGHT,
        width: VIEW_WIDTH,
        height: TITLE_HEIGHT,
        paddingLength: 2,
        borderWidth: 1,
        borderColor,
        borderRadius: 4,
        content: title || ' ',
        textColor: frame.titleBrightness,
        isEventCapture: 1,
        zOrderIndex: 1,
      }).toJson(),
    ];
    if (!coverMode) {
      const bodyY = inlineBodyY(frame.showImages, frame.imageScale);
      textObjects.push(
        new TextContainerProperty({
          containerID: 2,
          containerName: 'gw-body',
          xPosition: 0,
          yPosition: bodyY,
          width: VIEW_WIDTH,
          height: Math.min(VIEW_HEIGHT - bodyY, frame.visibleLines * NATIVE_LINE_HEIGHT),
          paddingLength: 0,
          borderWidth: 0,
          content: frame.body || ' ',
          textColor: frame.bodyBrightness,
          isEventCapture: 0,
          zOrderIndex: 2,
        }).toJson(),
      );
    }
    const menuObject =
      frame.menuItems && frame.menuItems.length > 0
        ? new MenuContainerProperty({
            menuItems: frame.menuItems.slice(0, 10).map(
              (m) =>
                new MenuItemProperty({
                  itemID: m.itemID,
                  itemName: truncateMenuItemName(m.itemName),
                }),
            ),
          }).toJson()
        : undefined;
    return {
      containerTotalNum: textObjects.length + (frame.showImages ? 1 : 0),
      textObject: textObjects,
      imageObject: frame.showImages
        ? [
            {
              containerID: 3,
              containerName: 'gw-photo',
              xPosition: photo.x,
              yPosition: photo.y,
              width: photo.width,
              height: photo.height,
              zOrderIndex: 3,
            },
          ]
        : [],
      ...(menuObject ? { menuObject } : {}),
    };
  }

  private async upgradeText(bridge: EvenAppBridge, containerID: number, containerName: string, content: string, textColor: Brightness): Promise<boolean> {
    return this.timed(
      bridge.textContainerUpgrade(
        new TextContainerUpgrade({
          containerID,
          containerName,
          content,
          textColor,
        }),
      ),
    );
  }

  private async send(frame: GlassesFrame, allowSelfHeal = true): Promise<void> {
    if (!this.foreground) return;
    const bridge = this.bridge!;
    const sig = this.signatureOf(frame);
    if (this.layoutSignature !== sig) {
      const ok = await this.timed(bridge.rebuildPageContainer(RebuildPageContainer.fromJson(this.buildLayout(frame))));
      this.reportDiag(`rebuild=${ok} mode=${frame.mode} items=${frame.listItems?.length ?? 0}`);
      if (!ok) throw new Error('Layout rebuild failed');
      this.layoutSignature = sig;
      if (frame.mode === 'sites' || frame.mode === 'articles' || frame.mode === 'ai_menu' || frame.mode === 'end_of_list') {
        this.lastListIndex = 0;
      }
      this.syncCacheFromFrame(frame);
    }

    const recoverOrThrow = async (label: string) => {
      if (allowSelfHeal && this.foreground) {
        this.reportDiag(`${label} failed -> rebuild`);
        this.layoutSignature = '';
        this.resetCache();
        await this.send(frame, false);
        return;
      }
      throw new Error(`${label} failed`);
    };

    if (!this.foreground) return;
    const header = buildHeaderLayout(frame.headerLeft, frame.time, frame.battery);
    const leftKey = `${header.left.content}:${frame.headerBrightness}`;
    if (this.headerLeftKey !== leftKey) {
      const ok = await this.upgradeText(bridge, 10, 'gw-head-left', header.left.content, frame.headerBrightness);
      if (!ok) {
        await recoverOrThrow('head-left');
        return;
      }
      this.headerLeftKey = leftKey;
    }

    if (!this.foreground) return;
    const rightKey = `${header.right.content}:${frame.headerBrightness}`;
    if (this.headerRightKey !== rightKey) {
      const ok = await this.upgradeText(bridge, 11, 'gw-head-right', header.right.content, frame.headerBrightness);
      if (!ok) {
        await recoverOrThrow('head-right');
        return;
      }
      this.headerRightKey = rightKey;
    }

    if (frame.mode !== 'reader') {
      this.articlePhotoKey = '';
      this.photoRef = undefined;
      return;
    }

    if (!this.foreground) return;
    const title = truncateToWidth(frame.title || ' ', TITLE_MAX_WIDTH);
    const nextTitleKey = `${title}:${frame.titleBrightness}`;
    if (this.titleKey !== nextTitleKey) {
      const ok = await this.upgradeText(bridge, 1, 'gw-title', title || ' ', frame.titleBrightness);
      if (!ok) {
        await recoverOrThrow('title');
        return;
      }
      this.titleKey = nextTitleKey;
    }

    if (!this.foreground) return;
    if (!frame.coverOnly) {
      const body = frame.body || ' ';
      const nextBodyKey = `${body}:${frame.bodyBrightness}`;
      if (this.bodyKey !== nextBodyKey) {
        const ok = await this.upgradeText(bridge, 2, 'gw-body', body, frame.bodyBrightness);
        if (!ok) {
          await recoverOrThrow('body');
          return;
        }
        this.bodyKey = nextBodyKey;
      }
    }

    if (!frame.showImages) {
      this.articlePhotoKey = '';
      this.photoRef = undefined;
      return;
    }

    if (
      this.foreground &&
      this.latest?.mode === 'reader' &&
      this.latest.showImages &&
      this.latest.articleId === frame.articleId &&
      frame.photo.length > 0 &&
      (this.articlePhotoKey !== (frame.articleId ?? '') || this.photoRef !== frame.photo)
    ) {
      const res = await this.timed(
        bridge.updateImageRawData(new ImageRawDataUpdate({ containerID: 3, containerName: 'gw-photo', imageData: frame.photo })),
      );
      if (res !== 'success') throw new Error('Photo transfer failed');
      this.articlePhotoKey = frame.articleId ?? '';
      this.photoRef = frame.photo;
    }
  }

  private applyDeviceStatus(status: DeviceStatus) {
    if (status.connectType === DeviceConnectType.None) {
      this.onBatteryChanged?.(undefined);
      return;
    }
    if (status.connectType === DeviceConnectType.Disconnected || status.connectType === DeviceConnectType.ConnectionFailed) {
      this.onBatteryChanged?.(undefined);
      this.ready = false;
      this.actions.onPause();
      this.onStatus('glassesError');
    } else {
      if (typeof status.batteryLevel === 'number' && Number.isFinite(status.batteryLevel)) {
        this.onBatteryChanged?.(Math.max(0, Math.min(100, Math.round(status.batteryLevel))));
      }
      if (status.connectType === DeviceConnectType.Connected && !this.ready && !this.starting) {
        void this.connect();
      }
    }
  }

  private async refreshBattery() {
    if (!this.bridge || this.batteryBusy) return;
    this.batteryBusy = true;
    try {
      const info = await this.timed(this.bridge.getDeviceInfo(), false);
      if (!info || !info.sn || !['g1', 'g2'].includes(info.model)) return;
      if (this.glassesSN !== info.sn) this.onBatteryChanged?.(undefined);
      this.glassesSN = info.sn;
      this.applyDeviceStatus(info.status);
    } catch {
      /* ignore battery polling errors */
    } finally {
      this.batteryBusy = false;
    }
  }

  private async exit() {
    try {
      this.ready = false;
      nativeTimers.clearInterval(this.batteryPoll);
      await this.onBeforeExit?.();
      await this.tail;
      await this.timed(this.bridge!.shutDownPageContainer(1));
    } catch {
      this.onStatus('glassesError');
    }
  }
}
