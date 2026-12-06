const backend = () => window.go?.main?.App;

let sites = [];
let proxyRoutes = [];
let selectedSiteId = null;
let selectedProxyId = null;
let editorMode = 'site';
let statusState = {};
let configState = {};
let proxySlugTouched = false;

const PROXY_PRESETS = {
  'dkst-aircraft': {
    name: 'DKST Aircraft',
    slug: 'aircraft',
    targetUrl: 'https://opendata.adsb.fi/api/v3/lat/{lat}/lon/{lon}/dist/{radius}',
    methods: 'GET',
    cacheTtlSec: 10,
    minIntervalMs: 1100,
    customHeaders: 'User-Agent: DKST-Aircraft/0.1 (personal aircraft viewer)',
    enabled: true,
  },
};

const $ = (id) => document.getElementById(id);

function escapeHtml(str) {
  return String(str || '').replace(/[&<>"']/g, (m) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[m]));
}

function showToast(message, type = 'info') {
  const container = $('toast-container');
  if (!container) return;
  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  toast.innerHTML = `<span>${escapeHtml(message)}</span><button type="button" class="toast-close" aria-label="Close">×</button>`;
  const close = () => toast.remove();
  toast.querySelector('.toast-close')?.addEventListener('click', close);
  container.appendChild(toast);
  const ttl = type === 'error' ? 6000 : 3500;
  setTimeout(close, ttl);
}

async function copyText(val, label) {
  if (!val) return;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(val);
    } else {
      const ta = document.createElement('textarea');
      ta.value = val;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    showToast(`Copied ${label}`, 'success');
  } catch (err) {
    showToast(`Copy failed: ${err}`, 'error');
  }
}

function setEditorMode(mode) {
  editorMode = mode === 'proxy' || mode === 'wiki' || mode === 'collection' ? mode : 'site';
  document.querySelectorAll('.tab[data-modes]').forEach((btn) => {
    const allowed = (btn.dataset.modes || '').split(',');
    btn.hidden = !allowed.includes(editorMode);
  });
}

function setTab(name) {
  document.querySelectorAll('.tab').forEach((btn) => btn.classList.toggle('active', btn.dataset.tab === name));
  document.querySelectorAll('.tab-body').forEach((el) => el.classList.toggle('active', el.id === `tab-${name}`));
}

document.querySelectorAll('.tab').forEach((btn) => {
  btn.addEventListener('click', () => setTab(btn.dataset.tab));
});

function renderStatus(st) {
  statusState = st || {};
  const badge = $('server-badge');
  if (st.running && st.idle) {
    badge.textContent = 'RUNNING (IDLE)';
    badge.className = 'badge idle';
  } else if (st.running) {
    badge.textContent = 'RUNNING';
    badge.className = 'badge on';
  } else {
    badge.textContent = 'STOPPED';
    badge.className = 'badge off';
  }
  $('btn-toggle-server').textContent = st.running ? 'Stop Server' : 'Start Server';
  $('btn-toggle-tunnel').textContent = st.tunnelRunning ? 'Stop Tunnel' : 'Start Quick Tunnel';
  $('btn-toggle-tunnel').disabled = !st.running && !st.tunnelRunning;

  const localUrl = st.localUrl || '-';
  const lanUrl = st.lanUrls?.length ? st.lanUrls[0] : '-';
  $('local-url').textContent = localUrl;
  $('btn-copy-local').disabled = !st.localUrl;
  $('lan-url').textContent = lanUrl;
  $('btn-copy-lan').disabled = !(st.lanUrls && st.lanUrls.length > 0);

  const tunnelEl = $('tunnel-url');
  if (st.tunnelUrl) {
    tunnelEl.textContent = st.tunnelUrl;
    tunnelEl.classList.remove('error-text');
    $('btn-copy-tunnel').disabled = false;
  } else if (st.tunnelRunning) {
    tunnelEl.textContent = 'Starting...';
    tunnelEl.classList.remove('error-text');
    $('btn-copy-tunnel').disabled = true;
  } else if (st.tunnelError) {
    tunnelEl.textContent = st.tunnelError;
    tunnelEl.classList.add('error-text');
    $('btn-copy-tunnel').disabled = true;
  } else {
    tunnelEl.textContent = 'Not running';
    tunnelEl.classList.remove('error-text');
    $('btn-copy-tunnel').disabled = true;
  }
  if (typeof updateProxyUrlBox === 'function' && $('proxy-slug')) {
    updateProxyUrlBox();
  }
}

function renderTokenPreview(cfg) {
  configState = cfg || {};
  const token = (configState.apiToken || '').trim();
  const preview = $('token-preview');
  const copyBtn = $('btn-copy-token');
  if (token) {
    const tail = token.length > 4 ? token.slice(-4) : token;
    preview.textContent = `••••${tail}`;
    copyBtn.disabled = false;
  } else {
    preview.textContent = 'None (open LAN)';
    copyBtn.disabled = true;
  }
}

function hideDeleteConfirm() {
  const bar = $('delete-confirm-bar');
  if (bar) bar.hidden = true;
}

let draggedSiteId = null;

function clearDragIndicators(container) {
  container.querySelectorAll('.list-item').forEach((node) => {
    node.classList.remove('dragging', 'drag-over-top', 'drag-over-bottom');
  });
}

function renderSites() {
  const container = $('site-list');
  if (!sites.length && !proxyRoutes.length) {
    container.innerHTML = '<p class="muted" style="padding:12px;">No items registered yet. Click "+" to add a Site or CORS Proxy.</p>';
    return;
  }

  let html = '';

  if (sites.length) {
    const anyEnabled = sites.some((s) => s.enabled);
    html += `
      <div class="group-header">
        <span>Site</span>
        <span class="group-line"></span>
        <button type="button" id="btn-refresh-all-sites" class="btn tiny" ${anyEnabled ? '' : 'disabled'}>Refresh All</button>
      </div>
    `;
    html += sites.map((s, idx) => `
      <div class="list-item ${(editorMode === 'site' || editorMode === 'wiki' || editorMode === 'collection') && s.id === selectedSiteId ? 'active' : ''}" data-id="${s.id}" draggable="true" role="button" tabindex="0">
        <div class="list-item-row">
          <span class="drag-handle" title="Drag to reorder" aria-hidden="true">⠿</span>
          <div class="list-item-main">
            <div class="title">${escapeHtml(s.name)} ${s.enabled ? '' : '<span class="muted">(off)</span>'}</div>
            <div class="meta">
              <span>${s.kind === 'wikipedia_random' ? 'Wikipedia Random' : s.kind === 'collection' ? `Collection · ${s.articleCount} matched` : `${escapeHtml(s.kind)} · ${s.articleCount} articles`}</span>
              <span>${s.kind === 'wikipedia_random' ? escapeHtml(wikiLangFromUrl(s.url).toUpperCase()) : s.kind === 'collection' ? `${(s.collectionConfig?.siteIds || []).length} sites` : (s.renderMode === 'browser' ? 'Chrome' : 'HTTP')}</span>
            </div>
            ${s.lastError ? `<div class="err">${escapeHtml(s.lastError)}</div>` : ''}
          </div>
          <div class="reorder-controls">
            <button type="button" class="reorder-btn" data-move="up" data-id="${s.id}" title="Move up" ${idx === 0 ? 'disabled' : ''}>↑</button>
            <button type="button" class="reorder-btn" data-move="down" data-id="${s.id}" title="Move down" ${idx === sites.length - 1 ? 'disabled' : ''}>↓</button>
          </div>
        </div>
      </div>
    `).join('');
  }

  if (proxyRoutes.length) {
    html += `
      <div class="group-header">
        <span>CORS Proxy</span>
        <span class="group-line"></span>
      </div>
    `;
    html += proxyRoutes.map((p) => `
      <div class="list-item ${editorMode === 'proxy' && p.id === selectedProxyId ? 'active' : ''}" data-proxy-id="${p.id}" role="button" tabindex="0">
        <div class="list-item-row">
          <div class="list-item-main">
            <div class="title">${escapeHtml(p.name)} ${p.enabled ? '' : '<span class="muted">(off)</span>'}</div>
            <div class="meta">
              <span>/api/proxy/${escapeHtml(p.slug)}</span>
              <span>${escapeHtml(p.methods || 'GET')}</span>
            </div>
          </div>
        </div>
      </div>
    `).join('');
  }

  container.innerHTML = html;

  $('btn-refresh-all-sites')?.addEventListener('click', refreshAllSites);

  container.querySelectorAll('.list-item[data-id]').forEach((el) => {
    const id = Number(el.dataset.id);
    el.addEventListener('click', () => selectSite(id));
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        selectSite(id);
      }
    });

    el.addEventListener('dragstart', (e) => {
      draggedSiteId = id;
      el.classList.add('dragging');
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', String(id));
      }
    });

    el.addEventListener('dragover', (e) => {
      if (!draggedSiteId || draggedSiteId === id) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
      const rect = el.getBoundingClientRect();
      const insertBefore = e.clientY < rect.top + rect.height / 2;
      el.classList.toggle('drag-over-top', insertBefore);
      el.classList.toggle('drag-over-bottom', !insertBefore);
    });

    el.addEventListener('dragleave', () => {
      el.classList.remove('drag-over-top', 'drag-over-bottom');
    });

    el.addEventListener('drop', async (e) => {
      e.preventDefault();
      const sourceId = draggedSiteId || Number(e.dataTransfer?.getData('text/plain'));
      const insertBefore = el.classList.contains('drag-over-top');
      clearDragIndicators(container);
      draggedSiteId = null;
      if (!sourceId || sourceId === id || !backend()) return;

      const currentOrder = sites.map((s) => s.id).filter((sid) => sid !== sourceId);
      const targetIdx = currentOrder.indexOf(id);
      if (targetIdx < 0) return;
      currentOrder.splice(insertBefore ? targetIdx : targetIdx + 1, 0, sourceId);

      try {
        sites = (await backend().ReorderSites(currentOrder)) || sites;
        renderSites();
      } catch (err) {
        showToast(`Reorder failed: ${err}`, 'error');
      }
    });

    el.addEventListener('dragend', () => {
      draggedSiteId = null;
      clearDragIndicators(container);
    });
  });

  container.querySelectorAll('.list-item[data-proxy-id]').forEach((el) => {
    const pid = Number(el.dataset.proxyId);
    el.addEventListener('click', () => selectProxy(pid));
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        selectProxy(pid);
      }
    });
  });

  container.querySelectorAll('.reorder-btn').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const id = Number(btn.dataset.id);
      const dir = btn.dataset.move;
      if (!backend() || !id || !dir) return;
      try {
        sites = (await backend().MoveSite(id, dir)) || sites;
        renderSites();
      } catch (err) {
        showToast(`Reorder failed: ${err}`, 'error');
      }
    });
  });
}

