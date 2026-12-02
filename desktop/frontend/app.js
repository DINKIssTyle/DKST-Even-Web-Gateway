const backend = () => window.go?.main?.App;

let sites = [];
let selectedSiteId = null;
let statusState = {};
let configState = {};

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
  badge.textContent = st.running ? 'RUNNING' : 'STOPPED';
  badge.className = `badge ${st.running ? 'on' : 'off'}`;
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
  const refreshAllBtn = $('btn-refresh-all');
  if (refreshAllBtn) {
    refreshAllBtn.disabled = !sites.some((s) => s.enabled);
  }
  if (!sites.length) {
    container.innerHTML = '<p class="muted" style="padding:12px;">No sites registered yet. Click "+ Add Site" to start.</p>';
    return;
  }
  container.innerHTML = sites.map((s, idx) => `
    <div class="list-item ${s.id === selectedSiteId ? 'active' : ''}" data-id="${s.id}" draggable="true" role="button" tabindex="0">
      <div class="list-item-row">
        <span class="drag-handle" title="Drag to reorder" aria-hidden="true">⠿</span>
        <div class="list-item-main">
          <div class="title">${escapeHtml(s.name)} ${s.enabled ? '' : '<span class="muted">(off)</span>'}</div>
          <div class="meta">
            <span>${escapeHtml(s.kind)} · ${s.articleCount} articles</span>
            <span>${s.renderMode === 'browser' ? 'Chrome' : 'HTTP'}</span>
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

  container.querySelectorAll('.list-item').forEach((el) => {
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

function fillSiteForm(site) {
  $('site-id').value = site?.id || '';
  $('site-sort-order').value = site?.sortOrder || '';
  $('site-name').value = site?.name || '';
  $('site-url').value = site?.url || '';
  $('site-kind').value = site?.kind || 'auto';
  $('site-render').value = site?.renderMode || 'static';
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
}

function readSiteForm() {
  return {
    id: Number($('site-id').value || 0),
    sortOrder: Number($('site-sort-order').value || 0),
    name: $('site-name').value.trim(),
    url: $('site-url').value.trim(),
    kind: $('site-kind').value,
    renderMode: $('site-render').value,
    refreshIntervalMin: Number($('site-interval').value || 15),
    maxArticles: Number($('site-max').value || 30),
    listSelector: $('site-list-sel').value.trim(),
    titleSelector: $('site-title-sel').value.trim(),
    contentSelector: $('site-content-sel').value.trim(),
    excludeKeywords: $('site-exclude-keywords').value.trim(),
    enabled: $('site-enabled').checked,
  };
}

async function selectSite(id) {
  selectedSiteId = id;
  const site = sites.find((s) => s.id === id);
  renderSites();
  fillSiteForm(site);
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

function renderArticles(articles) {
  const list = $('article-list');
  if (!articles.length) {
    list.innerHTML = '<p class="muted" style="padding:12px;">No cached articles. Click "Refresh Now".</p>';
    return;
  }
  list.innerHTML = articles.map((a) => `
    <button type="button" class="list-item" data-aid="${a.id}">
      <div class="title">${a.isRead ? '✓ ' : ''}${escapeHtml(a.title)}</div>
      <div class="meta"><span>${escapeHtml(a.publishedAt || '')}</span><span>${a.hasImage ? 'IMG' : ''}</span></div>
    </button>
  `).join('');

  list.querySelectorAll('.list-item').forEach((el) => {
    el.addEventListener('click', async () => {
      list.querySelectorAll('.list-item').forEach((n) => n.classList.remove('active'));
      el.classList.add('active');
      $('article-preview').innerHTML = '<p class="muted">Extracting article body...</p>';
      try {
        const full = await backend().GetArticle(Number(el.dataset.aid));
        $('article-preview').innerHTML = `
          <h4>${escapeHtml(full.title)}</h4>
          <div class="meta">${escapeHtml(full.publishedAt || '')} ${escapeHtml(full.url || '')}</div>
          <div>${escapeHtml(full.contentText || full.summary || '(empty)')}</div>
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
    const [st, cfg, list, logs] = await Promise.all([
      backend().GetServerStatus(),
      backend().GetServerConfig(),
      backend().ListSites(),
      backend().GetLogs(),
    ]);
    renderStatus(st);
    renderTokenPreview(cfg);
    sites = list || [];
    renderSites();
    $('log-output').textContent = (logs || []).join('\n');
    if (selectedSiteId && sites.some((s) => s.id === selectedSiteId)) {
      await selectSite(selectedSiteId);
    } else if (sites.length) {
      await selectSite(sites[0].id);
    } else {
      selectedSiteId = null;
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

$('btn-new-site').addEventListener('click', () => {
  selectedSiteId = null;
  renderSites();
  fillSiteForm(null);
  setTab('edit');
  $('site-name').focus();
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

$('btn-refresh-all').addEventListener('click', async () => {
  if (!backend()) return;
  const btn = $('btn-refresh-all');
  btn.disabled = true;
  btn.textContent = 'Refreshing...';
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
    btn.textContent = 'Refresh All';
    btn.disabled = !sites.some((s) => s.enabled);
  }
});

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

$('btn-open-settings').addEventListener('click', async () => {
  if (!backend()) return;
  try {
    const cfg = await backend().GetServerConfig();
    renderTokenPreview(cfg);
    $('cfg-host').value = cfg.host || '0.0.0.0';
    $('cfg-port').value = cfg.port || 4174;
    $('cfg-token').value = cfg.apiToken || '';
    $('cfg-chrome').value = cfg.chromePath || '';
    $('cfg-allow-private').checked = !!cfg.allowPrivateNetwork;
    $('cfg-autostart').checked = !!cfg.autoStartServer;
    $('cfg-launch-login').checked = !!cfg.launchAtLogin;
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
    allowPrivateNetwork: $('cfg-allow-private').checked,
    autoStartServer: $('cfg-autostart').checked,
    launchAtLogin: $('cfg-launch-login').checked,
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
