import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';

// 1x1 PNG (valid image for createImageBitmap)
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=',
  'base64',
);

const MOCK_SITES = [
  {
    id: 1,
    name: 'GeekNews',
    url: 'https://news.hada.io',
    kind: 'rss',
    articleCount: 2,
    unreadCount: 2,
    lastFetchedAt: '2026-12-02T12:00:00Z',
    lastError: '',
  },
  {
    id: 2,
    name: 'Clien',
    url: 'https://www.clien.net',
    kind: 'html',
    articleCount: 1,
    unreadCount: 1,
    lastFetchedAt: '2026-12-02T12:00:00Z',
    lastError: '',
  },
];

const MOCK_ARTICLES = [
  {
    id: 10,
    siteId: 1,
    title: 'Even Realities G2 Web Gateway Release',
    url: 'https://news.hada.io/topic?id=10',
    author: 'dinki',
    publishedAt: '2026-12-02 12:00',
    summary: 'Smart glasses web gateway summary.',
    hasImage: true,
    hasContent: true,
    isRead: false,
  },
  {
    id: 11,
    siteId: 1,
    title: 'Second Tech Headline',
    url: 'https://news.hada.io/topic?id=11',
    author: 'editor',
    publishedAt: '2026-12-02 11:30',
    summary: 'Second article summary.',
    hasImage: false,
    hasContent: true,
    isRead: true,
  },
];

const MOCK_ARTICLE_DETAIL = {
  id: 10,
  siteId: 1,
  siteName: 'GeekNews',
  title: 'Even Realities G2 Web Gateway Release',
  url: 'https://news.hada.io/topic?id=10',
  author: 'dinki',
  publishedAt: '2026-12-02 12:00',
  summary: 'Smart glasses web gateway summary.',
  contentText:
    'Even Realities smart glasses now connect directly to the desktop Web Gateway over LAN or HTTPS tunnel. ' +
    'This article has enough text to span multiple pages on the 576px glasses HUD so manual scrolling and auto-scroll can be verified end to end. ' +
    'Paragraph two continues with Korean text: 데스크탑 웹 게이트웨이에서 수집한 기사를 안경 화면에서 편안하게 읽을 수 있습니다. ' +
    'Paragraph three ensures there are plenty of wrapped lines for page scrolling, single-line scrolling, and auto-scroll advancement across frames.',
  imageUrl: 'https://example.com/photo.png',
  isRead: false,
};

const SCREENSHOT_DIR = process.env.SCREENSHOT_DIR || '';

async function maybeScreenshot(page: Page, filename: string) {
  if (!SCREENSHOT_DIR) return;
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, filename), fullPage: true });
}

interface HostOptions {
  initialStorage?: Record<string, string>;
  imageDelayMs?: number;
}