const UA_PRESETS = {
  'macos-safari':
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
  'macos-chrome':
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  'windows-chrome':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  'windows-edge':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
  'iphone-safari':
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
  'android-chrome':
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  googlebot:
    'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
};

function syncUserAgentInput(focusCustom = false) {
  const presetEl = $('site-ua-preset');
  const customEl = $('site-ua-custom');
  if (!presetEl || !customEl) return;
  const isCustom = presetEl.value === '__custom__';
  customEl.hidden = !isCustom;
  if (isCustom && focusCustom) {
    customEl.focus();
  }
}

function setUserAgentControls(rawUA) {
  const ua = String(rawUA || '').trim();
  const presetEl = $('site-ua-preset');
  const customEl = $('site-ua-custom');
  if (!presetEl || !customEl) return;
  if (!ua) {
    presetEl.value = '';
    customEl.value = '';
    syncUserAgentInput(false);
    return;
  }
  const matchedKey = Object.keys(UA_PRESETS).find((k) => UA_PRESETS[k] === ua);
  if (matchedKey) {
    presetEl.value = matchedKey;
    customEl.value = '';
  } else {
    presetEl.value = '__custom__';
    customEl.value = ua;
  }
  syncUserAgentInput(false);
}

function readUserAgentValue() {
  const preset = $('site-ua-preset')?.value || '';
  if (!preset) return '';
  if (preset === '__custom__') {
    return ($('site-ua-custom')?.value || '').trim();
  }
  return UA_PRESETS[preset] || '';
}

