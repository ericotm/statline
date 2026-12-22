/* Statline "Ask": a chat panel. The local server relays each step to Google Gemini (/api/ask); the
   stats tools Gemini calls run here in the browser on the same data the screens use, so answers match the app. */
(function () {
'use strict';
const SL = window.Statline;
const { TEAMS, GROUPS, TEAM_METRICS, OL_METRICS, fmt, recs, ranking, standings } = SL;

/* ---------- tool definitions (the server passes them to Gemini) ---------- */
const GROUP_KEYS = ['QB', 'RB', 'WR', 'TE', 'PR', 'DL', 'LB', 'CB', 'S', 'K', 'P', 'RET', 'TEAM', 'OL'];
const metricsOf = (g) => (g === 'TEAM' ? TEAM_METRICS : g === 'OL' ? OL_METRICS : GROUPS[g].metrics);
function metricCatalog() {
  return GROUP_KEYS.map((g) => `${g}: ` + metricsOf(g).map((m) => `${m.k}=${m.l}${m.low ? ' (lower is better)' : ''}`).join(', ')).join('\n');
}
const weekProps = {
  from_week: { type: 'integer', description: 'First week (1-18). Omit for week 1.' },
  to_week: { type: 'integer', description: 'Last week (1-18). Omit for the latest week with data.' }
};
function toolDefs() {
  return [
    { name: 'rank', description: 'Rank players (or teams) on one metric over a range of regular-season weeks. Rate metrics only include players meeting a volume qualifier. Groups and metric keys:\n' + metricCatalog(),
      input_schema: { type: 'object', additionalProperties: false, required: ['group', 'metric'], properties: Object.assign({
        group: { type: 'string', enum: GROUP_KEYS, description: 'Position group. PR = all front-seven pass rushers; TEAM = team totals; OL = offensive lines as team units.' },
        metric: { type: 'string', description: 'Metric key from the list for that group.' },
        conference: { type: 'string', enum: ['All', 'AFC', 'NFC'] },
        limit: { type: 'integer', description: 'How many rows to return (default 10, max 40).' } }, weekProps) } },
    { name: 'player_stats', description: 'One player: position group, team, every metric for the chosen weeks with league rank, and a week-by-week game log (opponent, score, metrics). Accepts partial names.',
      input_schema: { type: 'object', additionalProperties: false, required: ['name'], properties: Object.assign({ name: { type: 'string' } }, weekProps) } },
    { name: 'player_columns', description: 'Raw nflverse weekly columns for one player, for anything the metrics do not cover (e.g. passing_air_yards, receiving_epa, rushing_first_downs, target_share, fantasy_points_ppr, pressures, cov_tgt). Returns per-week values and totals.',
      input_schema: { type: 'object', additionalProperties: false, required: ['name', 'columns'], properties: Object.assign({ name: { type: 'string' }, columns: { type: 'array', items: { type: 'string' } } }, weekProps) } },
    { name: 'team_stats', description: 'One team (name, nickname or abbreviation): record, every team metric with league rank, and game-by-game results.',
      input_schema: { type: 'object', additionalProperties: false, required: ['team'], properties: Object.assign({ team: { type: 'string' } }, weekProps) } },
    { name: 'standings', description: 'Current regular-season standings for all 32 teams grouped by division: W-L-T, points for/against.',
      input_schema: { type: 'object', additionalProperties: false, properties: {} } }
  ];
}

/* ---------- tool implementations ---------- */
let model = null;
const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
const clampWeeks = (inp) => {
  const a = Math.max(1, Math.min(model.maxWeek, inp.from_week || 1));
  const b = Math.max(a, Math.min(model.maxWeek, inp.to_week || model.maxWeek));
  return [a, b];
};
function groupOf(p) {
  if (p.group) return p.group;
  const all = recs(p, 1, model.maxWeek);
  return SL.sum(all, 'kickoff_returns') + SL.sum(all, 'punt_returns') > 0 ? 'RET' : null;
}
const games = (p) => Object.keys(p.weeks).length;
const describe = (p) => `${p.name} (${p.pos}, ${p.team})`;
/* Accepts "Name", or "Name (POS, TEAM)" as returned in candidate lists, so a follow-up call can disambiguate. */
function findPlayer(name) {
  const raw = String(name || ''), hint = (raw.match(/\(([^)]*)\)/) || [])[1] || '';
  const t = norm(raw.replace(/\([^)]*\)/g, '')), parts = t.split(' ').filter(Boolean);
  const hints = norm(hint).split(' ').filter(Boolean).map((h) => h.toUpperCase());
  const match = (ps) => Object.values(model.players).filter((p) => { const n = norm(p.name); return ps.every((x) => n.indexOf(x) >= 0); });
  let cands = match(parts);
  if (!cands.length && parts.length > 1) cands = match(parts.slice(-1)); // misspelled first name: fall back to the last name
  if (hints.length) {
    const f = cands.filter((p) => hints.every((h) => h === p.team || h === p.pos || (TEAMS[p.team] && norm(TEAMS[p.team][1]).toUpperCase() === h)));
    if (f.length) cands = f;
  }
  cands.sort((x, y) => games(y) - games(x));
  const exact = cands.filter((p) => norm(p.name) === t), pool = exact.length ? exact : cands;
  if (pool.length === 1) return { p: pool[0] };
  // Same name, but one clearly carries the playing time (e.g. a star WR and a backup LB): take the regular.
  if (pool.length > 1 && games(pool[0]) >= 3 && games(pool[0]) >= 3 * games(pool[1])) return { p: pool[0], also: pool.slice(1, 4).map(describe) };
  return pool.length ? { many: pool.slice(0, 8) } : {};
}
const AMBIG = (f) => ({ error: 'Several players match. Call again with one of these exact strings as the name.', candidates: f.many.map(describe) });
function findTeam(q) {
  const t = norm(q);
  return Object.keys(TEAMS).find((ab) => ab.toLowerCase() === t || norm(TEAMS[ab][0]) === t || norm(TEAMS[ab][1]) === t)
    || Object.keys(TEAMS).find((ab) => norm(TEAMS[ab][0]).indexOf(t) >= 0);
}
function gameLine(r, team) {
  const g = model.gameById[r.game_id];
  if (!g) return { opp: r.opponent_team };
  const home = g.home_team === team, us = home ? g.home_score : g.away_score, them = home ? g.away_score : g.home_score;
  return { opp: (home ? 'vs ' : '@ ') + r.opponent_team, result: us === '' ? 'not final' : `${us > them ? 'W' : us < them ? 'L' : 'T'} ${us}-${them}` };
}
function teamRows(m, a, b, conf) {
  const rows = Object.values(model.teams).filter((t) => !conf || conf === 'All' || TEAMS[t.abbr][2] === conf)
    .map((t) => { const g = recs(t, a, b); return { name: t.name, team: t.abbr, v: m.a(g), n: g.length }; }).filter((r) => r.n);
  rows.sort((x, y) => (m.low ? x.v - y.v : y.v - x.v));
  return rows;
}

