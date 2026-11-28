// Stats (sessions, charts, streaks, year in review, disk) and Cleanup views.
let statsRange = 'week', reviewYear = new Date().getFullYear(), sessionsCache = [];
const DAY = 86400000;
const startOfDay = t => new Date(t).setHours(0, 0, 0, 0);
const sum = (arr, f) => arr.reduce((a, x) => a + f(x), 0);

function groupByGame(sessions) {
  const m = new Map();
  for (const s of sessions) { const e = m.get(s.id) || { name: s.name, mins: 0 }; e.mins += s.mins; m.set(s.id, e); }
  return [...m.values()].sort((a, b) => b.mins - a.mins);
}
function hbars(rows, max) {
  return rows.length ? rows.map(r => h('div', { class: 'hbar' }, h('div', { class: 'nm', text: r.name }),
    h('div', { class: 'track' }, h('i', { style: `width:${Math.max(2, r.mins / max * 100)}%` })), h('div', { class: 'v', text: fmtDur(r.mins) }))) : [h('small', { text: 'No sessions in this range yet — go play something!' })];
}
function streakOf(sessions) {
  const days = new Set(sessions.map(s => startOfDay(s.end)));
  let d = startOfDay(Date.now()), n = 0;
  if (!days.has(d)) d -= DAY; // today not played yet → streak may still be alive from yesterday
  while (days.has(d)) { n++; d -= DAY; }
  return n;
}

async function renderStats() {
  const data = await A('stats:get');
  sessionsCache = data.sessions;
  const ss = sessionsCache, now = Date.now(), today0 = startOfDay(now);
  const inRange = (a, b) => ss.filter(s => s.end >= a && s.end < b);
  const week = inRange(today0 - 6 * DAY, now + 1), prevWeek = inRange(today0 - 13 * DAY, today0 - 6 * DAY);
  const wk = sum(week, s => s.mins), pw = sum(prevWeek, s => s.mins);
  const delta = pw ? Math.round((wk - pw) / pw * 100) : null;

  // last 7 days bars
  const cols = [];
  for (let i = 6; i >= 0; i--) {
    const a = today0 - i * DAY, mins = sum(inRange(a, a + DAY), s => s.mins);
    cols.push({ label: new Date(a).toLocaleDateString(undefined, { weekday: 'short' }), mins });
  }
  const maxCol = Math.max(30, ...cols.map(c => c.mins));

  const rangeStart = statsRange === 'week' ? today0 - 6 * DAY : statsRange === 'month' ? today0 - 29 * DAY : 0;
  const top = groupByGame(ss.filter(s => s.end >= rangeStart)).slice(0, 8);

  // year in review
  const years = [...new Set(ss.map(s => new Date(s.end).getFullYear()).concat(new Date().getFullYear()))].sort((a, b) => b - a);
  const ys = ss.filter(s => new Date(s.end).getFullYear() === reviewYear);
  const months = Array.from({ length: 12 }, (_, m) => sum(ys.filter(s => new Date(s.end).getMonth() === m), s => s.mins));
  const maxMonth = Math.max(60, ...months);
  const byDay = new Map(); ys.forEach(s => byDay.set(startOfDay(s.end), (byDay.get(startOfDay(s.end)) || 0) + s.mins));
  const bestDay = [...byDay.entries()].sort((a, b) => b[1] - a[1])[0];
  const longest = ys.slice().sort((a, b) => b.mins - a.mins)[0];
  const topYear = groupByGame(ys).slice(0, 5);

  const total = sum(ss, s => s.mins);
  const kpis = [
    ['Today', fmtDur(S.today), ''], ['Last 7 days', fmtDur(wk), delta === null ? '' : `<span class="${delta >= 0 ? 'up' : 'down'}">${delta >= 0 ? '▲' : '▼'} ${Math.abs(delta)}% vs previous week</span>`],
    ['Streak', `${streakOf(ss)} day${streakOf(ss) === 1 ? '' : 's'}`, 'days in a row with a session'], ['All tracked time', fmtDur(total), `${ss.length} sessions`],
  ];
  const el = $('view-stats');
  el.replaceChildren(
    h('div', { class: 'cards' }, kpis.map(([k, v, d]) => { const c = h('div', { class: 'kpi' }, h('small', { text: k }), h('b', { text: v })); const dd = h('div', { class: 'd' }); dd.innerHTML = d; c.append(dd); return c; })),
    h('div', { class: 'panel' }, h('h3', { text: 'Last 7 days' }), h('div', { class: 'bars' }, cols.map(c => h('div', { class: 'col' }, h('span', { text: c.mins ? fmtDur(c.mins) : '' }), h('i', { style: `height:${Math.max(2, c.mins / maxCol * 120)}px` }), c.label)))),
    h('div', { class: 'two' },
      h('div', { class: 'panel' }, h('h3', {}, 'Top games', h('select', { onchange: e => { statsRange = e.target.value; renderStats(); } }, [['week', '7 days'], ['month', '30 days'], ['all', 'All time']].map(([v, l]) => h('option', { value: v, text: l, selected: statsRange === v })))),
        ...hbars(top, top[0] ? top[0].mins : 1)),
      h('div', { class: 'panel' }, h('h3', { text: 'Recent sessions' }),
        ...(ss.length ? ss.slice(-8).reverse().map(s => h('div', { class: 'hbar', style: 'grid-template-columns:1fr 70px 70px' }, h('div', { class: 'nm', text: s.name }), h('div', { class: 'v', text: ago(s.end) }), h('div', { class: 'v', text: fmtDur(s.mins) }))) : [h('small', { text: 'Sessions show up here after you play.' })]))),
    h('div', { class: 'panel' }, h('h3', {}, `Year in review`, h('select', { onchange: e => { reviewYear = Number(e.target.value); renderStats(); } }, years.map(y => h('option', { value: y, text: y, selected: y === reviewYear })))),
      h('div', { class: 'cards', style: 'margin-top:0' },
        h('div', { class: 'kpi' }, h('small', { text: 'Hours played' }), h('b', { text: (sum(ys, s => s.mins) / 60).toFixed(1) + ' h' })),
        h('div', { class: 'kpi' }, h('small', { text: 'Games played' }), h('b', { text: String(new Set(ys.map(s => s.id)).size) })),
        h('div', { class: 'kpi' }, h('small', { text: 'Busiest day' }), h('b', { text: bestDay ? fmtDur(bestDay[1]) : '—' }), h('div', { class: 'd', text: bestDay ? new Date(bestDay[0]).toLocaleDateString() : '' })),
        h('div', { class: 'kpi' }, h('small', { text: 'Longest session' }), h('b', { text: longest ? fmtDur(longest.mins) : '—' }), h('div', { class: 'd', text: longest ? longest.name : '' }))),
      h('div', { class: 'bars', style: 'height:110px;margin:6px 0 14px' }, months.map((m, i) => h('div', { class: 'col' }, h('i', { style: `height:${Math.max(2, m / maxMonth * 80)}px` }), new Date(2000, i, 1).toLocaleDateString(undefined, { month: 'short' })))),
      ...hbars(topYear, topYear[0] ? topYear[0].mins : 1)),
    h('div', { class: 'panel' }, h('h3', { text: 'Drive space' }),
      ...(S.disk.length ? S.disk.map(d => { const used = 1 - d.free / d.total, low = d.free < S.settings.lowDiskGB * 1e9;
        return h('div', { class: 'disk' }, `${d.root} — ${(d.free / 1e9).toFixed(0)} GB free of ${(d.total / 1e9).toFixed(0)} GB`, h('div', { class: 'track' }, h('i', { class: low ? 'low' : '', style: `width:${Math.round(used * 100)}%` }))); }) : [h('small', { text: 'No drives detected yet.' })]),
      h('div', { class: 'btnrow' }, h('button', { class: 'btn sm', onclick: () => A('export:stats') }, 'Export sessions CSV'))));
}

