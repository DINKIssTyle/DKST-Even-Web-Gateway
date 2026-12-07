import test from 'node:test';
import assert from 'node:assert/strict';
import { NavigationState, VIRTUAL_LIST_ROWS, ensureVisible, sliceVisibleList } from '../src/navigation.ts';

test('3-level navigation flow: sites -> articles -> reader -> back -> exit', () => {
  const nav = new NavigationState();
  nav.setSites([
    { id: 1, name: 'GeekNews', url: 'https://news.hada.io', kind: 'rss', articleCount: 2, unreadCount: 2, lastFetchedAt: '', lastError: '' },
  ]);
  assert.equal(nav.screen, 'sites');
  assert.equal(nav.goBack(), false); // at root -> exit

  nav.enterSite(nav.sites[0], [
    { id: 10, siteId: 1, title: 'Article A', url: 'https://a', author: '', publishedAt: '', summary: '', hasImage: false, hasContent: true, isRead: false },
  ]);
  assert.equal(nav.screen, 'articles');

  nav.openArticle({
    id: 10,
    siteId: 1,
    title: 'Article A',
    url: 'https://a',
    author: '',
    publishedAt: '2026-12-02',
    summary: '',
    contentText: 'First line of content. '.repeat(25),
    imageUrl: '',
    isRead: false,
  });
  assert.equal(nav.screen, 'reader');
  assert.ok(nav.bodyLines.length > 4);
  assert.equal(nav.scrollReader(1, 4, 'page'), true);
  assert.equal(nav.lineOffset, 4);

  assert.equal(nav.goBack(), true);
  assert.equal(nav.screen, 'articles');
  assert.equal(nav.goBack(), true);
  assert.equal(nav.screen, 'sites');
  assert.equal(nav.goBack(), false);
});

test('virtual list sliding window keeps cursor centered without removing items above', () => {
  const entries = Array.from({ length: 12 }, (_, i) => ({ kind: 'item' as const, label: `Item ${i + 1}`, itemIndex: i }));
  const w0 = sliceVisibleList(entries, 0, 0, VIRTUAL_LIST_ROWS);
  assert.equal(w0.items.length, VIRTUAL_LIST_ROWS);
  assert.equal(w0.selectedRow, 0);
  assert.equal(w0.scrollTop, 0);

  // Moving to item index 6 (Item 7) centers cursor at row 3 with 3 items above (Items 4..6) and 3 below (Items 8..10)
  const pos = ensureVisible(6, 0, entries.length, VIRTUAL_LIST_ROWS);
  assert.equal(pos.index, 6);
  assert.equal(pos.scrollTop, 3);
  const w6 = sliceVisibleList(entries, pos.index, pos.scrollTop, VIRTUAL_LIST_ROWS);
  assert.equal(w6.items[0], 'Item 4');
  assert.equal(w6.items[3], 'Item 7');
  assert.equal(w6.items[6], 'Item 10');
  assert.equal(w6.selectedRow, 3);
});

test('adjacentArticle resolves previous and next articles within site list', () => {
  const nav = new NavigationState();
  const site = { id: 1, name: 'News', url: 'https://news.example', kind: 'rss', articleCount: 2, unreadCount: 2, lastFetchedAt: '', lastError: '' };
  nav.setSites([site]);
  nav.enterSite(site, [
    { id: 10, siteId: 1, title: 'First', url: 'https://a/1', author: '', publishedAt: '', summary: '', hasImage: false, hasContent: true, isRead: false },
    { id: 11, siteId: 1, title: 'Second', url: 'https://a/2', author: '', publishedAt: '', summary: '', hasImage: false, hasContent: true, isRead: false },
  ]);
  nav.openArticle({ id: 10, siteId: 1, title: 'First', url: 'https://a/1', author: '', publishedAt: '', summary: '', contentText: 'Short body', imageUrl: '', isRead: false });

  assert.equal(nav.scrollReader(1, 4, 'page'), false);
  assert.equal(nav.adjacentArticle(-1), undefined);
  assert.equal(nav.adjacentArticle(1)?.id, 11);

  nav.openArticle({ id: 11, siteId: 1, title: 'Second', url: 'https://a/2', author: '', publishedAt: '', summary: '', contentText: 'Second body', imageUrl: '', isRead: false });
  assert.equal(nav.adjacentArticle(-1)?.id, 10);
  assert.equal(nav.adjacentArticle(1), undefined);
});

