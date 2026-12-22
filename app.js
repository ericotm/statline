/* Statline UI: hash-routed screens (Explore, Leaders, Player, Compare) over the data layer in data.js. */
(function () {
'use strict';
const SL = window.Statline;
const { TEAMS, DIVS, GROUPS, TEAM_METRICS, OL_METRICS, fmt, recs, ranking, standings } = SL;
const app = document.getElementById('app');
let model = null, index = [], lastView = null, scoreTimer = null;

/* ---------- helpers ---------- */
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ord = (n) => { const s = ['th', 'st', 'nd', 'rd'], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); };
const tcolor = (ab) => (TEAMS[ab] ? TEAMS[ab][4] : '#86868B');
const tname = (ab) => (TEAMS[ab] ? TEAMS[ab][0] : ab || '');
const dot = (c, sz) => `<span class="dot" style="background:${esc(c)}${sz ? `;width:${sz}px;height:${sz}px` : ''}"></span>`;
const norm = (s) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]/g, '');
const headshot = (url, cls) => url ? `<img class="${cls || ''}" src="${esc(url)}" alt="" loading="lazy" onerror="this.replaceWith(Object.assign(document.createElement('span'),{className:'ph'}))">` : '<span class="ph"></span>';
const ICON_SEARCH = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#86868B" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>';

const SV = (d) => `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const TAB_ICONS = {
  explore: SV('<circle cx="12" cy="12" r="9"/><path d="M15.5 8.5l-2 5-5 2 2-5z"/>'),
  scores: SV('<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M12 5v14M7 10v4M16.5 10h1.5v4h-1.5z"/>'),
  leaders: SV('<path d="M5 20V11M12 20V5M19 20v-6"/>'),
  player: SV('<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 3.6-6.5 8-6.5s8 2.5 8 6.5"/>'),
  compare: SV('<path d="M7 4v16M17 4v16M3 9h8M13 15h8"/>'),
  ask: SV('<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/>')
};
const SIDES = { Offense: ['QB', 'RB', 'WR', 'TE', 'OL'], Defense: ['PR', 'DL', 'LB', 'CB', 'S'], 'Special Teams': ['K', 'P', 'RET'], Teams: ['TEAM'] };
const isTeamGroup = (g) => g === 'TEAM' || g === 'OL';
const glabel = (g) => (g === 'TEAM' ? 'Teams' : g === 'OL' ? 'Offensive Lines' : GROUPS[g].name);
const gshort = (g) => (g === 'TEAM' ? 'Teams' : g === 'PR' ? 'Pass Rush' : g === 'RET' ? 'Returns' : g);
const metricsOf = (g) => (g === 'TEAM' ? TEAM_METRICS : g === 'OL' ? OL_METRICS : GROUPS[g].metrics);
const sideOf = (g) => Object.keys(SIDES).find((s) => SIDES[s].indexOf(g) >= 0) || 'Offense';

/* ---------- routing ---------- */
function parseHash() {
  const h = location.hash.replace(/^#\/?/, '');
  const [path, q] = h.split('?');
  const parts = (path || '').split('/').filter(Boolean).map(decodeURIComponent);
  const params = {};
  if (q) new URLSearchParams(q).forEach((v, k) => { params[k] = v; });
  return { view: parts[0] || 'explore', arg: parts[1] || null, params };
}
function href(view, arg, params) {
  const q = new URLSearchParams();
  Object.keys(params || {}).forEach((k) => { const v = params[k]; if (v !== undefined && v !== null && v !== '') q.set(k, v); });
  const qs = q.toString();
  return '#/' + view + (arg ? '/' + encodeURIComponent(arg) : '') + (qs ? '?' + qs : '');
}
/* Filters, selections and pickers replace the current history entry, so Back leaves the screen
   instead of stepping through every filter that was touched. Real navigation (links) still adds entries. */
function setParams(upd) {
  const r = parseHash();
  const next = href(r.view, r.arg, Object.assign({}, r.params, upd));
  if (next === location.hash) return;
  history.replaceState(history.state, '', next);
  render();
}
function range(p) {
  const mw = model.maxWeek, fw = model.fullWeek, tf = p.tf || 'season';
  if (tf === 'last') return [fw, fw, 'Week ' + fw, tf];
  if (tf === 'l4') return [Math.max(1, fw - 3), fw, 'Weeks ' + Math.max(1, fw - 3) + '–' + fw, tf];
  if (tf === 'week') { const w = Math.min(mw, Math.max(1, +p.w || mw)); return [w, w, 'Week ' + w, tf]; }
  return [1, mw, 'Season to date', 'season'];
}

/* ---------- small components ---------- */
function seg(items, cur, setter, label) {
  return `<div class="seg" role="group" aria-label="${esc(label)}">` + items.map(([v, l]) =>
    `<button class="${v === cur ? 'on' : ''}" aria-pressed="${v === cur}" data-set="${esc(setter(v))}">${esc(l)}</button>`).join('') + '</div>';
}
const tfSeg = (tf, withWeek) => seg([['last', 'Last week'], ['l4', 'Last 4'], ['season', 'Season']].concat(withWeek ? [['week', 'By week']] : []), tf, (v) => 'tf=' + v, 'Time frame');
function weekChips(w) {
  let s = '<div class="chips" role="group" aria-label="Week">';
  for (let i = 1; i <= model.maxWeek; i++) s += `<button class="chip num ${i === w ? 'on' : ''}" style="min-width:40px;padding:0 10px" aria-label="Week ${i}" data-set="w=${i}">${i}</button>`;
  return s + '</div>';
}
function nav(view) {
  const L = [['explore', 'Explore'], ['scores', 'Scores'], ['leaders', 'Leaders'], ['player', 'Players'], ['compare', 'Compare']];
  const upd = model.updated ? new Date(model.updated).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'unknown';
  return `<header class="nav"><div class="navin">
