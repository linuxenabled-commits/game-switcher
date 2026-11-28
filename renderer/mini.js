// Mini now-playing widget: session timer, RAM/CPU, Suspend/Resume and Close for the longest-running game.
let S = { games: [], settings: {} };
const $ = id => document.getElementById(id);
const clock = ms => { const s = Math.max(0, Math.floor(ms / 1000)), p = n => String(n).padStart(2, '0'); return `${Math.floor(s / 3600)}:${p(Math.floor(s / 60) % 60)}:${p(s % 60)}`; };

function render() {
  applyTheme(S.settings);
  const g = S.games.filter(x => x.running).sort((a, b) => a.runningSince - b.runningSince)[0];
  const card = $('card');
  if (!g) { card.replaceChildren(); return; }
  card.className = 'card' + (g.suspended ? ' sus' : '');
  card.replaceChildren(h('div', { class: 'thumb' }, coverEl(g, true)),
    h('div', { class: 'meta' }, h('b', { text: g.name }), h('div', { class: 't', id: 'clk', text: clock(Date.now() - g.runningSince) }),
      h('small', { text: g.suspended ? 'Suspended' : `${g.ramMB} MB · CPU ${g.cpu}%` })),
    h('div', { class: 'btns' },
      g.suspended ? h('button', { onclick: () => A('game:resume', g.id) }, '▶ Resume') : h('button', { onclick: () => A('game:suspend', g.id) }, '❚❚ Suspend'),
      h('button', { class: 'stop', onclick: () => A('game:close', g.id) }, 'Close')));
  card.dataset.since = g.runningSince;
}
setInterval(() => { const c = $('clk'), s = $('card').dataset.since; if (c && s) c.textContent = clock(Date.now() - Number(s)); }, 1000);
api.on('state', s => { S = s; render(); });
A('state:get').then(s => { S = s; render(); });
