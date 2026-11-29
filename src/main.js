const { app, BrowserWindow, Tray, Menu, ipcMain, shell, screen, nativeImage, globalShortcut, dialog, clipboard, Notification, powerMonitor, net } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { pathToFileURL } = require('url');
const log = require('./log');
const store = require('./store');
const sys = require('./sys');
const steamdata = require('./steamdata');
const { scanAll } = require('./scanner');

const SNAP_DIR = process.env.GS_SNAPSHOT; // dev-only: capture screenshots then exit
// Settings live in %APPDATA%/game-switcher so updating the app never loses them.
// Opt in to a fully portable profile by putting an empty file named portable.flag next to the exe.
const exeDir = process.env.PORTABLE_EXECUTABLE_DIR || path.dirname(process.execPath);
const portableDir = fs.existsSync(path.join(exeDir, 'portable.flag')) ? exeDir : null;
if (SNAP_DIR) app.setPath('userData', path.join(SNAP_DIR, 'ud'));
else if (portableDir) app.setPath('userData', path.join(portableDir, 'GameSwitcherData'));

if (!app.requestSingleInstanceLock()) { app.quit(); return; }
for (const s of [process.stdout, process.stderr]) if (s && s.on) s.on('error', () => { /* broken pipe when launched by the installer */ });
process.on('uncaughtException', e => log.log('uncaught', e));
process.on('unhandledRejection', e => log.log('unhandled', e));

const ROOT = path.join(__dirname, '..');
const ICON = path.join(ROOT, 'assets', 'icon.png');
const ICON_RUN = path.join(ROOT, 'assets', 'icon-running.png');
const PRELOAD = path.join(__dirname, 'preload.js');
const WINDIR = (process.env.windir || 'C:\\Windows').toLowerCase();
const NCPU = os.cpus().length;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const S = () => store.settings();
const norm = n => n.toLowerCase().replace(/[^a-z0-9]/g, '');
const dayKey = (t = Date.now()) => new Date(t).toDateString();

const state = { games: [], running: {}, refreshing: false, updatedAt: null, initialized: false, steamRoot: null, disk: [],
  profile: new Set(), prevPlan: null, limitDay: null, diskWarned: new Set() };
let mainWin, trayWin, miniWin, tray, quitting = false, lastTrayIcon = '';
const iconCache = new Map();
const find = id => state.games.find(g => g.id === id);

function notify(title, body, onClick) {
  if (!Notification.isSupported()) return;
  const n = new Notification({ title, body, icon: ICON });
  if (onClick) n.on('click', onClick);
  n.show();
}
function todayMinutes() {
  const start = new Date().setHours(0, 0, 0, 0);
  let m = 0;
  const ss = store.data().sessions;
  for (let i = ss.length - 1; i >= 0 && ss[i].end >= start; i--) m += ss[i].mins;
  for (const r of Object.values(state.running)) m += r.activeMs / 60000;
  return Math.round(m);
}

// ---------- state → renderer ----------
function snapshot() {
  const names = {};
  for (const g of state.games) (names[norm(g.name)] ||= new Set()).add(g.source);
  const games = state.games.map(g => {
    const d = store.game(g.id), r = state.running[g.id], sd = g.appid ? steamdata.get(g.appid) : null;
    return {
      ...g, ...d, name: d.name || g.name, origName: g.name,
      cover: d.cover ? pathToFileURL(d.cover).href : '',
      running: !!r, runningSince: r ? r.since : null, suspended: !!(r && r.suspended),
      ramMB: r ? Math.round(r.ram / 1048576) : 0, cpu: r ? Math.round(r.cpu || 0) : 0,
      genres: sd ? sd.genres : [], desc: sd ? sd.desc : '', dev: sd ? sd.dev : '', release: sd ? sd.release : '',
      dupe: names[norm(g.name)].size > 1, manual: g.source === 'manual',
    };
  });
  return { games, collections: store.data().collections, settings: S(), refreshing: state.refreshing, updatedAt: state.updatedAt,
    disk: state.disk, today: todayMinutes(), version: app.getVersion(),
    ignored: Object.entries(store.data().games).filter(([, d]) => d.ignored).map(([id, d]) => ({ id, name: d.ignoredName || id })) };
}
function send(channel, payload) {
  for (const w of [mainWin, trayWin, miniWin]) if (w && !w.isDestroyed()) w.webContents.send(channel, payload);
}
function broadcast() {
  send('state', snapshot());
  if (!tray) return;
  const ids = Object.keys(state.running);
  const names = ids.map(id => (find(id) || {}).name).filter(Boolean);
  tray.setToolTip(names.length ? `Game Switcher — playing ${names.join(', ')}` : 'Game Switcher');
  const want = ids.length ? 'run' : 'idle';
  if (want !== lastTrayIcon) {
    lastTrayIcon = want;
    tray.setImage(nativeImage.createFromPath(want === 'run' ? ICON_RUN : ICON).resize({ width: 32, height: 32 }));
  }
  updateMini();
}

// ---------- scanning / updating the game list ----------
let watchers = [], watchDebounce, autoTimer;
function setupWatchers(dirs) {
  watchers.forEach(w => { try { w.close(); } catch { /* ignore */ } });
  watchers = [];
  for (const d of new Set(dirs)) {
    try {
      watchers.push(fs.watch(d, () => {
        clearTimeout(watchDebounce);
        watchDebounce = setTimeout(() => { if (S().autoRefresh) refreshGames(false); }, 3000);
      }));
    } catch { /* dir vanished */ }
  }
}
function computeDisk() {
  const roots = new Set(state.games.map(g => path.parse(g.installDir).root.toUpperCase()));
  const out = [];
  for (const root of roots) {
    try {
      const s = fs.statfsSync(root);
      const free = s.bavail * s.bsize, total = s.blocks * s.bsize;
      out.push({ root, free, total });
      if (free < S().lowDiskGB * 1e9 && !state.diskWarned.has(root)) {
        state.diskWarned.add(root);
        notify('Low disk space', `${root} has only ${(free / 1e9).toFixed(1)} GB free.`);
      }
    } catch { /* drive offline */ }
  }
  return out;
}

