import test from 'node:test';
import assert from 'node:assert/strict';
import { NavigationState, PAGE_SIZE, paginateEntries } from '../src/navigation.ts';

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

test('pagination inserts prev/next controls when exceeding PAGE_SIZE', () => {
  const labels = Array.from({ length: PAGE_SIZE + 5 }, (_, i) => `Item ${i + 1}`);
  const p0 = paginateEntries(labels, 0, '< Prev', 'Next >', 'Empty');
  assert.equal(p0.length, PAGE_SIZE + 1);
  assert.equal(p0[p0.length - 1].kind, 'next');

  const p1 = paginateEntries(labels, 1, '< Prev', 'Next >', 'Empty');
  assert.equal(p1[0].kind, 'prev');
  assert.equal(p1.length, 6);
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

test('goBack from reader restores article list starting at the last-read article', () => {
  const nav = new NavigationState();
  const site = { id: 1, name: 'News', url: 'https://news.example', kind: 'rss', articleCount: 5, unreadCount: 5, lastFetchedAt: '', lastError: '' };
  nav.setSites([site]);
  nav.enterSite(
    site,
    Array.from({ length: 5 }, (_, i) => ({
      id: 100 + i,
      siteId: 1,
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

  // Open 4th article (index 3) and go back
  nav.openArticle({ id: 103, siteId: 1, title: 'Article 4', url: 'https://a/3', author: '', publishedAt: '', summary: '', contentText: 'Body 4', imageUrl: '', isRead: false });
  assert.equal(nav.goBack(), true);
  assert.equal(nav.screen, 'articles');
  assert.equal(nav.articleOffset, 3);

  const entries = nav.buildArticleListEntries('< Prev', 'Next >', 'Empty');
  assert.equal(entries[0].itemIndex, 3);
  assert.equal(entries[0].label, 'Article 4');
  assert.equal(entries[1].itemIndex, 4);
  assert.equal(entries[entries.length - 1].kind, 'prev');

  // Selecting prev jumps back to offset 0
  nav.prevArticlePage();
  assert.equal(nav.articleOffset, 0);
});

test('help menu entry appears at bottom of sites list and double-tap returns to sites', () => {
  const nav = new NavigationState();
  const entries = nav.buildSiteListEntries('< Prev', 'Next >', 'No sites', '[? Help]');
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
  const entries = nav.buildArticleListEntries('< Prev', 'Next >', 'Empty');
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
  nav.applyAIResult('AI', 'Long Article', chunk2, true);
  assert.equal(nav.lineOffset, 4);
  assert.ok(nav.bodyLines.length > 8);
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
  const entries = nav.buildSiteListEntries('< Prev', 'Next >', 'Empty');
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
