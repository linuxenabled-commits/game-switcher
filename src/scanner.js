// Finds installed games from many sources. Pure Node (no Electron) so it can be tested alone.
// Each source returns { games, watchDirs }. Add a new launcher by writing one function and listing it in SOURCES.
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

function unq(t) { return t.slice(1, -1).replace(/\\\\/g, '\\').replace(/\\"/g, '"'); }
function parseVdf(text) {
  const tokens = text.match(/"(?:[^"\\]|\\.)*"|[{}]/g) || [];
  let i = 0;
  function obj() {
    const o = {};
    while (i < tokens.length) {
      const t = tokens[i++];
      if (t === '}') return o;
      if (t === '{') continue;
      const key = unq(t);
      if (tokens[i] === '{') { i++; o[key] = obj(); } else { o[key] = unq(tokens[i++] || '""'); }
    }
    return o;
  }
  return obj();
}
const reg = args => new Promise(resolve => execFile('reg', args, { windowsHide: true, maxBuffer: 8 * 1024 * 1024 }, (e, out) => resolve(e ? '' : out)));
const exists = p => { try { return fs.existsSync(p); } catch { return false; } };
const readdir = p => { try { return fs.readdirSync(p); } catch { return []; } };
const HELPER = /(unins|crash|report|redist|setup|installer|vc_?redist|dxsetup|dotnet|easyanticheat|eac|helper|updater|notification_helper|launcher_helper)/i;

// ---------- Steam ----------
async function steamRoot() {
  const out = await reg(['query', 'HKCU\\Software\\Valve\\Steam', '/v', 'SteamPath']);
  const m = out.match(/SteamPath\s+REG_SZ\s+(.+)/);
  return m ? path.normalize(m[1].trim()) : 'C:\\Program Files (x86)\\Steam';
}
const STEAM_SKIP_IDS = new Set(['228980', '1007', '1070560', '1391110', '1628350', '1493710', '2180100', '1826330']);
const STEAM_SKIP_NAMES = /^(Steam Linux Runtime|Proton|Steamworks Common|Steam Controller|Steamworks Shared)/i;

async function scanSteam() {
  const games = [], watchDirs = [];
  const root = await steamRoot();
  const libMap = new Map(); // Windows paths are case-insensitive → de-dupe on lower-case
  const addLib = p => { const n = path.normalize(p); if (!libMap.has(n.toLowerCase())) libMap.set(n.toLowerCase(), n); };
  try {
    const parsed = parseVdf(fs.readFileSync(path.join(root, 'steamapps', 'libraryfolders.vdf'), 'utf8')).libraryfolders || {};
    for (const v of Object.values(parsed)) { const p = typeof v === 'string' ? v : v && v.path; if (p) addLib(p); }
  } catch { /* steam not installed */ }
  addLib(root);

  for (const lib of libMap.values()) {
    const apps = path.join(lib, 'steamapps');
    const files = readdir(apps);
    if (!files.length) continue;
    watchDirs.push(apps);
    for (const f of files) {
      if (!/^appmanifest_\d+\.acf$/.test(f)) continue;
      try {
        const s = parseVdf(fs.readFileSync(path.join(apps, f), 'utf8')).AppState;
        if (!s || !s.appid || !s.name || !s.installdir) continue;
        if (STEAM_SKIP_IDS.has(s.appid) || STEAM_SKIP_NAMES.test(s.name)) continue;
        const dir = path.join(apps, 'common', s.installdir);
        if (!exists(dir)) continue;
        const flags = parseInt(s.StateFlags || '0', 10);
        const need = Number(s.BytesToDownload || 0), done = Number(s.BytesDownloaded || 0);
        const updating = !!(flags & 2) || !!(flags & 1024) || !!(flags & 256);
        games.push({
          id: 'steam:' + s.appid, source: 'steam', name: s.name, installDir: dir, appid: s.appid,
          sizeOnDisk: Number(s.SizeOnDisk || 0), needsUpdate: updating,
          downloadPct: updating && need > 0 ? Math.min(99, Math.round(done / need * 100)) : null,
          installedAt: Number(s.LastUpdated || 0) * 1000,
        });
      } catch { /* skip bad manifest */ }
    }
  }
  return { games, watchDirs, steamRoot: root };
}

// ---------- Epic ----------
function scanEpic() {
  const games = [], watchDirs = [];
  const dir = path.join(process.env.ProgramData || 'C:\\ProgramData', 'Epic', 'EpicGamesLauncher', 'Data', 'Manifests');
  const files = readdir(dir);
  if (!files.length) return { games, watchDirs };
  watchDirs.push(dir);
  const seen = new Set();
  for (const f of files) {
    if (!f.endsWith('.item')) continue;
    try {
      const full = path.join(dir, f);
      const m = JSON.parse(fs.readFileSync(full, 'utf8'));
      if (!m.DisplayName || !m.InstallLocation || m.bIsIncompleteInstall) continue;
      if (!Array.isArray(m.AppCategories) || !m.AppCategories.includes('games')) continue;
      if (!exists(m.InstallLocation) || seen.has(m.AppName)) continue;
      seen.add(m.AppName);
      const exe = m.LaunchExecutable ? path.join(m.InstallLocation, m.LaunchExecutable) : null;
      games.push({
        id: 'epic:' + m.AppName, source: 'epic', name: m.DisplayName, installDir: path.normalize(m.InstallLocation),
        exe: exe && exists(exe) ? exe : null,
        launchUrl: `com.epicgames.launcher://apps/${m.CatalogNamespace}%3A${m.CatalogItemId}%3A${m.AppName}?action=launch&silent=true`,
        sizeOnDisk: Number(m.InstallSize || 0), needsUpdate: false, installedAt: fs.statSync(full).mtimeMs,
      });
    } catch { /* skip */ }
  }
  return { games, watchDirs };
}

// ---------- GOG (registry) ----------
async function scanGog() {
  const out = await reg(['query', 'HKLM\\SOFTWARE\\WOW6432Node\\GOG.com\\Games', '/s']);
  const games = [];
  let cur = null;
  const flush = () => {
    if (cur && cur.gameName && cur.path && exists(cur.path)) {
      const exe = cur.exe && exists(cur.exe) ? cur.exe : (cur.exeFile ? path.join(cur.path, cur.exeFile) : null);
      games.push({ id: 'gog:' + (cur.gameID || cur.gameName), source: 'gog', name: cur.gameName, installDir: path.normalize(cur.path),
        exe: exe && exists(exe) ? exe : null, direct: true, sizeOnDisk: 0, needsUpdate: false, installedAt: 0 });
    }
  };
  for (const line of out.split(/\r?\n/)) {
    if (/^HKEY_/.test(line)) { flush(); cur = /\\Games\\\d+$/.test(line) ? {} : null; continue; }
    const m = line.match(/^\s+(\w+)\s+REG_\w+\s+(.*)$/);
    if (m && cur) cur[m[1]] = m[2].trim();
  }
  flush();
  return { games: games.filter(g => g.exe), watchDirs: [] };
}

// ---------- Riot Games (League, VALORANT, TFT, ...) ----------
// Riot keeps one product_settings.yaml per installed product; launching goes through the Riot Client.
const RIOT_NAMES = { league_of_legends: 'League of Legends', valorant: 'VALORANT', teamfighttactics: 'Teamfight Tactics',
  bacon: 'Legends of Runeterra', lion: '2XKO' };
function scanRiot() {
  const pd = process.env.ProgramData || 'C:\\ProgramData';
  const meta = path.join(pd, 'Riot Games', 'Metadata');
  const games = [];
  let client = null;
  try {
    const j = JSON.parse(fs.readFileSync(path.join(pd, 'Riot Games', 'RiotClientInstalls.json'), 'utf8').replace(/^\uFEFF/, ''));
    client = [j.rc_live, j.rc_default, ...Object.values(j.associated_client || {})].find(p => p && exists(path.normalize(p)));
    if (client) client = path.normalize(client);
  } catch { /* Riot not installed */ }
  if (!client) return { games: [], watchDirs: [] };
  for (const dirName of readdir(meta)) {
    const m = dirName.match(/^(.+)\.live$/);   // skip PBE/preview patchlines
    if (!m || !RIOT_NAMES[m[1]]) continue;
    let yaml = ''; try { yaml = fs.readFileSync(path.join(meta, dirName, `${dirName}.product_settings.yaml`), 'utf8'); } catch { continue; }
    const p = yaml.match(/^product_install_full_path:\s*"?([^"\r\n]+)"?/m);
    if (!p) continue;
    const dir = path.normalize(p[1].trim());
    if (!exists(dir)) continue;
    const exe = biggestExe(dir, 1);            // empty/stub folders (never fully installed) are skipped
    if (!exe) continue;
    let born = 0; try { born = fs.statSync(dir).birthtimeMs; } catch { /* ignore */ }
    games.push({ id: 'riot:' + m[1], source: 'riot', name: RIOT_NAMES[m[1]], installDir: dir, exe, direct: true,
      riotClient: client, riotProduct: m[1], sizeOnDisk: 0, needsUpdate: false, installedAt: born });
  }
  return { games, watchDirs: [] };
}

