// Persistent settings + per-game data + play sessions, stored as one JSON file in userData.
const fs = require('fs');
const path = require('path');

const SETTINGS = {
  autoRefresh: true, refreshMinutes: 5, startWithWindows: false,
  switchBehavior: 'ask',        // ask | close | keep | suspend  (what to do with the game that is already running)
  autoCloseSeconds: 0,          // >0: the switch prompt auto-closes the old game after N seconds
  minimizeOnKeep: true, lowPriorityBackground: true,
  hotkeyToggle: 'Ctrl+Alt+G', hotkeyCycle: 'Ctrl+Alt+Right',
  theme: 'dark', accent: 'violet', sounds: false,
  gridSize: 176, sortBy: 'smart', viewMode: 'grid',
  compactTray: false, miniWidget: false,
  dailyLimitMin: 0, breakReminderMin: 0, idleThresholdMin: 0, lowDiskGB: 10,
  notifyUpdates: true, offerRelaunch: false, discordClientId: '', autoUpdateCheck: true,
  watchFolders: [], onboarded: false,
};
const GAME = {
  favorite: false, hidden: false, ignored: false, ignoredName: '', name: '', cover: '', status: '', notes: '',
  tags: [], collections: [], closeBehavior: 'default', args: '', admin: false,
  powerPlan: false, gameMode: false, gpu: false, closeApps: '', preScript: '', postScript: '',
  lastPlayed: 0, playtime: 0, exePath: '',
};

let file, data;
const clone = v => JSON.parse(JSON.stringify(v));
const fresh = () => ({ settings: clone(SETTINGS), games: {}, collections: [], manualGames: [], sessions: [], steamImported: false });

function load(dir) {
  file = path.join(dir, 'settings.json');
  data = fresh();
  let j;
  try { j = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return; }
  if (j.settings) { // v2 format
    data.settings = { ...clone(SETTINGS), ...j.settings };
    for (const k of ['games', 'collections', 'manualGames', 'sessions', 'steamImported']) if (j[k] !== undefined) data[k] = j[k];
  } else { // v1 format (flat) → migrate
    for (const k of ['autoRefresh', 'refreshMinutes', 'startWithWindows', 'switchBehavior']) if (k in j) data.settings[k] = j[k];
    for (const id of j.favorites || []) game(id).favorite = true;
    for (const [id, v] of Object.entries(j.lastPlayed || {})) game(id).lastPlayed = v;
    for (const [id, v] of Object.entries(j.playtime || {})) game(id).playtime = v;
  }
}

let timer;
function save(now) {
  clearTimeout(timer);
  const write = () => { try { fs.writeFileSync(file, JSON.stringify(data)); } catch { /* ignore */ } };
  now ? write() : (timer = setTimeout(write, 400));
}

function game(id) {
  let g = data.games[id];
  if (!g) g = data.games[id] = clone(GAME);
  else for (const k of Object.keys(GAME)) if (!(k in g)) g[k] = clone(GAME[k]);
  return g;
}
function patchGame(id, patch) {
  const g = game(id);
  for (const k of Object.keys(patch)) if (k in GAME) g[k] = patch[k];
  save();
  return g;
}
function patchSettings(patch) {
  for (const k of Object.keys(patch)) if (k in SETTINGS) data.settings[k] = patch[k];
  save();
}
function replace(obj) {
  const d = fresh();
  d.settings = { ...d.settings, ...(obj.settings || {}) };
  for (const k of ['games', 'collections', 'manualGames', 'sessions', 'steamImported']) if (obj[k] !== undefined) d[k] = obj[k];
  data = d; save(true);
}

module.exports = { load, save, game, patchGame, patchSettings, replace, settings: () => data.settings, data: () => data };