let cleanDays = 90;
function renderCleanup() {
  const now = Date.now();
  const rows = S.games.filter(g => !g.running).map(g => {
    const t = g.lastPlayed || g.installedAt || 0;
    return { g, days: t ? Math.floor((now - t) / DAY) : null, never: !g.lastPlayed };
  }).filter(r => r.days === null || r.days >= cleanDays).sort((a, b) => (b.g.sizeOnDisk || 0) - (a.g.sizeOnDisk || 0));
  const total = sum(rows, r => r.g.sizeOnDisk || 0);
  $('view-cleanup').replaceChildren(
    h('div', { class: 'panel' }, h('h3', {}, 'Games you haven\'t touched lately',
      h('select', { onchange: e => { cleanDays = Number(e.target.value); renderCleanup(); } }, [[30, '30+ days'], [90, '90+ days'], [180, '6+ months'], [365, '1+ year']].map(([v, l]) => h('option', { value: v, text: l, selected: cleanDays === v })))),
      h('small', { text: `${rows.length} games · up to ${fmtSize(total) || '0 MB'} could be freed. Uninstalling opens the launcher's own confirmation.` }),
      ...rows.map(({ g, days, never }) => h('div', { class: 'crow' },
        h('div', { class: 'thumb' }, coverEl(g, true)),
        h('div', {}, h('b', { text: g.name }), h('div', {}, h('span', { class: 'badge ' + g.source, text: srcLabel(g.source) }))),
        h('div', { class: 'dim', style: 'color:var(--muted)', text: fmtSize(g.sizeOnDisk) || '—' }),
        h('div', { style: 'color:var(--muted)', text: days === null ? 'no date' : never ? `installed ${days}d ago, never played` : `played ${days}d ago` }),
        h('div', { class: 'acts' }, h('button', { class: 'btn sm', onclick: () => A('game:folder', g.id) }, 'Folder'), h('button', { class: 'btn sm', onclick: () => openDetail(g.id) }, 'Details'), h('button', { class: 'btn sm danger', onclick: () => A('game:uninstall', g.id) }, 'Uninstall')))),
      rows.length ? null : h('div', { style: 'padding:30px;text-align:center;color:var(--muted)', text: '✨ Nothing to clean up.' })));
}