function fillSiteForm(site) {
  $('site-id').value = site?.id || '';
  $('site-sort-order').value = site?.sortOrder || '';
  $('site-name').value = site?.name || '';
  $('site-url').value = site?.url || '';
  $('site-kind').value = site?.kind || 'auto';
  $('site-render').value = site?.renderMode || 'static';
  setUserAgentControls(site?.userAgent || '');
  $('site-interval').value = site?.refreshIntervalMin || 15;
  $('site-max').value = site?.maxArticles || 30;
  $('site-list-sel').value = site?.listSelector || '';
  $('site-title-sel').value = site?.titleSelector || '';
  $('site-content-sel').value = site?.contentSelector || '';
  $('site-exclude-keywords').value = site?.excludeKeywords || '';
  $('site-enabled').checked = site ? !!site.enabled : true;
  $('btn-delete-site').hidden = !site?.id;
  hideDeleteConfirm();
  const testBox = $('test-result');
  testBox.hidden = true;
  testBox.classList.remove('error');

  // Also populate per-site AI tab
  $('site-ai-title').textContent = site ? `Site AI: ${site.name}` : 'Site AI Processing';
  $('site-ai-title-prompt').value = site?.titleAiPrompt || '';
  $('site-ai-content-prompt').value = site?.contentAiPrompt || '';
  $('site-ai-title-prompt').disabled = !site?.id;
  $('site-ai-content-prompt').disabled = !site?.id;
  $('btn-save-site-ai').disabled = !site?.id;
}

function readSiteForm() {
  return {
    id: Number($('site-id').value || 0),
    sortOrder: Number($('site-sort-order').value || 0),
    name: $('site-name').value.trim(),
    url: $('site-url').value.trim(),
    kind: $('site-kind').value,
    renderMode: $('site-render').value,
    userAgent: readUserAgentValue(),
    refreshIntervalMin: Number($('site-interval').value || 15),
    maxArticles: Number($('site-max').value || 30),
    listSelector: $('site-list-sel').value.trim(),
    titleSelector: $('site-title-sel').value.trim(),
    contentSelector: $('site-content-sel').value.trim(),
    excludeKeywords: $('site-exclude-keywords').value.trim(),
    titleAiPrompt: $('site-ai-title-prompt').value.trim(),
    contentAiPrompt: $('site-ai-content-prompt').value.trim(),
    enabled: $('site-enabled').checked,
  };
}

const WIKI_LANG_NAMES = {
  ko: '한국어',
  en: 'English',
  ja: '日本語',
  zh: '中文',
  de: 'Deutsch',
  fr: 'Français',
  es: 'Español',
};
let wikiNameTouched = false;

function wikiLangFromUrl(rawUrl) {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    const parts = host.split('.');
    if (parts.length >= 3 && parts[1] === 'wikipedia') return parts[0];
  } catch (_) {
    // fallback
  }
  return 'ko';
}

function defaultWikiName(lang) {
  return `Wikipedia (${WIKI_LANG_NAMES[lang] || lang.toUpperCase()})`;
}

function fillWikiForm(site) {
  const lang = site?.url ? wikiLangFromUrl(site.url) : 'ko';
  wikiNameTouched = Boolean(site?.id);
  $('wiki-id').value = site?.id || '';
  $('wiki-sort-order').value = site?.sortOrder || '';
  $('wiki-lang').value = WIKI_LANG_NAMES[lang] ? lang : 'ko';
  $('wiki-name').value = site?.name || defaultWikiName(lang);
  $('wiki-enabled').checked = site ? !!site.enabled : true;
  $('btn-delete-wiki').hidden = !site?.id;
  $('wiki-delete-confirm-bar').hidden = true;
}

function readWikiForm() {
  const lang = $('wiki-lang').value || 'ko';
  return {
    id: Number($('wiki-id').value || 0),
    sortOrder: Number($('wiki-sort-order').value || 0),
    name: $('wiki-name').value.trim() || defaultWikiName(lang),
    url: `https://${lang}.wikipedia.org`,
    kind: 'wikipedia_random',
    renderMode: 'static',
    refreshIntervalMin: 60,
    maxArticles: 15,
    listSelector: '',
    titleSelector: '',
    contentSelector: '',
    excludeKeywords: '',
    titleAiPrompt: $('site-ai-title-prompt').value.trim(),
    contentAiPrompt: $('site-ai-content-prompt').value.trim(),
    enabled: $('wiki-enabled').checked,
  };
}

function renderCollectionSiteCheckboxes(selectedIds) {
  const container = $('col-sites-checklist');
  if (!container) return;
  const checkedSet = new Set((selectedIds || []).map(Number));
  const regularSites = sites.filter((s) => s.kind !== 'collection');
  if (!regularSites.length) {
    container.innerHTML = '<p class="muted" style="margin:4px 0;font-size:12px;">No regular sites registered yet.</p>';
    return;
  }
  container.innerHTML = regularSites.map((s) => `
    <label class="collection-site-item">
      <input type="checkbox" class="col-site-cb" value="${s.id}" ${checkedSet.has(s.id) ? 'checked' : ''} />
      <span>${escapeHtml(s.name)}</span>
      <span class="muted">(${s.unreadCount ?? 0} unread)</span>
    </label>
  `).join('');
}

function fillCollectionForm(site) {
  const cfg = site?.collectionConfig || { siteIds: [], readFilter: 'unread', includeKeywords: '', excludeKeywords: '', matchAllInclude: false, maxAgeHours: 0 };
  $('col-id').value = site?.id || '';
  $('col-sort-order').value = site?.sortOrder || '';
  $('col-name').value = site?.name || 'Unread Collection';
  $('col-read-filter').value = cfg.readFilter || 'unread';
  $('col-max-age').value = String(cfg.maxAgeHours || 0);
  $('col-max').value = site?.maxArticles || 40;
  $('col-include-keywords').value = cfg.includeKeywords || '';
  $('col-match-all').value = cfg.matchAllInclude ? 'all' : 'any';
  $('col-exclude-keywords').value = cfg.excludeKeywords || '';
  $('col-enabled').checked = site ? !!site.enabled : true;
  $('btn-delete-collection').hidden = !site?.id;
  $('col-delete-confirm-bar').hidden = true;
  const testBox = $('col-test-result');
  if (testBox) {
    testBox.hidden = true;
    testBox.classList.remove('error');
  }
  const initialIds = site?.id ? (cfg.siteIds || []) : sites.filter((s) => s.kind !== 'collection' && s.enabled).map((s) => s.id);
  renderCollectionSiteCheckboxes(initialIds);
}