const TOOLS = {
  rank(inp) {
    const g = inp.group; if (GROUP_KEYS.indexOf(g) < 0) return { error: 'Unknown group ' + g };
    const ms = metricsOf(g), m = ms.find((x) => x.k === inp.metric);
    if (!m) return { error: `Unknown metric "${inp.metric}" for ${g}. Valid: ${ms.map((x) => x.k).join(', ')}` };
    const [a, b] = clampWeeks(inp), limit = Math.max(1, Math.min(40, inp.limit || 10));
    let rows;
    if (g === 'TEAM' || g === 'OL') rows = teamRows(m, a, b, inp.conference).map((r) => ({ team: r.name, value: fmt(r.v, m), games: r.n }));
    else rows = ranking(model, g, m, a, b, inp.conference).map((r) => ({ player: r.p.name, team: r.p.team, value: fmt(r.v, m), games: r.g.length }));
    return { metric: m.l, lower_is_better: !!m.low, weeks: `${a}-${b}`, qualifier: m.rate || m.low ? (GROUPS[g] && GROUPS[g].qualNote) || null : null,
      total_ranked: rows.length, rows: rows.slice(0, limit).map((r, i) => Object.assign({ rank: i + 1 }, r)) };
  },
  player_stats(inp) {
    const f = findPlayer(inp.name);
    if (f.many) return AMBIG(f);
    if (!f.p) return { error: `No player matching "${inp.name}" has ${model.season} regular-season stats. Try the last name alone to see candidates.` };
    const p = f.p, gk = groupOf(p), [a, b] = clampWeeks(inp), g = recs(p, a, b);
    const out = { player: p.name, position: p.pos, team: TEAMS[p.team] ? TEAMS[p.team][0] : p.team, weeks: `${a}-${b}`, games: g.length };
    if (f.also) out.note = 'Other players share this name: ' + f.also.join('; ');
    if (!gk) return Object.assign(out, { note: 'No tracked metrics for this position; use player_columns.' });
    const ms = GROUPS[gk].metrics;
    out.group = GROUPS[gk].name;
    out.metrics = ms.map((m) => {
      const rows = ranking(model, gk, m, a, b), i = rows.findIndex((r) => r.p === p);
      return { metric: m.l, key: m.k, value: g.length ? fmt(m.a(g), m) : null, rank: i >= 0 ? `${i + 1} of ${rows.length}` : (m.rate || m.low ? 'not qualified' : null) };
    });
    out.game_log = g.map((r) => Object.assign({ week: r.week }, gameLine(r, r.team), Object.fromEntries(ms.map((m) => [m.s, fmt(m.a([r]), m)]))));
    return out;
  },
  player_columns(inp) {
    const f = findPlayer(inp.name);
    if (f.many) return AMBIG(f);
    if (!f.p) return { error: `No player matching "${inp.name}". Try the last name alone to see candidates.` };
    const p = f.p, [a, b] = clampWeeks(inp), g = recs(p, a, b);
    const cols = (inp.columns || []).slice(0, 12);
    const any = g[0] || Object.values(p.weeks)[0] || {};
    const unknown = cols.filter((c) => !(c in any) && ['pressures', 'hurries', 'cov_tgt', 'cov_cmp', 'cov_yds', 'cov_td', 'missed', 'comb'].indexOf(c) < 0);
    return { player: p.name, team: p.team, weeks: `${a}-${b}`, unknown_columns: unknown.length ? unknown : undefined,
      available_columns: unknown.length ? Object.keys(any).filter((k) => typeof any[k] === 'number').join(', ') : undefined,
      // Shares and efficiency columns are per-game rates: average them; everything else is a count: sum it.
      totals: Object.fromEntries(cols.filter((c) => unknown.indexOf(c) < 0).map((c) => {
        const avg = /share|wopr|racr|pacr|cpoe|_pct$/.test(c);
        return [avg ? c + ' (avg per game)' : c, +(avg ? SL.sum(g, c) / Math.max(1, g.length) : SL.sum(g, c)).toFixed(3)];
      })),
      by_week: g.map((r) => Object.assign({ week: r.week, opp: r.opponent_team }, Object.fromEntries(cols.map((c) => [c, r[c] === '' ? null : r[c]])))) };
  },
  team_stats(inp) {
    const ab = findTeam(inp.team);
    if (!ab) return { error: `No team matches "${inp.team}".` };
    const [a, b] = clampWeeks(inp), t = model.teams[ab], g = recs(t, a, b), st = standings(model)[ab];
    return { team: TEAMS[ab][0], division: TEAMS[ab][3], record: `${st.w}-${st.l}${st.t ? '-' + st.t : ''}`, weeks: `${a}-${b}`, games: g.length,
      metrics: TEAM_METRICS.concat(OL_METRICS.filter((m) => !TEAM_METRICS.some((x) => x.k === m.k))).map((m) => {
        const rows = teamRows(m, a, b), i = rows.findIndex((r) => r.team === ab);
        return { metric: m.l, value: fmt(m.a(g), m), rank: `${i + 1} of ${rows.length}` };
      }),
      games_list: g.map((r) => Object.assign({ week: r.week }, gameLine(r, ab), { yards: r.yds, turnovers: r.giveaways, takeaways: r.takeaways })) };
  },
  standings() {
    const st = standings(model);
    return SL.DIVS.map((d) => ({ division: d, teams: Object.keys(TEAMS).filter((ab) => TEAMS[ab][3] === d)
      .map((ab) => ({ team: TEAMS[ab][0], w: st[ab].w, l: st[ab].l, t: st[ab].t, pf: st[ab].pf, pa: st[ab].pa }))
      .sort((x, y) => (y.w + y.t / 2) - (x.w + x.t / 2)) }));
  }
};
const STEP_LABEL = { rank: (i) => `Ranking ${i.group} by ${i.metric}`, player_stats: (i) => `Looking up ${i.name}`, player_columns: (i) => `Reading ${i.name}'s game data`,
  team_stats: (i) => `Looking up ${i.team}`, standings: () => 'Checking the standings' };

