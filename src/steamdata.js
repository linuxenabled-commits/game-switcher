// Steam extras: store details (genres, description) cached on disk, local screenshots, imported playtime.
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { parseVdf } = require('./scanner');

let cacheFile, cache = {}, onChange = () => {};
let saveT;
function init(dir, cb) {
  cacheFile = path.join(dir, 'steam-details.json');
  onChange = cb || onChange;
  try { cache = JSON.parse(fs.readFileSync(cacheFile, 'utf8')); } catch { cache = {}; }
}
const get = appid => cache[appid] || null;
function persist() { clearTimeout(saveT); saveT = setTimeout(() => { try { fs.writeFileSync(cacheFile, JSON.stringify(cache)); } catch { /* ignore */ } }, 800); }

let queue = [], busy = false;
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function work(net) {
  if (busy) return;
  busy = true;
  while (queue.length) {
    const id = queue.shift();
    try {
      const res = await net.fetch(`https://store.steampowered.com/api/appdetails?appids=${id}&l=english`);
      const j = await res.json();
      const d = j[id] && j[id].success ? j[id].data : null;
      cache[id] = d ? {
        genres: (d.genres || []).map(x => x.description), desc: d.short_description || '',
        dev: (d.developers || []).join(', '), release: d.release_date ? d.release_date.date : '', at: Date.now(),
      } : { genres: [], desc: '', dev: '', release: '', at: Date.now(), none: true };
      persist(); onChange();
    } catch { /* offline: try again next refresh */ }
    await sleep(1500); // be polite to the store API
  }
  busy = false;
}
function ensure(net, appids) {
  for (const id of appids) if (!cache[id] && !queue.includes(id)) queue.push(id);
  work(net);
}

function userDirs(steamRoot) {
  const base = path.join(steamRoot, 'userdata');
  try { return fs.readdirSync(base).filter(d => /^\d+$/.test(d)).map(d => path.join(base, d)); } catch { return []; }
}
function screenshots(steamRoot, appid, limit = 12) {
  const out = [];
  for (const u of userDirs(steamRoot)) {
    const dir = path.join(u, '760', 'remote', String(appid), 'screenshots');
    let files; try { files = fs.readdirSync(dir); } catch { continue; }
    for (const f of files) if (/\.(jpe?g|png)$/i.test(f)) {
      const full = path.join(dir, f);
      try { out.push({ full, t: fs.statSync(full).mtimeMs }); } catch { /* ignore */ }
    }
  }
  return out.sort((a, b) => b.t - a.t).slice(0, limit).map(x => pathToFileURL(x.full).href);
}

const ci = (o, k) => { if (!o) return undefined; const key = Object.keys(o).find(x => x.toLowerCase() === k.toLowerCase()); return key ? o[key] : undefined; };
// Best-effort: reads Steam's local config for per-game minutes played / last played.
function importPlaytime(steamRoot) {
  const out = {};
  for (const u of userDirs(steamRoot)) {
    try {
      const cfg = parseVdf(fs.readFileSync(path.join(u, 'config', 'localconfig.vdf'), 'utf8'));
      const apps = ci(ci(ci(ci(ci(cfg, 'UserLocalConfigStore'), 'Software'), 'Valve'), 'Steam'), 'apps');
      for (const [id, a] of Object.entries(apps || {})) {
        const mins = Number(ci(a, 'Playtime') || ci(a, 'playtime_forever') || 0);
        const last = Number(ci(a, 'LastPlayed') || 0) * 1000;
        if (mins || last) out[id] = { minutes: Math.max(mins, out[id]?.minutes || 0), lastPlayed: Math.max(last, out[id]?.lastPlayed || 0) };
      }
    } catch { /* no config */ }
  }
  return out;
}

module.exports = { init, get, ensure, screenshots, importPlaytime };
