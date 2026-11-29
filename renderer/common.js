// Helpers shared by the library, tray, mini and prompt windows.
const A = (ch, ...a) => api.call(ch, ...a);

function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k === 'value') el.value = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (v !== undefined && v !== null && v !== false) el.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) el.append(k);
  return el;
}

const ACCENTS = {
  violet: ['#7c5cff', '#19c3ff'], sunset: ['#ff5d8f', '#ffb84d'], mint: ['#14c48b', '#19c3ff'],
  crimson: ['#ff4d5e', '#ff8a4d'], ocean: ['#2f7bff', '#8a5cff'],
};
function applyTheme(s) {
  const root = document.documentElement;
  root.dataset.theme = s.theme || 'dark';
  const [a, b] = ACCENTS[s.accent] || ACCENTS.violet;
  root.style.setProperty('--accent', a); root.style.setProperty('--accent2', b);
}

function hueOf(s) { let x = 0; for (const c of s) x = (x * 31 + c.charCodeAt(0)) >>> 0; return x % 360; }
function initials(n) {
  const w = n.replace(/[^\p{L}\p{N} ]/gu, '').split(/\s+/).filter(Boolean);
  return ((w[0]?.[0] || '?') + (w.length > 1 ? w[1][0] : '')).toUpperCase();
}
function coverEl(g, small) {
  const hue = hueOf(g.name);
  const d = h('div', { class: 'cover' + (small ? ' small' : '') });
  d.style.background = `linear-gradient(150deg, hsl(${hue} 62% 40%), hsl(${(hue + 55) % 360} 65% 18%))`;
  d.append(h('div', { class: 'ini', text: initials(g.name) }));
  if (g.cover) {
    d.append(h('img', { class: 'art', src: g.cover }));
  } else if (g.source === 'steam' && g.appid) {
    const base = `https://cdn.cloudflare.steamstatic.com/steam/apps/${g.appid}/`;
    const urls = [base + 'library_600x900.jpg', base + 'header.jpg'];
    const tryNext = () => {
      const u = urls.shift(); if (!u) return;
      const img = new Image(); img.className = 'art';
      img.onload = () => d.append(img); img.onerror = tryNext; img.src = u;
    };
    tryNext();
  } else if (g.icon) d.append(h('img', { class: 'ico', src: g.icon }));
  return d;
}

const SOURCE_LABEL = { steam: 'Steam', epic: 'Epic', gog: 'GOG', xbox: 'Xbox', ea: 'EA', ubisoft: 'Ubisoft', rockstar: 'Rockstar', riot: 'Riot', itch: 'itch', folder: 'Folder', manual: 'Added' };
const srcLabel = s => SOURCE_LABEL[s] || s;
const STATUS_LABEL = { playing: 'Playing', backlog: 'Backlog', finished: 'Finished', dropped: 'Dropped' };

function fmtPlay(mins) {
  if (!mins || mins < 1) return '';
  return mins < 60 ? `${Math.round(mins)}m played` : `${(mins / 60).toFixed(mins < 600 ? 1 : 0)}h played`;
}
function fmtDur(mins) {
  mins = Math.round(mins || 0);
  return mins < 60 ? `${mins}m` : `${Math.floor(mins / 60)}h ${String(mins % 60).padStart(2, '0')}m`;
}
function fmtSize(b) { if (!b) return ''; return b >= 1e9 ? (b / 1e9).toFixed(1) + ' GB' : Math.round(b / 1e6) + ' MB'; }
function ago(ts) {
  if (!ts) return 'never';
  const s = (Date.now() - ts) / 1000;
  if (s < 10) return 'just now';
  if (s < 60) return `${Math.round(s)}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}
function fuzzy(q, text) { // -1 = no match, higher = better
  q = q.toLowerCase().replace(/\s+/g, ''); text = text.toLowerCase();
  if (!q) return 1;
  const i = text.indexOf(q);
  if (i >= 0) return 1000 - i;
  let ti = 0, score = 0;
  for (const c of q) { const j = text.indexOf(c, ti); if (j < 0) return -1; score += j === ti ? 3 : 1; ti = j + 1; }
  return score;
}

const SORTS = {
  smart: (a, b) => (b.running - a.running) || (b.favorite - a.favorite) || (b.lastPlayed - a.lastPlayed) || a.name.localeCompare(b.name),
  name: (a, b) => a.name.localeCompare(b.name),
  last: (a, b) => (b.lastPlayed - a.lastPlayed) || a.name.localeCompare(b.name),
  playtime: (a, b) => (b.playtime - a.playtime) || a.name.localeCompare(b.name),
  size: (a, b) => (b.sizeOnDisk - a.sizeOnDisk) || a.name.localeCompare(b.name),
  added: (a, b) => (b.installedAt - a.installedAt) || a.name.localeCompare(b.name),
};
const sortGames = (list, how = 'smart') => [...list].sort(SORTS[how] || SORTS.smart);

function toast(msg) {
  let t = document.getElementById('toast');
  if (!t) { t = h('div', { id: 'toast' }); document.body.append(t); }
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 3200);
}
function askText(title, initial, cb) {
  const input = h('input', { value: initial || '', placeholder: title });
  const close = () => scrim.remove();
  const ok = () => { const v = input.value.trim(); close(); if (v) cb(v); };
  input.addEventListener('keydown', e => { if (e.key === 'Enter') ok(); if (e.key === 'Escape') close(); });
  const scrim = h('div', { class: 'modal-scrim', onmousedown: e => { if (e.target === scrim) close(); } },
    h('div', { class: 'modal' }, h('h3', { text: title }), input,
      h('div', { class: 'row' }, h('button', { class: 'btn sm', onclick: close }, 'Cancel'), h('button', { class: 'btn sm primary', onclick: ok }, 'OK'))));
  document.body.append(scrim); input.focus(); input.select();
}

// tiny UI sounds (opt-in)
let actx;
function sfx(kind, on) {
  if (!on) return;
  try {
    actx ||= new AudioContext();
    const notes = { launch: [523, 784], switch: [660, 880], close: [523, 392], done: [880, 1175] }[kind] || [660];
    notes.forEach((f, i) => {
      const o = actx.createOscillator(), g = actx.createGain();
      o.type = 'sine'; o.frequency.value = f; o.connect(g); g.connect(actx.destination);
      const t = actx.currentTime + i * 0.09;
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.05, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
      o.start(t); o.stop(t + 0.25);
    });
  } catch { /* audio unavailable */ }
}

// keyboard-navigation helper used by library (grid) and tray (list)
function pickNeighbor(items, cur, dir) {
  if (!items.length) return null;
  if (!cur || !items.includes(cur)) return items[0];
  const r = cur.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  let best = null, bestScore = Infinity;
  for (const it of items) {
    if (it === cur) continue;
    const b = it.getBoundingClientRect(), x = b.left + b.width / 2, y = b.top + b.height / 2;
    const dx = x - cx, dy = y - cy;
    const ok = dir === 'right' ? dx > 8 : dir === 'left' ? dx < -8 : dir === 'down' ? dy > 8 : dy < -8;
    if (!ok) continue;
    const primary = dir === 'left' || dir === 'right' ? Math.abs(dx) : Math.abs(dy);
    const cross = dir === 'left' || dir === 'right' ? Math.abs(dy) : Math.abs(dx);
    const score = primary + cross * 3;
    if (score < bestScore) { bestScore = score; best = it; }
  }
  return best || cur;
}