const NOT_GAMES = /wallpaper|steamworks common redistributables|^steam linux runtime/i;
async function refreshGames(manual) {
  if (state.refreshing) return;
  state.refreshing = true; broadcast();
  try {
    const scan = await scanAll({ watchFolders: S().watchFolders, manualGames: store.data().manualGames });
    const { watchDirs, steamRoot } = scan;
    // Apps that are not games (wallpaper tools, Steam redistributables) and anything the user marked "not a game" never enter the library.
    const games = scan.games.filter(g => {
      const d = store.game(g.id);
      if (d.ignored) return false;
      if (g.source === 'steam' && (g.appid === '4056970' || NOT_GAMES.test(g.name))) return false;
      return true;
    });
    state.steamRoot = steamRoot;
    for (const g of games) {
      if (g.exe) {
        if (!iconCache.has(g.exe)) {
          try { iconCache.set(g.exe, (await app.getFileIcon(g.exe, { size: 'large' })).toDataURL()); } catch { iconCache.set(g.exe, null); }
        }
        g.icon = iconCache.get(g.exe);
      }
    }
    if (!store.data().steamImported && steamRoot) {
      for (const [appid, v] of Object.entries(steamdata.importPlaytime(steamRoot))) {
        const d = store.game('steam:' + appid);
        if (!d.playtime && v.minutes) d.playtime = v.minutes;
        if (!d.lastPlayed && v.lastPlayed) d.lastPlayed = v.lastPlayed;
      }
      store.data().steamImported = true; store.save();
    }
    if (state.initialized) {
      const prev = new Map(state.games.map(g => [g.id, g]));
      const next = new Map(games.map(g => [g.id, g]));
      const nm = list => list.slice(0, 3).join(', ') + (list.length > 3 ? '…' : '');
      const added = games.filter(g => !prev.has(g.id)).map(g => g.name);
      const removed = state.games.filter(g => !next.has(g.id)).map(g => g.name);
      const done = games.filter(g => prev.has(g.id) && prev.get(g.id).needsUpdate && !g.needsUpdate).map(g => g.name);
      const parts = [];
      if (added.length) parts.push(`${added.length} new: ${nm(added)}`);
      if (removed.length) parts.push(`${removed.length} removed: ${nm(removed)}`);
      if (done.length) { parts.push(`${done.length} finished updating`); if (S().notifyUpdates) notify('Update finished', nm(done)); }
      if (parts.length) send('toast', parts.join(' · '));
      else if (manual) send('toast', `Library up to date · ${games.length} games`);
    } else if (manual) send('toast', `Found ${games.length} games`);
    state.games = games; state.initialized = true; state.updatedAt = Date.now();
    for (const id of Object.keys(state.running)) if (!find(id)) delete state.running[id];
    state.disk = computeDisk();
    setupWatchers(watchDirs);
    steamdata.ensure(net, games.filter(g => g.appid).map(g => g.appid));
    updateJumpList();
  } catch (e) {
    log.log('scan failed', e); send('toast', 'Scan failed: ' + e.message);
  } finally { state.refreshing = false; broadcast(); }
  await pollRunning();
}
function scheduleAuto() {
  clearInterval(autoTimer);
  if (S().autoRefresh) autoTimer = setInterval(() => refreshGames(false), Math.max(1, S().refreshMinutes) * 60000);
}

// ---------- running-game detection + play sessions ----------
const HELPER_EXE = /(crash|report|unins|redist|setup|installer|eac_launcher|easyanticheat)/i;
let polling = false;
function matchers() {
  return state.games.map(g => {
    const dir = g.installDir.toLowerCase().replace(/\\?$/, '\\');
    const bad = /^[a-z]:\\$/.test(dir) || dir.startsWith(WINDIR + '\\'); // never match a drive root or Windows itself
    // Microsoft Store / Game Pass games can run from C:\Program Files\WindowsApps instead of the XboxGames folder,
    // so for Xbox-source games also accept the same exe name running from WindowsApps.
    const base = g.source === 'xbox' && g.exe ? path.basename(g.exe).toLowerCase() : null;
    return { id: g.id, dir, exact: g.exactMatch && g.exe ? g.exe.toLowerCase() : null, base, bad };
  }).filter(m => !m.bad);
}
async function pollRunning() {
  if (polling || !state.games.length) return;
  polling = true;
  try {
    const procs = await sys.listProcesses();
    if (!procs) return;
    const ms = matchers(), found = {};
    for (const p of procs) {
      if (HELPER_EXE.test(path.basename(p.exe))) continue;
      const hit = ms.find(m => (m.exact ? p.exe === m.exact : p.exe.startsWith(m.dir)) ||
        (m.base && p.exe.includes('\\windowsapps\\') && path.basename(p.exe) === m.base));
      if (!hit) continue;
      const f = (found[hit.id] ||= { pids: [], ram: 0, cpu: 0, exe: p.exe });
      f.pids.push(p.pid); f.ram += p.ws; f.cpu += p.cpu;
    }
    const now = Date.now();
    let changed = false;
    for (const [id, f] of Object.entries(found)) {
      let r = state.running[id];
      if (!r) {
        r = state.running[id] = { since: now, pids: [], suspended: false, activeMs: 0, lastTick: now, lastBreak: now, cpuPrev: f.cpu, tsPrev: now, ram: 0, cpu: 0, closedByUs: false };
        changed = true; onGameStart(id);
      }
      const dt = now - r.tsPrev;
      if (dt > 0 && f.cpu >= r.cpuPrev) r.cpu = Math.min(100, (f.cpu - r.cpuPrev) / 10000 / dt / NCPU * 100);
      r.cpuPrev = f.cpu; r.tsPrev = now; r.pids = f.pids; r.ram = f.ram;
      const step = Math.min(now - r.lastTick, 30000); r.lastTick = now;
      const thr = S().idleThresholdMin;
      const idle = thr > 0 && powerMonitor.getSystemIdleTime() >= thr * 60;
      if (!r.suspended && !idle) r.activeMs += step;
      if (store.game(id).exePath !== f.exe) store.patchGame(id, { exePath: f.exe });
    }
    for (const id of Object.keys(state.running)) if (!found[id]) { endSession(id); changed = true; }
    if (changed || Object.keys(state.running).length) broadcast();
  } finally { polling = false; }
}
function onGameStart(id) {
  const g = find(id); if (g) log.log('game started', g.name);
  send('sfx', 'launch'); updateJumpList(); discordUpdate();
}
function endSession(id) {
  const r = state.running[id], g = find(id), d = store.game(id), now = Date.now();
  const mins = r.activeMs / 60000;
  if (mins >= 0.5) {
    const ss = store.data().sessions;
    ss.push({ id, start: r.since, end: now, mins: Math.round(mins * 100) / 100 });
    if (ss.length > 20000) ss.splice(0, ss.length - 20000);
  }
  d.playtime += mins; d.lastPlayed = now; store.save();
  delete state.running[id];
  if (d.postScript) sys.runCmd(d.postScript);
  if (state.profile.delete(id)) maybeRestorePower();
  if (g) log.log('game ended', g.name, mins.toFixed(1) + 'm');
  if (S().offerRelaunch && !r.closedByUs && g) notify(`${g.name} closed`, 'Click to relaunch it.', () => launchGame(id));
  send('sfx', 'close'); updateJumpList(); discordUpdate();
}
function maybeRestorePower() {
  const stillNeeds = [...state.profile].some(id => store.game(id).powerPlan);
  if (!stillNeeds && state.prevPlan) { sys.setPowerPlan(state.prevPlan); state.prevPlan = null; }
}
function wellbeingTick() {
  const s = S(), now = Date.now();
  if (s.dailyLimitMin > 0 && todayMinutes() >= s.dailyLimitMin && state.limitDay !== dayKey()) {
    state.limitDay = dayKey();
    notify('Daily play limit reached', `You've played ${todayMinutes()} minutes today.`);
  }
  if (s.breakReminderMin > 0) for (const [id, r] of Object.entries(state.running)) {
    if (!r.suspended && now - r.lastBreak >= s.breakReminderMin * 60000) {
      r.lastBreak = now;
      notify('Time for a break', `${(find(id) || {}).name || 'Your game'} has been running ${Math.round((now - r.since) / 60000)} min — stretch your legs!`);
    }
  }
}
let pollTimer;
function schedulePoll() {
  const fast = Object.keys(state.running).length || (mainWin && mainWin.isVisible()) || (trayWin && trayWin.isVisible());
  pollTimer = setTimeout(async () => { await pollRunning(); schedulePoll(); }, fast ? 5000 : 15000);
}

