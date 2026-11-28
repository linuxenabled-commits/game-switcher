let S = { games: [], settings: {}, refreshing: false, updatedAt: null, today: 0 };
let query = '', selId = null;
const $ = id => document.getElementById(id);
const act = g => (g.running ? A('game:focus', g.id) : A('game:launch', g.id));
const ctx = (g, e) => { e.preventDefault(); api.send('ctx:game', g.id); };
const tip = g => `${g.name}\n${g.playtime ? fmtPlay(g.playtime) + ' · ' : ''}last played ${g.lastPlayed ? ago(g.lastPlayed) : 'never'}`;

function row(g) {
  const sub = g.running ? `${g.suspended ? 'Suspended' : 'Running'} · ${ago(g.runningSince).replace(' ago', '')}`
    : g.needsUpdate ? `Updating${g.downloadPct != null ? ' ' + g.downloadPct + '%' : '…'}`
    : srcLabel(g.source) + (g.lastPlayed ? ' · ' + ago(g.lastPlayed) : '');
  return h('div', { class: 'row' + (g.running ? ' running' : '') + (selId === g.id ? ' sel' : ''), 'data-id': g.id, title: tip(g),
      onclick: () => act(g), oncontextmenu: e => ctx(g, e) },
    h('div', { class: 'thumb' }, coverEl(g, true), g.running ? h('span', { class: 'dot' + (g.suspended ? ' sus' : '') }) : null),
    h('div', { class: 'meta' }, h('b', {}, g.name, g.favorite ? h('span', { class: 'star', text: '★' }) : null),
      h('small', { class: g.running ? 'on' : g.needsUpdate ? 'upd' : '', text: sub })),
    h('div', { class: 'acts' }, g.running ? [
      g.suspended ? h('button', { class: 'act sec2', title: 'Resume', onclick: e => { e.stopPropagation(); A('game:resume', g.id); } }, '▶')
        : h('button', { class: 'act sec2', title: 'Suspend (free CPU/GPU)', onclick: e => { e.stopPropagation(); A('game:suspend', g.id); } }, '❚❚'),
      h('button', { class: 'act stop', onclick: e => { e.stopPropagation(); A('game:close', g.id); } }, 'Close')]
      : h('button', { class: 'act' }, 'Play')));
}
const tile = g => h('button', { class: 'tile' + (g.running ? ' running' : ''), title: tip(g), onclick: () => act(g), oncontextmenu: e => ctx(g, e) },
  h('div', { class: 'tcov' }, coverEl(g, true)), h('span', { text: g.name }));
const sec = label => h('div', { class: 'sec', text: label });

function render() {
  applyTheme(S.settings);
  $('shell').classList.toggle('compact', !!S.settings.compactTray);
  $('mini').classList.toggle('on', !!S.settings.miniWidget);
  const q = query.trim();
  const vis = S.games.filter(g => !g.hidden);
  let nodes = [];
  if (q) {
    nodes = vis.map(g => [g, fuzzy(q, g.name)]).filter(x => x[1] >= 0).sort((a, b) => b[1] - a[1]).map(x => row(x[0]));
  } else {
    const running = sortGames(vis.filter(g => g.running));
    const pinned = vis.filter(g => g.favorite && !g.running).sort((a, b) => b.lastPlayed - a.lastPlayed).slice(0, 5);
    const used = new Set([...running, ...pinned].map(g => g.id));
    const recent = vis.filter(g => g.lastPlayed && !used.has(g.id)).sort((a, b) => b.lastPlayed - a.lastPlayed).slice(0, 5);
    recent.forEach(g => used.add(g.id));
    const rest = sortGames(vis.filter(g => !g.running), 'name').filter(g => !pinned.includes(g) && !recent.includes(g));
    if (running.length) nodes.push(sec('Now playing'), ...running.map(row));
    if (pinned.length) nodes.push(sec('Pinned'), h('div', { class: 'tiles' }, pinned.map(tile)));
    if (recent.length) nodes.push(sec('Recently played'), h('div', { class: 'tiles' }, recent.map(tile)));
    if (rest.length) nodes.push(sec(running.length || pinned.length || recent.length ? 'All games' : 'Your games'), ...rest.map(row));
  }
  $('list').replaceChildren(...(nodes.length ? nodes : [h('div', { class: 'none', text: S.games.length ? 'No games match' : 'No games found yet' })]));
  $('ref').className = 'ib' + (S.refreshing ? ' spin' : '');
  $('meta').textContent = `${vis.length} games · today ${fmtDur(S.today)} · ${ago(S.updatedAt)}`;
}

function moveSel(delta) {
  const rows = [...document.querySelectorAll('.row')];
  if (!rows.length) return;
  let i = rows.findIndex(r => r.dataset.id === selId);
  i = i < 0 ? (delta > 0 ? 0 : rows.length - 1) : Math.max(0, Math.min(rows.length - 1, i + delta));
  selId = rows[i].dataset.id;
  rows.forEach(r => r.classList.toggle('sel', r.dataset.id === selId));
  rows[i].scrollIntoView({ block: 'nearest' });
}

$('ref').onclick = () => A('games:refresh');
$('mini').onclick = () => api.send('ui:toggle-mini');
$('open').onclick = () => api.send('ui:open-library');
$('quit').onclick = () => api.send('ui:quit');
$('q').oninput = e => { query = e.target.value; selId = null; render(); if (query.trim()) moveSel(1); };
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') { if (query) { query = ''; $('q').value = ''; selId = null; render(); } else api.send('ui:hide-tray'); return; }
  if (e.key === 'ArrowDown') { e.preventDefault(); moveSel(1); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); moveSel(-1); }
  else if (e.key === 'Enter') {
    const g = S.games.find(x => x.id === selId) || (query.trim() ? S.games.find(x => document.querySelector('.row')?.dataset.id === x.id) : null);
    if (g) act(g);
  }
  else if (e.key.length === 1 && !e.ctrlKey && !e.altKey && document.activeElement !== $('q')) $('q').focus();
});

api.on('state', s => { S = s; render(); });
api.on('toast', toast);
api.on('sfx', k => sfx(k, S.settings.sounds));
api.on('tray:shown', () => { query = ''; selId = null; $('q').value = ''; $('q').focus(); $('list').scrollTop = 0; render(); });
A('state:get').then(s => { S = s; render(); });
