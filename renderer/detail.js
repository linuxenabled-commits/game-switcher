// Game detail side panel: metadata, notes, tags, collections, launch profile, screenshots, actions.
let detailId = null, detailMeta = { screenshots: [] }, bigShot = '', advOpen = false;

function updateScrim() { $('scrim').hidden = !($('detail').classList.contains('open') || $('drawer').classList.contains('open')); }
$('scrim').onclick = () => { closeDetail(); openSettings(false); };

function openDetail(id) {
  detailId = id; detailMeta = { screenshots: [] }; bigShot = ''; advOpen = false;
  renderDetail();
  $('detail').classList.add('open'); updateScrim();
  A('game:details', id).then(m => { if (detailId === id) { detailMeta = m; renderDetail(); } });
}
function closeDetail() { detailId = null; $('detail').classList.remove('open'); updateScrim(); }
function renderDetailLive() {
  if (!detailId) return;
  if (!gameById(detailId)) { closeDetail(); return; }
  const a = document.activeElement;
  if (a && $('detail').contains(a) && /INPUT|TEXTAREA|SELECT/.test(a.tagName)) return; // don't disturb typing
  renderDetail();
}

function renderDetail() {
  const g = gameById(detailId); if (!g) return;
  const box = $('detail'), top = box.scrollTop;
  const set = patch => A('game:set', g.id, patch);

  const chk = (label, key, hint, disabled) => h('label', { class: 'chk' }, h('span', {}, label, hint ? h('small', { text: hint }) : null),
    h('input', { type: 'checkbox', checked: !!g[key], disabled: disabled || null, onchange: e => set({ [key]: e.target.checked }) }));
  const txt = (label, key, ph, multi) => h('label', {}, label,
    multi ? h('textarea', { placeholder: ph, onchange: e => set({ [key]: e.target.value }) }, g[key] || '')
      : h('input', { type: 'text', value: g[key] || '', placeholder: ph, onchange: e => set({ [key]: e.target.value }) }));

  const direct = g.source !== 'steam' && g.source !== 'epic';
  const hero = h('div', { class: 'hero' }, coverEl(g), h('button', { class: 'x', onclick: closeDetail }, '✕'));

  const actions = h('div', { class: 'btnrow' },
    g.running ? [
      h('button', { class: 'btn primary', onclick: () => A('game:focus', g.id) }, 'Bring to front'),
      g.suspended ? h('button', { class: 'btn', onclick: () => A('game:resume', g.id) }, '▶ Resume') : h('button', { class: 'btn', onclick: () => A('game:suspend', g.id) }, '❚❚ Suspend'),
      h('button', { class: 'btn danger', onclick: () => A('game:close', g.id) }, 'Close game')]
      : h('button', { class: 'btn primary', onclick: () => A('game:launch', g.id) }, '▶ Play'),
    h('button', { class: 'btn', onclick: () => A('game:fav', g.id) }, g.favorite ? '★ Favorited' : '☆ Favorite'));

  const stats = h('div', { class: 'statgrid' },
    ...[['Played', fmtDur(g.playtime)], ['Last played', g.lastPlayed ? ago(g.lastPlayed) : 'never'], ['Size', fmtSize(g.sizeOnDisk) || '—'],
      ['Added', g.installedAt ? new Date(g.installedAt).toLocaleDateString() : '—']].map(([k, v]) => h('div', { class: 'stat' }, h('b', { text: v }), h('small', { text: k }))));

  const cols = S.collections.length ? h('div', { class: 'tagrow' }, S.collections.map(c => {
    const on = g.collections.includes(c.id);
    return h('button', { class: 'tag' + (on ? ' on' : ''), onclick: () => set({ collections: on ? g.collections.filter(x => x !== c.id) : [...g.collections, c.id] }) }, c.name);
  })) : h('small', { text: 'No collections yet — create one with the + chip in the library.' });

  const tags = h('div', { class: 'tagrow' }, g.genres.map(t => h('span', { class: 'tag', text: t })),
    g.tags.map(t => h('button', { class: 'tag on', title: 'Remove tag', onclick: () => set({ tags: g.tags.filter(x => x !== t) }) }, t + ' ×')),
    h('button', { class: 'tag', onclick: () => askText('New tag', '', v => set({ tags: [...new Set([...g.tags, v])] })) }, '+ tag'));

  const shots = detailMeta.screenshots.length ? [h('h4', { text: 'Screenshots' }),
    bigShot ? h('img', { class: 'shotbig', src: bigShot, onclick: () => { bigShot = ''; renderDetail(); } }) : null,
    h('div', { class: 'shots' }, detailMeta.screenshots.slice(0, 9).map(u => h('img', { src: u, onclick: () => { bigShot = u; renderDetail(); } })))] : [];

  const adv = h('details', { ontoggle: e => { advOpen = e.target.open; } },
    h('summary', { text: 'Launch profile (advanced)' }),
    h('small', { text: 'Applied automatically each time you start this game from Game Switcher.' }),
    chk('Run as administrator', 'admin', direct ? '' : 'Only for games Game Switcher starts directly (not Steam/Epic)', !direct),
    chk('High-performance power plan', 'powerPlan', 'Switches Windows power plan while playing, restores it after'),
    chk('Enable Windows Game Mode', 'gameMode'),
    chk('Prefer the dedicated GPU', 'gpu', g.exePath ? '' : 'Available after the game has been launched once', !g.exePath),
    txt('Close these apps first (comma separated)', 'closeApps', 'chrome.exe, spotify.exe'),
    txt('Run before launch (command)', 'preScript', 'e.g. "C:\\tools\\prep.bat"'),
    txt('Run after the game closes (command)', 'postScript', 'e.g. "C:\\tools\\cleanup.bat"'));
  adv.open = advOpen;

  const body = h('div', { class: 'dbody' },
    h('input', { type: 'text', style: 'font-size:22px;font-weight:700;width:100%;background:transparent;border:0;padding:0 0 6px;border-bottom:1px dashed transparent;color:var(--text)',
      value: g.name, title: 'Click to rename', onchange: e => set({ name: e.target.value.trim() === g.origName ? '' : e.target.value.trim() }) }),
    h('div', { class: 'badges' }, h('span', { class: 'badge ' + g.source, text: srcLabel(g.source) }), g.running ? h('span', { class: 'pill' + (g.suspended ? ' sus' : ''), text: g.suspended ? 'SUSPENDED' : 'RUNNING' }) : null,
      g.dupe ? h('span', { class: 'badge dupe', text: 'Also on another launcher' }) : null, g.needsUpdate ? h('span', { class: 'badge upd', text: 'Updating' }) : null,
      g.running ? h('span', { class: 'badge', text: `${g.ramMB} MB · CPU ${g.cpu}%` }) : null),
    actions, stats,
    g.desc ? h('div', { class: 'desc', text: g.desc }) : null,
    g.dev || g.release ? h('small', { text: [g.dev, g.release].filter(Boolean).join(' · ') }) : null,

    h('h4', { text: 'Organize' }),
    h('div', { class: 'srow' }, h('b', { text: 'Status' }),
      h('select', { onchange: e => set({ status: e.target.value }) }, [['', 'None'], ['playing', 'Playing'], ['backlog', 'Backlog'], ['finished', 'Finished'], ['dropped', 'Dropped']].map(([v, l]) => h('option', { value: v, text: l, selected: g.status === v })))),
    chk('Hide from library', 'hidden'),
    h('h4', { text: 'Collections' }), cols,
    h('h4', { text: 'Tags' }), tags,
    h('h4', { text: 'Notes' }),
    h('textarea', { placeholder: 'Builds, codes, where you stopped…', onchange: e => set({ notes: e.target.value }) }, g.notes || ''),

    h('h4', { text: 'Launching' }),
    txt('Launch options', 'args', g.source === 'epic' ? 'Epic ignores launch options' : '-windowed -novid'),
    h('div', { class: 'srow' }, h('div', {}, h('b', { text: 'When I start another game' }), h('small', { text: `What should happen to ${g.name}` })),
      h('select', { onchange: e => set({ closeBehavior: e.target.value }) }, [['default', 'Use my default'], ['ask', 'Ask me'], ['close', 'Close it'], ['suspend', 'Suspend it'], ['keep', 'Keep it open']].map(([v, l]) => h('option', { value: v, text: l, selected: g.closeBehavior === v })))),
    adv, ...shots,

    h('h4', { text: 'Manage' }),
    h('div', { class: 'btnrow' },
      g.source === 'steam' ? h('button', { class: 'btn sm', onclick: () => A('game:verify', g.id) }, 'Verify files / check update') : null,
      h('button', { class: 'btn sm', onclick: () => A('game:folder', g.id) }, 'Open folder'),
      h('button', { class: 'btn sm', onclick: () => A('game:cover', g.id) }, 'Change cover'),
      g.cover ? h('button', { class: 'btn sm', onclick: () => set({ cover: '' }) }, 'Reset cover') : null,
      h('button', { class: 'btn sm danger', onclick: () => A('game:uninstall', g.id) }, 'Uninstall…'),
      g.manual ? h('button', { class: 'btn sm danger', onclick: () => { A('game:remove', g.id); closeDetail(); } }, 'Remove from list') : null));

  box.replaceChildren(hero, body);
  box.scrollTop = top;
}