<a class="brand" href="#/"><svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true"><rect width="22" height="22" rx="6" fill="#1D1D1F"/><rect x="5" y="12" width="3" height="5" rx="1" fill="#fff"/><rect x="9.5" y="8" width="3" height="9" rx="1" fill="#fff"/><rect x="14" y="5" width="3" height="12" rx="1" fill="#0A84FF"/></svg>Statline</a>
<nav class="links" aria-label="Main">${L.map(([v, l]) => `<a class="${v === view ? 'on' : ''}" href="#/${v === 'explore' ? '' : v}">${l}</a>`).join('')}</nav>
<div class="navsearch">${ICON_SEARCH}<label class="sr" for="nq">Search players and teams</label><input id="nq" type="search" placeholder="Search" autocomplete="off" data-search role="combobox" aria-expanded="false" aria-controls="nq-list" aria-autocomplete="list"></div>
<span class="upd" title="${esc(model.error || '')}">${model.season} · Wk ${model.maxWeek} · ${esc(upd)}<button data-act="refresh">Refresh</button></span>
</div></header>
<nav class="tabbar" aria-label="Sections">${L.map(([v, l]) => `<a class="${v === view ? 'on' : ''}" href="#/${v === 'explore' ? '' : v}" ${v === view ? 'aria-current="page"' : ''}>${TAB_ICONS[v]}<span>${l}</span></a>`).join('')}<button data-act="ask">${TAB_ICONS.ask}<span>Ask</span></button></nav>`;
}

/* ---------- charts ---------- */
function weekVals(ent, m) { const out = []; for (let w = 1; w <= model.maxWeek; w++) out.push(ent.weeks[w] ? m.a([ent.weeks[w]]) : null); return out; }
function barChart(vals, m, a, b, avg, height) {
  const h = height || 170;
  const nums = vals.filter((v) => v !== null).map(Math.abs);
  const max = Math.max(...nums, Math.abs(avg || 0), 0) * 1.12 || 1;
  const cols = vals.map((v, i) => {
    const w = i + 1, inr = w >= a && w <= b;
    if (v === null) return `<div class="bcol"><div class="barea" style="height:${h}px"><span class="bl" style="color:#86868B">–</span></div><span class="wk">${w}</span></div>`;
    const ht = Math.max(1.5, (Math.abs(v) / max) * 100 - 10);
    const c = v < 0 ? (inr ? '#E07000' : '#F3C69B') : (inr ? '#0066CC' : '#C9DAF0');
    return `<div class="bcol"><div class="barea" style="height:${h}px"><span class="bl num" style="color:${inr ? '#1D1D1F' : '#6E6E73'}">${esc(fmt(v, m))}</span><div class="b" title="Week ${w}: ${esc(fmt(v, m))}" style="height:${ht.toFixed(1)}%;background:${c}"></div></div><span class="wk num">${w}</span></div>`;
  }).join('');
  const avgLine = avg > 0 ? `<div class="avgline" style="bottom:${(22 + ((avg / max) * 100 - 10) / 100 * h).toFixed(0)}px"></div>` : '';
  return `<div class="bchart">${avgLine}<div class="bcols">${cols}</div></div>`;
}
function lineChart(series, m) {
  // Phones draw a narrower chart so text and dots stay readable once scaled to the screen.
  const narrow = window.innerWidth < 700;
  const n = model.maxWeek, W = narrow ? 420 : 800, x = (i) => 52 + i * ((W - 72) / Math.max(1, n - 1));
  const all = [];
  series.forEach((s) => s.vals.forEach((v) => { if (v !== null) all.push(v); }));
  let hi = Math.max(...all, 0), lo = Math.min(0, ...all);
  hi = hi > 0 ? hi * 1.08 : (lo < 0 ? 0 : 1);
  const span = hi - lo || 1, y = (v) => 230 - ((v - lo) / span) * 200;
  let svg = `<svg class="lchart" viewBox="0 0 ${W} 262" role="img" aria-label="Week by week chart">`;
  for (let k = 0; k <= 3; k++) {
    const v = lo + (span * k) / 3, yy = y(v);
    svg += `<line x1="52" x2="${W - 20}" y1="${yy.toFixed(1)}" y2="${yy.toFixed(1)}" stroke="${k === 0 ? '#D2D2D7' : '#F0F0F2'}"/><text x="44" y="${(yy + 4).toFixed(1)}" text-anchor="end" font-size="12" fill="#6E6E73">${esc(fmt(v, m))}</text>`;
  }
  if (lo < 0) svg += `<line x1="52" x2="${W - 20}" y1="${y(0).toFixed(1)}" y2="${y(0).toFixed(1)}" stroke="#86868B" stroke-dasharray="4 4"/>`;
  series.forEach((s) => {
    let d = '', dots = '', pen = false;
    s.vals.forEach((v, i) => {
      if (v === null) { pen = false; return; }
      d += (pen ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(v).toFixed(1) + ' '; pen = true;
      if (!s.dash) dots += `<circle cx="${x(i).toFixed(1)}" cy="${y(v).toFixed(1)}" r="4" fill="#fff" stroke="${s.color}" stroke-width="2.5"><title>Week ${i + 1}: ${esc(fmt(v, m))}</title></circle>`;
    });
    svg += `<path d="${d}" fill="none" stroke="${s.color}" stroke-width="${s.dash ? 2 : 3}" ${s.dash ? 'stroke-dasharray="5 5"' : ''} stroke-linejoin="round" stroke-linecap="round"/>` + dots;
  });
  for (let i = 0; i < n; i++) if ((n <= (narrow ? 8 : 14)) || (n - 1 - i) % 2 === 0) svg += `<text x="${x(i).toFixed(1)}" y="256" text-anchor="middle" font-size="12" fill="#6E6E73">W${i + 1}</text>`;
  return svg + '</svg>';
}

/* ---------- entity rows (players or teams) ---------- */
function teamEnts(conf) {
  return Object.values(model.teams).filter((t) => !conf || conf === 'All' || TEAMS[t.abbr][2] === conf)
    .map((t) => ({ id: t.abbr, name: t.name, team: t.abbr, weeks: t.weeks, kind: 'team' }));
}
function rowsFor(g, m, a, b, conf) {
  if (isTeamGroup(g)) {
    const rows = teamEnts(conf).map((e) => { const gg = recs(e, a, b); return { e, g: gg, v: m.a(gg) }; }).filter((r) => r.g.length);
    rows.sort((x, y) => (m.low ? x.v - y.v : y.v - x.v) || x.e.name.localeCompare(y.e.name));
    return rows;
  }
  return ranking(model, g, m, a, b, conf).map((r) => ({ e: { id: r.p.id, name: r.p.name, team: r.p.team, weeks: r.p.weeks, headshot: r.p.headshot, kind: 'player' }, g: r.g, v: r.v }));
}
/* Benchmark: per-game average of the top 32 (about one starter per team). */
function perGameAvg(rows, m) {
  let s = 0, n = 0;
  rows.slice(0, 32).forEach((r) => Object.values(r.e.weeks).forEach((rec) => { s += m.a([rec]); n++; }));
  return n ? s / n : 0;
}
const entHref = (e) => (e.kind === 'player' ? `#/player/${encodeURIComponent(e.id)}` : `#/team/${encodeURIComponent(e.id)}`);

/* ---------- Explore ---------- */
function viewExplore(p) {
  const side = p.side || 'Offense', conf = p.conf || 'AFC', mw = model.maxWeek, fw = model.fullWeek;
  const partial = fw < mw;
  const tiles = SIDES[side].map((g) => {
    const ms = metricsOf(g), m = ms[0];
    const rows = rowsFor(g, m, 1, mw);
    const lead = rows[0];
    const name = g === 'OL' ? 'Offensive Line' : g === 'TEAM' ? 'All 32 teams' : GROUPS[g].name;
    const key = g === 'OL' ? 'Sacks Allowed · Y/C · Rush Yds (team)' : g === 'TEAM' ? 'Points · Yards · Turnovers · Sacks · Win %' : GROUPS[g].key;
    const leadTxt = lead ? `${m.low ? 'Fewest ' + esc(m.l.toLowerCase()) : esc(m.s) + ' leader'} <b>${esc(lead.e.kind === 'team' ? TEAMS[lead.e.id][1] : lead.e.name)} · ${esc(fmt(lead.v, m))}</b>` : 'No data yet';
    return `<a class="tile" href="${href('leaders', null, { g })}"><span class="ab">${esc(g === 'TEAM' ? 'NFL' : g)}</span><span class="nm">${esc(name)}</span><span class="ms">${esc(key)}</span><span class="ld">${leadTxt}</span></a>`;
  }).join('');
  const WL = [['QB', 'pyds', 'Passing yards'], ['RB', 'ryds', 'Rushing yards'], ['WR', 'recyds', 'Receiving yards'], ['PR', 'sk', 'Sacks']];
  const wl = WL.map(([g, k, label]) => {
    const m = GROUPS[g].metrics.find((x) => x.k === k);
    const r = ranking(model, g, m, fw, fw)[0];
    if (!r) return '';
    const vals = weekVals(r.p, m).slice(0, fw), mx = Math.max(...vals.filter((v) => v !== null), 1);
    const spark = vals.map((v, i) => v === null ? '<span class="off"></span>' : `<span class="${i === fw - 1 ? 'on' : ''}" style="height:${Math.max(6, (v / mx) * 100).toFixed(0)}%"></span>`).join('');
    return `<a class="lcard" href="#/player/${encodeURIComponent(r.p.id)}"><span class="eyebrow">${esc(label)}</span><span class="big num">${esc(fmt(r.v, m))}</span>
<span style="font-size:15px;font-weight:600;margin-top:10px">${esc(r.p.name)}</span><span class="note" style="display:flex;align-items:center;gap:6px">${dot(tcolor(r.p.team))}${esc(tname(r.p.team))}</span>
<span class="note num">Season total ${esc(fmt(m.a(recs(r.p, 1, mw)), m))}</span><span class="spark" aria-hidden="true">${spark}</span></a>`;
  }).join('');
  const st = standings(model);
  const divs = DIVS.filter((d) => d.startsWith(conf)).map((d) => {
    const rows = Object.keys(TEAMS).filter((ab) => TEAMS[ab][3] === d).map((ab) => ({ ab, ...st[ab], pct: (st[ab].w + st[ab].t / 2) / Math.max(1, st[ab].w + st[ab].l + st[ab].t) }))
      .sort((x, y) => y.pct - x.pct || (y.pf - y.pa) - (x.pf - x.pa));
    return `<div class="card" style="padding:22px 24px 10px"><div style="display:flex;justify-content:space-between;align-items:baseline;margin-bottom:8px"><span style="font-size:17px;font-weight:600">${esc(d.replace(conf + ' ', ''))}</span><span class="note" style="font-size:12px">W–L · Diff</span></div>
${rows.map((r) => { const pd = r.pf - r.pa; return `<a class="trow" href="#/team/${r.ab}">${dot(tcolor(r.ab))}<span>${esc(TEAMS[r.ab][0])}</span><span class="rec num">${r.w}–${r.l}${r.t ? '–' + r.t : ''}</span><span class="pd num">${pd > 0 ? '+' : ''}${pd}</span></a>`; }).join('')}</div>`;
  }).join('');
  return `<main class="wrap" style="padding-top:0">
<section class="hero"><p class="eyebrow">${model.season} Season · Through Week ${fw}${partial ? ` · Week ${mw} in progress` : ''}</p>
<h1>Every player.<br>Every snap. Every week.</h1>
<p class="lead">Start with a player, a position or a team. Then see the week, the season, and how it ranks.</p>
<div class="bigsearch">${ICON_SEARCH.replace('width="14" height="14"', 'width="20" height="20"')}<label class="sr" for="bq">Search players and teams</label><input id="bq" type="search" placeholder="Search players or teams" autocomplete="off" data-search role="combobox" aria-expanded="false" aria-controls="bq-list" aria-autocomplete="list"></div></section>
<div class="sechead"><div><h2>Browse by position</h2><p>Each position has its own set of metrics.</p></div>${seg(Object.keys(SIDES).map((s) => [s, s]), side, (v) => 'side=' + v, 'Side of the ball')}</div>
<div class="tiles">${tiles}</div>
<div class="sechead"><div><h2>Week ${fw} leaders</h2><p>The best single-game lines from the last completed week.</p></div><a href="#/leaders" style="font-size:15px">All rankings ›</a></div>
<div class="leaders4">${wl}</div>
<div class="sechead"><div><h2>Conferences &amp; divisions</h2><p>Standings by division. Select a team to open it. <a href="${href('scores', null, { at: 'standings' })}">Full standings ›</a></p></div>${seg([['AFC', 'AFC'], ['NFC', 'NFC']], conf, (v) => 'conf=' + v, 'Conference')}</div>
<div class="divs">${divs}</div></main>`;
}