test('goBack preserves exact cursor and scroll window in both articles and sites without removing items above', () => {
  const nav = new NavigationState();
  const sites = Array.from({ length: 10 }, (_, i) => ({
    id: i + 1,
    name: `Site ${i + 1}`,
    url: `https://site${i + 1}.example`,
    kind: 'rss',
    articleCount: 12,
    unreadCount: 12,
    lastFetchedAt: '',
    lastError: '',
  }));
  nav.setSites(sites);

  // Scroll down to Site 8 (index 7, total 11 with Help -> maxTop=4, centeredTop=4)
  for (let i = 0; i < 7; i++) {
    assert.equal(nav.scrollList(1, sites.length + 1), true);
  }
  assert.equal(nav.siteIndex, 7);
  assert.equal(nav.siteScrollTop, 4);

  // Enter Site 8 with 12 articles
  nav.enterSite(
    sites[7],
    Array.from({ length: 12 }, (_, i) => ({
      id: 100 + i,
      siteId: 8,
      title: `Article ${i + 1}`,
      url: `https://a/${i}`,
      author: '',
      publishedAt: '',
      summary: '',
      hasImage: false,
      hasContent: true,
      isRead: false,
    })),
  );

  // Scroll down to Article 8 (index 7) -> centered at scrollTop=4 (Articles 5..11, cursor on Article 8 at row 3)
  for (let i = 0; i < 7; i++) {
    assert.equal(nav.scrollList(1, 12), true);
  }
  assert.equal(nav.articleIndex, 7);
  assert.equal(nav.articleScrollTop, 4);

  // Open Article 8, advance in reader to Article 9 (id 108, index 8), then goBack
  nav.openArticle({ id: 108, siteId: 8, title: 'Article 9', url: 'https://a/8', author: '', publishedAt: '', summary: '', contentText: 'Body 9', imageUrl: '', isRead: false });
  assert.equal(nav.goBack(), true);
  assert.equal(nav.screen, 'articles');
  assert.equal(nav.articleIndex, 8);
  assert.equal(nav.articleScrollTop, 5);

  // Items above Article 9 are STILL intact in buildArticleEntries!
  const entries = nav.buildArticleEntries('Empty');
  assert.equal(entries.length, 12);
  assert.equal(entries[0].label, 'Article 1');
  const win = sliceVisibleList(entries, nav.articleIndex, nav.articleScrollTop);
  assert.equal(win.items[0], 'Article 6');
  assert.equal(win.items[win.selectedRow], 'Article 9');

  // Scroll UP to Article 8 works directly without any "< Prev" item
  assert.equal(nav.scrollList(-1, entries.length), true);
  assert.equal(nav.articleIndex, 7);

  // Go back to sites -> Site 8 position & scroll window are still preserved!
  assert.equal(nav.goBack(), true);
  assert.equal(nav.screen, 'sites');
  assert.equal(nav.siteIndex, 7);
  assert.equal(nav.siteScrollTop, 4);
});

test('help menu entry appears at bottom of sites list and double-tap returns to sites', () => {
  const nav = new NavigationState();
  const entries = nav.buildSiteEntries('No sites', '[? Help]');
  assert.equal(entries[entries.length - 1].kind, 'help');
  assert.equal(entries[entries.length - 1].label, '[? Help]');

  nav.openHelp('DKST Even Web Gateway Help', 'Install desktop gateway app and connect.');
  assert.equal(nav.screen, 'reader');
  assert.equal(nav.helpMode, true);
  assert.equal(nav.adjacentArticle(1), undefined);
  assert.equal(nav.goBack(), true);
  assert.equal(nav.screen, 'sites');
  assert.equal(nav.helpMode, false);
});