function runTool(name, input) {
  try {
    const fn = TOOLS[name];
    if (!fn) return { error: `Unknown tool ${name}` };
    const out = fn(input || {});
    // Gemini expects an object; JSON round-trip drops undefined fields.
    return JSON.parse(JSON.stringify(Array.isArray(out) ? { result: out } : out));
  } catch (e) { return { error: 'Tool failed: ' + e.message }; }
}

/* ---------- panel UI ---------- */
const panel = document.createElement('aside');
panel.id = 'ask'; panel.className = 'ask'; panel.setAttribute('aria-label', 'Ask Statline'); panel.hidden = true;
panel.innerHTML = `<div class="askhead"><div><h2>Ask</h2><p class="note">Answers come from this season's stats in Statline · Gemini</p></div>
<div class="row" style="gap:4px"><button class="askbtn" data-ask="new" title="New conversation">New</button><button class="askx" data-ask="close" aria-label="Close">×</button></div></div>
<div class="asklog" id="asklog" aria-live="polite"></div>
<p class="askhint" id="askhint" hidden></p>
<form class="askform" id="askform"><label class="sr" for="askq">Your question</label><textarea id="askq" rows="1" placeholder="Ask about any player, team or stat"></textarea><button type="button" class="askmic" id="askmic" hidden aria-label="Ask by voice" aria-pressed="false"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg></button><button type="submit" class="asksend" aria-label="Send"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7"/></svg></button></form>`;
document.body.appendChild(panel);
const fab = document.createElement('button');
fab.className = 'askfab'; fab.innerHTML = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/></svg>Ask';
fab.setAttribute('aria-label', 'Ask a question');
document.body.appendChild(fab);