/* ---------- Scores & Standings ---------- */
const final = (g) => g.home_score !== '' && g.away_score !== '';
const scheduleWeeks = () => [...new Set(model.games.map((g) => g.week))].sort((a, b) => a - b);
/* The week being played: the first week with an unfinished game (else the last week). */
function currentWeek() {
  const open = model.games.filter((g) => !final(g)).map((g) => g.week);
  return open.length ? Math.min(...open) : Math.max(...scheduleWeeks());
}
function kickoff(g) {
  // nflverse gives the date and the kickoff time in US Eastern time.
  const [y, mo, d] = String(g.gameday).split('-').map(Number);
  const day = new Date(y, mo - 1, d).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
  let time = 'Time TBD';
  if (g.gametime) { let [h, mi] = String(g.gametime).split(':').map(Number); const ap = h >= 12 ? 'PM' : 'AM'; h = h % 12 || 12; time = `${h}:${String(mi).padStart(2, '0')} ${ap} ET`; }
  return { day, time, sort: `${g.gameday} ${g.gametime || '99:99'}` };
}

/* Full standings from final regular-season games. Tiebreakers are simplified: win %, division win %, point differential. */
function standingsTable() {
  const T = {};
  Object.keys(TEAMS).forEach((ab) => { T[ab] = { ab, w: 0, l: 0, t: 0, pf: 0, pa: 0, dw: 0, dl: 0, dt: 0, cw: 0, cl: 0, ct: 0, res: [] }; });
  model.games.filter(final).sort((a, b) => a.week - b.week).forEach((g) => {
    const h = T[g.home_team], a = T[g.away_team]; if (!h || !a) return;
    const sameDiv = TEAMS[h.ab][3] === TEAMS[a.ab][3], sameConf = TEAMS[h.ab][2] === TEAMS[a.ab][2];
    [[h, g.home_score, g.away_score], [a, g.away_score, g.home_score]].forEach(([s, us, them]) => {
      const r = us > them ? 'W' : us < them ? 'L' : 'T', k = r.toLowerCase();
      s[k]++; s.pf += us; s.pa += them; s.res.push(r);
      if (sameDiv) s['d' + k]++;
      if (sameConf) s['c' + k]++;
    });
  });
  Object.values(T).forEach((s) => {
    const gp = s.w + s.l + s.t;
    s.pct = gp ? (s.w + s.t / 2) / gp : 0;
    s.dpct = s.dw + s.dl + s.dt ? (s.dw + s.dt / 2) / (s.dw + s.dl + s.dt) : 0;
    s.cpct = s.cw + s.cl + s.ct ? (s.cw + s.ct / 2) / (s.cw + s.cl + s.ct) : 0;
    s.diff = s.pf - s.pa;
    let n = 0; const last = s.res[s.res.length - 1];
    for (let i = s.res.length - 1; i >= 0 && s.res[i] === last; i--) n++;
    s.strk = last ? last + n : '—';
  });
  return T;
}
const byDivision = (a, b) => b.pct - a.pct || b.dpct - a.dpct || b.diff - a.diff;
const byConference = (a, b) => b.pct - a.pct || b.cpct - a.cpct || b.diff - a.diff;
const recStr = (s) => `${s.w}–${s.l}${s.t ? '–' + s.t : ''}`;
const pctStr = (p) => (p >= 1 ? '1.000' : p.toFixed(3).replace(/^0/, ''));

let live = { at: 0, games: {}, any: false };
const ESPN_FIX = { LAR: 'LA', WSH: 'WAS' };
/* Live scores for the current week from ESPN; merged into the schedule by team pair. */
async function loadLive() {
  clearTimeout(scoreTimer);
  try {
    const j = await (await fetch('https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard', { cache: 'no-store' })).json();
    const games = {}; let any = false;
    (j.events || []).forEach((ev) => {
      const c = ev.competitions[0], st = ev.status.type, side = {};
      c.competitors.forEach((t) => { side[t.homeAway] = { ab: ESPN_FIX[t.team.abbreviation] || t.team.abbreviation, score: t.score }; });
      if (!side.home || !side.away) return;
      if (st.state === 'in') any = true;
      games[side.away.ab + '@' + side.home.ab] = { state: st.state, detail: st.shortDetail, away: side.away.score, home: side.home.score };
    });
    live = { at: Date.now(), games, any };
  } catch (e) { live = { at: Date.now(), games: {}, any: false }; } // offline: schedule only
  const r = parseHash();
  if (r.view === 'scores' && (+r.params.w || currentWeek()) === currentWeek()) render();
  if (live.any) scoreTimer = setTimeout(loadLive, 60000);
}

function gameCard(g, recs) {
  const L = live.games[g.away_team + '@' + g.home_team];
  let as = final(g) ? g.away_score : '', hs = final(g) ? g.home_score : '';
  let status = final(g) ? 'Final' + (g.overtime === 1 ? '/OT' : '') : kickoff(g).time, cls = '';
  if (L) {
    if (L.state !== 'pre') { as = L.away; hs = L.home; }
    status = L.detail; if (L.state === 'in') cls = 'live';
  }
  const done = final(g) || (L && L.state === 'post');
  const row = (ab, us, them) => {
    const lose = done && +us < +them;
    return `<div class="tm ${lose ? 'lose' : ''}">${dot(tcolor(ab))}<span>${esc(TEAMS[ab] ? TEAMS[ab][1] : ab)}</span><span class="rec num">${recs[ab] ? recStr(recs[ab]) : ''}</span><b class="num">${esc(us)}</b></div>`;
  };
  return `<a class="game" href="${href('compare', null, { mode: 'teams', a: g.away_team, b: g.home_team })}" aria-label="${esc(TEAMS[g.away_team][0])} at ${esc(TEAMS[g.home_team][0])}, ${esc(status)}">
${row(g.away_team, as, hs)}${row(g.home_team, hs, as)}<div class="st ${cls}">${esc(status)}</div></a>`;
}

function standingsHead(showT, label) {
  return `<span class="thb l">${label}</span><span class="thb">W</span><span class="thb">L</span>${showT ? '<span class="thb">T</span>' : ''}<span class="thb">Pct</span><span class="thb">PF</span><span class="thb">PA</span><span class="thb">Diff</span><span class="thb">Div</span><span class="thb">Strk</span>`;
}
function standingsRow(s, showT, lead) {
  const c = (v, x) => `<span class="cell num${x ? ' ' + x : ''}">${v}</span>`;
  return `<span class="cell l"><a class="pbtn" href="#/team/${s.ab}">${lead || ''}${dot(tcolor(s.ab))}<span class="nm">${esc(TEAMS[s.ab][window.innerWidth < 700 ? 1 : 0])}</span></a></span>` +
    c(s.w) + c(s.l) + (showT ? c(s.t) : '') + c(pctStr(s.pct), 'on') + c(s.pf) + c(s.pa) + c((s.diff > 0 ? '+' : s.diff < 0 ? '−' : '') + Math.abs(s.diff)) +
    c(`${s.dw}–${s.dl}${s.dt ? '–' + s.dt : ''}`) + c(s.strk);
}

