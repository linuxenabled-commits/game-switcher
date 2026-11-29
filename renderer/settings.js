// Settings drawer, generated from a schema so every option is one line.
const SCHEMA = [
  ['General', [
    { k: 'autoRefresh', t: 'toggle', l: 'Auto-refresh game list', d: 'Rescans your launchers and updates the library + tray automatically.' },
    { k: 'refreshMinutes', t: 'select', num: true, l: 'Also check every', d: 'Installs and uninstalls are picked up within seconds anyway.', o: [[1, '1 min'], [5, '5 min'], [15, '15 min'], [60, '1 hour']] },
    { k: 'startWithWindows', t: 'toggle', l: 'Start with Windows', d: 'Launches quietly into the tray.' },
    { k: 'autoUpdateCheck', t: 'toggle', l: 'Check for app updates automatically', d: 'Looks for a new Game Switcher version at startup and every few hours.' },
    { k: 'notifyUpdates', t: 'toggle', l: 'Notify when updates finish', d: 'A Windows notification when a game finishes updating.' },
    { k: 'offerRelaunch', t: 'toggle', l: 'Offer relaunch when a game closes', d: 'Shows a notification you can click to start it again (handy after crashes).' },
    { k: 'lowDiskGB', t: 'number', l: 'Low disk warning (GB)', d: 'Warn when a game drive has less free space than this.' },
  ]],
  ['Switching games', [
    { k: 'switchBehavior', t: 'select', l: 'When starting another game', d: 'What happens to the game that is already running.', o: [['ask', 'Ask me'], ['close', 'Always close it'], ['suspend', 'Always suspend it'], ['keep', 'Always keep it open']] },
    { k: 'autoCloseSeconds', t: 'number', l: 'Auto-close countdown (seconds)', d: 'In the prompt, close the old game automatically after this long. 0 = off.' },
    { k: 'minimizeOnKeep', t: 'toggle', l: 'Minimize a game you keep open' },
    { k: 'lowPriorityBackground', t: 'toggle', l: 'Lower priority of background games', d: 'Keeps a kept-open game from stealing FPS.' },
  ]],
  ['Hotkeys', [
    { k: 'hotkeyToggle', t: 'hotkey', l: 'Open quick switcher', d: 'Works even over a fullscreen game. Click, then press a combo (Esc clears).' },
    { k: 'hotkeyCycle', t: 'hotkey', l: 'Cycle running games', d: 'Brings the next running game to the front.' },
  ]],
  ['Wellbeing', [
    { k: 'dailyLimitMin', t: 'number', l: 'Daily play limit (minutes)', d: 'A notification when you pass it. 0 = off.' },
    { k: 'breakReminderMin', t: 'number', l: 'Break reminder every (minutes)', d: '0 = off.' },
    { k: 'idleThresholdMin', t: 'number', l: 'Pause playtime when idle (minutes)', d: 'Stops counting if no keyboard/mouse input. Leave 0 if you play with a controller.' },
  ]],
  ['Appearance', [
    { k: 'theme', t: 'select', l: 'Theme', o: [['dark', 'Dark'], ['amoled', 'AMOLED black'], ['light', 'Light']] },
    { k: 'accent', t: 'accent', l: 'Accent color' },
    { k: 'compactTray', t: 'toggle', l: 'Compact tray popup', d: 'Smaller rows, icons only.' },
    { k: 'miniWidget', t: 'toggle', l: 'Mini now-playing widget', d: 'A small always-on-top card with the session timer and Close/Suspend.' },
    { k: 'sounds', t: 'toggle', l: 'Sound effects', d: 'Subtle blips on launch, switch and close.' },
  ]],
  ['Integrations', [
    { k: 'discordClientId', t: 'text', l: 'Discord Rich Presence app ID', d: 'Optional. Create an app at discord.com/developers and paste its Application ID to show "Playing X".' },
  ]],
];