const log = panel.querySelector('#asklog'), form = panel.querySelector('#askform'), q = panel.querySelector('#askq');
let contents = [], busy = false, status = null;
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function md(text) {
  // Small, safe markdown: escape first, then bold, italics, bullets, line breaks.
  const lines = esc(text).split('\n');
  let html = '', inList = false;
  lines.forEach((l) => {
    const b = l.match(/^\s*[-*•]\s+(.*)/) || l.match(/^\s*\d+\.\s+(.*)/);
    let s = (b ? b[1] : l).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<i>$2</i>');
    if (b) { if (!inList) { html += '<ul>'; inList = true; } html += `<li>${s}</li>`; }
    else { if (inList) { html += '</ul>'; inList = false; } html += s.trim() ? `<p>${s}</p>` : ''; }
  });
  return html + (inList ? '</ul>' : '');
}
const SUGGEST = ['Who leads the NFL in rushing yards?', 'How has Josh Allen played over the last 4 weeks?', 'Which defenses allow the fewest points per game?', 'Compare Ja\'Marr Chase and Justin Jefferson this season'];
function intro() {
  if (status && status.offline) {
    log.innerHTML = `<div class="askmsg sys err"><p>${window.StatlineNative || window.StatlineWeb ? "Statline couldn't start Ask. Check the internet connection and try again." : "Statline's server isn't responding. Close this window and open Statline again from the desktop icon."}</p></div>`;
    return;
  }
  if (status && !status.configured) {
    log.innerHTML = `<div class="askmsg sys"><p><b>Connect Google Gemini to answer questions.</b></p><p>Ask uses Gemini's free tier: no billing or card needed, with daily usage limits. Google may use free-tier questions to improve its products.</p>
<ol><li>Go to <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener">Google AI Studio</a>, sign in with your Google account, and choose <b>Create API key</b>.</li><li>Paste it below. It's saved only on this ${window.StatlineNative ? 'phone' : window.StatlineWeb ? 'device, in this browser' : 'PC, in Statline\'s settings folder'}.</li></ol>
<form id="keyform" class="keyform"><label class="sr" for="akey">Gemini API key</label><input id="akey" type="password" autocomplete="off" placeholder="Paste your Gemini API key"><button class="btn" type="submit">Save key</button></form><p class="note" id="keymsg"></p></div>`;
    return;
  }
  log.innerHTML = `<div class="askmsg sys"><p>Ask anything about this season: leaders, players, teams, matchups, trends.</p><div class="chips" style="margin-top:10px">${SUGGEST.map((s) => `<button class="chip" data-suggest="${esc(s)}">${esc(s)}</button>`).join('')}</div></div>`;
}
function add(cls, html) { const d = document.createElement('div'); d.className = 'askmsg ' + cls; d.innerHTML = html; log.appendChild(d); log.scrollTop = log.scrollHeight; return d; }