function readCollectionForm() {
  const siteIds = Array.from(document.querySelectorAll('.col-site-cb:checked'))
    .map((el) => Number(el.value))
    .filter((id) => id > 0);
  return {
    id: Number($('col-id').value || 0),
    sortOrder: Number($('col-sort-order').value || 0),
    name: $('col-name').value.trim() || 'Collection',
    url: '',
    kind: 'collection',
    renderMode: 'static',
    refreshIntervalMin: 15,
    maxArticles: Number($('col-max').value || 40),
    titleAiPrompt: $('site-ai-title-prompt').value.trim(),
    contentAiPrompt: $('site-ai-content-prompt').value.trim(),
    collectionConfig: {
      siteIds,
      readFilter: $('col-read-filter').value || 'unread',
      includeKeywords: $('col-include-keywords').value.trim(),
      excludeKeywords: $('col-exclude-keywords').value.trim(),
      matchAllInclude: $('col-match-all').value === 'all',
      maxAgeHours: Number($('col-max-age').value || 0),
    },
    enabled: $('col-enabled').checked,
  };
}

async function selectSite(id) {
  selectedSiteId = id;
  selectedProxyId = null;
  const site = sites.find((s) => s.id === id);
  const isWiki = site?.kind === 'wikipedia_random';
  const isCollection = site?.kind === 'collection';
  setEditorMode(isWiki ? 'wiki' : isCollection ? 'collection' : 'site');
  if (document.querySelector('.tab.active')?.hidden) {
    setTab('articles');
  }
  renderSites();
  fillSiteForm(site);
  if (isWiki) {
    fillWikiForm(site);
  }
  if (isCollection) {
    fillCollectionForm(site);
  }
  $('selected-site-title').textContent = site ? site.name : 'Select a site';
  $('btn-refresh-site').disabled = !site;
  $('article-preview').innerHTML = '<p class="muted">Select an article to inspect its extracted glasses-ready text.</p>';
  if (!site || !backend()) return;
  try {
    const articles = await backend().ListArticles(id);
    renderArticles(articles || []);
  } catch (err) {
    showToast(`Failed to load articles: ${err}`, 'error');
  }
}

function slugifyProxyName(raw) {
  return String(raw || '')
    .toLowerCase()
    .trim()
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9_-]/g, '')
    .replace(/^[-_]+|[-_]+$/g, '');
}

function buildProxyEndpointUrl(baseUrl, slug) {
  if (!baseUrl || !slug) return '';
  const cleanBase = baseUrl.replace(/\/+$/, '');
  const token = (configState.apiToken || '').trim();
  const suffix = token ? `?token=${encodeURIComponent(token)}` : '';
  return `${cleanBase}/api/proxy/${slug}${suffix}`;
}

function updateProxyUrlBox() {
  const slug = slugifyProxyName($('proxy-slug').value);
  const box = $('proxy-url-box');
  if (!slug) {
    box.hidden = true;
    return;
  }
  box.hidden = false;
  $('proxy-path-preview').textContent = `/api/proxy/${slug}`;
  const lanBase = statusState.lanUrls?.[0] || statusState.localUrl || '';
  const tunnelBase = statusState.tunnelUrl || '';
  $('btn-copy-proxy-lan').disabled = !lanBase;
  $('btn-copy-proxy-tunnel').disabled = !tunnelBase;
}

function fillProxyForm(route) {
  proxySlugTouched = Boolean(route?.id);
  $('proxy-id').value = route?.id || '';
  $('proxy-preset').value = '';
  $('proxy-name').value = route?.name || '';
  $('proxy-slug').value = route?.slug || '';
  $('proxy-target-url').value = route?.targetUrl || '';
  $('proxy-methods').value = route?.methods || 'GET';
  $('proxy-cache-ttl').value = route?.cacheTtlSec ?? 0;
  $('proxy-min-interval').value = route?.minIntervalMs ?? 0;
  $('proxy-headers').value = route?.customHeaders || '';
  $('proxy-enabled').checked = route ? !!route.enabled : true;
  $('btn-delete-proxy').hidden = !route?.id;
  $('proxy-delete-confirm-bar').hidden = true;
  updateProxyUrlBox();
}

function readProxyForm() {
  return {
    id: Number($('proxy-id').value || 0),
    name: $('proxy-name').value.trim(),
    slug: slugifyProxyName($('proxy-slug').value),
    targetUrl: $('proxy-target-url').value.trim(),
    methods: $('proxy-methods').value,
    cacheTtlSec: Math.max(0, Number($('proxy-cache-ttl').value || 0)),
    minIntervalMs: Math.max(0, Number($('proxy-min-interval').value || 0)),
    customHeaders: $('proxy-headers').value.trim(),
    enabled: $('proxy-enabled').checked,
  };
}

function selectProxy(id) {
  selectedProxyId = id;
  selectedSiteId = null;
  setEditorMode('proxy');
  const route = proxyRoutes.find((p) => p.id === id) || null;
  fillProxyForm(route);
  renderSites();
  setTab('proxy');
}

function renderArticles(articles) {
  const list = $('article-list');
  if (!articles.length) {
    list.innerHTML = '<p class="muted" style="padding:12px;">No cached articles. Click "Refresh Now".</p>';
    return;
  }
  list.innerHTML = articles.map((a) => `
    <button type="button" class="list-item" data-aid="${a.id}">
      <div class="title">${a.isRead ? '✓ ' : ''}${a.aiTitle || a.hasAiContent ? '<span class="ai-badge">AI</span>' : ''}${escapeHtml(a.aiTitle || a.title)}</div>
      <div class="meta"><span>${a.siteName ? `${escapeHtml(a.siteName)} · ` : ''}${escapeHtml(a.publishedAt || a.fetchedAt || '')}</span><span>${a.hasImage ? 'IMG' : ''}</span></div>
    </button>
  `).join('');

  list.querySelectorAll('.list-item').forEach((el) => {
    el.addEventListener('click', async () => {
      list.querySelectorAll('.list-item').forEach((n) => n.classList.remove('active'));
      el.classList.add('active');
      $('article-preview').innerHTML = '<p class="muted">Extracting article body...</p>';
      try {
        const full = await backend().GetArticle(Number(el.dataset.aid));
        const displayTitle = full.aiTitle || full.title;
        const displayContent = full.aiContent || full.contentText || full.summary || '(empty)';
        const aiTag = full.aiContent ? '<span class="ai-badge">AI</span>' : '';
        $('article-preview').innerHTML = `
          <h4>${aiTag}${escapeHtml(displayTitle)}</h4>
          <div class="meta">${escapeHtml(full.publishedAt || '')} ${escapeHtml(full.url || '')}</div>
          <div>${escapeHtml(displayContent)}</div>
        `;
      } catch (err) {
        $('article-preview').innerHTML = `<p style="color:#b91c1c;">${escapeHtml(err)}</p>`;
      }
    });
  });
}

