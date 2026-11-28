let S = { games: [], collections: [], settings: {}, refreshing: false, updatedAt: null, disk: [], today: 0 };
let view = 'library', filter = 'all', genre = '', query = '', sel = null, lastSig = '';
const $ = id => document.getElementById(id);
const gameById = id => S.games.find(g => g.id === id);
const allTags = g => [...(g.genres || []), ...(g.tags || [])];

// ---------- filters ----------
function predFor(key) {
  if (key === 'all') return g => !g.hidden;
  if (key === 'fav') return g => !g.hidden && g.favorite;
  if (key === 'running') return g => g.running;
  if (key === 'never') return g => !g.hidden && !g.lastPlayed && !g.playtime;
  if (key === 'backlog') return g => !g.hidden && g.status === 'backlog';
  if (key === 'dupe') return g => !g.hidden && g.dupe;
  if (key === 'hidden') return g => g.hidden;
  if (key.startsWith('src:')) return g => !g.hidden && g.source === key.slice(4);
  if (key.startsWith('col:')) return g => !g.hidden && g.collections.includes(key.slice(4));
  return () => true;
}
function renderChips() {
  const defs = [['all', 'All'], ['fav', 'Favorites'], ['running', 'Running'], ['never', 'Never played'], ['backlog', 'Backlog'], ['dupe', 'Duplicates']];
  for (const s of [...new Set(S.games.map(g => g.source))]) defs.push(['src:' + s, srcLabel(s)]);
  for (const c of S.collections) defs.push(['col:' + c.id, c.name, c.id]);
  defs.push(['hidden', 'Hidden']);
  const always = new Set(['all', 'fav', 'running']);
  const nodes = [];
  for (const [key, label, colId] of defs) {
    const n = S.games.filter(predFor(key)).length;
    if (!n && !always.has(key) && !colId && filter !== key) continue;
    nodes.push(h('button', { class: 'chip' + (filter === key ? ' on' : ''), onclick: () => { filter = key; render(true); },
      oncontextmenu: colId ? e => { e.preventDefault(); api.send('ctx:collection', colId); } : null }, label, h('small', { text: n })));
  }
  nodes.push(h('button', { class: 'chip add', title: 'New collection', onclick: () => askText('New collection name', '', name => A('col:add', name)) }, '+'));
  $('chips').replaceChildren(...nodes);
}
function renderGenres() {
  const set = new Set();
  for (const g of S.games) if (!g.hidden) allTags(g).forEach(t => set.add(t));
  const opts = ['', ...[...set].sort()];
  const sel_ = $('genreSel');
  sel_.replaceChildren(...opts.map(o => h('option', { value: o, text: o || 'All genres / tags' })));
  sel_.value = set.has(genre) ? genre : (genre = '');
  sel_.hidden = set.size === 0;
}

// ---------- cards / rows ----------
function sinceText(ts) { return ts ? `started ${ago(ts)}` : 'running'; }
function bgUrl(g) { return g.cover || (g.source === 'steam' && g.appid ? `https://cdn.cloudflare.steamstatic.com/steam/apps/${g.appid}/header.jpg` : ''); }
function setBg(g) {
  const u = bgUrl(g), bg = $('bg');
  if (u) { bg.style.backgroundImage = `url("${u}")`; bg.classList.add('on'); } else bg.classList.remove('on');
}
function activate(g) { g.running ? A('game:focus', g.id) : A('game:launch', g.id); }
const ctx = (g, e) => { e.preventDefault(); api.send('ctx:game', g.id); };