async function refreshStatus() { try { status = await (await fetch('api/ai', { cache: 'no-store' })).json(); } catch (e) { status = { sdk: false, configured: false, offline: true }; } }
// On touch screens, don't pop the keyboard over the panel until the user taps the box.
const touch = window.matchMedia('(pointer: coarse)').matches;
const PLACEHOLDER = touch ? 'Ask a question' : 'Ask about any player, team or stat';
q.placeholder = PLACEHOLDER;
async function open() { panel.hidden = false; document.body.classList.add('asking'); await refreshStatus(); if (!contents.length) intro(); if (!touch) q.focus(); }
function close() { stopVoice(true); panel.hidden = true; document.body.classList.remove('asking'); }

/* ---------- voice-to-text (phone app only: Android speech recognition through the native bridge) ---------- */
const mic = panel.querySelector('#askmic'), hint = panel.querySelector('#askhint');
const native = window.StatlineNative;
const canVoice = !!(native && native.voiceAvailable && native.voiceAvailable());
let listening = false, hintTimer = null;
mic.hidden = !canVoice;
function showHint(text, ms) {
  clearTimeout(hintTimer);
  hint.textContent = text; hint.hidden = !text;
  if (text && ms) hintTimer = setTimeout(() => { hint.hidden = true; }, ms);
}
function setListening(on) {
  listening = on;
  mic.classList.toggle('on', on);
  mic.setAttribute('aria-pressed', String(on));
  mic.setAttribute('aria-label', on ? 'Stop listening' : 'Ask by voice');
  q.placeholder = on ? 'Listening…' : PLACEHOLDER;
  if (!on) mic.style.setProperty('--lvl', 0);
}
function stopVoice(cancel) {
  if (!listening) return;
  if (cancel) native.voiceCancel(); else native.voiceStop();
  setListening(false);
}
mic.addEventListener('click', () => {
  if (busy) return;
  if (listening) { native.voiceStop(); showHint('Finishing…'); return; }
  q.value = ''; q.style.height = '';
  showHint('');
  setListening(true);
  native.voiceStart();
});
window.onVoice = (ev) => {
  switch (ev.type) {
    case 'ready': setListening(true); showHint('Listening… speak your question'); break;
    case 'level': mic.style.setProperty('--lvl', ev.level.toFixed(2)); break;
    case 'partial': q.value = ev.text; q.dispatchEvent(new Event('input')); break;
    case 'end': showHint('Got it…'); break;
    case 'final':
      setListening(false); showHint('');
      if (ev.text && ev.text.trim()) { q.value = ''; q.style.height = ''; ask(ev.text.trim()); }
      else showHint("Didn't catch that. Tap the mic and try again.", 4000);
      break;
    case 'error': setListening(false); showHint(ev.error, 5000); break;
    case 'cancelled': setListening(false); showHint(''); break;
  }
};