function viewScores(p) {
  const weeks = scheduleWeeks(), cur = currentWeek();
  const w = weeks.indexOf(+p.w) >= 0 ? +p.w : cur;
  const T = standingsTable();
  if (w === cur && Date.now() - live.at > 55000) setTimeout(loadLive, 0);
  // games grouped by day
  const games = model.games.filter((g) => g.week === w).sort((a, b) => kickoff(a).sort.localeCompare(kickoff(b).sort));
  const days = [];
  games.forEach((g) => { const d = kickoff(g).day; let grp = days.find((x) => x.day === d); if (!grp) days.push(grp = { day: d, games: [] }); grp.games.push(g); });
  const done = games.filter(final).length;
  const sub = w === cur ? (done ? `${done} of ${games.length} games final · live scores from ESPN` : 'Upcoming · live scores from ESPN') : (done === games.length ? 'Final scores' : `${done} of ${games.length} games final`);
  const weekChips = `<div class="chips" role="group" aria-label="Week">${weeks.map((x) => `<button class="chip num ${x === w ? 'on' : ''} ${x === cur ? 'cur' : ''}" style="min-width:44px;padding:0 10px" aria-label="Week ${x}${x === cur ? ' (this week)' : ''}" data-set="w=${x}">${x}</button>`).join('')}</div>`;
  const scores = days.map((d) => `<h3 class="dayhead">${esc(d.day)}</h3><div class="scores">${d.games.map((g) => gameCard(g, T)).join('')}</div>`).join('') || '<div class="card empty">No games scheduled this week.</div>';

  // standings
  const sv = p.sv === 'conf' ? 'conf' : 'div';
  const showT = Object.values(T).some((s) => s.t > 0);
  // Phones: nicknames and narrower columns, so W-L, Pct and points fit before sideways scrolling.
  const cols = window.innerWidth < 700 ? `minmax(118px,1.5fr) repeat(${showT ? 9 : 8}, minmax(40px,1fr))` : `minmax(190px,2.4fr) repeat(${showT ? 9 : 8}, minmax(44px,1fr))`;
  const confBlock = (conf) => {
    if (sv === 'div') {
      return DIVS.filter((d) => d.startsWith(conf)).map((d) => {
        const rows = Object.values(T).filter((s) => TEAMS[s.ab][3] === d).sort(byDivision);
        return `<div class="card stand"><h3>${esc(d)}</h3><div class="tbox"><div class="gridtbl standtbl" style="grid-template-columns:${cols}">${standingsHead(showT, 'Team')}${rows.map((s) => standingsRow(s, showT)).join('')}</div></div></div>`;
      }).join('');
    }
    const teams = Object.values(T).filter((s) => TEAMS[s.ab][2] === conf);
    const leaders = DIVS.filter((d) => d.startsWith(conf)).map((d) => teams.filter((s) => TEAMS[s.ab][3] === d).sort(byDivision)[0]).sort(byConference);
    const rest = teams.filter((s) => leaders.indexOf(s) < 0).sort(byConference);
    const seeded = leaders.concat(rest);
    let rows = '';
    seeded.forEach((s, i) => {
      if (i === 7) rows += `<span class="standcut" style="grid-column:1/-1">Outside the playoffs</span>`;
      const seed = i < 7 ? `<span class="seed">${i + 1}</span>` : '<span class="seed out"></span>';
      rows += standingsRow(s, showT, seed);
    });
    return `<div class="card stand"><h3>${conf} playoff picture</h3><p class="note" style="margin:2px 0 8px">Seeds 1–4: division leaders. Seeds 5–7: wild cards.</p><div class="tbox"><div class="gridtbl standtbl" style="grid-template-columns:${cols}">${standingsHead(showT, 'Seed · Team')}${rows}</div></div></div>`;
  };
  return `<main class="wrap">
<div class="between"><div><p class="eyebrow">${model.season} Season · Week ${w}${w === cur ? ' · this week' : ''}</p><h1 class="title">Scores</h1><p class="sub">${esc(sub)}</p></div></div>
<div style="margin-top:20px">${weekChips}</div>
<div class="weekgames">${scores}</div>
<div class="sechead" id="standings"><div><h2>Standings</h2><p>Regular season, final games only. Ties broken by win %, then division (or conference) record, then point differential; the NFL's full tiebreakers can differ.</p></div>${seg([['div', 'Divisions'], ['conf', 'Playoff picture']], sv, (v) => 'sv=' + v, 'Standings view')}</div>
<div class="standgrid"><div>${confBlock('AFC')}</div><div>${confBlock('NFC')}</div></div></main>`;
}

/* ---------- Leaders ---------- */
function viewLeaders(p) {
  const g = p.g && (GROUPS[p.g] || isTeamGroup(p.g)) ? p.g : 'RB';
  const ms = metricsOf(g), m = ms.find((x) => x.k === p.m) || ms[0];
  const [a, b, tfLabel, tf] = range(p);
  const conf = p.conf || 'All';
  const rows = rowsFor(g, m, a, b, conf);
  const side = sideOf(g);
  const header = `<div class="between"><div><p class="eyebrow">Leaders · ${esc(tfLabel)}</p><h1 class="title">${esc(glabel(g))}</h1>
<p class="sub">Ranked by ${esc(m.l)} · ${rows.length} ${isTeamGroup(g) ? 'teams' : 'players'}${m.rate && !isTeamGroup(g) && GROUPS[g].qualNote ? ` · qualified: ${esc(GROUPS[g].qualNote)}` : ''}</p></div>
<div class="row">${seg(Object.keys(SIDES).map((s) => [s, s]), side, (v) => `g=${SIDES[v][0]}&m=&sel=`, 'Side of the ball')}${seg([['All', 'All teams'], ['AFC', 'AFC'], ['NFC', 'NFC']], conf, (v) => 'conf=' + v, 'Conference')}</div></div>
<div class="row" style="margin-top:20px">${SIDES[side].length > 1 ? seg(SIDES[side].map((x) => [x, gshort(x)]), g, (v) => `g=${v}&m=&sel=`, 'Position') : ''}${tfSeg(tf, true)}</div>
${tf === 'week' ? `<div style="margin-top:12px">${weekChips(a)}</div>` : ''}`;
  if (!rows.length) return `<main class="wrap">${header}<div class="card empty" style="margin-top:24px">No qualifying ${esc(glabel(g).toLowerCase())} for this time frame.</div></main>`;
  const sel = rows.find((r) => r.e.id === p.sel) || rows[0];
  const selRank = rows.indexOf(sel) + 1;
  const maxAbs = Math.max(...rows.map((r) => Math.abs(r.v))) || 1;
  const best = Math.abs(rows[0].v);
  // Lower-is-better metrics: the leader gets the full bar, others scale by best/value.
  const barW = (v) => (m.low ? (Math.abs(v) ? (best / Math.abs(v)) * 100 : 100) : (Math.abs(v) / maxAbs) * 100);
  const top = rows.slice(0, 10).map((r, i) => `<button class="lbrow ${r === sel ? 'on' : ''}" data-set="sel=${esc(r.e.id)}"><span class="rk num">${i + 1}</span>
<span style="min-width:0"><span class="nm">${esc(r.e.name)}</span><span class="tm">${dot(tcolor(r.e.team))}${esc(r.e.kind === 'team' ? TEAMS[r.e.team][3] : tname(r.e.team))}</span></span>
<span class="bar"><span class="fill" style="width:${Math.max(2, barW(r.v)).toFixed(1)}%"></span></span><span class="val num">${esc(fmt(r.v, m))}</span></button>`).join('');
  const avg = perGameAvg(rows, m);
  const selPanel = `<aside class="card side"><p class="eyebrow">Selected</p>
<div class="selhead">${sel.e.kind === 'player' ? headshot(sel.e.headshot) : `<span class="ph" style="background:${tcolor(sel.e.id)}"></span>`}<div><h2 style="font-size:24px">${esc(sel.e.name)}</h2><p class="note" style="margin:4px 0 0">${esc(sel.e.kind === 'player' ? tname(sel.e.team) + ' · ' + GROUPS[g].one : TEAMS[sel.e.id][3])}</p></div></div>
<div style="display:flex;align-items:baseline;gap:12px;margin-top:22px;flex-wrap:wrap"><span class="num" style="font-size:56px;font-weight:700;letter-spacing:-0.04em;line-height:1">${esc(fmt(sel.v, m))}</span><span class="note" style="font-size:14px">${esc(m.l)}<br>${esc(tfLabel)}</span></div>
<div class="row" style="margin-top:16px;gap:8px"><span class="pill blue">Rank ${selRank} of ${rows.length}</span><span class="pill">${selRank === 1 ? 'Leads the field' : 'Top ' + Math.max(1, Math.round((selRank / rows.length) * 100)) + '%'}</span></div>
<div style="display:flex;justify-content:space-between;align-items:baseline;margin:30px 0 14px"><span style="font-size:15px;font-weight:600">By week</span><span class="note" style="font-size:12px">Highlighted: ${esc(tfLabel)}</span></div>
${barChart(weekVals(sel.e, m), m, a, b, avg)}
<div class="legend" style="font-size:12px"><span><span class="dash"></span>${isTeamGroup(g) ? 'League' : 'Top-32'} average per game · ${esc(fmt(avg, m))}</span></div>
<a href="${entHref(sel.e)}" style="display:inline-flex;align-items:center;min-height:44px;margin-top:8px;font-size:15px">${sel.e.kind === 'player' ? 'Open player profile ›' : 'Open team page ›'}</a></aside>`;
  const shown = p.all === '1' ? rows : rows.slice(0, 50);
  const gridCols = `44px minmax(220px,1.8fr) repeat(${ms.length}, minmax(74px,1fr))`;
  let tbl = `<span class="thb l" style="justify-content:flex-end">#</span><span class="thb l">${isTeamGroup(g) ? 'Team' : 'Player'}</span>` +
    ms.map((x) => `<button class="thb ${x === m ? 'on' : ''}" title="${esc(x.l)}" data-set="m=${x.k}">${esc(x.s)}${x === m ? (x.low ? ' ↑' : ' ↓') : ''}</button>`).join('');
  tbl += shown.map((r, i) => {
    const s = r === sel ? ' selrow' : '';
    return `<span class="cell num${s}"><span class="rk2 ${i < 10 ? 't10' : ''}">${i + 1}</span></span><span class="cell l${s}"><button class="pbtn" data-set="sel=${esc(r.e.id)}">${dot(tcolor(r.e.team))}<span class="nm">${esc(r.e.name)}</span><span class="tm">${esc(r.e.kind === 'player' ? r.e.team : '')}</span></button></span>` +
      ms.map((x) => `<span class="cell num${s}${x === m ? ' on oncol' : ''}">${esc(fmt(x === m ? r.v : x.a(r.g), x))}</span>`).join('');
  }).join('');
  return `<main class="wrap">${header}
<div class="split" style="margin-top:24px"><section class="card main"><div class="between" style="align-items:baseline"><h2>Top 10 · ${esc(m.l)}</h2><span class="note">Rank by any metric</span></div>
<div class="chips" role="group" aria-label="Rank by" style="margin-top:16px">${ms.map((x) => `<button class="chip ${x === m ? 'on' : ''}" data-set="m=${x.k}">${esc(x.l)}</button>`).join('')}</div>
<div class="lb">${top}</div></section>${selPanel}</div>
<section class="card" style="margin-top:20px"><div class="between" style="align-items:baseline;margin-bottom:12px"><h2>All ${esc(glabel(g))}</h2><span class="note">Select a column heading to rank by it</span></div>
<div class="tbox"><div class="gridtbl" style="grid-template-columns:${gridCols}">${tbl}</div></div>
${rows.length > 50 ? `<div style="margin-top:12px"><button class="btn" data-set="all=${p.all === '1' ? '' : '1'}">${p.all === '1' ? 'Show top 50' : `Show all ${rows.length}`}</button></div>` : ''}</section></main>`;
}