function card(g) {
  const play = fmtPlay(g.playtime);
  return h('div', { class: 'card' + (g.running ? ' running' : '') + (g.hidden ? ' hid' : '') + (sel === g.id ? ' sel' : ''), 'data-id': g.id, title: g.name,
      onclick: () => { sel = g.id; activate(g); }, oncontextmenu: e => ctx(g, e), onmouseenter: () => setBg(g) },
    coverEl(g), h('div', { class: 'shade' }),
    h('div', { class: 'tl' }, g.running ? h('span', { class: 'pill' + (g.suspended ? ' sus' : ''), text: g.suspended ? 'SUSPENDED' : 'RUNNING' }) : null,
      g.needsUpdate ? h('span', { class: 'badge upd', text: g.downloadPct != null ? `Updating ${g.downloadPct}%` : 'Updating' }) : null,
      g.dupe ? h('span', { class: 'badge dupe', text: 'Duplicate' }) : null),
    h('div', { class: 'tr' + (g.favorite ? ' keep' : '') },
      h('button', { class: 'mini', title: 'Details', onclick: e => { e.stopPropagation(); openDetail(g.id); } }, 'ⓘ'),
      h('button', { class: 'mini' + (g.favorite ? ' on' : ''), title: 'Favorite', onclick: e => { e.stopPropagation(); A('game:fav', g.id); } }, g.favorite ? '★' : '☆')),
    h('div', { class: 'go' }, g.running ? h('div', { class: 'stop', text: 'Open window' }) : h('div', { class: 'play', text: '▶' })),
    h('div', { class: 'info' }, h('b', { text: g.name }),
      h('div', { class: 'm' }, h('span', { class: 'badge ' + g.source, text: srcLabel(g.source) }), g.status ? h('span', { class: 'badge', text: STATUS_LABEL[g.status] }) : null,
        play ? h('span', { class: 'badge', text: play }) : null)),
    g.downloadPct != null ? h('div', { class: 'prog' }, h('i', { style: `width:${g.downloadPct}%` })) : null);
}
function listRow(g) {
  return h('div', { class: 'lrow' + (g.running ? ' running' : '') + (sel === g.id ? ' sel' : ''), 'data-id': g.id,
      onclick: () => { sel = g.id; activate(g); }, oncontextmenu: e => ctx(g, e) },
    h('div', { class: 'thumb' }, coverEl(g, true)),
    h('div', { class: 'nm' }, h('b', { text: g.name }), h('small', {}, h('span', { class: 'badge ' + g.source, text: srcLabel(g.source) }), g.running ? ' ● running' : '', g.needsUpdate ? ' · updating' : '')),
    h('div', { class: 'dim', text: allTags(g).slice(0, 3).join(', ') }),
    h('div', { class: 'dim', text: fmtPlay(g.playtime) || '—' }),
    h('div', { class: 'dim', text: g.lastPlayed ? ago(g.lastPlayed) : 'never' }),
    h('div', { class: 'dim', text: fmtSize(g.sizeOnDisk) || '—' }),
    h('div', { class: 'acts' },
      h('button', { class: 'btn sm', onclick: e => { e.stopPropagation(); openDetail(g.id); } }, 'Details'),
      g.running ? h('button', { class: 'btn sm danger', onclick: e => { e.stopPropagation(); A('game:close', g.id); } }, 'Close')
        : h('button', { class: 'btn sm primary', onclick: e => { e.stopPropagation(); A('game:launch', g.id); } }, '▶ Play')));
}

function visibleGames() {
  let list = S.games.filter(predFor(filter));
  if (genre) list = list.filter(g => allTags(g).includes(genre));
  const q = query.trim();
  if (q) {
    const scored = [];
    for (const g of list) {
      const a = fuzzy(q, g.name), b = fuzzy(q, allTags(g).join(' '));
      const s = a >= 0 ? a + 500 : b >= 0 ? b : -1;
      if (s >= 0) scored.push([g, s]);
    }
    return scored.sort((x, y) => y[1] - x[1]).map(x => x[0]);
  }
  return sortGames(list, S.settings.sortBy);
}