async function reloadAll() {
  if (!backend()) return;
  try {
    const [st, cfg, list, proxies, logs] = await Promise.all([
      backend().GetServerStatus(),
      backend().GetServerConfig(),
      backend().ListSites(),
      backend().ListProxyRoutes(),
      backend().GetLogs(),
    ]);
    renderStatus(st);
    renderTokenPreview(cfg);
    sites = list || [];
    proxyRoutes = proxies || [];
    renderSites();
    $('log-output').textContent = (logs || []).join('\n');
    if (editorMode === 'proxy' && selectedProxyId && proxyRoutes.some((p) => p.id === selectedProxyId)) {
      selectProxy(selectedProxyId);
    } else if (selectedSiteId && sites.some((s) => s.id === selectedSiteId)) {
      await selectSite(selectedSiteId);
    } else if (sites.length) {
      await selectSite(sites[0].id);
    } else if (proxyRoutes.length) {
      selectProxy(proxyRoutes[0].id);
    } else {
      selectedSiteId = null;
      selectedProxyId = null;
      setEditorMode('site');
      setTab('articles');
      $('selected-site-title').textContent = 'Select a site';
      $('btn-refresh-site').disabled = true;
      $('article-list').innerHTML = '';
      $('article-preview').innerHTML = '<p class="muted">Select an article to inspect its extracted glasses-ready text.</p>';
    }
  } catch (err) {
    showToast(`Failed to load gateway state: ${err}`, 'error');
  }
}

$('btn-toggle-server').addEventListener('click', async () => {
  if (!backend()) return;
  const btn = $('btn-toggle-server');
  btn.disabled = true;
  try {
    const wasRunning = !!statusState.running;
    const st = wasRunning ? await backend().StopServer() : await backend().StartServer();
    renderStatus(st);
    showToast(wasRunning ? 'Gateway server stopped' : `Gateway server started on port ${st.port}`, 'success');
  } catch (err) {
    showToast(String(err), 'error');
  } finally {
    btn.disabled = false;
  }
});

$('btn-toggle-tunnel').addEventListener('click', async () => {
  if (!backend()) return;
  const btn = $('btn-toggle-tunnel');
  btn.disabled = true;
  try {
    const wasRunning = !!statusState.tunnelRunning;
    if (!wasRunning) {
      $('tunnel-url').textContent = 'Starting...';
      $('tunnel-url').classList.remove('error-text');
    }
    const st = wasRunning ? await backend().StopTunnel() : await backend().StartTunnel();
    renderStatus(st);
    if (wasRunning) {
      showToast('Cloudflare Tunnel stopped', 'info');
    } else if (st.tunnelUrl) {
      showToast('Cloudflare Quick Tunnel ready', 'success');
    }
  } catch (err) {
    showToast(String(err), 'error');
    try {
      renderStatus(await backend().GetServerStatus());
    } catch (_) {
      // ignore secondary status refresh error
    }
  }
});

$('btn-copy-local').addEventListener('click', () => copyText(statusState.localUrl, 'Local URL'));
$('btn-copy-lan').addEventListener('click', () => copyText(statusState.lanUrls?.[0], 'LAN URL'));
$('btn-copy-tunnel').addEventListener('click', () => copyText(statusState.tunnelUrl, 'HTTPS Tunnel URL'));
$('btn-copy-token').addEventListener('click', () => copyText((configState.apiToken || '').trim(), 'API Token'));

$('btn-add-menu').addEventListener('click', () => {
  $('add-menu-dialog').showModal();
});

$('btn-close-add-menu').addEventListener('click', () => {
  $('add-menu-dialog').close();
});

$('add-menu-dialog').addEventListener('click', (e) => {
  if (e.target === $('add-menu-dialog')) {
    $('add-menu-dialog').close();
  }
});

$('btn-pick-site').addEventListener('click', () => {
  $('add-menu-dialog').close();
  selectedSiteId = null;
  selectedProxyId = null;
  setEditorMode('site');
  renderSites();
  fillSiteForm(null);
  setTab('edit');
  $('site-name').focus();
});

$('btn-pick-wiki').addEventListener('click', () => {
  $('add-menu-dialog').close();
  selectedSiteId = null;
  selectedProxyId = null;
  setEditorMode('wiki');
  renderSites();
  fillSiteForm(null);
  fillWikiForm(null);
  setTab('wiki');
  $('wiki-name').focus();
});

$('wiki-name').addEventListener('input', () => {
  wikiNameTouched = true;
});

$('wiki-lang').addEventListener('change', () => {
  if (!wikiNameTouched) {
    $('wiki-name').value = defaultWikiName($('wiki-lang').value);
  }
});

$('wiki-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!backend()) return;
  const data = readWikiForm();
  try {
    const isUpdate = !!data.id;
    const saved = isUpdate ? await backend().UpdateSite(data) : await backend().CreateSite(data);
    selectedSiteId = saved.id;
    await reloadAll();
    setTab('articles');
    showToast(isUpdate ? `Updated "${saved.name}"` : `Added "${saved.name}"`, 'success');
  } catch (err) {
    showToast(String(err), 'error');
  }
});

$('btn-delete-wiki').addEventListener('click', () => {
  const id = Number($('wiki-id').value || 0);
  if (!id) return;
  $('wiki-delete-confirm-bar').hidden = false;
});

$('btn-cancel-delete-wiki').addEventListener('click', () => {
  $('wiki-delete-confirm-bar').hidden = true;
});

