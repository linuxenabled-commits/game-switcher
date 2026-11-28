// Tiny file logger (userData/app.log, rotated at 1 MB) used by the diagnostics button.
const fs = require('fs');
const path = require('path');
let file = null;

function init(dir) {
  file = path.join(dir, 'app.log');
  try { if (fs.statSync(file).size > 1e6) fs.renameSync(file, file + '.old'); } catch { /* no log yet */ }
}
function log(...args) {
  const text = args.map(a => (a instanceof Error ? a.stack : typeof a === 'string' ? a : JSON.stringify(a))).join(' ');
  const line = `[${new Date().toISOString()}] ${text}`;
  try { console.log(line); } catch { /* no console when relaunched by the updater/installer */ }
  if (file) { try { fs.appendFileSync(file, line + '\n'); } catch { /* ignore */ } }
}
function tail(n = 60) {
  try { return fs.readFileSync(file, 'utf8').split('\n').slice(-n).join('\n'); } catch { return ''; }
}
module.exports = { init, log, tail };
