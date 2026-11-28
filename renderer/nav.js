// Keyboard + gamepad navigation for the library, and global shortcuts.
const navItems = () => [...document.querySelectorAll('#grid .card, #grid .lrow')];
const overlayOpen = () => !!document.querySelector('.modal-scrim') || $('detail').classList.contains('open') || $('drawer').classList.contains('open') || !$('tour').hidden;

function selectItem(el) {
  if (!el) return;
  sel = el.dataset.id;
  document.querySelectorAll('#grid .sel').forEach(x => x.classList.remove('sel'));
  el.classList.add('sel');
  el.scrollIntoView({ block: 'nearest' });
  const g = gameById(sel); if (g) setBg(g);
}
function move(dir) {
  const items = navItems();
  const cur = items.find(x => x.dataset.id === sel);
  selectItem(pickNeighbor(items, cur, dir));
}
function activateSel() {
  const g = gameById(sel) || gameById((navItems()[0] || {}).dataset?.id);
  if (!g) return;
  if (!sel) selectItem(navItems()[0]);
  activate(g);
}
function closeOverlays() {
  const m = document.querySelector('.modal-scrim');
  if (m) { m.remove(); return true; }
  if (!$('tour').hidden) return false;
  if ($('detail').classList.contains('open')) { closeDetail(); return true; }
  if ($('drawer').classList.contains('open')) { openSettings(false); return true; }
  return false;
}

document.addEventListener('keydown', e => {
  const typing = /INPUT|TEXTAREA|SELECT/.test((e.target.tagName || ''));
  if (e.key === 'Escape') {
    if (closeOverlays()) return;
    if (typing) { e.target.blur(); return; }
    if (query) { query = ''; $('q').value = ''; renderGrid(true); }
    return;
  }
  if (e.key === 'F11') { e.preventDefault(); A('ui:bigpicture'); return; }
  if (e.ctrlKey && /^[1-3]$/.test(e.key)) { e.preventDefault(); setView(TABS[Number(e.key) - 1][0]); return; }
  if ((e.ctrlKey && e.key.toLowerCase() === 'f') || (!typing && e.key === '/')) { e.preventDefault(); $('q').focus(); $('q').select(); return; }
  if (typing || overlayOpen() || view !== 'library') return;
  const dirs = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };
  if (dirs[e.key]) { e.preventDefault(); move(dirs[e.key]); }
  else if (e.key === 'Enter') { e.preventDefault(); activateSel(); }
  else if (e.key.toLowerCase() === 'i' && sel) openDetail(sel);
  else if (e.key.toLowerCase() === 'f' && sel) A('game:fav', sel);
});

// ----- gamepad (Xbox layout): D-pad/left stick move, A play, B back, X details, Y favorite, LB/RB tabs, Start big-picture -----
const padHeld = {};
let lastPadMove = 0;
function padLoop() {
  requestAnimationFrame(padLoop);
  if (!document.hasFocus() || !navigator.getGamepads) return;
  const now = performance.now();
  navigator.getGamepads().forEach((p, pi) => {
    if (!p) return;
    const edge = (i, fn) => { const k = pi + ':' + i, on = !!(p.buttons[i] && p.buttons[i].pressed); if (on && !padHeld[k]) fn(); padHeld[k] = on; };
    let dir = null;
    if (p.buttons[12]?.pressed || p.axes[1] < -0.6) dir = 'up';
    else if (p.buttons[13]?.pressed || p.axes[1] > 0.6) dir = 'down';
    else if (p.buttons[14]?.pressed || p.axes[0] < -0.6) dir = 'left';
    else if (p.buttons[15]?.pressed || p.axes[0] > 0.6) dir = 'right';
    if (dir && now - lastPadMove > 190 && view === 'library' && !overlayOpen()) { lastPadMove = now; move(dir); }
    edge(0, () => { if (view === 'library' && !overlayOpen()) activateSel(); });
    edge(1, () => closeOverlays());
    edge(2, () => { if (sel && !overlayOpen()) openDetail(sel); });
    edge(3, () => { if (sel && !overlayOpen()) A('game:fav', sel); });
    edge(4, () => { const i = TABS.findIndex(t => t[0] === view); setView(TABS[(i + TABS.length - 1) % TABS.length][0]); });
    edge(5, () => { const i = TABS.findIndex(t => t[0] === view); setView(TABS[(i + 1) % TABS.length][0]); });
    edge(9, () => A('ui:bigpicture'));
  });
}
requestAnimationFrame(padLoop);