/* ---------- Player ---------- */
function playerGroup(pl) {
  if (pl.group) return pl.group;
  const all = recs(pl, 1, model.maxWeek);
  if (SL.sum(all, 'kickoff_returns') + SL.sum(all, 'punt_returns') > 0) return 'RET';
  return null;
}
function viewPlayer(id, p) {
  let pl = id && model.players[id];
  if (!pl) {
    const r = ranking(model, 'QB', GROUPS.QB.metrics[0], 1, model.maxWeek)[0];
    pl = r && r.p;
    if (!pl) return '<main class="wrap"><div class="card empty">No players found.</div></main>';
  }
  const gk = playerGroup(pl), mw = model.maxWeek;
  const team = pl.team, st = standings(model)[team] || { w: 0, l: 0, t: 0 };
  const played = recs(pl, 1, mw);
  if (!gk) {
    return `<main class="wrap"><section class="card phero"><div class="who">${headshot(pl.headshot)}<div><p class="eyebrow">${esc(pl.pos)} · ${esc(tname(team))}</p><h1>${esc(pl.name)}</h1></div></div></section>
<div class="card empty" style="margin-top:20px">Statline doesn't track individual metrics for this position (${esc(pl.pos)}). Offensive lines are ranked as units under Leaders › Offense › OL.</div></main>`;
  }
  const G = GROUPS[gk], ms = G.metrics, m = ms.find((x) => x.k === p.m) || ms[0];
  const [a, b, tfLabel, tf] = range(p);
  const g = recs(pl, a, b);
  const rankText = (mm, aa, bb) => {
    const rows = ranking(model, gk, mm, aa, bb);
    const i = rows.findIndex((r) => r.p === pl);
    return i < 0 ? (mm.rate ? 'Not qualified' : '—') : `${ord(i + 1)} of ${rows.length}`;
  };
  const k3 = ms.slice(0, 3).map((mm) => `<div><div class="v num">${esc(fmt(mm.a(played), mm))}</div><div class="l">${esc(mm.s)} · <b style="color:#1D1D1F">${esc(rankText(mm, 1, mw).split(' of')[0])}</b></div></div>`).join('');
  const lastRec = pl.weeks[pl.last];
  const tiles = ms.map((mm) => `<div class="mtile ${mm === m ? 'on' : ''}"><button data-set="m=${mm.k}" aria-pressed="${mm === m}"><span class="lab">${esc(mm.l)}</span><span class="v num">${g.length ? esc(fmt(mm.a(g), mm)) : '—'}</span><span class="lw num">Week ${pl.last} · ${lastRec ? esc(fmt(mm.a([lastRec]), mm)) : '—'}</span></button>
<div class="ft"><span class="rk">${g.length ? esc(rankText(mm, a, b)) : 'Did not play'}</span><a href="${href('leaders', null, { g: gk, m: mm.k, tf, w: tf === 'week' ? a : '', sel: pl.id })}" aria-label="${esc(mm.l)} ranking">Ranking ›</a></div></div>`).join('');
  const mode = p.mode === 'cum' ? 'cum' : 'weekly';
  const members = ranking(model, gk, m, 1, mw).slice(0, 32).map((r) => r.p);
  let chart;
  if (mode === 'weekly') {
    let s = 0, n = 0; members.forEach((x) => Object.values(x.weeks).forEach((r) => { s += m.a([r]); n++; }));
    const avg = n ? s / n : 0;
    chart = barChart(weekVals(pl, m), m, a, b, avg, 220) + `<div class="legend"><span><span class="dash"></span>Top-32 ${esc(G.one.toLowerCase())} average per game · ${esc(fmt(avg, m))}</span></div>`;
  } else {
    const mine = [], avgS = [];
    for (let w = 1; w <= mw; w++) {
      const gg = recs(pl, 1, w); mine.push(gg.length ? m.a(gg) : null);
      let s = 0, n = 0; members.forEach((x) => { const xg = recs(x, 1, w); if (xg.length) { s += m.a(xg); n++; } });
      avgS.push(n ? s / n : null);
    }
    chart = lineChart([{ vals: avgS, color: '#86868B', dash: true }, { vals: mine, color: '#0066CC' }], m) +
      `<div class="legend"><span><span class="sw" style="background:#0066CC"></span>${esc(pl.name)}</span><span><span class="dash"></span>Top-32 ${esc(G.one.toLowerCase())} average</span></div>`;
  }
  const log = played.slice().reverse().map((r) => {
    const gm = model.gameById[r.game_id];
    let res = '', home = true;
    if (gm) {
      home = gm.home_team === r.team;
      const us = home ? gm.home_score : gm.away_score, them = home ? gm.away_score : gm.home_score;
      if (us !== '' && them !== '') res = `<b style="color:${us > them ? '#1D1D1F' : '#6E6E73'};margin-right:6px">${us > them ? 'W' : us < them ? 'L' : 'T'}</b>${us}–${them}`;
    }
    return `<span class="cell l num muted">${r.week}</span><span class="cell l">${home ? 'vs' : '@'}&nbsp;${dot(tcolor(r.opponent_team))}&nbsp;${esc(tname(r.opponent_team))}</span><span class="cell l num">${res}</span>` +
      ms.map((mm) => `<span class="cell num${mm === m ? ' on oncol' : ''}">${esc(fmt(mm.a([r]), mm))}</span>`).join('');
  }).join('');
  return `<main class="wrap">
<section class="card phero"><div class="who">${headshot(pl.headshot)}<div><p class="eyebrow" style="display:flex;align-items:center;gap:8px">${dot(tcolor(team))}${esc(G.one)} · ${esc(tname(team))}</p><h1>${esc(pl.name)}</h1>
<p class="sub" style="font-size:16px">${esc(TEAMS[team] ? TEAMS[team][3] : '')} · team ${st.w}–${st.l}${st.t ? '–' + st.t : ''} · ${played.length} game${played.length === 1 ? '' : 's'} played</p></div></div>
<div style="display:flex;flex-direction:column;align-items:flex-end;gap:22px"><a class="btn" href="${href('compare', null, { mode: 'players', g: gk === 'RET' ? 'RB' : gk, a: pl.id })}">Compare</a><div class="k3">${k3}</div></div></section>
<div class="between" style="margin:40px 0 16px;align-items:center"><div><h2 style="font-size:24px">Stats · ${esc(tfLabel)}</h2><p class="note" style="margin:4px 0 0">Select a metric to chart it. Ranks are among ${esc(G.name.toLowerCase())}.</p></div><div class="row">${tfSeg(tf, true)}</div></div>
${tf === 'week' ? `<div style="margin-bottom:16px">${weekChips(a)}</div>` : ''}
<div class="mtiles">${tiles}</div>
<section class="card" style="margin-top:20px;padding:32px"><div class="between" style="align-items:flex-start"><div><h2>${esc(m.l)}${mode === 'cum' ? ' · running total' : ' by week'}</h2>
<p class="note" style="margin:4px 0 0">${mode === 'cum' ? 'Season build-up against the position average.' : `Highlighted: ${esc(tfLabel)}. A dash means no game that week.`}</p></div>${seg([['weekly', 'Weekly'], ['cum', 'Cumulative']], mode, (v) => 'mode=' + v, 'Chart mode')}</div>
<div style="margin-top:28px">${chart}</div></section>
<section class="card" style="margin-top:20px"><div class="between" style="align-items:baseline;margin-bottom:8px"><h2>Game log</h2><span class="note">Most recent first</span></div>
<div class="tbox"><div class="gridtbl" style="grid-template-columns:56px minmax(210px,1.6fr) 96px repeat(${ms.length}, minmax(64px,1fr));min-width:860px">
<span class="thb l">Week</span><span class="thb l">Opponent</span><span class="thb l">Result</span>${ms.map((mm) => `<span class="thb" style="cursor:default" title="${esc(mm.l)}">${esc(mm.s)}</span>`).join('')}${log}</div></div></section></main>`;
}

/* ---------- Team ---------- */
const TEAM_LEADERS = [['QB', 'pyds', 'Passing yards'], ['RB', 'ryds', 'Rushing yards'], ['WR', 'recyds', 'Receiving yards'], ['TE', 'recyds', 'Tight end yards'],
  ['PR', 'sk', 'Sacks'], ['LB', 'tkl', 'Tackles'], ['CB', 'int', 'Interceptions']];