$('btn-confirm-delete-wiki').addEventListener('click', async () => {
  const id = Number($('wiki-id').value || 0);
  if (!id || !backend()) return;
  try {
    await backend().DeleteSite(id);
    $('wiki-delete-confirm-bar').hidden = true;
    selectedSiteId = null;
    await reloadAll();
    setTab('articles');
    showToast('Wikipedia source deleted', 'info');
  } catch (err) {
    showToast(`Delete failed: ${err}`, 'error');
  }
});

$('btn-pick-collection').addEventListener('click', () => {
  $('add-menu-dialog').close();
  selectedSiteId = null;
  selectedProxyId = null;
  setEditorMode('collection');
  renderSites();
  fillSiteForm(null);
  fillCollectionForm(null);
  setTab('collection');
  $('col-name').focus();
});

$('btn-col-select-all').addEventListener('click', () => {
  document.querySelectorAll('.col-site-cb').forEach((cb) => { cb.checked = true; });
});

$('btn-col-clear-all').addEventListener('click', () => {
  document.querySelectorAll('.col-site-cb').forEach((cb) => { cb.checked = false; });
});

$('btn-test-collection').addEventListener('click', async () => {
  if (!backend()) return;
  const draft = readCollectionForm();
  const box = $('col-test-result');
  const btn = $('btn-test-collection');
  btn.disabled = true;
  box.hidden = false;
  box.classList.remove('error');
  box.textContent = 'Checking matching articles...';
  try {
    const res = await backend().TestSite(draft);
    if (res.error) {
      box.classList.add('error');
      box.textContent = `Error: ${res.error}`;
      return;
    }
    const list = res.articles || [];
    const lines = list.map((a, i) => `${i + 1}. [${a.siteName || 'Site'}] ${a.title}`).join('\n');
    box.textContent = `Matched ${list.length} article(s) (newest by collection time):\n${lines || '(no matches)'}`;
  } catch (err) {
    box.classList.add('error');
    box.textContent = `Error: ${err}`;
  } finally {
    btn.disabled = false;
  }
});

$('collection-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!backend()) return;
  const data = readCollectionForm();
  try {
    const isUpdate = !!data.id;
    const saved = isUpdate ? await backend().UpdateSite(data) : await backend().CreateSite(data);
    selectedSiteId = saved.id;
    await reloadAll();
    setTab('articles');
    showToast(isUpdate ? `Updated "${saved.name}"` : `Added "${saved.name}"`, 'success');
  } catch (err) {
    showToast(String(err), 'error');
  }
});

$('btn-delete-collection').addEventListener('click', () => {
  const id = Number($('col-id').value || 0);
  if (!id) return;
  $('col-delete-confirm-bar').hidden = false;
});

$('btn-cancel-delete-col').addEventListener('click', () => {
  $('col-delete-confirm-bar').hidden = true;
});

$('btn-confirm-delete-col').addEventListener('click', async () => {
  const id = Number($('col-id').value || 0);
  if (!id || !backend()) return;
  try {
    await backend().DeleteSite(id);
    $('col-delete-confirm-bar').hidden = true;
    selectedSiteId = null;
    await reloadAll();
    setTab('articles');
    showToast('Collection deleted', 'info');
  } catch (err) {
    showToast(`Delete failed: ${err}`, 'error');
  }
});

$('btn-pick-proxy').addEventListener('click', () => {
  $('add-menu-dialog').close();
  selectedSiteId = null;
  selectedProxyId = null;
  setEditorMode('proxy');
  renderSites();
  fillProxyForm(null);
  setTab('proxy');
  $('proxy-name').focus();
});

$('site-ua-preset').addEventListener('change', () => {
  syncUserAgentInput(true);
});

$('proxy-preset').addEventListener('change', (e) => {
  const preset = PROXY_PRESETS[e.target.value];
  if (!preset) return;
  $('proxy-name').value = preset.name;
  $('proxy-slug').value = preset.slug;
  $('proxy-target-url').value = preset.targetUrl;
  $('proxy-methods').value = preset.methods;
  $('proxy-cache-ttl').value = preset.cacheTtlSec;
  $('proxy-min-interval').value = preset.minIntervalMs;
  $('proxy-headers').value = preset.customHeaders;
  $('proxy-enabled').checked = preset.enabled;
  proxySlugTouched = true;
  updateProxyUrlBox();
});

$('proxy-name').addEventListener('input', () => {
  if (!proxySlugTouched) {
    $('proxy-slug').value = slugifyProxyName($('proxy-name').value);
    updateProxyUrlBox();
  }
});

$('proxy-slug').addEventListener('input', () => {
  proxySlugTouched = true;
  updateProxyUrlBox();
});

$('btn-copy-proxy-lan').addEventListener('click', () => {
  const slug = slugifyProxyName($('proxy-slug').value);
  const base = statusState.lanUrls?.[0] || statusState.localUrl || '';
  copyText(buildProxyEndpointUrl(base, slug), 'Proxy LAN URL');
});

$('btn-copy-proxy-tunnel').addEventListener('click', () => {
  const slug = slugifyProxyName($('proxy-slug').value);
  const base = statusState.tunnelUrl || '';
  copyText(buildProxyEndpointUrl(base, slug), 'Proxy Tunnel URL');
});

$('proxy-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!backend()) return;
  const data = readProxyForm();
  try {
    const isUpdate = !!data.id;
    const saved = isUpdate ? await backend().UpdateProxyRoute(data) : await backend().CreateProxyRoute(data);
    selectedProxyId = saved.id;
    editorMode = 'proxy';
    await reloadAll();
    showToast(isUpdate ? `Updated proxy "${saved.name}"` : `Added proxy "${saved.name}"`, 'success');
  } catch (err) {
    showToast(String(err), 'error');
  }
});

$('btn-delete-proxy').addEventListener('click', () => {
  const id = Number($('proxy-id').value || 0);
  if (!id) return;
  $('proxy-delete-confirm-bar').hidden = false;
});

$('btn-cancel-delete-proxy').addEventListener('click', () => {
  $('proxy-delete-confirm-bar').hidden = true;
});

$('btn-confirm-delete-proxy').addEventListener('click', async () => {
  const id = Number($('proxy-id').value || 0);
  if (!id || !backend()) return;
  try {
    await backend().DeleteProxyRoute(id);
    $('proxy-delete-confirm-bar').hidden = true;
    selectedProxyId = null;
    await reloadAll();
    showToast('CORS Proxy deleted', 'info');
  } catch (err) {
    showToast(`Delete failed: ${err}`, 'error');
  }
});