// ---------- close / suspend / focus ----------
async function closeGame(id) {
  const r = state.running[id];
  if (!r) return;
  r.closedByUs = true;
  if (r.suspended) await resumeGame(id, true);
  await Promise.all(r.pids.map(pid => sys.taskkillPid(pid, false))); // polite close first → lets games save
  for (let i = 0; i < 8; i++) {
    await sleep(1000); await pollRunning();
    if (!state.running[id]) return;
  }
  await Promise.all(((state.running[id] || {}).pids || []).map(pid => sys.taskkillPid(pid, true))); // still alive → force
  await sleep(1000); await pollRunning();
}
async function suspendGame(id) {
  const r = state.running[id]; if (!r || r.suspended) return;
  send('toast', `Suspending ${(find(id) || {}).name}…`);
  await sys.windowOp(r.pids, 'minimize');
  await sys.suspend(r.pids, false);
  r.suspended = true; broadcast();
}
async function resumeGame(id, silent) {
  const r = state.running[id]; if (!r || !r.suspended) return;
  await sys.suspend(r.pids, true);
  r.suspended = false; r.lastTick = Date.now();
  if (!silent) { await sys.setPriority(r.pids, 'Normal'); await sys.windowOp(r.pids, 'focus'); }
  broadcast();
}
async function focusGame(id) {
  const r = state.running[id]; if (!r) return;
  if (r.suspended) await resumeGame(id, true);
  await sys.setPriority(r.pids, 'Normal');
  await sys.windowOp(r.pids, 'focus');
  broadcast();
}
async function keepOpen(id) {
  const r = state.running[id]; if (!r) return;
  if (S().minimizeOnKeep) await sys.windowOp(r.pids, 'minimize');
  if (S().lowPriorityBackground) await sys.setPriority(r.pids, 'BelowNormal');
}

// ---------- the "switch games" prompt ----------
let promptSeq = 0;
const pendingPrompts = new Map();
function askClose(prev, next) {
  return new Promise(resolve => {
    const id = ++promptSeq;
    const area = screen.getPrimaryDisplay().workArea;
    const w = new BrowserWindow({
      width: 480, height: 372, x: Math.round(area.x + area.width / 2 - 240), y: Math.round(area.y + area.height / 2 - 186),
      frame: false, transparent: true, resizable: false, alwaysOnTop: true, skipTaskbar: true, icon: ICON, show: false,
      webPreferences: { preload: PRELOAD, contextIsolation: true, sandbox: true },
    });
    w.setAlwaysOnTop(true, 'screen-saver');
    pendingPrompts.set(id, { resolve });
    w.loadFile(path.join(ROOT, 'renderer', 'prompt.html'), { query: { id: String(id), prev: prev.name, next: next.name, secs: String(S().autoCloseSeconds || 0) } });
    w.once('ready-to-show', () => { w.show(); w.focus(); });
    w.on('closed', () => { if (pendingPrompts.has(id)) { pendingPrompts.delete(id); resolve({ choice: 'cancel' }); } });
  });
}
ipcMain.on('prompt:result', (e, { id, choice, remember }) => {
  const p = pendingPrompts.get(Number(id));
  if (!p) return;
  pendingPrompts.delete(Number(id));
  p.resolve({ choice, remember });
  const w = BrowserWindow.fromWebContents(e.sender);
  if (w) w.close();
});