function renderGrid(force) {
  const list = visibleGames();
  const sig = JSON.stringify([filter, genre, query, S.settings.sortBy, S.settings.viewMode, sel, list.map(g => [g.id, g.running, g.suspended, g.favorite, g.hidden, g.status, g.needsUpdate, g.downloadPct, g.name, g.cover, Math.round(g.playtime / 6), g.collections.join(), g.dupe])]);
  if (!force && sig === lastSig) return;
  lastSig = sig;
  const grid = $('grid');
  grid.className = S.settings.viewMode === 'list' ? 'list' : '';
  grid.replaceChildren(...list.map(S.settings.viewMode === 'list' ? listRow : card));
  const empty = list.length === 0;
  $('empty').hidden = !empty;
  if (empty) {
    $('emptyTitle').textContent = S.games.length ? 'No games match' : 'No games found';
    $('emptySub').textContent = S.games.length ? 'Try another filter or search.' : 'Install something on Steam, Epic or GOG — or add a folder in Settings.';
  }
}

let U = { status: 'idle', version: null, progress: 0, error: null }; // app self-update state from the main process
function updateStrip() {
  const st = U.status;
  if (!['available', 'downloading', 'ready'].includes(st)) return null;
  const title = st === 'available' ? `Game Switcher ${U.version} is available` : st === 'downloading' ? `Downloading update… ${U.progress}%` : 'Update downloaded — restart to finish';
  const btn = st === 'available' ? h('button', { class: 'btn sm primary', onclick: () => A('update:download') }, 'Download update')
    : st === 'ready' ? h('button', { class: 'btn sm primary', onclick: () => A('update:install') }, 'Restart & update') : null;
  return h('div', { class: 'strip upd' }, h('div', { class: 'meta' }, h('b', { text: title }), h('small', { text: `You're on v${S.version || ''}` })), h('div', { class: 'acts' }, btn));
}
function renderNow() {
  const nodes = [];
  const us = updateStrip(); if (us) nodes.push(us);
  const run = S.games.filter(g => g.running);
  for (const g of run) {
    nodes.push(h('div', { class: 'strip' + (g.suspended ? ' sus' : '') },
      h('div', { class: 'thumb' }, coverEl(g, true)),
      h('div', { class: 'meta' }, h('b', { text: g.name }),
        h('small', { text: `${g.suspended ? 'Suspended (frozen)' : 'Now playing'} · ${sinceText(g.runningSince)} · ${g.ramMB} MB RAM${g.suspended ? '' : ` · CPU ${g.cpu}%`}` })),
      h('div', { class: 'acts' },
        h('button', { class: 'btn sm', onclick: () => A('game:focus', g.id) }, 'Bring to front'),
        g.suspended ? h('button', { class: 'btn sm', onclick: () => A('game:resume', g.id) }, '▶ Resume')
          : h('button', { class: 'btn sm', title: 'Freeze it to free CPU/GPU — resume any time', onclick: () => A('game:suspend', g.id) }, '❚❚ Suspend'),
        h('button', { class: 'btn sm danger', onclick: () => A('game:close', g.id) }, 'Close ' + g.name))));
  }
  if (run.length > 1) nodes.push(h('div', { style: 'text-align:right;margin:-4px 0 12px' }, h('button', { class: 'btn sm danger', onclick: () => A('games:closeAll') }, 'Close all running games')));
  const upd = S.games.filter(g => g.needsUpdate);
  if (upd.length) nodes.push(h('div', { class: 'strip upd' },
    h('div', { class: 'meta' }, h('b', { text: `${upd.length} game${upd.length > 1 ? 's' : ''} updating` }),
      h('small', { text: upd.slice(0, 4).map(g => g.name + (g.downloadPct != null ? ` ${g.downloadPct}%` : '')).join(' · ') })),
    h('div', { class: 'acts' }, h('button', { class: 'btn sm', onclick: () => A('games:updateAll') }, 'Open Steam downloads'))));
  $('now').replaceChildren(...nodes);
}