$('btn-refresh-site').addEventListener('click', async () => {
  if (!selectedSiteId || !backend()) return;
  const btn = $('btn-refresh-site');
  btn.disabled = true;
  btn.textContent = 'Refreshing...';
  try {
    const updated = await backend().RefreshSite(selectedSiteId);
    await reloadAll();
    showToast(`Refreshed ${updated.name} (${updated.articleCount} articles)`, 'success');
  } catch (err) {
    showToast(`Refresh failed: ${err}`, 'error');
    await reloadAll();
  } finally {
    btn.textContent = 'Refresh Now';
    btn.disabled = !selectedSiteId;
  }
});

async function refreshAllSites() {
  if (!backend()) return;
  const btn = $('btn-refresh-all-sites');
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Refreshing...';
  }
  try {
    const res = await backend().RefreshAllSites();
    await reloadAll();
    if (res.failed > 0) {
      showToast(`Refreshed ${res.succeeded}/${res.total} sites (${res.failed} failed)`, 'error');
    } else {
      showToast(`Refreshed all ${res.succeeded} enabled site(s)`, 'success');
    }
  } catch (err) {
    showToast(`Refresh all failed: ${err}`, 'error');
  } finally {
    const curBtn = $('btn-refresh-all-sites');
    if (curBtn) {
      curBtn.textContent = 'Refresh All';
      curBtn.disabled = !sites.some((s) => s.enabled);
    }
  }
}

$('btn-test-site').addEventListener('click', async () => {
  if (!backend()) return;
  const draft = readSiteForm();
  const box = $('test-result');
  if (!draft.url) {
    box.hidden = false;
    box.classList.add('error');
    box.textContent = 'Enter a site URL before testing.';
    showToast('Enter a URL first', 'error');
    return;
  }
  const btn = $('btn-test-site');
  btn.disabled = true;
  box.hidden = false;
  box.classList.remove('error');
  box.textContent = 'Testing fetch & parse...';
  try {
    const res = await backend().TestSite(draft);
    if (res.error) {
      box.classList.add('error');
      box.textContent = `Error: ${res.error}`;
      return;
    }
    const titles = (res.articles || []).map((a, i) => `${i + 1}. ${a.title}`).join('\n');
    box.textContent = `Detected Kind: ${res.detectedKind}\nFinal URL: ${res.finalUrl}\nFound ${res.articles?.length || 0} articles:\n${titles}\n\n--- First Article Sample ---\n${res.sampleContent || '(none)'}`;
  } catch (err) {
    box.classList.add('error');
    box.textContent = `Error: ${err}`;
  } finally {
    btn.disabled = false;
  }
});

$('site-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!backend()) return;
  const data = readSiteForm();
  try {
    const isUpdate = !!data.id;
    const saved = isUpdate ? await backend().UpdateSite(data) : await backend().CreateSite(data);
    selectedSiteId = saved.id;
    await reloadAll();
    setTab('articles');
    showToast(isUpdate ? `Updated "${saved.name}"` : `Added "${saved.name}"`, 'success');
  } catch (err) {
    showToast(String(err), 'error');
  }
});

$('btn-delete-site').addEventListener('click', () => {
  const id = Number($('site-id').value || 0);
  if (!id) return;
  $('delete-confirm-bar').hidden = false;
});

$('btn-cancel-delete').addEventListener('click', hideDeleteConfirm);

$('btn-confirm-delete').addEventListener('click', async () => {
  const id = Number($('site-id').value || 0);
  if (!id || !backend()) return;
  try {
    await backend().DeleteSite(id);
    hideDeleteConfirm();
    selectedSiteId = null;
    await reloadAll();
    setTab('articles');
    showToast('Site deleted', 'info');
  } catch (err) {
    showToast(`Delete failed: ${err}`, 'error');
  }
});

$('btn-clear-logs').addEventListener('click', () => {
  $('log-output').textContent = '';
});

$('site-ai-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!selectedSiteId || !backend()) return;
  const titlePrompt = $('site-ai-title-prompt').value.trim();
  const contentPrompt = $('site-ai-content-prompt').value.trim();
  const btn = $('btn-save-site-ai');
  btn.disabled = true;
  try {
    const updated = await backend().SaveSiteAIPrompts(selectedSiteId, titlePrompt, contentPrompt);
    const idx = sites.findIndex((s) => s.id === updated.id);
    if (idx >= 0) sites[idx] = updated;
    fillSiteForm(updated);
    showToast(`Saved AI prompts for "${updated.name}"`, 'success');
  } catch (err) {
    showToast(`Failed to save Site AI: ${err}`, 'error');
  } finally {
    btn.disabled = !selectedSiteId;
  }
});

function populateAIModels(models, selectedModel) {
  const sel = $('ai-model');
  const list = Array.isArray(models) ? [...models] : [];
  if (selectedModel && !list.includes(selectedModel)) {
    list.unshift(selectedModel);
  }
  if (!list.length) {
    sel.innerHTML = '<option value="">(Select model after Refresh)</option>';
    return;
  }
  sel.innerHTML = list.map((m) => `<option value="${escapeHtml(m)}">${escapeHtml(m)}</option>`).join('');
  if (selectedModel) {
    sel.value = selectedModel;
  }
}

function setAITestStatus(text, kind = '') {
  const el = $('ai-test-status');
  if (!el) return;
  if (!text) {
    el.hidden = true;
    el.textContent = '';
    el.className = 'ai-test-status';
    return;
  }
  el.hidden = false;
  el.textContent = text;
  el.className = `ai-test-status ${kind}`.trim();
}

$('btn-open-ai').addEventListener('click', async () => {
  if (!backend()) return;
  try {
    const cfg = await backend().GetAIConfig();
    $('ai-endpoint').value = cfg.endpoint || '';
    $('ai-api-key').value = cfg.apiKey || '';
    populateAIModels(cfg.model ? [cfg.model] : [], cfg.model || '');
    const cps = cfg.customPrompts || [];
    for (let i = 1; i <= 3; i += 1) {
      const cp = cps[i - 1] || {};
      $(`ai-cp${i}-name`).value = cp.name || '';
      $(`ai-cp${i}-prompt`).value = cp.prompt || '';
    }
    setAITestStatus('');
    $('ai-dialog').showModal();
  } catch (err) {
    showToast(`Failed to load AI config: ${err}`, 'error');
  }
});