// ---------- generic "folder of game folders" scanner ----------
function biggestExe(dir, depth = 2) {
  let best = null;
  const walk = (d, lvl) => {
    for (const name of readdir(d)) {
      const full = path.join(d, name);
      let st; try { st = fs.statSync(full); } catch { continue; }
      if (st.isDirectory()) { if (lvl < depth && !/^(_?redist|__?installer|directx|vcredist|engine|crashreport)/i.test(name)) walk(full, lvl + 1); }
      else if (/\.exe$/i.test(name) && !HELPER.test(name) && (!best || st.size > best.size)) best = { file: full, size: st.size };
    }
  };
  walk(dir, 0);
  return best && best.file;
}
function scanFolder(root, source, subpath) {
  const base = subpath ? path.join(root, subpath) : root;
  const games = [];
  for (const name of readdir(base)) {
    const dir = path.join(base, name);
    try { if (!fs.statSync(dir).isDirectory()) continue; } catch { continue; }
    if (/^(common files|windows|microsoft|internet explorer|dotnet|\$)|launcher$|social club/i.test(name)) continue;
    const exe = biggestExe(subpath ? dir : dir);
    if (!exe) continue;
    let size = 0; try { size = fs.statSync(exe).size; } catch { /* ignore */ }
    games.push({ id: `${source}:${dir.toLowerCase()}`, source, name, installDir: path.normalize(dir), exe, direct: true,
      sizeOnDisk: size, needsUpdate: false, installedAt: (() => { try { return fs.statSync(dir).birthtimeMs; } catch { return 0; } })() });
  }
  return { games, watchDirs: exists(base) ? [base] : [] };
}
function scanKnownFolders() {
  const pf = process.env.ProgramFiles || 'C:\\Program Files', pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  const out = [];
  const add = (dir, source) => { if (exists(dir)) out.push(scanFolder(dir, source)); };
  add(path.join(pf, 'EA Games'), 'ea');
  add(path.join(pf86, 'Ubisoft', 'Ubisoft Game Launcher', 'games'), 'ubisoft');
  add(path.join(pf, 'Ubisoft', 'Ubisoft Game Launcher', 'games'), 'ubisoft');
  add(path.join(pf, 'Rockstar Games'), 'rockstar');
  add(path.join(process.env.APPDATA || '', 'itch', 'apps'), 'itch');
  // Xbox / Game Pass installs live in <drive>:\XboxGames\<Game>\Content
  for (const d of 'CDEFGHIJ') {
    const xb = `${d}:\\XboxGames`;
    if (!exists(xb)) continue;
    const r = scanFolder(xb, 'xbox');
    out.push(r);
  }
  return {
    games: out.flatMap(r => r.games),
    watchDirs: out.flatMap(r => r.watchDirs),
  };
}

function scanCustom(folders, manual) {
  const games = [], watchDirs = [];
  for (const f of folders || []) { const r = scanFolder(f, 'folder'); games.push(...r.games); watchDirs.push(...r.watchDirs); }
  for (const m of manual || []) {
    if (!m.exe || !exists(m.exe)) continue;
    games.push({ id: m.id, source: 'manual', name: m.name, installDir: path.dirname(m.exe), exe: m.exe, direct: true,
      exactMatch: true, sizeOnDisk: 0, needsUpdate: false, installedAt: m.added || 0 });
  }
  return { games, watchDirs };
}

async function scanAll(opts = {}) {
  const [steam, gog] = [await scanSteam(), await scanGog()];
  const parts = [steam, scanEpic(), gog, scanRiot(), scanKnownFolders(), scanCustom(opts.watchFolders, opts.manualGames)];
  const byId = new Map();
  for (const g of parts.flatMap(p => p.games)) if (!byId.has(g.id)) byId.set(g.id, g);
  const games = [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
  return { games, watchDirs: parts.flatMap(p => p.watchDirs), steamRoot: steam.steamRoot };
}

module.exports = { scanAll, parseVdf };