function renderFoot() {
  const n = S.games.length;
  const left = h('span', {}, `${n} games`, ...S.disk.map(d => h('span', { class: d.free < S.settings.lowDiskGB * 1e9 ? 'low' : '', text: ` · ${d.root} ${(d.free / 1e9).toFixed(0)} GB free` })));
  $('foot').replaceChildren(left, h('span', { text: `Today ${fmtDur(S.today)} · ${S.settings.autoRefresh ? 'auto-refresh on · ' : ''}last scan ${ago(S.updatedAt)}` }));
}

const TABS = [['library', 'Library'], ['stats', 'Stats'], ['cleanup', 'Cleanup']];
function renderTabs() {
  $('tabs').replaceChildren(...TABS.map(([k, l]) => h('button', { class: 'tab' + (view === k ? ' on' : ''), onclick: () => setView(k) }, l)));
}
function setView(v) {
  view = v;
  for (const [k] of TABS) $('view-' + k).hidden = k !== v;
  renderTabs();
  if (v === 'stats') renderStats(true);
  if (v === 'cleanup') renderCleanup();
  if (v === 'library') render(true);
}

function render(force) {
  renderChips(); renderGenres(); renderNow(); renderFoot();
  if (view === 'library') renderGrid(force);
  $('refresh').disabled = S.refreshing;
  $('refresh').firstChild.className = S.refreshing ? 'spin' : '';
  $('refreshLbl').textContent = S.refreshing ? 'Scanning…' : 'Refresh';
  $('miniBtn').classList.toggle('on', !!S.settings.miniWidget);
  $('sortSel').value = S.settings.sortBy;
  $('sizeRange').value = S.settings.gridSize;
  $('vGrid').classList.toggle('on', S.settings.viewMode !== 'list');
  $('vList').classList.toggle('on', S.settings.viewMode === 'list');
}

// ---------- random pick ----------
function randomGame(skip) {
  const cand = S.games.filter(g => !g.hidden && !g.running && g.id !== skip);
  if (!cand.length) return toast('Nothing to pick from');
  let pool = cand.filter(g => g.status === 'backlog' || (!g.lastPlayed && !g.playtime));
  if (!pool.length) pool = cand;
  const g = pool[Math.floor(Math.random() * pool.length)];
  setBg(g);
  const close = () => scrim.remove();
  const scrim = h('div', { class: 'modal-scrim', onmousedown: e => { if (e.target === scrim) close(); } },
    h('div', { class: 'modal', style: 'width:300px;text-align:center' },
      h('div', { style: 'position:relative;width:150px;height:225px;margin:0 auto;border-radius:14px;overflow:hidden' }, coverEl(g)),
      h('h3', { text: g.name }), h('small', { style: 'color:var(--muted)', text: g.status === 'backlog' ? 'From your backlog' : (!g.lastPlayed ? 'You haven\'t played this yet' : 'Random pick') }),
      h('div', { class: 'row', style: 'justify-content:center' },
        h('button', { class: 'btn sm', onclick: () => { close(); randomGame(g.id); } }, '🎲 Another'),
        h('button', { class: 'btn sm primary', onclick: () => { close(); A('game:launch', g.id); } }, '▶ Play'))));
  document.body.append(scrim);
}