async function setupMockHost(page: Page, opts: HostOptions = {}) {
  const persistedStorage: Record<string, string> = { ...(opts.initialStorage ?? {}) };

  await page.exposeFunction('__mockStorageGet', (key: string) => persistedStorage[key] ?? '');
  await page.exposeFunction('__mockStorageSet', (key: string, value: string) => {
    persistedStorage[key] = value;
    return true;
  });

  await page.addInitScript(() => {
    const w = window as unknown as Record<string, unknown>;
    w.nativeCalls = [];
    w.flutter_inappwebview = {
      callHandler: async (_handler: string, raw: string) => {
        const call = typeof raw === 'string' ? JSON.parse(raw) : raw;
        (w.nativeCalls as unknown[]).push(call);
        if (call.method === 'getLocalStorage') {
          return (w.__mockStorageGet as (k: string) => Promise<string>)(call.data.key);
        }
        if (call.method === 'setLocalStorage') {
          return (w.__mockStorageSet as (k: string, v: string) => Promise<boolean>)(call.data.key, call.data.value);
        }
        if (call.method === 'getGlassesInfo') {
          return {
            model: 'g2',
            sn: 'gw-test-glasses',
            status: { sn: 'gw-test-glasses', connectType: 'connected', batteryLevel: 88 },
          };
        }
        if (call.method === 'createStartUpPageContainer') return 0;
        if (call.method === 'rebuildPageContainer') return true;
        if (call.method === 'textContainerUpgrade') return true;
        if (call.method === 'updateImageRawData') return 'success';
        if (call.method === 'shutDownPageContainer') return true;
        return true;
      },
    };
  });

  const corsHeaders = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, Accept',
  };

  await page.route('**/api/**', async (route) => {
    if (route.request().method() === 'OPTIONS') {
      await route.fulfill({ status: 204, headers: corsHeaders });
      return;
    }
    const reqUrl = new URL(route.request().url());
    const pathname = reqUrl.pathname;

    if (pathname === '/api/health') {
      await route.fulfill({
        status: 200,
        headers: corsHeaders,
        contentType: 'application/json',
        body: JSON.stringify({ ok: true, name: 'DKST-Even-Web-Gateway', version: '0.1.1', siteCount: MOCK_SITES.length }),
      });
      return;
    }
    if (pathname === '/api/ai/status') {
      await route.fulfill({
        status: 200,
        headers: corsHeaders,
        contentType: 'application/json',
        body: JSON.stringify({
          enabled: true,
          model: 'test-llm',
          customPrompts: [
            { index: 1, name: '3줄 요약', enabled: true },
            { index: 2, name: '', enabled: false },
            { index: 3, name: '', enabled: false },
          ],
        }),
      });
      return;
    }
    if (pathname === '/api/articles/10/ai') {
      await route.fulfill({
        status: 200,
        headers: corsHeaders,
        contentType: 'application/json',
        body: JSON.stringify({
          title: MOCK_ARTICLE_DETAIL.title,
          contentText: 'AI 번역 결과 본문입니다.',
          label: 'AI',
        }),
      });
      return;
    }
    if (pathname === '/api/sites') {
      await route.fulfill({
        status: 200,
        headers: corsHeaders,
        contentType: 'application/json',
        body: JSON.stringify({ sites: MOCK_SITES }),
      });
      return;
    }
    if (pathname === '/api/sites/1/articles') {
      await route.fulfill({
        status: 200,
        headers: corsHeaders,
        contentType: 'application/json',
        body: JSON.stringify({ site: MOCK_SITES[0], articles: MOCK_ARTICLES }),
      });
      return;
    }
    if (pathname === '/api/articles/10') {
      await route.fulfill({
        status: 200,
        headers: corsHeaders,
        contentType: 'application/json',
        body: JSON.stringify({ article: MOCK_ARTICLE_DETAIL }),
      });
      return;
    }
    if (pathname === '/api/articles/10/read') {
      await route.fulfill({
        status: 200,
        headers: corsHeaders,
        contentType: 'application/json',
        body: JSON.stringify({ ok: true }),
      });
      return;
    }
    if (pathname === '/api/image') {
      if (opts.imageDelayMs) {
        await new Promise((r) => setTimeout(r, opts.imageDelayMs));
      }
      await route.fulfill({
        status: 200,
        headers: corsHeaders,
        contentType: 'image/png',
        body: TINY_PNG,
      });
      return;
    }

    await route.fulfill({ status: 404, headers: corsHeaders, contentType: 'application/json', body: JSON.stringify({ error: 'Not found' }) });
  });

  return { persistedStorage };
}

async function emitEvenEvent(page: Page, type: 'listEvent' | 'textEvent' | 'sysEvent', jsonData: Record<string, unknown>) {
  await page.evaluate(
    ({ type, jsonData }) => {
      (window as unknown as { _listenEvenAppMessage: (msg: unknown) => void })._listenEvenAppMessage({
        type: 'listen_even_app_data',
        method: 'evenHubEvent',
        data: { type, jsonData },
      });
    },
    { type, jsonData },
  );
}