function screenContext() {
  const h = location.hash.replace(/^#\/?/, ''), [path] = h.split('?'), parts = path.split('/');
  if (parts[0] === 'player' && parts[1] && model.players[decodeURIComponent(parts[1])]) { const p = model.players[decodeURIComponent(parts[1])]; return `The user is looking at the profile of ${p.name} (${p.pos}, ${p.team}).`; }
  if (parts[0] === 'team' && TEAMS[decodeURIComponent(parts[1] || '')]) return `The user is looking at the team page of the ${TEAMS[decodeURIComponent(parts[1])][0]}.`;
  if (parts[0] === 'leaders') return 'The user is looking at the Leaders screen.';
  if (parts[0] === 'compare') return 'The user is looking at the Compare screen.';
  return 'The user is on the Explore screen.';
}

async function ask(text) {
  if (busy || !text.trim()) return;
  model = window.Statline.model;
  if (!model) return;
  busy = true; form.classList.add('busy');
  if (!contents.length) log.innerHTML = '';
  add('me', `<p>${esc(text)}</p>`);
  const work = add('ai working', '<p class="steps"><span class="spinner sm"></span><span class="st">Thinking…</span></p>');
  const stepEl = work.querySelector('.st');
  const startLen = contents.length;
  contents.push({ role: 'user', parts: [{ text: `[${screenContext()}]\n\n${text}` }] });
  const finish = (html) => { work.innerHTML = html; work.classList.remove('working'); };
  try {
    for (let turn = 0; turn < 12; turn++) {
      const r = await fetch('api/ask', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contents, tools: toolDefs(), season: model.season, full_week: model.fullWeek, max_week: model.maxWeek, pfr_week: model.pfrWeek }) });
      const data = await r.json();
      if (!r.ok || data.error) throw new Error(data.error || 'HTTP ' + r.status);
      const content = data.content || { parts: [] };
      content.role = 'model';
      const parts = content.parts || [];
      if (parts.length) contents.push(content); // passed back unchanged (keeps thought signatures)
      const calls = parts.filter((p) => p.functionCall).map((p) => p.functionCall);
      if (calls.length) {
        stepEl.textContent = calls.map((c) => (STEP_LABEL[c.name] ? STEP_LABEL[c.name](c.args || {}) : c.name)).join(' · ') + '…';
        contents.push({ role: 'user', parts: calls.map((c) => ({ functionResponse: Object.assign({ name: c.name, response: runTool(c.name, c.args) }, c.id ? { id: c.id } : {}) })) });
        continue;
      }
      const textOut = parts.filter((p) => p.text && !p.thought).map((p) => p.text).join('\n').trim();
      const why = data.finish || '';
      if (why.startsWith('BLOCKED') || ['SAFETY', 'PROHIBITED_CONTENT', 'BLOCKLIST', 'SPII'].indexOf(why) >= 0) finish('<p>Gemini declined to answer that one. Try rephrasing the question.</p>');
      else if (!textOut && why === 'MALFORMED_FUNCTION_CALL') finish('<p>Gemini got confused looking that up. Try asking it a slightly different way.</p>');
      else finish(md(textOut || 'No answer came back. Try asking again.') + (why === 'MAX_TOKENS' ? '<p class="note">(The answer was cut off.)</p>' : ''));
      if (!parts.length) contents.length = startLen; // nothing usable: forget this question
      break;
    }
    if (work.classList.contains('working')) { finish('<p>That took too many steps. Try a narrower question.</p>'); contents.length = startLen; }
  } catch (e) {
    work.classList.remove('working'); work.classList.add('err');
    work.innerHTML = `<p>Couldn't get an answer: ${esc(e.message)}</p>`;
    contents.length = startLen; // drop the unanswered question so the conversation stays valid
  }
  busy = false; form.classList.remove('busy'); log.scrollTop = log.scrollHeight; if (!touch) q.focus(); // keep the answer visible on phones
}

fab.addEventListener('click', () => (panel.hidden ? open() : close()));
panel.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-ask],[data-suggest]');
  if (!b) return;
  if (b.dataset.suggest) { ask(b.dataset.suggest); return; }
  if (b.dataset.ask === 'close') close();
  if (b.dataset.ask === 'new') { contents = []; await refreshStatus(); intro(); if (!touch) q.focus(); }
});
panel.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (e.target.id === 'keyform') {
    const key = panel.querySelector('#akey').value.trim(), msg = panel.querySelector('#keymsg');
    msg.textContent = 'Checking…';
    const r = await fetch('api/key', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key }) });
    const d = await r.json();
    if (d.ok) { await refreshStatus(); intro(); } else msg.textContent = d.error || 'That key did not work.';
    return;
  }
  const t = q.value; q.value = ''; q.style.height = ''; ask(t);
});
q.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); form.requestSubmit(); } });
q.addEventListener('input', () => { q.style.height = ''; q.style.height = Math.min(140, q.scrollHeight) + 'px'; });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !panel.hidden && !e.target.closest('.navsearch,.bigsearch,.picker')) close(); });

window.StatlineAsk = { open, toolDefs, runTool: (n, i) => { model = window.Statline.model; return runTool(n, i); } };
})();