// ---------- first-run tour ----------
const TOUR = [
  ['🎮', 'Welcome to Game Switcher', 'All your Steam, Epic, GOG and Xbox games in one place — plus any folder or .exe you add. The list updates itself when you install or remove games.'],
  ['🔀', 'Switching is safe', 'Start a game while another is running and you\'ll be asked to close it, suspend it (freeze it to free CPU/GPU), or keep it open. You can remember the answer per game.'],
  ['⌨️', 'Live in the tray', 'Click the tray icon — or press Ctrl+Alt+G even over a fullscreen game — for the quick switcher. Ctrl+Alt+→ cycles through running games.'],
  ['✨', 'Make it yours', 'Collections, tags, notes, launch profiles, stats and themes are all in the details panel (ⓘ) and Settings (⚙). Right-click any game for quick actions.'],
];
let tourStep = 0, tourShown = false;
function maybeTour() {
  if (tourShown || S.settings.onboarded === undefined || S.settings.onboarded) return;
  tourShown = true; tourStep = 0; renderTour();
}
function renderTour() {
  const t = $('tour'); t.hidden = false;
  const [ic, title, body] = TOUR[tourStep];
  const last = tourStep === TOUR.length - 1;
  const finish = () => { t.hidden = true; A('settings:set', { onboarded: true }); };
  t.replaceChildren(h('div', { class: 'tourcard' }, h('div', { class: 'ic', text: ic }), h('h2', { text: title }), h('p', { text: body }),
    h('div', { class: 'foot' }, h('div', { class: 'dots' }, TOUR.map((_, i) => h('i', { class: i === tourStep ? 'on' : '' }))),
      h('div', { style: 'display:flex;gap:8px' }, last ? null : h('button', { class: 'btn sm', onclick: finish }, 'Skip'),
        h('button', { class: 'btn primary sm', onclick: () => { last ? finish() : (tourStep++, renderTour()); } }, last ? 'Get started' : 'Next')))));
}

// ---------- wiring ----------
$('refresh').onclick = () => A('games:refresh');
$('updBtn').onclick = () => A('games:updateAll');
$('settingsBtn').onclick = () => openSettings(true);
$('miniBtn').onclick = () => api.send('ui:toggle-mini');
$('bpBtn').onclick = () => A('ui:bigpicture');
$('randomBtn').onclick = () => randomGame();
$('q').oninput = e => { query = e.target.value; if (view !== 'library') setView('library'); else renderGrid(true); };
$('genreSel').onchange = e => { genre = e.target.value; renderGrid(true); };
$('sortSel').onchange = e => A('settings:set', { sortBy: e.target.value });
$('vGrid').onclick = () => A('settings:set', { viewMode: 'grid' });
$('vList').onclick = () => A('settings:set', { viewMode: 'list' });
let sizeT;
$('sizeRange').oninput = e => { document.documentElement.style.setProperty('--card-w', e.target.value + 'px'); clearTimeout(sizeT); sizeT = setTimeout(() => A('settings:set', { gridSize: Number(e.target.value) }), 300); };

let lastStatsFetch = 0;
function onState() {
  applyTheme(S.settings);
  document.documentElement.style.setProperty('--card-w', S.settings.gridSize + 'px');
  render();
  renderDetailLive(); syncSettings(); maybeTour();
  if ((view === 'stats' || view === 'cleanup') && Date.now() - lastStatsFetch > 10000) { lastStatsFetch = Date.now(); view === 'stats' ? renderStats(true) : renderCleanup(); }
}
window.addEventListener('DOMContentLoaded', () => {
  api.on('state', s => { S = s; onState(); });
  api.on('toast', toast);
  api.on('update', u => { U = u; renderNow(); syncSettings(); });
  A('update:state').then(u => { U = u; renderNow(); });
  api.on('sfx', k => sfx(k, S.settings.sounds));
  api.on('ui:detail', id => { setView('library'); openDetail(id); });
  api.on('ui:fullscreen', on => document.body.classList.toggle('bp', on));
  api.on('ui:rename-collection', id => { const c = S.collections.find(x => x.id === id); if (c) askText('Rename collection', c.name, v => A('col:rename', id, v)); });
  A('state:get').then(s => { S = s; renderTabs(); onState(); });
  setInterval(() => { renderFoot(); renderNow(); }, 30000);
});

// hooks used by the screenshot test harness
window.__gs = {
  setView, openDetail: id => openDetail(id), closeDetail: () => closeDetail(), openSettings: b => openSettings(b),
  setViewMode: async m => { await A('settings:set', { viewMode: m }); },
};