// ---------- launching ----------
const splitArgs = s => (s.match(/"[^"]*"|\S+/g) || []).map(x => x.replace(/^"|"$/g, ''));
async function applyProfile(g) {
  const d = store.game(g.id);
  if (d.preScript) await sys.runCmd(d.preScript);
  if (d.closeApps) {
    const names = d.closeApps.split(/[,;\n]+/).map(x => x.trim()).filter(Boolean);
    await sys.killImages(names, false); await sleep(2500); await sys.killImages(names, true);
  }
  if (d.powerPlan) {
    const hp = await sys.highPerfPlan();
    if (hp) { if (!state.prevPlan) state.prevPlan = await sys.getPowerPlan(); await sys.setPowerPlan(hp); state.profile.add(g.id); }
  }
  if (d.gameMode) await sys.enableGameMode();
  if (d.gpu && d.exePath) await sys.setGpuPreference(d.exePath);
}
async function startGame(g) {
  const d = store.game(g.id), args = (d.args || '').trim();
  if (g.source === 'steam') { await shell.openExternal(args ? `steam://run/${g.appid}//${encodeURIComponent(args)}/` : `steam://rungameid/${g.appid}`); return; }
  if (g.source === 'epic') { await shell.openExternal(g.launchUrl); return; }
  if (g.source === 'riot') { sys.spawnDetached(g.riotClient, [`--launch-product=${g.riotProduct}`, '--launch-patchline=live']); return; }
  if (!g.exe) throw new Error('no executable found for ' + g.name);
  if (d.admin) await sys.runAdmin(g.exe, args); else sys.spawnDetached(g.exe, splitArgs(args));
}
let launching = false, queuedLaunch = null;
async function launchGame(id) {
  const g = find(id);
  if (!g) return { ok: false };
  if (state.running[id]) { await focusGame(id); return { ok: true, already: true }; }
  if (launching) { queuedLaunch = id; send('toast', `Queued: ${g.name} will launch after the current switch`); return { ok: true, queued: true }; }
  launching = true;
  try {
    await pollRunning();
    for (const oid of Object.keys(state.running).filter(x => x !== id)) {
      const other = find(oid); if (!other) continue;
      const od = store.game(oid);
      let choice = od.closeBehavior !== 'default' ? od.closeBehavior : S().switchBehavior;
      if (choice === 'ask') {
        const res = await askClose(other, g);
        choice = res.choice;
        if (res.remember && choice !== 'cancel') store.patchGame(oid, { closeBehavior: choice });
      }
      if (choice === 'cancel') return { ok: false, cancelled: true };
      if (choice === 'close') { send('toast', `Closing ${other.name}…`); await closeGame(oid); }
      else if (choice === 'suspend') await suspendGame(oid);
      else await keepOpen(oid);
    }
    await applyProfile(g);
    await startGame(g);
    store.patchGame(id, { lastPlayed: Date.now() });
    send('toast', g.needsUpdate && g.source === 'steam' ? `${g.name} is updating — Steam will finish that first` : `Launching ${g.name}…`);
    send('sfx', 'switch');
    broadcast(); updateJumpList();
    for (const t of [3000, 8000, 20000]) setTimeout(pollRunning, t);
    return { ok: true };
  } catch (e) {
    log.log('launch failed', e); send('toast', `Couldn't launch ${g.name}: ${e.message}`);
    return { ok: false };
  } finally {
    launching = false;
    if (queuedLaunch) { const q = queuedLaunch; queuedLaunch = null; launchGame(q); }
  }
}

// ---------- Discord rich presence (optional) ----------
let rpc = null, rpcId = '';
async function discordUpdate() {
  const id = S().discordClientId.trim();
  try {
    if (!id) { if (rpc) { await rpc.destroy(); rpc = null; rpcId = ''; } return; }
    if (!rpc || rpcId !== id) {
      if (rpc) await rpc.destroy();
      const { Client } = require('@xhayper/discord-rpc');
      rpc = new Client({ clientId: id }); rpcId = id;
      rpc.on('error', () => { /* discord not running */ });
      await rpc.login();
    }
    const [rid, r] = Object.entries(state.running)[0] || [];
    if (r) await rpc.user.setActivity({ details: `Playing ${(find(rid) || {}).name}`, state: 'via Game Switcher', startTimestamp: new Date(r.since) });
    else await rpc.user.clearActivity();
  } catch (e) { log.log('discord', e.message); rpc = null; }
}

// ---------- windows ----------
const webPrefs = { preload: PRELOAD, contextIsolation: true, sandbox: true };
function createMain() {
  mainWin = new BrowserWindow({
    width: 1240, height: 800, minWidth: 880, minHeight: 540, backgroundColor: '#0b0d14', icon: ICON, show: false,
    titleBarStyle: 'hidden', titleBarOverlay: { color: '#0b0d14', symbolColor: '#aeb4c9', height: 52 }, webPreferences: webPrefs,
  });
  mainWin.setMenuBarVisibility(false);
  mainWin.loadFile(path.join(ROOT, 'renderer', 'index.html'));
  mainWin.on('close', e => { if (!quitting) { e.preventDefault(); mainWin.hide(); } });
  mainWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
}
function showMain(detailId) {
  if (!mainWin || mainWin.isDestroyed()) createMain();
  if (mainWin.isMinimized()) mainWin.restore();
  mainWin.show(); mainWin.focus();
  if (trayWin) trayWin.hide();
  if (typeof detailId === 'string') mainWin.webContents.send('ui:detail', detailId);
}
let lastTrayHide = 0;
function createTrayWin() {
  trayWin = new BrowserWindow({
    width: 392, height: 600, show: false, frame: false, transparent: true, resizable: false, skipTaskbar: true,
    alwaysOnTop: true, fullscreenable: false, icon: ICON, webPreferences: webPrefs,
  });
  trayWin.setAlwaysOnTop(true, 'screen-saver'); // stays above borderless-fullscreen games
  trayWin.loadFile(path.join(ROOT, 'renderer', 'tray.html'));
  trayWin.on('blur', () => {
    if (trayWin.isVisible() && !trayWin.webContents.isDevToolsOpened()) { trayWin.hide(); lastTrayHide = Date.now(); }
  });
}
function toggleTray(center) {
  if (trayWin.isVisible()) { trayWin.hide(); return; }
  if (!center && Date.now() - lastTrayHide < 250) return;
  const pt = screen.getCursorScreenPoint();
  const wa = screen.getDisplayNearestPoint(pt).workArea;
  const { width: w, height: h } = trayWin.getBounds();
  if (center) trayWin.setPosition(Math.round(wa.x + wa.width / 2 - w / 2), Math.round(wa.y + wa.height / 2 - h / 2), false);
  else {
    const x = Math.max(wa.x + 6, Math.min(Math.round(pt.x - w / 2), wa.x + wa.width - w - 6));
    const tb = tray.getBounds();
    const top = tb.y + tb.height / 2 < wa.y + wa.height / 2 && tb.y < wa.y;
    trayWin.setPosition(x, top ? wa.y + 4 : wa.y + wa.height - h - 4, false);
  }
  trayWin.show(); trayWin.focus();
  trayWin.webContents.send('tray:shown');
}
function createMini() {
  miniWin = new BrowserWindow({
    width: 300, height: 110, show: false, frame: false, transparent: true, resizable: false, skipTaskbar: true,
    alwaysOnTop: true, focusable: true, icon: ICON, webPreferences: webPrefs,
  });
  miniWin.setAlwaysOnTop(true, 'screen-saver');
  const wa = screen.getPrimaryDisplay().workArea;
  miniWin.setPosition(wa.x + wa.width - 320, wa.y + 14);
  miniWin.loadFile(path.join(ROOT, 'renderer', 'mini.html'));
}
function updateMini() {
  if (!miniWin || miniWin.isDestroyed()) return;
  const show = S().miniWidget && Object.keys(state.running).length > 0;
  if (show && !miniWin.isVisible()) miniWin.showInactive();
  else if (!show && miniWin.isVisible()) miniWin.hide();
}
function createTray() {
  tray = new Tray(nativeImage.createFromPath(ICON).resize({ width: 32, height: 32 }));
  tray.setToolTip('Game Switcher');
  tray.on('click', () => toggleTray(false));
  tray.on('right-click', () => tray.popUpContextMenu(Menu.buildFromTemplate([
    { label: 'Open library', click: () => showMain() },
    { label: 'Refresh games', click: () => refreshGames(true) },
    { label: 'Mini now-playing widget', type: 'checkbox', checked: S().miniWidget, click: m => setSettings({ miniWidget: m.checked }) },
    { type: 'separator' },
    { label: 'Quit Game Switcher', click: () => { quitting = true; app.quit(); } },
  ])));
}
function updateJumpList() {
  try {
    const recent = state.games.map(g => ({ g, t: store.game(g.id).lastPlayed })).filter(x => x.t).sort((a, b) => b.t - a.t).slice(0, 5);
    const base = app.isPackaged ? '' : `"${app.getAppPath()}" `;
    app.setJumpList(recent.length ? [{ type: 'custom', name: 'Recent games', items: recent.map(({ g }) => ({
      type: 'task', title: store.game(g.id).name || g.name, description: 'Launch ' + g.name,
      program: process.execPath, args: `${base}--launch=${encodeURIComponent(g.id)}`, iconPath: process.execPath, iconIndex: 0,
    })) }] : []);
  } catch (e) { log.log('jumplist', e.message); }
}
let cycleIdx = -1;
function cycleGame() {
  const ids = Object.keys(state.running).sort((a, b) => state.running[a].since - state.running[b].since);
  if (!ids.length) { send('toast', 'No game is running'); return; }
  cycleIdx = (cycleIdx + 1) % ids.length;
  focusGame(ids[cycleIdx]);
}
function registerHotkeys() {
  globalShortcut.unregisterAll();
  const s = S();
  const reg = (acc, fn) => {
    if (!acc) return;
    try { if (!globalShortcut.register(acc, fn)) send('toast', `Hotkey ${acc} is already used by another app`); }
    catch (e) { log.log('hotkey', acc, e.message); }
  };
  reg(s.hotkeyToggle, () => toggleTray(true));
  reg(s.hotkeyCycle, cycleGame);
}

function setSettings(patch) {
  const before = { ...S() };
  store.patchSettings(patch);
  const s = S();
  if ('startWithWindows' in patch) {
    app.setLoginItemSettings({ openAtLogin: !!s.startWithWindows, path: process.execPath, args: app.isPackaged ? ['--hidden'] : [app.getAppPath(), '--hidden'] });
  }
  if ('hotkeyToggle' in patch || 'hotkeyCycle' in patch) registerHotkeys();
  if ('autoRefresh' in patch || 'refreshMinutes' in patch) scheduleAuto();
  if ('discordClientId' in patch) discordUpdate();
  if (JSON.stringify(before.watchFolders) !== JSON.stringify(s.watchFolders)) refreshGames(false);
  broadcast();
}

// ---------- context menu ----------
const STATUSES = [['', 'No status'], ['playing', 'Playing'], ['backlog', 'Backlog'], ['finished', 'Finished'], ['dropped', 'Dropped']];
ipcMain.on('ctx:game', (e, id) => {
  const g = find(id); if (!g) return;
  const d = store.game(id), r = state.running[id];
  const patch = p => { store.patchGame(id, p); broadcast(); };
  const T = [];
  if (r) {
    T.push({ label: 'Bring to front', click: () => focusGame(id) });
    T.push(r.suspended ? { label: 'Resume', click: () => resumeGame(id) } : { label: 'Suspend (free CPU/GPU)', click: () => suspendGame(id) });
    T.push({ label: `Close ${g.name}`, click: () => closeGame(id) });
  } else T.push({ label: `Play ${d.name || g.name}`, click: () => launchGame(id) });
  T.push({ type: 'separator' },
    { label: 'Favorite', type: 'checkbox', checked: d.favorite, click: () => patch({ favorite: !d.favorite }) },
    { label: 'Hide from library', type: 'checkbox', checked: d.hidden, click: () => patch({ hidden: !d.hidden }) },
    { label: 'Not a game — remove from Game Switcher', click: () => {
      store.patchGame(id, { ignored: true, ignoredName: g.name });
      state.games = state.games.filter(x => x.id !== id); delete state.running[id]; broadcast(); updateJumpList();
    } },
    { label: 'Status', submenu: STATUSES.map(([v, l]) => ({ label: l, type: 'radio', checked: d.status === v, click: () => patch({ status: v }) })) });
  const cols = store.data().collections;
  if (cols.length) T.push({ label: 'Collections', submenu: cols.map(c => ({ label: c.name, type: 'checkbox', checked: d.collections.includes(c.id),
    click: () => patch({ collections: d.collections.includes(c.id) ? d.collections.filter(x => x !== c.id) : [...d.collections, c.id] }) })) });
  T.push({ type: 'separator' }, { label: 'Details…', click: () => showMain(id) });
  if (g.source === 'steam') T.push({ label: 'Verify game files', click: () => verifyGame(id) });
  T.push({ label: 'Open install folder', click: () => shell.openPath(g.installDir) });
  T.push({ label: 'Uninstall…', click: () => uninstallGame(id) });
  Menu.buildFromTemplate(T).popup({ window: BrowserWindow.fromWebContents(e.sender) });
});
ipcMain.on('ctx:collection', (e, id) => {
  Menu.buildFromTemplate([
    { label: 'Rename…', click: () => e.sender.send('ui:rename-collection', id) },
    { label: 'Delete collection', click: () => {
      const d = store.data();
      d.collections = d.collections.filter(c => c.id !== id);
      for (const g of Object.values(d.games)) g.collections = g.collections.filter(x => x !== id);
      store.save(); broadcast();
    } },
  ]).popup({ window: BrowserWindow.fromWebContents(e.sender) });
});

async function verifyGame(id) {
  const g = find(id); if (!g || g.source !== 'steam') return;
  await shell.openExternal(`steam://validate/${g.appid}`);
  send('toast', `Steam is verifying ${g.name}…`);
}
async function uninstallGame(id) {
  const g = find(id); if (!g) return;
  const win = mainWin && mainWin.isVisible() ? mainWin : undefined;
  const r = await dialog.showMessageBox(win, { type: 'warning', buttons: ['Uninstall', 'Cancel'], defaultId: 1, cancelId: 1,
    title: 'Uninstall game', message: `Uninstall ${g.name}?`, detail: g.source === 'steam' ? 'Steam will ask you to confirm.' : 'This opens the launcher / the install folder — nothing is deleted by Game Switcher itself.' });
  if (r.response !== 0) return;
  if (g.source === 'steam') await shell.openExternal(`steam://uninstall/${g.appid}`);
  else if (g.source === 'epic') await shell.openExternal('com.epicgames.launcher://');
  else { await shell.openPath(g.installDir); await shell.openExternal('ms-settings:appsfeatures'); }
}

// ---------- IPC ----------
const toCsv = rows => rows.map(r => r.map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\r\n');
async function saveTo(defaultPath, text) {
  const r = await dialog.showSaveDialog(mainWin && mainWin.isVisible() ? mainWin : undefined, { defaultPath });
  if (r.canceled || !r.filePath) return false;
  fs.writeFileSync(r.filePath, text); send('toast', 'Saved ' + path.basename(r.filePath)); return true;
}
ipcMain.handle('state:get', () => snapshot());
ipcMain.handle('stats:get', () => ({ sessions: store.data().sessions.map(s => ({ ...s, name: (find(s.id) || {}).name || s.id })), today: todayMinutes() }));
ipcMain.handle('games:refresh', () => refreshGames(true));
ipcMain.handle('games:updateAll', async () => {
  const list = state.games.filter(g => g.source === 'steam' && g.needsUpdate);
  await shell.openExternal('steam://open/downloads');
  for (const g of list) { await shell.openExternal(`steam://validate/${g.appid}`); await sleep(1500); }
  send('toast', list.length ? `Asked Steam to update ${list.length} game(s)` : 'Opened Steam downloads — nothing pending');
});
ipcMain.handle('games:closeAll', async () => { await Promise.all(Object.keys(state.running).map(closeGame)); });
ipcMain.handle('game:launch', (_, id) => { if (trayWin) trayWin.hide(); return launchGame(id); });
ipcMain.handle('game:close', async (_, id) => { const g = find(id); if (g) send('toast', `Closing ${g.name}…`); await closeGame(id); });
ipcMain.handle('game:suspend', (_, id) => suspendGame(id));
ipcMain.handle('game:resume', (_, id) => resumeGame(id));
ipcMain.handle('game:focus', (_, id) => focusGame(id));
ipcMain.handle('game:set', (_, id, patch) => { store.patchGame(id, patch); broadcast(); });
ipcMain.handle('game:fav', (_, id) => { store.patchGame(id, { favorite: !store.game(id).favorite }); broadcast(); });
ipcMain.handle('game:verify', (_, id) => verifyGame(id));
ipcMain.handle('game:uninstall', (_, id) => uninstallGame(id));
ipcMain.handle('game:folder', (_, id) => { const g = find(id); if (g) shell.openPath(g.installDir); });
ipcMain.handle('game:details', (_, id) => {
  const g = find(id);
  return { screenshots: g && g.appid && state.steamRoot ? steamdata.screenshots(state.steamRoot, g.appid) : [] };
});
ipcMain.handle('game:cover', async (_, id) => {
  const r = await dialog.showOpenDialog(mainWin, { properties: ['openFile'], filters: [{ name: 'Images', extensions: ['jpg', 'jpeg', 'png', 'webp', 'gif'] }] });
  if (r.canceled || !r.filePaths[0]) return;
  const dir = path.join(app.getPath('userData'), 'covers'); fs.mkdirSync(dir, { recursive: true });
  const dest = path.join(dir, `${Date.now()}${path.extname(r.filePaths[0])}`);
  fs.copyFileSync(r.filePaths[0], dest);
  store.patchGame(id, { cover: dest }); broadcast();
});
ipcMain.handle('game:remove', async id => {
  const d = store.data();
  d.manualGames = d.manualGames.filter(m => m.id !== id); delete d.games[id]; store.save();
  await refreshGames(false);
});
ipcMain.handle('col:add', (_, name) => {
  name = String(name || '').trim(); if (!name) return null;
  const c = { id: Date.now().toString(36), name }; store.data().collections.push(c); store.save(); broadcast(); return c.id;
});
ipcMain.handle('col:rename', (_, id, name) => { const c = store.data().collections.find(x => x.id === id); if (c && String(name).trim()) { c.name = String(name).trim(); store.save(); broadcast(); } });
ipcMain.handle('settings:set', (_, patch) => setSettings(patch));
ipcMain.handle('manual:add', async () => {
  const r = await dialog.showOpenDialog(mainWin, { properties: ['openFile'], filters: [{ name: 'Programs', extensions: ['exe', 'bat', 'cmd'] }] });
  if (r.canceled || !r.filePaths[0]) return;
  const exe = r.filePaths[0];
  store.data().manualGames.push({ id: 'manual:' + Date.now().toString(36), name: path.basename(exe, path.extname(exe)), exe, added: Date.now() });
  store.save(); await refreshGames(true);
});
ipcMain.handle('folder:add', async () => {
  const r = await dialog.showOpenDialog(mainWin, { properties: ['openDirectory'], title: 'Folder that contains your game folders' });
  if (r.canceled || !r.filePaths[0]) return;
  if (!S().watchFolders.includes(r.filePaths[0])) setSettings({ watchFolders: [...S().watchFolders, r.filePaths[0]] });
});
ipcMain.handle('game:unignore', async (_, id) => { store.patchGame(id, { ignored: false, ignoredName: '' }); await refreshGames(true); });
ipcMain.handle('folder:remove', (_, p) => setSettings({ watchFolders: S().watchFolders.filter(f => f !== p) }));
ipcMain.handle('export:library', async (_, fmt) => {
  const rows = snapshot().games.filter(g => !g.hidden);
  if (fmt === 'md') return saveTo('game-library.md', `# My game library (${rows.length})\n\n` + rows.map(g => `- **${g.name}** — ${g.source}${g.playtime ? `, ${(g.playtime / 60).toFixed(1)}h` : ''}`).join('\n'));
  return saveTo('game-library.csv', toCsv([['Name', 'Source', 'Genres', 'Status', 'Hours played', 'Size GB', 'Favorite'],
    ...rows.map(g => [g.name, g.source, g.genres.join('/'), g.status, (g.playtime / 60).toFixed(1), (g.sizeOnDisk / 1e9).toFixed(2), g.favorite ? 'yes' : ''])]));
});
ipcMain.handle('export:stats', () => saveTo('play-sessions.csv', toCsv([['Game', 'Start', 'End', 'Minutes'],
  ...store.data().sessions.map(s => [(find(s.id) || {}).name || s.id, new Date(s.start).toISOString(), new Date(s.end).toISOString(), s.mins])])));
ipcMain.handle('export:share', () => {
  const rows = snapshot().games.filter(g => !g.hidden).sort((a, b) => b.playtime - a.playtime);
  clipboard.writeText(`🎮 My game library (${rows.length} games)\n` + rows.slice(0, 40).map(g => `• ${g.name}${g.playtime ? ` — ${(g.playtime / 60).toFixed(1)}h` : ''}`).join('\n') + (rows.length > 40 ? `\n…and ${rows.length - 40} more` : ''));
  send('toast', 'Library list copied to clipboard');
});
ipcMain.handle('backup:export', () => saveTo('game-switcher-backup.json', JSON.stringify(store.data(), null, 2)));
ipcMain.handle('backup:import', async () => {
  const r = await dialog.showOpenDialog(mainWin, { properties: ['openFile'], filters: [{ name: 'Backup', extensions: ['json'] }] });
  if (r.canceled || !r.filePaths[0]) return;
  try {
    const obj = JSON.parse(fs.readFileSync(r.filePaths[0], 'utf8'));
    if (!obj.settings || !obj.games) throw new Error('not a Game Switcher backup');
    store.replace(obj); registerHotkeys(); scheduleAuto(); await refreshGames(false); send('toast', 'Backup restored');
  } catch (e) { send('toast', 'Restore failed: ' + e.message); }
});
ipcMain.handle('diag:copy', () => {
  clipboard.writeText([`Game Switcher ${app.getVersion()} · Electron ${process.versions.electron} · ${os.release()}`, `Games: ${state.games.length} · Running: ${Object.keys(state.running).length}`,
    `Data: ${app.getPath('userData')}`, '--- log ---', log.tail(60)].join('\n'));
  send('toast', 'Diagnostics copied to clipboard');
});
ipcMain.handle('launcher:open', (_, name) => {
  const url = { steam: 'steam://open/main', epic: 'com.epicgames.launcher://', discord: 'discord://' }[name];
  if (url) shell.openExternal(url);
});
ipcMain.handle('ui:bigpicture', () => { const on = !mainWin.isFullScreen(); mainWin.setFullScreen(on); mainWin.webContents.send('ui:fullscreen', on); });
ipcMain.on('ui:open-library', () => showMain());
ipcMain.on('ui:open-detail', (_, id) => showMain(id));
ipcMain.on('ui:hide-tray', () => { if (trayWin) trayWin.hide(); });
ipcMain.on('ui:toggle-mini', () => setSettings({ miniWidget: !S().miniWidget }));
ipcMain.on('ui:quit', () => { quitting = true; app.quit(); });

// ---------- app self-update (GitHub Releases via electron-updater; installed build only) ----------
const updateState = { status: 'idle', version: null, progress: 0, error: null }; // idle|checking|current|available|downloading|ready|error|dev
let updater = null, updateNotified = null;
function pushUpdate() { send('update', updateState); }
function setupUpdater() {
  if (!app.isPackaged) { updateState.status = 'dev'; return; }
  try {
    const { autoUpdater } = require('electron-updater');
    updater = autoUpdater;
    updater.autoDownload = false; updater.autoInstallOnAppQuit = false; updater.logger = null;
    updater.on('checking-for-update', () => { updateState.status = 'checking'; pushUpdate(); });
    updater.on('update-not-available', () => { updateState.status = 'current'; updateState.version = null; pushUpdate(); });
    updater.on('update-available', info => {
      updateState.status = 'available'; updateState.version = info.version; pushUpdate();
      if (updateNotified !== info.version) { updateNotified = info.version; notify('Update available', `Game Switcher ${info.version} is ready to download.`, () => showMain()); }
    });
    updater.on('download-progress', p => { updateState.status = 'downloading'; updateState.progress = Math.round(p.percent); pushUpdate(); });
    updater.on('update-downloaded', () => { updateState.status = 'ready'; pushUpdate(); notify('Update ready', 'Restart Game Switcher to finish updating.', () => showMain()); });
    updater.on('error', e => { updateState.status = 'error'; updateState.error = String((e && e.message) || e).split('\n')[0].slice(0, 160); log.log('updater', e); pushUpdate(); });
    setTimeout(() => { if (S().autoUpdateCheck) checkUpdates(); }, 20000);
    setInterval(() => { if (S().autoUpdateCheck) checkUpdates(); }, 6 * 3600 * 1000);
  } catch (e) { log.log('updater setup', e); updateState.status = 'error'; updateState.error = e.message; }
}
async function checkUpdates(manual) {
  if (!updater) { if (manual) send('toast', 'Update checks only work in the installed app (not when run from source)'); return; }
  if (['checking', 'downloading', 'ready'].includes(updateState.status)) return;
  try { await updater.checkForUpdates(); if (manual && updateState.status === 'current') send('toast', `You're on the latest version (v${app.getVersion()})`); }
  catch (e) { updateState.status = 'error'; updateState.error = String(e.message || e).split('\n')[0].slice(0, 160); pushUpdate(); }
}
ipcMain.handle('update:state', () => updateState);
ipcMain.handle('update:check', () => checkUpdates(true));
ipcMain.handle('update:download', async () => { if (updater && updateState.status === 'available') { updateState.status = 'downloading'; updateState.progress = 0; pushUpdate(); try { await updater.downloadUpdate(); } catch (e) { log.log('download', e); } } });
ipcMain.handle('update:install', () => { if (updater && updateState.status === 'ready') { quitting = true; updater.quitAndInstall(false, true); } });

// ---------- lifecycle ----------
const launchArg = argv => { const a = argv.find(x => x.startsWith('--launch=')); return a ? decodeURIComponent(a.slice(9)) : null; };
const closeArg = argv => { const a = argv.find(x => x.startsWith('--close=')); return a ? decodeURIComponent(a.slice(8)) : null; };
app.on('second-instance', (_, argv) => {
  const id = launchArg(argv), cid = closeArg(argv);
  if (cid) closeGame(cid); else if (id) launchGame(id); else showMain();
});
app.on('before-quit', () => {
  quitting = true; store.save(true);
  if (state.prevPlan) sys.setPowerPlan(state.prevPlan);
  globalShortcut.unregisterAll();
});
app.on('window-all-closed', e => e.preventDefault()); // live in the tray

function seedDemo() { // screenshot mode only: fake data so the stats views have something to show
  const d = store.data();
  const ids = state.games.map(g => g.id);
  d.collections = [{ id: 'c1', name: 'Co-op' }, { id: 'c2', name: 'Chill' }];
  d.sessions = [];
  for (let i = 0; i < 70; i++) {
    const end = Date.now() - Math.floor(Math.random() * 40) * 86400000 - Math.random() * 3e7;
    const mins = 15 + Math.random() * 150;
    d.sessions.push({ id: ids[Math.floor(Math.random() * Math.min(8, ids.length))], start: end - mins * 60000, end, mins });
  }
  d.sessions.sort((a, b) => a.end - b.end);
  ids.slice(0, 8).forEach((id, i) => { const g = store.game(id); g.playtime = 60 * (12 - i) + 20; g.lastPlayed = Date.now() - i * 86400000 * 9; g.favorite = i < 3; g.status = ['playing', 'backlog', 'finished', ''][i % 4]; if (i < 3) g.collections = ['c1']; });
  d.settings.onboarded = true;
}

app.whenReady().then(async () => {
  app.setAppUserModelId('local.gameswitcher');
  log.init(app.getPath('userData'));
  store.load(app.getPath('userData'));
  steamdata.init(app.getPath('userData'), () => broadcast());
  app.on('web-contents-created', (_, wc) => wc.on('console-message', (_e, level, msg, line, src) => {
    if (level >= 2) log.log('renderer error:', msg, `(${path.basename(src || '')}:${line})`);
  }));
  createTray(); createTrayWin(); createMain(); createMini();
  if (!process.argv.includes('--hidden') && !SNAP_DIR) mainWin.once('ready-to-show', () => mainWin.show());
  registerHotkeys(); scheduleAuto(); setupUpdater();
  await refreshGames(false);
  schedulePoll();
  setInterval(wellbeingTick, 60000);
  const first = launchArg(process.argv);
  if (first) launchGame(first);
  log.log('ready v' + app.getVersion(), state.games.length, 'games');
  if (SNAP_DIR) await snapshotMode();
}).catch(e => {
  log.log('startup failed', e);
  if (mainWin && !mainWin.isDestroyed() && !process.argv.includes('--hidden')) mainWin.show();
});

async function snapshotMode() { // dev-only screenshot helper
  const shot = async (win, name) => fs.writeFileSync(path.join(SNAP_DIR, name + '.png'), (await win.webContents.capturePage()).toPNG());
  const js = code => mainWin.webContents.executeJavaScript(code);
  fs.mkdirSync(SNAP_DIR, { recursive: true });
  seedDemo(); broadcast();
  await sleep(4500);
  mainWin.show(); await sleep(800);
  await shot(mainWin, 'tour');
  await js("document.getElementById('tour').hidden = true"); await sleep(300);
  await shot(mainWin, 'library');
  const fake = state.games.slice(0, 2);
  if (fake.length === 2) state.running[fake[0].id] = { since: Date.now() - 3.2e6, pids: [], suspended: false, activeMs: 0, lastTick: Date.now(), lastBreak: Date.now(), cpuPrev: 0, tsPrev: Date.now(), ram: 2.4e9, cpu: 18, closedByUs: false };
  store.patchSettings({ miniWidget: true }); broadcast(); await sleep(900);
  await shot(mainWin, 'library-running');
  await js("window.__gs.setViewMode('list')"); await sleep(600); await shot(mainWin, 'library-list');
  await js("window.__gs.setViewMode('grid'); window.__gs.openDetail(" + JSON.stringify(state.games[0].id) + ")"); await sleep(1200); await shot(mainWin, 'detail');
  await js('window.__gs.closeDetail(); window.__gs.openSettings(true)'); await sleep(700); await shot(mainWin, 'settings');
  await js("window.__gs.openSettings(false); window.__gs.setView('stats')"); await sleep(900); await shot(mainWin, 'stats');
  await js("window.__gs.setView('cleanup')"); await sleep(700); await shot(mainWin, 'cleanup');
  await js("window.__gs.setView('library')"); await sleep(300);
  trayWin.setPosition(80, 60); trayWin.show(); await sleep(900); await shot(trayWin, 'tray');
  if (miniWin.isVisible()) await shot(miniWin, 'mini');
  trayWin.hide();
  if (fake.length === 2) {
    const p = askClose(fake[0], fake[1]); await sleep(1300);
    const pw = BrowserWindow.getAllWindows().find(w => w.webContents.getURL().includes('prompt.html'));
    if (pw) await shot(pw, 'prompt');
    if (pw) pw.close(); await p;
  }
  quitting = true; app.quit();
}