function shortKick(g) {
  const [y, mo, d] = String(g.gameday).split('-').map(Number);
  const day = new Date(y, mo - 1, d).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  return day + ' · ' + kickoff(g).time;
}
function viewTeam(ab, p) {
  if (!TEAMS[ab] || !model.teams[ab]) return `<main class="wrap"><div class="card empty">No team called “${esc(ab || '')}”. Pick one from <a href="${href('scores', null, { at: 'standings' })}">the standings</a>.</div></main>`;
  const [full, nick, conf, div, color] = TEAMS[ab];
  const ent = { id: ab, name: full, team: ab, weeks: model.teams[ab].weeks, kind: 'team' };
  const mw = model.maxWeek, ms = TEAM_METRICS, m = ms.find((x) => x.k === p.m) || ms[0];
  const [a, b, tfLabel, tf] = range(p);
  const T = standingsTable(), me = T[ab];
  const divRank = Object.values(T).filter((s) => TEAMS[s.ab][3] === div).sort(byDivision).indexOf(me) + 1;
  const rankOf = (mm, aa, bb) => { const rows = rowsFor('TEAM', mm, aa, bb); const i = rows.findIndex((r) => r.e.id === ab); return i < 0 ? null : { i: i + 1, n: rows.length }; };

  // The season at a glance: one mark per week, in schedule order.
  const sched = model.games.filter((g) => g.home_team === ab || g.away_team === ab);
  const weeks = scheduleWeeks();
  const strip = weeks.map((w) => {
    const g = sched.find((x) => x.week === w);
    if (!g) return `<li class="bye" title="Week ${w}: bye"><span class="sq"></span><span class="wn num">${w}</span></li>`;
    const home = g.home_team === ab, opp = home ? g.away_team : g.home_team;
    if (!final(g)) return `<li class="up" title="Week ${w}: ${home ? 'vs' : 'at'} ${esc(TEAMS[opp][1])}, not played yet"><span class="sq"></span><span class="wn num">${w}</span></li>`;
    const us = home ? g.home_score : g.away_score, them = home ? g.away_score : g.home_score, r = us > them ? 'W' : us < them ? 'L' : 'T';
    return `<li class="${r.toLowerCase()}" title="Week ${w}: ${r} ${us}–${them} ${home ? 'vs' : 'at'} ${esc(TEAMS[opp][1])}"><span class="sq"></span><span class="wn num">${w}</span></li>`;
  }).join('');
  const stripLabel = `Season so far: ${recStr(me)}. Filled squares are wins, outlined squares losses, dashed squares games still to play, gaps byes.`;

  const k3 = ms.slice(0, 3).map((mm) => { const rk = rankOf(mm, 1, mw); const g = recs(ent, 1, mw);
    return `<div><div class="v num">${g.length ? esc(fmt(mm.a(g), mm)) : '—'}</div><div class="l">${esc(mm.s)}${rk ? ` · <b style="color:#1D1D1F">${ord(rk.i)}</b>` : ''}</div></div>`; }).join('');

  const g = recs(ent, a, b);
  const lastW = Math.max(0, ...Object.keys(ent.weeks).map(Number)), lastRec = ent.weeks[lastW];
  const tiles = ms.map((mm) => { const rk = g.length ? rankOf(mm, a, b) : null;
    return `<div class="mtile ${mm === m ? 'on' : ''}"><button data-set="m=${mm.k}" aria-pressed="${mm === m}"><span class="lab">${esc(mm.l)}</span><span class="v num">${g.length ? esc(fmt(mm.a(g), mm)) : '—'}</span><span class="lw num">Week ${lastW} · ${lastRec ? esc(fmt(mm.a([lastRec]), mm)) : '—'}</span></button>
<div class="ft"><span class="rk">${rk ? `${ord(rk.i)} of ${rk.n}` : 'No games'}</span><a href="${href('leaders', null, { g: 'TEAM', m: mm.k, tf, w: tf === 'week' ? a : '', sel: ab })}" aria-label="${esc(mm.l)} ranking">Ranking ›</a></div></div>`; }).join('');
  const avg = perGameAvg(rowsFor('TEAM', m, 1, mw), m);

  const nextG = sched.filter((x) => !final(x)).sort((x, y) => x.week - y.week)[0];
  const schedRows = weeks.map((w) => {
    const gm = sched.find((x) => x.week === w);
    if (!gm) return `<div class="srow bye"><span class="wk num">${w}</span><span class="opp">Bye</span><span></span></div>`;
    const home = gm.home_team === ab, opp = home ? gm.away_team : gm.home_team;
    let res;
    if (final(gm)) {
      const us = home ? gm.home_score : gm.away_score, them = home ? gm.away_score : gm.home_score, r = us > them ? 'W' : us < them ? 'L' : 'T';
      res = `<span class="sres num"><b class="${r === 'W' ? 'w' : ''}">${r}</b> ${us}–${them}${gm.overtime === 1 ? ' OT' : ''}</span>`;
    } else res = `<span class="sres when">${esc(shortKick(gm))}</span>`;
    const next = gm === nextG ? ' next' : '';
    return `<a class="srow${next}" href="${href('compare', null, { mode: 'teams', a: ab, b: opp })}" aria-label="Week ${w}, ${home ? 'versus' : 'at'} ${esc(TEAMS[opp][0])}${next ? ', next game' : ''}. Compare the two teams."><span class="wk num">${w}</span><span class="opp"><span class="ha">${home ? 'vs' : '@'}</span>${dot(tcolor(opp))}<span class="onm">${esc(TEAMS[opp][window.innerWidth < 700 ? 1 : 0])}</span>${next ? '<span class="pill blue">Next</span>' : ''}</span>${res}</a>`;
  }).join('');

  const leaders = TEAM_LEADERS.map(([gk, k, label]) => {
    const mm = GROUPS[gk].metrics.find((x) => x.k === k) || GROUPS[gk].metrics[0];
    const all = ranking(model, gk, mm, 1, mw), i = all.findIndex((r) => r.p.team === ab);
    if (i < 0) return '';
    const r = all[i];
    return `<a class="tlead" href="#/player/${encodeURIComponent(r.p.id)}">${headshot(r.p.headshot)}<span class="who"><span class="lab">${esc(label)}</span><span class="nm">${esc(r.p.name)}</span></span><span class="val"><b class="num">${esc(fmt(r.v, mm))}</b><span class="note">${ord(i + 1)} among ${esc(gk === 'PR' ? 'pass rushers' : GROUPS[gk].name.toLowerCase())}</span></span></a>`;
  }).join('');

  return `<main class="wrap">
<section class="card phero thero"><div class="who"><span class="tswatch" style="background:${esc(color)}" aria-hidden="true">${esc(ab)}</span><div><p class="eyebrow">${esc(div)}</p><h1>${esc(full)}</h1>
<p class="sub" style="font-size:16px">${recStr(me)} · ${ord(divRank)} in the ${esc(div.replace(conf + ' ', ''))} · ${me.diff > 0 ? '+' : me.diff < 0 ? '−' : ''}${Math.abs(me.diff)} point differential</p></div></div>
<div class="thside"><a class="btn" href="${href('compare', null, { mode: 'teams', a: ab })}">Compare</a><div class="k3">${k3}</div></div>
<ol class="strip" aria-label="${esc(stripLabel)}">${strip}</ol></section>
<div class="between" style="margin:40px 0 16px;align-items:center"><div><h2 style="font-size:24px">Team stats · ${esc(tfLabel)}</h2><p class="note" style="margin:4px 0 0">Select a stat to chart it. Ranks are among all 32 teams.</p></div><div class="row">${tfSeg(tf, true)}</div></div>
${tf === 'week' ? `<div style="margin-bottom:16px">${weekChips(a)}</div>` : ''}
<div class="mtiles">${tiles}</div>
<section class="card" style="margin-top:20px;padding:32px"><h2>${esc(m.l)} by week</h2><p class="note" style="margin:4px 0 0">Highlighted: ${esc(tfLabel)}. A dash means no game that week.</p>
<div style="margin-top:28px">${barChart(weekVals(ent, m), m, a, b, avg, 220)}</div>
${avg > 0 ? `<div class="legend"><span><span class="dash"></span>League average per game · ${esc(fmt(avg, m))}</span></div>` : ''}</section>
<div class="tgrid"><section class="card"><div class="between" style="align-items:baseline;margin-bottom:8px"><h2>Schedule</h2><span class="note">Select a game to compare the teams</span></div>${schedRows}</section>
<section class="card"><div class="between" style="align-items:baseline;margin-bottom:8px"><h2>${esc(nick)} leaders</h2><span class="note">Season to date</span></div>${leaders || '<p class="note">No player stats yet.</p>'}</section></div></main>`;
}