test('saves server URL & token to Even SDK setLocalStorage, restores after reload, and keeps focus during updates', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { persistedStorage } = await setupMockHost(page);

  await page.goto('/');
  await expect(page.locator('#pill-glasses')).toHaveText('안경 연결됨');
  await expect(page.locator('#pill-server')).toHaveText('서버 연결됨');

  // Verify typing in inputs does not lose focus when glasses status updates fire
  const urlInput = page.locator('#inp-server-url');
  const tokenInput = page.locator('#inp-api-token');
  await urlInput.click();
  await urlInput.fill('https://gw.example.com');
  await page.evaluate(() => {
    (window as unknown as { _listenEvenAppMessage: (msg: unknown) => void })._listenEvenAppMessage({
      type: 'listen_even_app_data',
      method: 'deviceStatusChanged',
      data: { sn: 'gw-test-glasses', connectType: 'connected', batteryLevel: 77 },
    });
  });
  await expect(urlInput).toBeFocused();
  await expect(urlInput).toHaveValue('https://gw.example.com');

  await tokenInput.fill('secret-token-123');
  await page.locator('#btn-save-server').click();

  await expect.poll(() => Object.values(persistedStorage).some((v) => v.includes('https://gw.example.com') && v.includes('secret-token-123'))).toBe(true);

  const setCalls = await page.evaluate(() =>
    (window as unknown as { nativeCalls: Array<{ method: string; data: { key: string; value: string } }> }).nativeCalls.filter(
      (c) => c.method === 'setLocalStorage',
    ),
  );
  expect(setCalls.length).toBeGreaterThanOrEqual(1);
  expect(setCalls.at(-1)?.data.value).toContain('https://gw.example.com');
  expect(setCalls.at(-1)?.data.value).toContain('secret-token-123');

  // Verify PWA card appears when server is connected and encodes API token in hash
  await expect(page.locator('#card-pwa')).toBeVisible();
  await expect(page.locator('#btn-open-pwa')).toHaveAttribute('href', 'https://gw.example.com/#token=secret-token-123');
  await expect(page.locator('#btn-open-pwa')).toHaveAttribute('target', '_blank');

  // Verify Desktop Gateway App card is visible with releases link and copy button
  await expect(page.locator('#card-desktop-app')).toBeVisible();
  await expect(page.locator('#btn-open-releases')).toHaveAttribute(
    'href',
    'https://github.com/DINKIssTyle/DKST-Even-Web-Gateway/releases',
  );
  await expect(page.locator('#btn-open-releases')).toHaveAttribute('target', '_blank');
  await expect(page.locator('#btn-copy-releases')).toBeVisible();

  // Reload and verify restoration from Even SDK localStorage
  await page.reload();
  await expect(page.locator('#pill-glasses')).toHaveText('안경 연결됨');
  await expect(page.locator('#inp-server-url')).toHaveValue('https://gw.example.com');
  await expect(page.locator('#inp-api-token')).toHaveValue('secret-token-123');

  // Verify test connection button works
  await page.locator('#btn-test-server').click();
  await expect(page.locator('#server-message')).toContainText('DKST-Even-Web-Gateway v0.1.1');
});