function hotkeyInput(k, val) {
  const i = h('input', { type: 'text', class: 'hk', readonly: true, value: val || '(none)', title: 'Click, then press a key combo' });
  i.addEventListener('keydown', e => {
    e.preventDefault();
    if (['Escape', 'Backspace', 'Delete'].includes(e.key)) { A('settings:set', { [k]: '' }); return; }
    if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return;
    const mods = [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', e.metaKey && 'Super'].filter(Boolean);
    if (!mods.length) { toast('Include Ctrl, Alt or Shift in the combo'); return; }
    const map = { ' ': 'Space', ArrowRight: 'Right', ArrowLeft: 'Left', ArrowUp: 'Up', ArrowDown: 'Down' };
    const key = map[e.key] || (e.key.length === 1 ? e.key.toUpperCase() : e.key);
    A('settings:set', { [k]: [...mods, key].join('+') });
  });
  return i;
}

function control(f, val) {
  if (f.t === 'toggle') return h('input', { type: 'checkbox', checked: !!val, onchange: e => A('settings:set', { [f.k]: e.target.checked }) });
  if (f.t === 'select') return h('select', { onchange: e => A('settings:set', { [f.k]: f.num ? Number(e.target.value) : e.target.value }) },
    f.o.map(([v, l]) => h('option', { value: v, text: l, selected: String(val) === String(v) })));
  if (f.t === 'number') return h('input', { type: 'number', min: 0, value: val, style: 'width:90px', onchange: e => A('settings:set', { [f.k]: Math.max(0, Number(e.target.value) || 0) }) });
  if (f.t === 'text') return h('input', { type: 'text', value: val || '', style: 'width:170px', placeholder: 'Application ID', onchange: e => A('settings:set', { [f.k]: e.target.value.trim() }) });
  if (f.t === 'hotkey') return hotkeyInput(f.k, val);
  if (f.t === 'accent') return h('div', { class: 'swatches' }, Object.entries(ACCENTS).map(([name, [a, b]]) =>
    h('button', { class: 'sw' + (val === name ? ' on' : ''), title: name, style: `background:linear-gradient(135deg,${a},${b})`, onclick: () => A('settings:set', { accent: name }) })));
  return null;
}

function renderSettings() {
  const s = S.settings, d = $('drawer'), top = d.scrollTop;
  const blocks = [h('h2', { text: 'Settings' })];
  for (const [title, fields] of SCHEMA) {
    blocks.push(h('h4', { text: title }));
    for (const f of fields) {
      const row = f.t === 'toggle' ? 'label' : 'div';
      blocks.push(h(row, { class: 'srow' }, h('div', {}, h('b', { text: f.l }), f.d ? h('small', { text: f.d }) : null), control(f, s[f.k])));
    }
  }
  const ustat = { idle: 'Not checked yet', checking: 'Checking…', current: 'You\'re up to date', available: `Version ${U.version} is available`,
    downloading: `Downloading… ${U.progress}%`, ready: 'Update ready — restart to install', error: `Couldn't check: ${U.error || 'unknown error'}`,
    dev: 'Running from source — updates apply to the installed app only' }[U.status] || '';
  blocks.push(h('h4', { text: 'App updates' }),
    h('div', { class: 'srow' }, h('div', {}, h('b', { text: `Game Switcher v${S.version || ''}` }), h('small', { text: ustat })),
      U.status === 'available' ? h('button', { class: 'btn sm primary', onclick: () => A('update:download') }, 'Download')
        : U.status === 'ready' ? h('button', { class: 'btn sm primary', onclick: () => A('update:install') }, 'Restart & update')
        : h('button', { class: 'btn sm', disabled: ['checking', 'downloading'].includes(U.status) || null, onclick: () => A('update:check') }, 'Check now')));
  blocks.push(h('h4', { text: 'Games & folders' }),
    h('small', { text: 'Steam, Epic, GOG, Xbox, EA, Ubisoft, Rockstar and itch are detected automatically. Add anything else here.' }),
    ...s.watchFolders.map(p => h('div', { class: 'listrow' }, h('span', { text: '📁 ' + p, title: p }), h('button', { class: 'btn sm', onclick: () => A('folder:remove', p) }, 'Remove'))),
    h('div', { class: 'btnrow' },
      h('button', { class: 'btn sm', onclick: () => A('folder:add') }, '+ Watch a folder'),
      h('button', { class: 'btn sm', onclick: () => A('manual:add') }, '+ Add a game (.exe)')),
    ...((S.ignored || []).length ? [h('h4', { text: 'Removed (not games)' }),
      ...S.ignored.map(x => h('div', { class: 'listrow' }, h('span', { text: x.name }), h('button', { class: 'btn sm', onclick: () => A('game:unignore', x.id) }, 'Restore')))] : []),
    h('h4', { text: 'Open a launcher' }),
    h('div', { class: 'btnrow' }, ['steam', 'epic', 'discord'].map(n => h('button', { class: 'btn sm', onclick: () => A('launcher:open', n) }, n[0].toUpperCase() + n.slice(1)))),
    h('h4', { text: 'Export & share' }),
    h('div', { class: 'btnrow' },
      h('button', { class: 'btn sm', onclick: () => A('export:library', 'csv') }, 'Library CSV'),
      h('button', { class: 'btn sm', onclick: () => A('export:library', 'md') }, 'Library Markdown'),
      h('button', { class: 'btn sm', onclick: () => A('export:share') }, 'Copy share list'),
      h('button', { class: 'btn sm', onclick: () => A('export:stats') }, 'Playtime CSV')),
    h('h4', { text: 'Backup & help' }),
    h('div', { class: 'btnrow' },
      h('button', { class: 'btn sm', onclick: () => A('backup:export') }, 'Back up settings'),
      h('button', { class: 'btn sm', onclick: () => A('backup:import') }, 'Restore backup'),
      h('button', { class: 'btn sm', onclick: () => A('diag:copy') }, 'Copy diagnostics'),
      h('button', { class: 'btn sm', onclick: () => { tourShown = true; tourStep = 0; openSettings(false); renderTour(); } }, 'Replay tour')),
    h('small', { style: 'margin-top:18px', text: `Game Switcher v${S.version || ''}` }),
    h('div', { class: 'btnrow', style: 'margin-top:14px' }, h('button', { class: 'btn primary', onclick: () => openSettings(false) }, 'Done')));
  d.replaceChildren(...blocks);
  d.scrollTop = top;
}
function openSettings(open) {
  $('drawer').classList.toggle('open', open);
  if (open) { closeDetail(); renderSettings(); }
  updateScrim();
}
function syncSettings() {
  if (!$('drawer').classList.contains('open')) return;
  const a = document.activeElement;
  if (a && $('drawer').contains(a) && /INPUT|SELECT|TEXTAREA/.test(a.tagName) && a.type !== 'checkbox') return;
  renderSettings();
}