test('cover page mode shows cover as page 1, transitions to body on scroll down, and returns on scroll up', () => {
  const nav = new NavigationState();
  nav.openArticle(
    {
      id: 20,
      siteId: 1,
      title: 'Photo Article',
      url: 'https://example.com/20',
      author: '',
      publishedAt: '',
      summary: '',
      contentText: 'Paragraph text for glasses reader. '.repeat(25),
      imageUrl: 'https://example.com/photo.jpg',
      isRead: false,
    },
    true,
  );
  assert.equal(nav.showingCover, true);
  assert.ok(nav.readerProgress(8, true).startsWith('1/'));

  // Scroll down from cover -> page 2 (body start)
  assert.equal(nav.scrollReader(1, 8, 'page', true), true);
  assert.equal(nav.showingCover, false);
  assert.equal(nav.lineOffset, 0);
  assert.ok(nav.readerProgress(8, true).startsWith('2/'));

  // Scroll up at body start -> back to cover
  assert.equal(nav.scrollReader(-1, 8, 'page', true), true);
  assert.equal(nav.showingCover, true);
  assert.ok(nav.readerProgress(8, true).startsWith('1/'));

  // Scroll up from cover -> returns false (caller navigates to previous article)
  assert.equal(nav.scrollReader(-1, 8, 'page', true), false);
});

test('AI menu flow: reader -> ai_menu -> applyAIResult -> goBack restores original -> goBack returns to articles', () => {
  const nav = new NavigationState();
  const site = { id: 1, name: 'News', url: 'https://news.example', kind: 'rss', articleCount: 1, unreadCount: 1, lastFetchedAt: '', lastError: '' };
  nav.setSites([site]);
  nav.enterSite(site, [
    { id: 50, siteId: 1, title: 'Original Title', url: 'https://news.example/50', author: '', publishedAt: '', summary: '', hasImage: false, hasContent: true, isRead: false },
  ]);
  nav.openArticle({
    id: 50,
    siteId: 1,
    title: 'Original Title',
    url: 'https://news.example/50',
    author: '',
    publishedAt: '',
    summary: '',
    contentText: 'Original body text.',
    imageUrl: '',
    isRead: false,
  });

  // Open AI menu
  assert.equal(nav.openAIMenu(), true);
  assert.equal(nav.screen, 'ai_menu');

  const entries = nav.buildAIMenuEntries(
    '한국어로 번역',
    '내용 요약',
    [
      { index: 1, name: '3줄 요약', enabled: true },
      { index: 2, name: '', enabled: false },
      { index: 3, name: '', enabled: true },
    ],
    '사용자 지정 프롬프트',
  );
  assert.equal(entries.length, 4);
  assert.equal(entries[0].action, 'translate');
  assert.equal(entries[1].action, 'summarize');
  assert.equal(entries[2].action, 'custom1');
  assert.equal(entries[2].label, '3줄 요약');
  assert.equal(entries[3].action, 'custom3');
  assert.equal(entries[3].label, '사용자 지정 프롬프트 3');

  // Back from ai_menu returns to reader
  assert.equal(nav.goBack(), true);
  assert.equal(nav.screen, 'reader');

  // Apply AI result
  nav.applyAIResult('AI', 'Original Title', 'Translated body text.');
  assert.equal(nav.screen, 'reader');
  assert.equal(nav.aiViewActive, true);
  assert.equal(nav.readerBodyText(4), 'Translated body text.');

  // Menu action restoreOriginalArticle still restores original text
  assert.equal(nav.restoreOriginalArticle(), true);
  assert.equal(nav.screen, 'reader');
  assert.equal(nav.aiViewActive, false);
  assert.equal(nav.readerBodyText(4), 'Original body text.');

  // Apply AI result again -> double-tap goBack goes straight back to articles list
  nav.applyAIResult('AI', 'Original Title', 'Translated body text.');
  assert.equal(nav.goBack(), true);
  assert.equal(nav.screen, 'articles');
  assert.equal(nav.aiViewActive, false);
});