test('3-level navigation, manual scroll, auto-scroll toggle, omitted enum 0 click, and double-tap back to exit', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await setupMockHost(page);

  await page.goto('/');
  await expect(page.locator('#pill-glasses')).toHaveText('안경 연결됨');
  await expect(page.locator('#pill-server')).toHaveText('서버 연결됨');
  await expect
    .poll(() =>
      page.evaluate(() => {
        const calls = (window as unknown as { nativeCalls: Array<{ method: string; data?: { content?: string; textObject?: Array<{ content?: string }> } }> }).nativeCalls;
        return calls.some(
          (c) =>
            (c.method === 'textContainerUpgrade' && c.data?.content?.includes('▶ GeekNews (2)')) ||
            ((c.method === 'createStartUpPageContainer' || c.method === 'rebuildPageContainer') &&
              c.data?.textObject?.some((t) => t.content?.includes('▶ GeekNews (2)'))),
        );
      }),
    )
    .toBe(true);
  await maybeScreenshot(page, 'even-plugin-mobile-sites.png');

  // Scroll down in virtual list atomically rebuilds 3-band layout with Clien highlighted in gw-list-selected
  await emitEvenEvent(page, 'textEvent', { containerID: 9, containerName: 'gw-input', eventType: 2 });
  await expect
    .poll(() =>
      page.evaluate(() => {
        const calls = (window as unknown as { nativeCalls: Array<{ method: string; data?: { textObject?: Array<{ containerName?: string; content?: string; textColor?: number }> } }> }).nativeCalls;
        return calls.some(
          (c) =>
            c.method === 'rebuildPageContainer' &&
            c.data?.textObject?.some((t) => t.containerName === 'gw-sel' && t.content?.includes('▶ Clien (1)') && t.textColor === 4),
        );
      }),
    )
    .toBe(true);

  // Scroll back up to GeekNews (row 0) and select it with omitted enum 0 (CLICK_EVENT)
  await emitEvenEvent(page, 'textEvent', { containerID: 1, containerName: 'gw-row-0', eventType: 1 });
  await emitEvenEvent(page, 'textEvent', { containerID: 1, containerName: 'gw-row-0' });
  await expect
    .poll(() =>
      page.evaluate(() => {
        const calls = (window as unknown as { nativeCalls: Array<{ method: string; data?: { content?: string; textObject?: Array<{ content?: string }> } }> }).nativeCalls;
        return calls.some(
          (c) =>
            (c.method === 'textContainerUpgrade' && c.data?.content?.includes('▶ Even Realities G2 Web Gateway Release')) ||
            (c.method === 'rebuildPageContainer' && c.data?.textObject?.some((t) => t.content?.includes('▶ Even Realities G2 Web Gateway Release'))),
        );
      }),
    )
    .toBe(true);

  // 2. Select article 0 via explicit CLICK_EVENT
  await emitEvenEvent(page, 'textEvent', { containerID: 1, containerName: 'gw-row-0', eventType: 0 });
  await expect
    .poll(() =>
      page.evaluate(() =>
        (window as unknown as { nativeCalls: Array<{ method: string }> }).nativeCalls.filter((c) => c.method === 'updateImageRawData').length,
      ),
    )
    .toBeGreaterThanOrEqual(1);
  await maybeScreenshot(page, 'even-plugin-mobile-reader.png');

  // 3. Manual scroll down (SCROLL_BOTTOM_EVENT = 2) and up (SCROLL_TOP_EVENT = 1)
  const rebuildsBeforeScroll = await page.evaluate(() =>
    (window as unknown as { nativeCalls: Array<{ method: string }> }).nativeCalls.filter((c) => c.method === 'rebuildPageContainer').length,
  );
  await emitEvenEvent(page, 'textEvent', { containerID: 1, containerName: 'gw-title', eventType: 2 });
  await expect
    .poll(() =>
      page.evaluate(() =>
        (window as unknown as { nativeCalls: Array<{ method: string }> }).nativeCalls.filter((c) => c.method === 'rebuildPageContainer').length,
      ),
    )
    .toBeGreaterThan(rebuildsBeforeScroll);
  await emitEvenEvent(page, 'textEvent', { containerID: 1, containerName: 'gw-title', eventType: 1 });

  // 4. Auto-scroll toggle via single tap (omitted enum 0 CLICK_EVENT)
  await emitEvenEvent(page, 'textEvent', { containerID: 1, containerName: 'gw-title' });
  await expect
    .poll(() =>
      page.evaluate(() => {
        const calls = (window as unknown as { nativeCalls: Array<{ method: string; data?: { content?: string; textObject?: Array<{ content?: string }> } }> }).nativeCalls;
        return calls.some(
          (c) =>
            (c.method === 'textContainerUpgrade' && c.data?.content?.includes('자동')) ||
            (c.method === 'rebuildPageContainer' && c.data?.textObject?.some((t) => t.content?.includes('자동'))),
        );
      }),
    )
    .toBe(true);

  // Foreground exit pauses auto-scroll; foreground enter rebuilds layout
  await emitEvenEvent(page, 'sysEvent', { eventType: 5 }); // FOREGROUND_EXIT_EVENT
  const rebuildsBeforeEnter = await page.evaluate(() =>
    (window as unknown as { nativeCalls: Array<{ method: string }> }).nativeCalls.filter((c) => c.method === 'rebuildPageContainer').length,
  );
  await emitEvenEvent(page, 'sysEvent', { eventType: 4 }); // FOREGROUND_ENTER_EVENT
  await expect
    .poll(() =>
      page.evaluate(() =>
        (window as unknown as { nativeCalls: Array<{ method: string }> }).nativeCalls.filter((c) => c.method === 'rebuildPageContainer').length,
      ),
    )
    .toBeGreaterThan(rebuildsBeforeEnter);

  // Turning showImages OFF removes image container cleanly
  await page.locator('#sel-show-img').selectOption('off');
  await expect
    .poll(() =>
      page.evaluate(() => {
        const rebuilds = (
          window as unknown as { nativeCalls: Array<{ method: string; data: { imageObject?: unknown[] } }> }
        ).nativeCalls.filter((c) => c.method === 'rebuildPageContainer');
        return rebuilds.at(-1)?.data.imageObject?.length;
      }),
    )
    .toBe(0);

  // 5. Double-tap back: reader -> articles -> sites -> shutDownPageContainer
  await emitEvenEvent(page, 'textEvent', { containerID: 1, containerName: 'gw-title', eventType: 3 });
  await emitEvenEvent(page, 'textEvent', { containerID: 1, containerName: 'gw-row-0', eventType: 3 });
  await emitEvenEvent(page, 'textEvent', { containerID: 1, containerName: 'gw-row-0', eventType: 3 });
  await expect
    .poll(() =>
      page.evaluate(() =>
        (window as unknown as { nativeCalls: Array<{ method: string }> }).nativeCalls.some((c) => c.method === 'shutDownPageContainer'),
      ),
    )
    .toBe(true);
});