$('btn-close-ai').addEventListener('click', () => $('ai-dialog').close());

$('btn-ai-refresh-models').addEventListener('click', async () => {
  if (!backend()) return;
  const endpoint = $('ai-endpoint').value.trim();
  const apiKey = $('ai-api-key').value.trim();
  if (!endpoint) {
    setAITestStatus('Enter an endpoint address (e.g. localhost:11434) first.', 'error');
    return;
  }
  const btn = $('btn-ai-refresh-models');
  const prevModel = $('ai-model').value;
  btn.disabled = true;
  btn.textContent = 'Loading...';
  setAITestStatus('Fetching model list...');
  try {
    const models = await backend().ListAIModels(endpoint, apiKey);
    populateAIModels(models || [], prevModel && models?.includes(prevModel) ? prevModel : (models?.[0] || ''));
    setAITestStatus(`Loaded ${models?.length || 0} model(s).`, 'ok');
  } catch (err) {
    setAITestStatus(`Failed to load models: ${err}`, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Refresh Models';
  }
});

$('btn-ai-test').addEventListener('click', async () => {
  if (!backend()) return;
  const endpoint = $('ai-endpoint').value.trim();
  const apiKey = $('ai-api-key').value.trim();
  const model = $('ai-model').value.trim();
  if (!endpoint) {
    setAITestStatus('Enter an endpoint address first.', 'error');
    return;
  }
  if (!model) {
    setAITestStatus('Refresh and select a model before testing.', 'error');
    return;
  }
  const btn = $('btn-ai-test');
  btn.disabled = true;
  btn.textContent = 'Testing...';
  setAITestStatus('Testing AI connection...');
  try {
    const res = await backend().TestAIConnection(endpoint, apiKey, model);
    if (res.ok) {
      setAITestStatus(`OK (${res.model}, ${res.latencyMs}ms): ${res.reply || 'Connected'}`, 'ok');
    } else {
      setAITestStatus(`Failed: ${res.error || 'Unknown error'}`, 'error');
    }
  } catch (err) {
    setAITestStatus(`Failed: ${err}`, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Test Connection';
  }
});

$('ai-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!backend()) return;
  const cfg = {
    endpoint: $('ai-endpoint').value.trim(),
    apiKey: $('ai-api-key').value.trim(),
    model: $('ai-model').value.trim(),
    customPrompts: [1, 2, 3].map((i) => ({
      index: i,
      name: $(`ai-cp${i}-name`).value.trim(),
      prompt: $(`ai-cp${i}-prompt`).value.trim(),
    })),
  };
  try {
    await backend().SaveAIConfig(cfg);
    $('ai-dialog').close();
    showToast('AI settings saved', 'success');
  } catch (err) {
    showToast(`Failed to save AI settings: ${err}`, 'error');
  }
});

$('btn-open-settings').addEventListener('click', async () => {
  if (!backend()) return;
  try {
    const cfg = await backend().GetServerConfig();
    renderTokenPreview(cfg);
    $('cfg-host').value = cfg.host || '0.0.0.0';
    $('cfg-port').value = cfg.port || 4174;
    $('cfg-token').value = cfg.apiToken || '';
    $('cfg-chrome').value = cfg.chromePath || '';
    $('cfg-idle-min').value = typeof cfg.idlePauseMinutes === 'number' ? cfg.idlePauseMinutes : 10;
    $('cfg-allow-private').checked = !!cfg.allowPrivateNetwork;
    $('cfg-autostart').checked = !!cfg.autoStartServer;
    $('cfg-launch-login').checked = !!cfg.launchAtLogin;
    $('cfg-enable-pwa').checked = !!cfg.enablePwa;
    $('settings-dialog').showModal();
  } catch (err) {
    showToast(`Failed to load settings: ${err}`, 'error');
  }
});

$('btn-close-settings').addEventListener('click', () => $('settings-dialog').close());

$('btn-gen-token').addEventListener('click', async () => {
  if (!backend()) return;
  $('cfg-token').value = await backend().GenerateAPIToken();
});

$('btn-copy-cfg-token').addEventListener('click', () => {
  const val = $('cfg-token').value.trim();
  if (!val) {
    showToast('No API token to copy', 'info');
    return;
  }
  copyText(val, 'API Token');
});

$('settings-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!backend()) return;
  const prevHost = configState.host;
  const prevPort = configState.port;
  const nextCfg = {
    host: $('cfg-host').value.trim() || '0.0.0.0',
    port: Number($('cfg-port').value || 4174),
    apiToken: $('cfg-token').value.trim(),
    chromePath: $('cfg-chrome').value.trim(),
    idlePauseMinutes: Math.max(0, Number($('cfg-idle-min').value || 0)),
    allowPrivateNetwork: $('cfg-allow-private').checked,
    autoStartServer: $('cfg-autostart').checked,
    launchAtLogin: $('cfg-launch-login').checked,
    enablePwa: $('cfg-enable-pwa').checked,
  };
  try {
    const saved = await backend().SaveServerConfig(nextCfg);
    renderTokenPreview(saved);
    $('settings-dialog').close();
    const st = await backend().GetServerStatus();
    renderStatus(st);
    const endpointChanged = st.running && (prevHost !== saved.host || prevPort !== saved.port);
    showToast(
      endpointChanged
        ? `Settings saved & server restarted on ${saved.host}:${saved.port}`
        : 'Server settings saved',
      'success',
    );
  } catch (err) {
    showToast(String(err), 'error');
    try {
      renderStatus(await backend().GetServerStatus());
    } catch (_) {
      // ignore secondary status refresh error
    }
  }
});

window.runtime?.EventsOn?.('gateway:log', (line) => {
  const el = $('log-output');
  if (!el) return;
  el.textContent = el.textContent ? `${el.textContent}\n${line}` : line;
  el.scrollTop = el.scrollHeight;
});

window.runtime?.EventsOn?.('gateway:status', (st) => {
  if (st) renderStatus(st);
});

window.addEventListener('DOMContentLoaded', () => {
  setTimeout(reloadAll, 150);
});