test('article list prefixes [AI] when aiTitle or hasAiContent is present', () => {
  const nav = new NavigationState();
  const site = { id: 1, name: 'News', url: 'https://news.example', kind: 'rss', articleCount: 3, unreadCount: 2, lastFetchedAt: '', lastError: '' };
  nav.enterSite(site, [
    { id: 1, siteId: 1, title: 'Raw Title', url: 'https://a/1', author: '', publishedAt: '', summary: '', hasImage: false, hasContent: true, isRead: false },
    { id: 2, siteId: 1, title: 'Raw Two', aiTitle: '번역된 제목', url: 'https://a/2', author: '', publishedAt: '', summary: '', hasImage: false, hasContent: true, isRead: false },
    { id: 3, siteId: 1, title: 'Raw Three', url: 'https://a/3', author: '', publishedAt: '', summary: '', hasImage: false, hasContent: true, hasAiContent: true, isRead: true },
  ]);
  const entries = nav.buildArticleEntries('Empty');
  assert.equal(entries[0].label, 'Raw Title');
  assert.equal(entries[1].label, '[AI] 번역된 제목');
  assert.equal(entries[2].label, '* [AI] Raw Three');
});

test('streaming applyAIResult with preserveOffset keeps user scroll position while appending lines', () => {
  const nav = new NavigationState();
  nav.openArticle({
    id: 99,
    siteId: 1,
    title: 'Long Article',
    url: 'https://example.com/99',
    author: '',
    publishedAt: '',
    summary: '',
    contentText: 'Original text.',
    imageUrl: '',
    isRead: false,
  });

  // First streamed chunk starts at offset 0
  const chunk1 = 'Line one of translated text. '.repeat(20);
  nav.applyAIResult('AI', 'Long Article', chunk1, false);
  assert.equal(nav.lineOffset, 0);
  assert.equal(nav.scrollReader(1, 4, 'page'), true);
  assert.equal(nav.lineOffset, 4);

  // Subsequent streamed chunk preserves offset 4
  const chunk2 = chunk1 + 'More translated text arriving later. '.repeat(20);
  nav.applyAIResult('AI', 'Long Article', chunk2, true, true);
  assert.equal(nav.lineOffset, 4);
  assert.ok(nav.bodyLines.length > 8);
});

test('site_content AI streaming preserves cover image instead of dismissing it', () => {
  const nav = new NavigationState();
  nav.openArticle(
    {
      id: 88,
      siteId: 1,
      title: 'Photo News',
      url: 'https://example.com/88',
      author: '',
      publishedAt: '',
      summary: '',
      contentText: 'Original English article text.',
      imageUrl: 'https://example.com/hero.jpg',
      isRead: false,
    },
    true,
  );
  assert.equal(nav.showingCover, true);

  // Automatic site_content AI streaming must keep showingCover=true and imageUrl intact
  nav.applyAIResult('AI', '사진 뉴스', '번역된 본문입니다.', false, true);
  assert.equal(nav.showingCover, true);
  assert.equal(nav.currentArticle?.imageUrl, 'https://example.com/hero.jpg');
  assert.equal(nav.aiViewActive, true);

  // Scrolling down from cover reveals the AI-translated body
  assert.equal(nav.scrollReader(1, 6, 'page', true), true);
  assert.equal(nav.showingCover, false);
  assert.equal(nav.readerBodyText(6), '번역된 본문입니다.');
});

test('wikipedia_random Option B: site list omits count and goBack from reader returns directly to sites', () => {
  const nav = new NavigationState();
  const wikiSite = {
    id: 7,
    name: 'Wikipedia (KO)',
    url: 'https://ko.wikipedia.org',
    kind: 'wikipedia_random',
    articleCount: 0,
    unreadCount: 0,
    lastFetchedAt: '',
    lastError: '',
  };
  nav.setSites([wikiSite]);
  const entries = nav.buildSiteEntries('Empty');
  assert.equal(entries[0].label, 'Wikipedia (KO)');

  nav.selectedSite = wikiSite;
  assert.equal(nav.isWikipediaRandom(), true);
  nav.openArticle({
    id: 501,
    siteId: 7,
    title: '서울특별시',
    url: 'https://ko.wikipedia.org/wiki/%EC%84%9C%EC%9A%B8%ED%8A%B9%EB%B3%84%EC%8B%9C',
    author: 'Wikipedia',
    publishedAt: '',
    summary: '대한민국의 수도',
    contentText: '서울특별시는 대한민국의 수도이다.',
    imageUrl: '',
    isRead: true,
  });
  assert.equal(nav.screen, 'reader');
  assert.equal(nav.goBack(), true);
  assert.equal(nav.screen, 'sites');
});