/* ---------- Compare ---------- */
function compareEnts(mode, g) {
  const mw = model.maxWeek;
  if (mode === 'players') {
    return ranking(model, g, GROUPS[g].metrics[0], 1, mw).map((r) => ({ id: r.p.id, name: r.p.name, sub: GROUPS[g].one + ' · ' + tname(r.p.team), tag: r.p.team, color: tcolor(r.p.team), weeks: r.p.weeks }));
  }
  if (mode === 'teams') return Object.keys(TEAMS).sort((x, y) => TEAMS[x][0].localeCompare(TEAMS[y][0])).map((ab) => ({ id: ab, name: TEAMS[ab][0], sub: TEAMS[ab][3], tag: ab, color: tcolor(ab), weeks: model.teams[ab].weeks }));
  if (mode === 'divisions') return DIVS.map((d) => { const mem = Object.keys(TEAMS).filter((ab) => TEAMS[ab][3] === d); return { id: d, name: d, sub: 'Average of ' + mem.join(', '), tag: '', color: '#86868B', weeks: SL.avgWeeks(model, mem) }; });
  return ['AFC', 'NFC'].map((c) => ({ id: c, name: c === 'AFC' ? 'American Football Conference' : 'National Football Conference', sub: 'Average of 16 teams', tag: c, color: '#86868B', weeks: SL.avgWeeks(model, Object.keys(TEAMS).filter((ab) => TEAMS[ab][2] === c)) }));
}
const CMP_GROUPS = ['QB', 'RB', 'WR', 'TE', 'DL', 'LB', 'CB', 'S', 'K', 'P'];
function viewCompare(p) {
  const mode = ['players', 'teams', 'divisions', 'conferences'].indexOf(p.mode) >= 0 ? p.mode : 'players';
  let g = CMP_GROUPS.indexOf(p.g) >= 0 ? p.g : 'RB';
  if (mode === 'players' && p.a && model.players[p.a] && !p.g) g = playerGroup(model.players[p.a]) || g;
  const ents = compareEnts(mode, g);
  if (ents.length < 2) return `<main class="wrap"><div class="card empty">Not enough data to compare yet.</div></main>`;
  const defaults = { teams: ['DET', 'PHI'], divisions: ['NFC North', 'AFC North'], conferences: ['AFC', 'NFC'] }[mode] || [ents[0].id, ents[1].id];
  let A = ents.find((e) => e.id === p.a) || ents.find((e) => e.id === defaults[0]) || ents[0];
  let B = ents.find((e) => e.id === p.b && e !== A) || ents.find((e) => e.id === defaults[1] && e !== A) || ents.find((e) => e !== A);
  const ms = mode === 'players' ? GROUPS[g].metrics : TEAM_METRICS;
  const m = ms.find((x) => x.k === p.m) || ms[0];
  const [a, b, tfLabel, tf] = range(p);
  const ga = recs(A, a, b), gb = recs(B, a, b);
  let aw = 0, bw = 0;
  const rows = ms.map((x) => {
    const va = ga.length ? x.a(ga) : null, vb = gb.length ? x.a(gb) : null;
    const mx = Math.max(Math.abs(va || 0), Math.abs(vb || 0)) || 1;
    const aWin = va !== null && vb !== null && (x.low ? va < vb : va > vb), bWin = va !== null && vb !== null && (x.low ? vb < va : vb > va);
    if (aWin) aw++; if (bWin) bw++;
    return `<button class="crow ${x === m ? 'on' : ''}" data-set="m=${x.k}"><span class="cv a ${aWin ? 'win' : ''}">${esc(fmt(va, x))}</span><span class="bar l"><span style="width:${((Math.abs(va || 0) / mx) * 100).toFixed(1)}%;background:${aWin ? '#0066CC' : '#A9C6E8'}"></span></span>
<span class="lab">${esc(x.l)}</span><span class="bar"><span style="width:${((Math.abs(vb || 0) / mx) * 100).toFixed(1)}%;background:${bWin ? '#E07000' : '#F3C69B'}"></span></span><span class="cv b ${bWin ? 'win' : ''}">${esc(fmt(vb, x))}</span></button>`;
  }).join('');
  const summary = aw === bw ? `Even across ${ms.length} categories` : `${aw > bw ? A.name : B.name} leads ${Math.max(aw, bw)} of ${ms.length} categories`;
  const side = (E, key, accent, wins) => {
    const other = key === 'a' ? B : A;
    const open = p.open === key;
    return `<div class="cside"><div class="sw" style="background:${accent}"></div><div class="nm">${esc(E.name)}</div><div class="sb">${dot(E.color)}${esc(E.sub)}</div>
<div style="display:flex;gap:28px;margin-top:20px"><div><div class="num" style="font-size:28px;font-weight:700;letter-spacing:-0.03em">${wins} of ${ms.length}</div><div class="note">categories led</div></div>
<div><div class="num" style="font-size:28px;font-weight:700;letter-spacing:-0.03em">${esc(fmt(recs(E, a, b).length ? ms[0].a(recs(E, a, b)) : null, ms[0]))}</div><div class="note">${esc(ms[0].l.toLowerCase())}</div></div></div>
<div class="row" style="margin-top:18px;gap:8px"><button class="btn" id="chg-${key}" style="min-height:36px;font-size:13px" data-set="open=${open ? '' : key}" aria-expanded="${open}">Change</button>${mode === 'players' ? `<a class="btn" style="min-height:36px;font-size:13px" href="#/player/${encodeURIComponent(E.id)}">Profile</a>` : mode === 'teams' ? `<a class="btn" style="min-height:36px;font-size:13px" href="#/team/${encodeURIComponent(E.id)}">Team page</a>` : ''}</div>
${open ? `<div class="picker"><label class="sr" for="pf${key}">Filter</label><input id="pf${key}" type="search" placeholder="Filter" data-filter autocomplete="off">${ents.filter((e) => e !== other).map((e) => `<button class="pit ${e === E ? 'on' : ''}" data-name="${esc(norm(e.name))}" data-set="${key}=${esc(e.id)}&open=">${dot(e.color)}${esc(e.name)}<span class="t">${esc(e.tag)}</span></button>`).join('')}</div>` : ''}</div>`;
  };
  const vA = weekVals(A, m), vB = weekVals(B, m);
  return `<main class="wrap">
<div class="between"><div><p class="eyebrow">Compare · ${esc(tfLabel)}</p><h1 class="title">Head to head</h1></div>
${seg([['players', 'Players'], ['teams', 'Teams'], ['divisions', 'Divisions'], ['conferences', 'Conferences']], mode, (v) => `mode=${v}&a=&b=&m=&open=`, 'What to compare')}</div>
<div class="row" style="margin-top:24px">${mode === 'players' ? seg(CMP_GROUPS.map((x) => [x, x]), g, (v) => `g=${v}&a=&b=&m=&open=`, 'Position') : ''}${tfSeg(tf, true)}</div>
${tf === 'week' ? `<div style="margin-top:12px">${weekChips(a)}</div>` : ''}
<div style="display:flex;gap:16px;margin-top:24px;flex-wrap:wrap">${side(A, 'a', '#0066CC', aw)}<span class="vs" aria-hidden="true">vs</span>${side(B, 'b', '#E07000', bw)}</div>
<section class="card" style="margin-top:20px;padding:24px 16px 16px"><div class="between" style="align-items:baseline;padding:0 12px 12px"><h2>${esc(summary)}</h2><span class="note">Select a row to chart it below</span></div>${rows}</section>
<section class="card" style="margin-top:20px;padding:32px"><div class="between" style="align-items:flex-start"><div><h2>${esc(m.l)} by week</h2><p class="note" style="margin:4px 0 0">Gaps mean no game that week.</p></div>
<div class="legend" style="margin:0"><span><span class="sw" style="background:#0066CC"></span>${esc(A.name)}</span><span><span class="sw" style="background:#E07000"></span>${esc(B.name)}</span></div></div>
<div style="margin-top:24px">${lineChart([{ vals: vB, color: '#E07000' }, { vals: vA, color: '#0066CC' }], m)}</div></section></main>`;
}

/* ---------- search ---------- */
function buildIndex() {
  index = Object.values(model.players).map((pl) => ({ n: norm(pl.name), name: pl.name, sub: `${pl.pos} · ${tname(pl.team)}`, href: `#/player/${encodeURIComponent(pl.id)}`, img: pl.headshot, color: tcolor(pl.team), kind: 'Player', w: Object.keys(pl.weeks).length }))
    .concat(Object.keys(TEAMS).map((ab) => ({ n: norm(TEAMS[ab][0] + ' ' + ab), name: TEAMS[ab][0], sub: TEAMS[ab][3], href: `#/team/${ab}`, color: tcolor(ab), kind: 'Team', w: 99 })));
}
function searchResults(q) {
  const t = norm(q).trim();
  if (!t) return [];
  const parts = t.split(/\s+/);
  return index.filter((x) => parts.every((pp) => x.n.indexOf(pp) >= 0))
    .map((x) => ({ x, s: (x.n.startsWith(t) || x.n.split(' ').some((w) => w.startsWith(parts[0])) ? 1000 : 0) + x.w }))
    .sort((a, b) => b.s - a.s).slice(0, 8).map((r) => r.x);
}
function updateSearch(input) {
  const box = input.parentElement;
  let res = box.querySelector('.results');
  const list = searchResults(input.value);
  if (!input.value.trim()) { closeSearch(input); return; }
  if (!res) { res = document.createElement('div'); res.className = 'results'; res.id = input.id + '-list'; res.setAttribute('role', 'listbox'); res.setAttribute('aria-label', 'Search results'); box.appendChild(res); }
  res.innerHTML = list.length ? list.map((r, i) => `<a class="res ${i === 0 ? 'on' : ''}" id="${input.id}-opt${i}" role="option" aria-selected="${i === 0}" tabindex="-1" href="${esc(r.href)}">${r.kind === 'Player' ? headshot(r.img) : `<span class="ph" style="background:${esc(r.color)}"></span>`}<span style="font-weight:600;white-space:nowrap">${esc(r.name)}</span><span class="s">${esc(r.sub)}</span><span class="k">${r.kind}</span></a>`).join('')
    : `<p class="note" style="margin:0;padding:14px">No players or teams match “${esc(input.value)}”.</p>`;
  input.setAttribute('aria-expanded', String(list.length > 0));
  if (list.length) input.setAttribute('aria-activedescendant', input.id + '-opt0'); else input.removeAttribute('aria-activedescendant');
  announce(box, list.length ? `${list.length} result${list.length === 1 ? '' : 's'}. Use the up and down arrows to choose, Enter to open.` : 'No results.');
}
/* A polite live region per search box, so screen readers hear how many results appeared. */
function announce(box, text) {
  let st = box.querySelector('.srstatus');
  if (!st) { st = document.createElement('span'); st.className = 'sr srstatus'; st.setAttribute('role', 'status'); box.appendChild(st); }
  st.textContent = text;
}
function closeSearch(input) {
  const box = input.parentElement, res = box.querySelector('.results');
  if (res) res.remove();
  input.setAttribute('aria-expanded', 'false');
  input.removeAttribute('aria-activedescendant');
}
function closeAllSearch() { document.querySelectorAll('[data-search]').forEach(closeSearch); }
function moveSearch(input, step) {
  const opts = [...input.parentElement.querySelectorAll('.res')];
  if (!opts.length) return;
  const cur = opts.findIndex((o) => o.classList.contains('on'));
  const next = (cur + step + opts.length) % opts.length;
  opts.forEach((o, i) => { o.classList.toggle('on', i === next); o.setAttribute('aria-selected', String(i === next)); });
  input.setAttribute('aria-activedescendant', opts[next].id);
  opts[next].scrollIntoView({ block: 'nearest' });
}