test('mobile layout renders cleanly without horizontal overflow and interaction guards work', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await setupMockHost(page);

  await page.goto('/');
  await expect(page.locator('#pill-glasses')).toHaveText('안경 연결됨');

  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.clientWidth);

  // Interaction guard: selectstart is prevented on general UI, allowed on inputs
  const guardCheck = await page.evaluate(() => {
    const header = document.querySelector('h1')!;
    const input = document.querySelector('#inp-server-url')!;
    const evHeader = new Event('selectstart', { bubbles: true, cancelable: true });
    const evInput = new Event('selectstart', { bubbles: true, cancelable: true });
    header.dispatchEvent(evHeader);
    input.dispatchEvent(evInput);
    return { headerPrevented: evHeader.defaultPrevented, inputPrevented: evInput.defaultPrevented };
  });
  expect(guardCheck.headerPrevented).toBe(true);
  expect(guardCheck.inputPrevented).toBe(false);
});

test('reader rebuildPageContainer attaches menuObject and menuItemClickEvent opens AI menu', async ({ page }) => {
  await setupMockHost(page, {
    initialStorage: {
      dkst_even_web_gateway_settings_v1: JSON.stringify({
        serverUrl: 'http://gateway.local:4174',
        apiToken: '',
        language: 'ko',
        visibleLines: 4,
        scrollUnit: 'page',
        tapAction: 'autoScroll',
        autoScrollSeconds: 4,
        showImages: false,
        imageMode: 'off',
        imageScale: 100,
        headerBrightness: 4,
        titleBrightness: 4,
        bodyBrightness: 4,
        imageBrightness: 4,
      }),
    },
  });

  await page.goto('/');
  await expect(page.locator('#pill-server')).toHaveText('서버 연결됨');
  // Enter site 0 -> article 0 via glasses events
  await emitEvenEvent(page, 'textEvent', { containerID: 1, containerName: 'gw-row-0', eventType: 0 });
  await expect
    .poll(() =>
      page.evaluate(() => {
        const calls = (window as unknown as { nativeCalls: Array<{ method: string; data?: { content?: string; textObject?: Array<{ content?: string }> } }> }).nativeCalls;
        return calls.some(
          (c) =>
            (c.method === 'textContainerUpgrade' && c.data?.content?.includes('▶ Even Realities G2 Web Gateway Release')) ||
            (c.method === 'rebuildPageContainer' && c.data?.textObject?.some((t) => t.content?.includes('▶ Even Realities G2 Web Gateway Release'))),
        );
      }),
    )
    .toBe(true);
  await emitEvenEvent(page, 'textEvent', { containerID: 1, containerName: 'gw-row-0', eventType: 0 });

  // Verify rebuildPageContainer payload sent to host contains menuObject with AI item
  await expect
    .poll(() =>
      page.evaluate(() => {
        const calls = (window as unknown as { nativeCalls: Array<{ method: string; data?: { menuObject?: { menuItems?: Array<{ itemID: number; itemName: string }> } } }> }).nativeCalls;
        const rebuilds = calls.filter((c) => c.method === 'rebuildPageContainer' && c.data?.menuObject?.menuItems?.length);
        return rebuilds.length ? rebuilds[rebuilds.length - 1].data!.menuObject!.menuItems : [];
      }),
    )
    .toEqual([{ itemID: 1, itemName: 'AI' }]);

  // Simulate glasses Menu item click -> opens ai_menu
  await emitEvenEvent(page, 'menuItemClickEvent', { itemID: 1 });
  await expect
    .poll(() =>
      page.evaluate(() => {
        const calls = (window as unknown as { nativeCalls: Array<{ method: string; data?: { content?: string; textObject?: Array<{ content?: string }> } }> }).nativeCalls;
        return calls.some(
          (c) =>
            (c.method === 'textContainerUpgrade' && c.data?.content?.includes('▶ 한국어로 번역')) ||
            (c.method === 'rebuildPageContainer' && c.data?.textObject?.some((t) => t.content?.includes('▶ 한국어로 번역'))),
        );
      }),
    )
    .toBe(true);

  // Select translate (item 0) -> renders AI result in reader
  await emitEvenEvent(page, 'textEvent', { containerID: 1, containerName: 'gw-row-0', eventType: 0 });
  await expect
    .poll(() =>
      page.evaluate(() => {
        const calls = (window as unknown as { nativeCalls: Array<{ method: string; data?: { content?: string; textObject?: Array<{ content?: string }> } }> }).nativeCalls;
        return calls.some(
          (c) =>
            (c.method === 'textContainerUpgrade' && c.data?.content?.includes('AI 번역 결과 본문입니다.')) ||
            (c.method === 'rebuildPageContainer' && c.data?.textObject?.some((t) => t.content?.includes('AI 번역 결과 본문입니다.'))),
        );
      }),
    )
    .toBe(true);

  // Long-press in reader opens 2x2 tiled full-screen image_zoom (4 imageObjects of 288x144) and transfers all 4 tiles
  await emitEvenEvent(page, 'sysEvent', { eventType: 9 }); // LONG_PRESS_EVENT
  await expect
    .poll(() =>
      page.evaluate(() => {
        const calls = (window as unknown as { nativeCalls: Array<{ method: string; data?: { imageObject?: Array<{ containerName?: string; width?: number; height?: number }> } }> }).nativeCalls;
        return calls.some(
          (c) =>
            c.method === 'rebuildPageContainer' &&
            c.data?.imageObject?.length === 4 &&
            c.data.imageObject[0].containerName === 'gw-img-0' &&
            c.data.imageObject[0].width === 288 &&
            c.data.imageObject[0].height === 144,
        );
      }),
    )
    .toBe(true);
  await expect
    .poll(() =>
      page.evaluate(() => {
        const calls = (window as unknown as { nativeCalls: Array<{ method: string; data?: { containerName?: string } }> }).nativeCalls;
        const sent = new Set(calls.filter((c) => c.method === 'updateImageRawData' && c.data?.containerName?.startsWith('gw-img-')).map((c) => c.data!.containerName));
        return sent.size;
      }),
    )
    .toBe(4);

  // Long-press again closes image_zoom back to reader
  const rebuildsBeforeClose = await page.evaluate(() =>
    (window as unknown as { nativeCalls: Array<{ method: string }> }).nativeCalls.filter((c) => c.method === 'rebuildPageContainer').length,
  );
  await emitEvenEvent(page, 'sysEvent', { eventType: 9 });
  await expect
    .poll(() =>
      page.evaluate(() =>
        (window as unknown as { nativeCalls: Array<{ method: string }> }).nativeCalls.filter((c) => c.method === 'rebuildPageContainer').length,
      ),
    )
    .toBeGreaterThan(rebuildsBeforeClose);
});