test('scrollReader never jumps backwards on downward scroll when visibleLines increases (firstPage image mode trap)', () => {
  const nav = new NavigationState();
  nav.openArticle({
    id: 77,
    siteId: 1,
    title: 'Short With Image',
    url: 'https://example.com/77',
    author: '',
    publishedAt: '',
    summary: '',
    contentText: 'Line 1\nLine 2\nLine 3\nLine 4\nLine 5',
    imageUrl: 'https://example.com/img.jpg',
    isRead: false,
  });
  assert.equal(nav.bodyLines.length, 5);

  // Page 1 with inline photo (visibleLines = 2): scrolls from 0 -> 2
  assert.equal(nav.scrollReader(1, 2, 'page'), true);
  assert.equal(nav.lineOffset, 2);

  // Page 2 without inline photo (visibleLines = 6): maxStart is 0 (< lineOffset 2)
  // Must return false to advance to next article instead of looping back to 0!
  assert.equal(nav.scrollReader(1, 6, 'page'), false);
  assert.equal(nav.lineOffset, 2);
});

test('end_of_list screen offers back and refresh options and returns to articles on goBack', () => {
  const nav = new NavigationState();
  const site = { id: 1, name: 'News', url: 'https://news.example', kind: 'rss', articleCount: 1, unreadCount: 0, lastFetchedAt: '', lastError: '' };
  nav.enterSite(site, [
    { id: 10, siteId: 1, title: 'Only Article', url: 'https://news.example/10', author: '', publishedAt: '', summary: '', hasImage: false, hasContent: true, isRead: true },
  ]);
  nav.openArticle({ id: 10, siteId: 1, title: 'Only Article', url: 'https://news.example/10', author: '', publishedAt: '', summary: '', contentText: 'Short body', imageUrl: '', isRead: true });

  assert.equal(nav.openEndOfList(), true);
  assert.equal(nav.screen, 'end_of_list');

  const entries = nav.buildEndOfListEntries('뒤로 가기', '새로 고침');
  assert.equal(entries.length, 2);
  assert.equal(entries[0].kind, 'end_back');
  assert.equal(entries[0].label, '뒤로 가기');
  assert.equal(entries[1].kind, 'end_refresh');
  assert.equal(entries[1].label, '새로 고침');

  assert.equal(nav.goBack(), true);
  assert.equal(nav.screen, 'articles');
});

test('sites list wraps around from first item to last item on scroll up and back to first on scroll down', () => {
  const nav = new NavigationState();
  const sites = Array.from({ length: 8 }, (_, i) => ({
    id: i + 1,
    name: `Site ${i + 1}`,
    url: `https://site${i + 1}.example`,
    kind: 'rss',
    articleCount: 1,
    unreadCount: 1,
    lastFetchedAt: '',
    lastError: '',
  }));
  nav.setSites(sites);
  const total = nav.buildSiteEntries('Empty', '[? Help]').length; // 9 (8 sites + Help)
  assert.equal(nav.siteIndex, 0);

  // Scroll up at top -> wraps to last item (index 8)
  assert.equal(nav.scrollList(-1, total), true);
  assert.equal(nav.siteIndex, total - 1);

  // Scroll down at bottom -> wraps back to first item (index 0)
  assert.equal(nav.scrollList(1, total), true);
  assert.equal(nav.siteIndex, 0);
});