/* ---------- focus across redraws ----------
   Every change redraws the screen, which would drop keyboard focus back to the top of the page.
   Remember the focused control by a stable attribute and put focus back on its replacement. */
const FOCUS_ATTRS = ['id', 'data-set', 'data-act', 'href'];
function focusSnapshot() {
  const el = document.activeElement;
  if (!el || el === document.body || !app.contains(el)) return null;
  if (el.matches('main h1')) return { heading: true };
  const attr = FOCUS_ATTRS.find((a) => el.hasAttribute(a));
  if (!attr) return { attr: null };
  const val = el.getAttribute(attr);
  const same = [...app.querySelectorAll(`[${attr}]`)].filter((x) => x.getAttribute(attr) === val);
  return { attr, val, n: Math.max(0, same.indexOf(el)) };
}
function restoreFocus(k, newScreen) {
  let target = null;
  if (newScreen || k.heading) {
    // Moved to another screen: start at its heading so screen readers announce where they are.
    target = app.querySelector('main h1');
    if (target) target.setAttribute('tabindex', '-1');
  } else if (k.attr) {
    const all = [...app.querySelectorAll(`[${k.attr}]`)];
    let same = all.filter((x) => x.getAttribute(k.attr) === k.val);
    // A toggle that flips its own value (e.g. "Show all" / "Show top 50"): match on the parameter name.
    if (!same.length && k.attr === 'data-set') { const name = k.val.split('=')[0] + '='; same = all.filter((x) => x.getAttribute(k.attr).startsWith(name)); }
    target = same[k.n] || same[0] || null;
    // Picked someone in a Compare picker: the picker closes, so return to that side's Change button.
    const pick = k.attr === 'data-set' && /^([ab])=[^&]*&open=$/.exec(k.val);
    if (!target && pick) target = document.getElementById('chg-' + pick[1]);
    // Closed a picker from its filter box (Escape or a tap outside): same place.
    const filt = k.attr === 'id' && /^pf([ab])$/.exec(k.val);
    if (!target && filt) target = document.getElementById('chg-' + filt[1]);
  }
  if (target) target.focus({ preventScroll: true });
}

/* ---------- render loop ---------- */
function render() {
  if (!model) return;
  const r = parseHash();
  let body;
  try {
    if (r.view === 'leaders') body = viewLeaders(r.params);
    else if (r.view === 'player') body = viewPlayer(r.arg, r.params);
    else if (r.view === 'compare') body = viewCompare(r.params);
    else if (r.view === 'scores') body = viewScores(r.params);
    else if (r.view === 'team') body = viewTeam(r.arg, r.params);
    else body = viewExplore(r.params);
  } catch (e) {
    console.error(e);
    body = `<main class="wrap"><div class="card empty">Something went wrong drawing this screen: ${esc(e.message)}</div></main>`;
  }
  const y = window.scrollY;
  const focusKey = focusSnapshot();
  app.innerHTML = nav(r.view) + body;
  const viewKey = r.view + '/' + (r.arg || '');
  const viewChanged = viewKey !== lastView;
  if (viewChanged) window.scrollTo(0, 0); else window.scrollTo(0, y);
  if (focusKey) restoreFocus(focusKey, viewChanged && lastView !== null);
  lastView = viewKey;
  document.title = 'Statline' + (r.view === 'explore' ? '' : ' — ' + ({ leaders: 'Leaders', player: 'Player', compare: 'Compare', scores: 'Scores' }[r.view] || (r.view === 'team' && TEAMS[r.arg] ? TEAMS[r.arg][0] : 'Statline')));
  if (r.view !== 'scores') clearTimeout(scoreTimer); // stop live-score polling off the Scores tab
  // Week strip: keep the selected week in view (it starts at week 1, off-screen on phones).
  const wk = app.querySelector('.chips[aria-label="Week"] .chip.on');
  if (wk) { const box = wk.parentElement; box.scrollLeft = wk.offsetLeft - box.clientWidth / 2 + wk.offsetWidth / 2; }
  if (r.view === 'scores' && r.params.at === 'standings' && viewChanged) { const el = document.getElementById('standings'); if (el) el.scrollIntoView(); }
  const f = app.querySelector('[data-filter]'); if (f) f.focus();
}

document.addEventListener('click', (e) => {
  const s = e.target.closest('[data-set]');
  if (s) {
    e.preventDefault();
    const o = {};
    s.dataset.set.split('&').forEach((kv) => { const i = kv.indexOf('='); o[kv.slice(0, i)] = kv.slice(i + 1); });
    setParams(o);
    return;
  }
  const act = e.target.closest('[data-act]');
  if (act && act.dataset.act === 'refresh') { e.preventDefault(); refreshData(act); return; }
  if (act && act.dataset.act === 'ask') { e.preventDefault(); if (window.StatlineAsk) window.StatlineAsk.open(); return; }
  if (!e.target.closest('.navsearch,.bigsearch')) closeAllSearch();
  const pk = document.querySelector('.picker');
  if (pk && !e.target.closest('.cside')) setParams({ open: '' });
});
document.addEventListener('input', (e) => {
  if (e.target.matches('[data-search]')) updateSearch(e.target);
  if (e.target.matches('[data-filter]')) {
    const t = norm(e.target.value);
    e.target.parentElement.querySelectorAll('.pit').forEach((b) => { b.style.display = b.dataset.name.indexOf(t) >= 0 ? '' : 'none'; });
  }
});
document.addEventListener('keydown', (e) => {
  if (e.target.matches('[data-search]')) {
    const input = e.target, open = input.parentElement.querySelector('.res');
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open && input.value.trim()) updateSearch(input);
      else moveSearch(input, e.key === 'ArrowDown' ? 1 : -1);
      return;
    }
    if (e.key === 'Enter') {
      const pick = input.parentElement.querySelector('.res.on') || open;
      if (pick) { e.preventDefault(); const to = pick.getAttribute('href'); input.value = ''; closeSearch(input); location.hash = to; }
      return;
    }
    if (e.key === 'Escape' && input.parentElement.querySelector('.results')) { e.stopPropagation(); closeSearch(input); return; }
  }
  if (e.key === 'Escape') { closeAllSearch(); if (document.querySelector('.picker')) setParams({ open: '' }); }
});
document.addEventListener('focusout', (e) => {
  // Tabbing away from a search box closes its results. A null relatedTarget (a tap on a result in Safari) is left to the click handler.
  if (!e.target.matches('[data-search]') || !e.relatedTarget) return;
  if (!e.target.parentElement.contains(e.relatedTarget)) closeSearch(e.target);
});
window.addEventListener('hashchange', render);

/* Phone back button (Android calls this; true = handled, false = leave the app). */
window.handleBack = () => {
  const ask = document.getElementById('ask');
  if (ask && !ask.hidden) { ask.querySelector('[data-ask="close"]').click(); return true; }
  if (document.querySelector('.picker')) { setParams({ open: '' }); return true; }
  if (document.querySelector('.results')) { closeAllSearch(); return true; }
  const r = parseHash();
  if (r.view !== 'explore' || Object.keys(r.params).length) {
    if (history.length > 1) history.back(); else location.hash = '#/';
    return true;
  }
  return false;
};

async function refreshData(btn) {
  btn.textContent = 'Updating…'; btn.disabled = true;
  try { await fetch('api/refresh', { method: 'POST' }); } catch (e) { /* offline: reload the cache */ }
  await start();
}
async function start() {
  try {
    model = await SL.load();
    SL.model = model; // shared with the Ask panel
    buildIndex();
    render();
  } catch (e) {
    console.error(e);
    app.innerHTML = `<div class="loading"><p>Couldn't load the stats.</p><p class="note">${esc(e.message)}</p><p class="note">Check the internet connection, then try again.</p><button class="btn" onclick="location.reload()">Try again</button></div>`;
  }
}
start();
})();