test('jumpToEnd lands on the last page without cover and scrolls smoothly back up to cover', () => {
  const nav = new NavigationState();
  nav.openArticle(
    {
      id: 40,
      siteId: 1,
      title: 'Multi-page Article',
      url: 'https://example.com/40',
      author: '',
      publishedAt: '',
      summary: '',
      contentText: Array.from({ length: 12 }, (_, i) => `Line ${i + 1}`).join('\n'),
      imageUrl: 'https://example.com/photo.jpg',
      isRead: true,
    },
    false,
  );
  assert.equal(nav.bodyLines.length, 12);

  nav.jumpToEnd(4);
  assert.equal(nav.showingCover, false);
  assert.equal(nav.lineOffset, 8);
  assert.equal(nav.readerProgress(4, true), '4/4');

  // Scroll up from last page -> 3/4 -> 2/4 -> 1/4 (cover)
  assert.equal(nav.scrollReader(-1, 4, 'page', true), true);
  assert.equal(nav.lineOffset, 4);
  assert.equal(nav.scrollReader(-1, 4, 'page', true), true);
  assert.equal(nav.lineOffset, 0);
  assert.equal(nav.showingCover, false);
  assert.equal(nav.scrollReader(-1, 4, 'page', true), true);
  assert.equal(nav.showingCover, true);
  assert.equal(nav.readerProgress(4, true), '1/4');
});

test('image_zoom opens only for articles with imageUrl, clamps vertical scroll, and preserves reader position on close', () => {
  const nav = new NavigationState();
  nav.openArticle(
    {
      id: 41,
      siteId: 1,
      title: 'No Photo Article',
      url: 'https://example.com/41',
      author: '',
      publishedAt: '',
      summary: '',
      contentText: 'Plain text only.',
      imageUrl: '',
      isRead: false,
    },
    false,
  );
  assert.equal(nav.openImageZoom(), false);

  nav.openArticle(
    {
      id: 42,
      siteId: 1,
      title: 'Photo Article',
      url: 'https://example.com/42',
      author: '',
      publishedAt: '',
      summary: '',
      contentText: Array.from({ length: 12 }, (_, i) => `Line ${i + 1}`).join('\n'),
      imageUrl: 'https://example.com/tall.jpg',
      isRead: false,
    },
    false,
  );
  nav.scrollReader(1, 4, 'page', false);
  assert.equal(nav.lineOffset, 4);

  assert.equal(nav.openImageZoom(), true);
  assert.equal(nav.screen, 'image_zoom');
  assert.equal(nav.zoomFitMode, 'width');
  nav.zoomMaxScrollY = 288;

  assert.equal(nav.scrollImageZoom(-1, 144), false);
  assert.equal(nav.scrollImageZoom(1, 144), true);
  assert.equal(nav.zoomScrollY, 144);
  assert.equal(nav.toggleImageZoomFit(), 'height');
  assert.equal(nav.zoomFitMode, 'height');
  assert.equal(nav.zoomScrollY, 0);
  assert.equal(nav.toggleImageZoomFit(), 'width');
  assert.equal(nav.zoomFitMode, 'width');
  assert.equal(nav.scrollImageZoom(1, 144), true);
  assert.equal(nav.scrollImageZoom(1, 144), true);
  assert.equal(nav.zoomScrollY, 288);
  assert.equal(nav.scrollImageZoom(1, 144), false);

  // Closing returns to reader at exact previous lineOffset
  assert.equal(nav.closeImageZoom(), true);
  assert.equal(nav.screen, 'reader');
  assert.equal(nav.lineOffset, 4);

  // Double-tap goBack also closes image_zoom back to reader
  assert.equal(nav.openImageZoom(), true);
  assert.equal(nav.goBack(), true);
  assert.equal(nav.screen, 'reader');
  assert.equal(nav.lineOffset, 4);

  // AI streaming updates arriving while in image_zoom must NOT kick user back to reader
  assert.equal(nav.openImageZoom(), true);
  nav.applyAIResult('AI', '사진 기사', '번역된 본문입니다.', false, true);
  assert.equal(nav.screen, 'image_zoom');
  assert.equal(nav.closeImageZoom(), true);
  assert.equal(nav.screen, 'reader');
  assert.equal(nav.readerBodyText(4), '번역된 본문입니다.');
});
