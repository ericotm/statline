/* Statline data layer: loads nflverse CSVs, builds player/team models, defines metrics.
   No UI code here, so the Android and iPhone versions can reuse it unchanged. */
(function () {
'use strict';

const TEAMS = {
  ARI: ['Arizona Cardinals', 'Cardinals', 'NFC', 'NFC West', '#97233F'], ATL: ['Atlanta Falcons', 'Falcons', 'NFC', 'NFC South', '#A71930'],
  BAL: ['Baltimore Ravens', 'Ravens', 'AFC', 'AFC North', '#241773'], BUF: ['Buffalo Bills', 'Bills', 'AFC', 'AFC East', '#00338D'],
  CAR: ['Carolina Panthers', 'Panthers', 'NFC', 'NFC South', '#0085CA'], CHI: ['Chicago Bears', 'Bears', 'NFC', 'NFC North', '#0B162A'],
  CIN: ['Cincinnati Bengals', 'Bengals', 'AFC', 'AFC North', '#FB4F14'], CLE: ['Cleveland Browns', 'Browns', 'AFC', 'AFC North', '#311D00'],
  DAL: ['Dallas Cowboys', 'Cowboys', 'NFC', 'NFC East', '#003594'], DEN: ['Denver Broncos', 'Broncos', 'AFC', 'AFC West', '#FB4F14'],
  DET: ['Detroit Lions', 'Lions', 'NFC', 'NFC North', '#0076B6'], GB: ['Green Bay Packers', 'Packers', 'NFC', 'NFC North', '#203731'],
  HOU: ['Houston Texans', 'Texans', 'AFC', 'AFC South', '#03202F'], IND: ['Indianapolis Colts', 'Colts', 'AFC', 'AFC South', '#002C5F'],
  JAX: ['Jacksonville Jaguars', 'Jaguars', 'AFC', 'AFC South', '#006778'], KC: ['Kansas City Chiefs', 'Chiefs', 'AFC', 'AFC West', '#E31837'],
  LV: ['Las Vegas Raiders', 'Raiders', 'AFC', 'AFC West', '#000000'], LAC: ['Los Angeles Chargers', 'Chargers', 'AFC', 'AFC West', '#0080C6'],
  LA: ['Los Angeles Rams', 'Rams', 'NFC', 'NFC West', '#003594'], MIA: ['Miami Dolphins', 'Dolphins', 'AFC', 'AFC East', '#008E97'],
  MIN: ['Minnesota Vikings', 'Vikings', 'NFC', 'NFC North', '#4F2683'], NE: ['New England Patriots', 'Patriots', 'AFC', 'AFC East', '#002244'],
  NO: ['New Orleans Saints', 'Saints', 'NFC', 'NFC South', '#B3995D'], NYG: ['New York Giants', 'Giants', 'NFC', 'NFC East', '#0B2265'],
  NYJ: ['New York Jets', 'Jets', 'AFC', 'AFC East', '#125740'], PHI: ['Philadelphia Eagles', 'Eagles', 'NFC', 'NFC East', '#004C54'],
  PIT: ['Pittsburgh Steelers', 'Steelers', 'AFC', 'AFC North', '#FFB612'], SF: ['San Francisco 49ers', '49ers', 'NFC', 'NFC West', '#AA0000'],
  SEA: ['Seattle Seahawks', 'Seahawks', 'NFC', 'NFC West', '#002244'], TB: ['Tampa Bay Buccaneers', 'Buccaneers', 'NFC', 'NFC South', '#D50A0A'],
  TEN: ['Tennessee Titans', 'Titans', 'AFC', 'AFC South', '#0C2340'], WAS: ['Washington Commanders', 'Commanders', 'NFC', 'NFC East', '#5A1414']
};
const DIVS = ['AFC East', 'AFC North', 'AFC South', 'AFC West', 'NFC East', 'NFC North', 'NFC South', 'NFC West'];

/* ---------- CSV ---------- */
function parseCSV(text) {
  const rows = []; let row = [], start = 0, i = 0, q = false, buf = null;
  const n = text.length;
  while (i < n) {
    const c = text.charCodeAt(i);
    if (q) {
      if (c === 34) {
        if (text.charCodeAt(i + 1) === 34) { buf += text.slice(start, i + 1); i += 2; start = i; continue; }
        buf += text.slice(start, i); q = false; i++; start = i; continue;
      }
      i++; continue;
    }
    if (c === 34) { q = true; buf = (buf || '') + text.slice(start, i); i++; start = i; continue; }
    if (c === 44 || c === 10 || c === 13) {
      row.push(buf !== null ? buf + text.slice(start, i) : text.slice(start, i)); buf = null;
      if (c !== 44) { rows.push(row); row = []; if (c === 13 && text.charCodeAt(i + 1) === 10) i++; }
      i++; start = i; continue;
    }
    i++;
  }
  if (start < n || row.length) { row.push(buf !== null ? buf + text.slice(start) : text.slice(start)); rows.push(row); }
  return rows;
}
function toObjects(rows) {
  const h = rows[0], out = [];
  for (let r = 1; r < rows.length; r++) {
    const a = rows[r]; if (a.length < 2) continue;
    const o = {};
    for (let j = 0; j < h.length; j++) {
      const v = a[j];
      if (v === undefined || v === '' || v === 'NA') o[h[j]] = '';
      else { const n = +v; o[h[j]] = isNaN(n) ? v : n; }
    }
    out.push(o);
  }
  return out;
}

/* ---------- aggregation helpers ---------- */
const num = (x) => (typeof x === 'number' && isFinite(x) ? x : 0);
const sum = (g, k) => { let s = 0; for (const r of g) s += num(r[k]); return s; };
const sumOf = (g, ks) => ks.reduce((s, k) => s + sum(g, k), 0);
const per = (g, k) => (g.length ? sum(g, k) / g.length : 0);
const ratio = (g, a, b, m) => { const d = typeof b === 'function' ? b(g) : sum(g, b); const t = typeof a === 'function' ? a(g) : sum(g, a); return d ? (t / d) * (m || 1) : 0; };
const maxOf = (g, k) => g.reduce((m, r) => Math.max(m, num(r[k])), 0);
const clampR = (x) => Math.max(0, Math.min(2.375, x));
function rating(att, cmp, yds, td, int) {
  if (!att) return 0;
  const a = clampR((cmp / att - 0.3) * 5), b = clampR((yds / att - 3) * 0.25), c = clampR((td / att) * 20), d = clampR(2.375 - (int / att) * 25);
  return ((a + b + c + d) / 6) * 100;
}
const passRating = (g) => rating(sum(g, 'attempts'), sum(g, 'completions'), sum(g, 'passing_yards'), sum(g, 'passing_tds'), sum(g, 'passing_interceptions'));
const covRating = (g) => rating(sum(g, 'cov_tgt'), sum(g, 'cov_cmp'), sum(g, 'cov_yds'), sum(g, 'cov_td'), sum(g, 'def_interceptions'));
const tackles = (g) => sum(g, 'def_tackles_solo') + sum(g, 'def_tackle_assists');

function M(k, l, s, d, a, o) { return Object.assign({ k, l, s, d, a }, o || {}); }
const S = (k) => (g) => sum(g, k);
const PG = (k) => (g) => per(g, k);

/* Rate metrics (rate: true) only rank players who meet the volume bar `qual`. */
const GROUPS = {
  QB: { name: 'Quarterbacks', one: 'Quarterback', side: 'Offense', pos: ['QB'], key: 'Pass Yds · Rating · TD · INT · EPA',
    qual: (g, tg) => sum(g, 'attempts') >= 14 * tg, qualNote: '14 attempts per team game',
    metrics: [M('pyds', 'Passing Yards', 'Pass Yds', 0, S('passing_yards')), M('cmp', 'Completion Percentage', 'Cmp %', 1, (g) => ratio(g, 'completions', 'attempts', 100), { pct: true, rate: true }),
      M('ptd', 'Passing Touchdowns', 'TD', 0, S('passing_tds')), M('int', 'Interceptions', 'INT', 0, S('passing_interceptions'), { low: true }),
      M('ypa', 'Yards per Attempt', 'Y/A', 1, (g) => ratio(g, 'passing_yards', 'attempts'), { rate: true }), M('rtg', 'Passer Rating', 'Rating', 1, passRating, { rate: true }),
      M('epa', 'EPA per Dropback', 'EPA/DB', 2, (g) => ratio(g, 'passing_epa', (x) => sum(x, 'attempts') + sum(x, 'sacks_suffered')), { rate: true, signed: true }),
      M('sk', 'Sacks Taken', 'Sacked', 0, S('sacks_suffered'), { low: true }), M('ryds', 'Rushing Yards', 'Rush Yds', 0, S('rushing_yards')),
      M('ypg', 'Passing Yards per Game', 'Y/G', 1, PG('passing_yards'), { rate: true })] },
  RB: { name: 'Running Backs', one: 'Running Back', side: 'Offense', pos: ['RB', 'FB'], key: 'Rush Yds · Y/A · TD · Scrimmage Yds',
    qual: (g, tg) => sum(g, 'carries') >= 6.25 * tg, qualNote: '6.25 carries per team game',
    metrics: [M('ryds', 'Rushing Yards', 'Rush Yds', 0, S('rushing_yards')), M('car', 'Carries', 'Att', 0, S('carries')),
      M('ypc', 'Yards per Carry', 'Y/A', 1, (g) => ratio(g, 'rushing_yards', 'carries'), { rate: true }), M('rtd', 'Rushing Touchdowns', 'Rush TD', 0, S('rushing_tds')),
      M('rec', 'Receptions', 'Rec', 0, S('receptions')), M('recyds', 'Receiving Yards', 'Rec Yds', 0, S('receiving_yards')),
      M('scr', 'Scrimmage Yards', 'Scrim', 0, (g) => sumOf(g, ['rushing_yards', 'receiving_yards'])), M('ttd', 'Total Touchdowns', 'Tot TD', 0, (g) => sumOf(g, ['rushing_tds', 'receiving_tds'])),
      M('fl', 'Fumbles Lost', 'FL', 0, (g) => sumOf(g, ['rushing_fumbles_lost', 'receiving_fumbles_lost']), { low: true }),
      M('ypg', 'Rushing Yards per Game', 'Y/G', 1, PG('rushing_yards'), { rate: true })] },
  WR: { name: 'Wide Receivers', one: 'Wide Receiver', side: 'Offense', pos: ['WR'], key: 'Rec Yds · Rec · Targets · Catch %',
    qual: (g, tg) => sum(g, 'receptions') >= 1.875 * tg, qualNote: '1.875 receptions per team game', metrics: null },
  TE: { name: 'Tight Ends', one: 'Tight End', side: 'Offense', pos: ['TE'], key: 'Rec Yds · Rec · YAC · TD',
    qual: (g, tg) => sum(g, 'receptions') >= 1.875 * tg, qualNote: '1.875 receptions per team game', metrics: null },
  PR: { name: 'Pass Rushers', one: 'Pass Rusher', side: 'Defense', pos: ['DE', 'OLB', 'LB', 'DT', 'NT', 'DL', 'ILB', 'MLB'], secondary: true, key: 'Sacks · Pressures · QB Hits · TFL',
    filter: (g) => sumOf(g, ['def_sacks', 'def_qb_hits', 'pressures']) > 0,
    metrics: [M('sk', 'Sacks', 'Sacks', 1, S('def_sacks')), M('prs', 'Pressures', 'Press', 0, S('pressures')), M('qbh', 'Quarterback Hits', 'QB Hits', 0, S('def_qb_hits')),
      M('hur', 'Hurries', 'Hurries', 0, S('hurries')), M('tfl', 'Tackles for Loss', 'TFL', 0, S('def_tackles_for_loss')), M('ff', 'Forced Fumbles', 'FF', 0, S('def_fumbles_forced')),
      M('ppg', 'Pressures per Game', 'Pr/G', 1, PG('pressures'))] },
  DL: { name: 'Defensive Line', one: 'Defensive Lineman', side: 'Defense', pos: ['DE', 'DT', 'NT', 'DL'], key: 'Sacks · Pressures · TFL · Tackles', metrics: null },
  LB: { name: 'Linebackers', one: 'Linebacker', side: 'Defense', pos: ['LB', 'OLB', 'ILB', 'MLB'], key: 'Tackles · TFL · Sacks · Passes Defended',
    qual: (g, tg) => tackles(g) >= 3 * tg, qualNote: '3 tackles per team game',
    metrics: [M('tkl', 'Tackles', 'Tkl', 0, tackles), M('tfl', 'Tackles for Loss', 'TFL', 0, S('def_tackles_for_loss')), M('sk', 'Sacks', 'Sacks', 1, S('def_sacks')),
      M('prs', 'Pressures', 'Press', 0, S('pressures')), M('pd', 'Passes Defended', 'PD', 0, S('def_pass_defended')), M('int', 'Interceptions', 'INT', 0, S('def_interceptions')),
      M('ff', 'Forced Fumbles', 'FF', 0, S('def_fumbles_forced')), M('mt', 'Missed Tackle Rate', 'Miss %', 1, (g) => ratio(g, 'missed', (x) => sum(x, 'missed') + sum(x, 'comb'), 100), { pct: true, rate: true, low: true })] },
  CB: { name: 'Cornerbacks', one: 'Cornerback', side: 'Defense', pos: ['CB', 'DB'], key: 'INT · Passes Defended · Rating Allowed',
    qual: (g, tg) => sum(g, 'cov_tgt') >= 2.5 * tg, qualNote: '2.5 targets per team game', metrics: null },
  S: { name: 'Safeties', one: 'Safety', side: 'Defense', pos: ['SAF', 'S', 'FS', 'SS'], key: 'Tackles · INT · Passes Defended',
    qual: (g, tg) => sum(g, 'cov_tgt') >= 1.5 * tg, qualNote: '1.5 targets per team game', metrics: null },
  K: { name: 'Kickers', one: 'Kicker', side: 'Special Teams', pos: ['K'], key: 'FG % · FG Made · 50+ · Points',
    qual: (g, tg) => sum(g, 'fg_att') >= 0.75 * tg, qualNote: '0.75 field-goal attempts per team game',
    metrics: [M('fgm', 'Field Goals Made', 'FGM', 0, S('fg_made')), M('fga', 'Field Goal Attempts', 'FGA', 0, S('fg_att')),
      M('fgp', 'Field Goal Percentage', 'FG %', 1, (g) => ratio(g, 'fg_made', 'fg_att', 100), { pct: true, rate: true }),
      M('f50', 'Field Goals of 50+ Yards', '50+', 0, (g) => sumOf(g, ['fg_made_50_59', 'fg_made_60_'])), M('lng', 'Longest Field Goal', 'Long', 0, (g) => maxOf(g, 'fg_long'), { max: true }),
      M('xpp', 'Extra Point Percentage', 'XP %', 1, (g) => ratio(g, 'pat_made', 'pat_att', 100), { pct: true, rate: true }),
      M('pts', 'Kicking Points', 'Pts', 0, (g) => sum(g, 'fg_made') * 3 + sum(g, 'pat_made'))] },
  P: { name: 'Punters', one: 'Punter', side: 'Special Teams', pos: ['P'], key: 'Net Avg · Gross Avg · Inside 20',
    qual: (g, tg) => sum(g, 'pt_att') >= 2.5 * tg, qualNote: '2.5 punts per team game',
    metrics: [M('net', 'Net Punting Average', 'Net', 1, (g) => ratio(g, 'pt_net_yards', 'pt_att'), { rate: true }), M('avg', 'Gross Punting Average', 'Gross', 1, (g) => ratio(g, 'pt_yards', 'pt_att'), { rate: true }),
      M('pts', 'Punts', 'Punts', 0, S('pt_att')), M('i20', 'Punts Inside the 20', 'In 20', 0, S('pt_inside_20')), M('tb', 'Touchbacks', 'TB', 0, S('pt_touchback'), { low: true }),
      M('lng', 'Longest Punt', 'Long', 0, (g) => maxOf(g, 'pt_long'), { max: true })] },
  RET: { name: 'Returners', one: 'Returner', side: 'Special Teams', pos: null, secondary: true, key: 'Return Yds · Avg · TD',
    filter: (g) => sumOf(g, ['kickoff_returns', 'punt_returns']) > 0,
    qual: (g, tg) => sumOf(g, ['kickoff_returns', 'punt_returns']) >= 1 * tg, qualNote: '1 return per team game',
    metrics: [M('ry', 'Total Return Yards', 'Ret Yds', 0, (g) => sumOf(g, ['kickoff_return_yards', 'punt_return_yards'])),
      M('kry', 'Kickoff Return Yards', 'KR Yds', 0, S('kickoff_return_yards')), M('kra', 'Kickoff Return Average', 'KR Avg', 1, (g) => ratio(g, 'kickoff_return_yards', 'kickoff_returns'), { rate: true }),
      M('pry', 'Punt Return Yards', 'PR Yds', 0, S('punt_return_yards')), M('pra', 'Punt Return Average', 'PR Avg', 1, (g) => ratio(g, 'punt_return_yards', 'punt_returns'), { rate: true }),
      M('std', 'Return Touchdowns', 'TD', 0, S('special_teams_tds'))] }
};
const recvMetrics = [M('recyds', 'Receiving Yards', 'Rec Yds', 0, S('receiving_yards')), M('rec', 'Receptions', 'Rec', 0, S('receptions')), M('tgt', 'Targets', 'Tgt', 0, S('targets')),
  M('ypr', 'Yards per Reception', 'Y/R', 1, (g) => ratio(g, 'receiving_yards', 'receptions'), { rate: true }), M('td', 'Receiving Touchdowns', 'TD', 0, S('receiving_tds')),
  M('ctch', 'Catch Rate', 'Catch %', 1, (g) => ratio(g, 'receptions', 'targets', 100), { pct: true, rate: true }), M('yac', 'Yards after Catch', 'YAC', 0, S('receiving_yards_after_catch')),
  M('fd', 'Receiving First Downs', '1st Dn', 0, S('receiving_first_downs')), M('ypg', 'Receiving Yards per Game', 'Y/G', 1, PG('receiving_yards'), { rate: true })];
GROUPS.WR.metrics = recvMetrics; GROUPS.TE.metrics = recvMetrics;
GROUPS.DL.metrics = [M('sk', 'Sacks', 'Sacks', 1, S('def_sacks')), M('prs', 'Pressures', 'Press', 0, S('pressures')), M('qbh', 'Quarterback Hits', 'QB Hits', 0, S('def_qb_hits')),
  M('tfl', 'Tackles for Loss', 'TFL', 0, S('def_tackles_for_loss')), M('tkl', 'Tackles', 'Tkl', 0, tackles), M('ff', 'Forced Fumbles', 'FF', 0, S('def_fumbles_forced')), M('pd', 'Passes Defended', 'PD', 0, S('def_pass_defended'))];
const dbMetrics = (first) => first.concat([M('rta', 'Passer Rating Allowed', 'Rtg Alw', 1, covRating, { rate: true, low: true }),
  M('cpa', 'Completion % Allowed', 'Cmp % Alw', 1, (g) => ratio(g, 'cov_cmp', 'cov_tgt', 100), { pct: true, rate: true, low: true }),
  M('ypt', 'Yards Allowed per Target', 'Yds/Tgt', 1, (g) => ratio(g, 'cov_yds', 'cov_tgt'), { rate: true, low: true }), M('tgta', 'Targets', 'Tgt', 0, S('cov_tgt'))]);
GROUPS.CB.metrics = dbMetrics([M('int', 'Interceptions', 'INT', 0, S('def_interceptions')), M('pd', 'Passes Defended', 'PD', 0, S('def_pass_defended')), M('tkl', 'Tackles', 'Tkl', 0, tackles)]);
GROUPS.S.metrics = dbMetrics([M('tkl', 'Tackles', 'Tkl', 0, tackles), M('int', 'Interceptions', 'INT', 0, S('def_interceptions')), M('pd', 'Passes Defended', 'PD', 0, S('def_pass_defended')), M('tfl', 'Tackles for Loss', 'TFL', 0, S('def_tackles_for_loss'))]);

const TEAM_METRICS = [M('ppg', 'Points per Game', 'Pts/G', 1, PG('pf'), { rate: true }), M('papg', 'Points Allowed per Game', 'Opp Pts/G', 1, PG('pa'), { low: true, rate: true }),
  M('diff', 'Point Differential', 'Diff', 0, (g) => sum(g, 'pf') - sum(g, 'pa'), { signed: true }), M('ypg', 'Yards per Game', 'Yds/G', 1, (g) => per(g, 'yds')),
  M('yapg', 'Yards Allowed per Game', 'Opp Yds/G', 1, (g) => per(g, 'opp_yds'), { low: true }), M('pypg', 'Passing Yards per Game', 'Pass/G', 1, PG('passing_yards')),
  M('rypg', 'Rushing Yards per Game', 'Rush/G', 1, PG('rushing_yards')), M('to', 'Turnover Differential', 'TO +/-', 0, (g) => sum(g, 'takeaways') - sum(g, 'giveaways'), { signed: true }),
  M('sk', 'Sacks', 'Sacks', 1, S('def_sacks')), M('ska', 'Sacks Allowed', 'Sacked', 0, S('sacks_suffered'), { low: true }),
  M('win', 'Win Percentage', 'Win %', 1, (g) => per(g, 'win') * 100, { pct: true })];
const OL_METRICS = [M('ska', 'Sacks Allowed', 'Sacked', 0, S('sacks_suffered'), { low: true }), M('skr', 'Sack Rate Allowed', 'Sack %', 1, (g) => ratio(g, 'sacks_suffered', (x) => sum(x, 'attempts') + sum(x, 'sacks_suffered'), 100), { pct: true, low: true }),
  M('ypc', 'Team Yards per Carry', 'Y/C', 2, (g) => ratio(g, 'rushing_yards', 'carries')), M('rypg', 'Rushing Yards per Game', 'Rush/G', 1, PG('rushing_yards')),
  M('r10', 'Runs of 10+ Yards', '10+ Runs', 0, S('rushing_10')), M('repa', 'Rushing EPA per Carry', 'Rush EPA', 3, (g) => ratio(g, 'rushing_epa', 'carries'), { signed: true })];

const POS_TO_GROUP = {};
['QB', 'RB', 'WR', 'TE', 'DL', 'LB', 'CB', 'S', 'K', 'P'].forEach((gk) => GROUPS[gk].pos.forEach((p) => { if (!POS_TO_GROUP[p]) POS_TO_GROUP[p] = gk; }));

function fmt(v, m) {
  if (v === null || v === undefined || !isFinite(v)) return '—';
  let s = m.d ? v.toFixed(m.d) : Math.round(v).toLocaleString('en-US');
  if (m.signed && v > 0) s = '+' + s;
  if (s.startsWith('-')) s = '−' + s.slice(1);
  return m.pct ? s + '%' : s;
}

/* ---------- loading ---------- */
async function fetchText(url) {
  const r = await fetch(url, { cache: 'no-cache' });
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return r.text();
}

async function load(base) {
  base = base || 'data/';
  let status = {};
  try { status = await (await fetch('api/status', { cache: 'no-store' })).json(); } catch (e) { /* static hosting */ }
  const season = status.season || (new Date().getMonth() >= 8 ? new Date().getFullYear() : new Date().getFullYear() - 1);
  const [pl, tm, pfr, gm] = await Promise.all([
    fetchText(`${base}players_${season}.csv`), fetchText(`${base}teams_${season}.csv`),
    fetchText(`${base}pfr_def_${season}.csv`).catch(() => ''), fetchText(`${base}games.csv`)
  ]);
  const model = build(toObjects(parseCSV(pl)), toObjects(parseCSV(tm)), pfr ? toObjects(parseCSV(pfr)) : [], toObjects(parseCSV(gm)), season);
  model.updated = status.updated || null;
  model.error = status.error || null;
  return model;
}

function build(pl, tm, pfr, games, season) {
  const G = games.filter((g) => g.season === season);
  const gameById = {}; G.forEach((g) => { gameById[g.game_id] = g; });
  const finished = (g) => g && g.home_score !== '' && g.away_score !== '';

  const teams = {};
  Object.keys(TEAMS).forEach((ab) => { teams[ab] = { id: ab, abbr: ab, name: TEAMS[ab][0], weeks: {} }; });
  tm.forEach((r) => {
    if (r.season_type !== 'REG' || !teams[r.team]) return;
    const g = gameById[r.game_id];
    if (finished(g)) {
      const home = g.home_team === r.team;
      r.pf = home ? g.home_score : g.away_score; r.pa = home ? g.away_score : g.home_score;
      r.win = r.pf > r.pa ? 1 : r.pf === r.pa ? 0.5 : 0;
    }
    r.yds = num(r.passing_yards) + num(r.rushing_yards);
    r.giveaways = num(r.passing_interceptions) + num(r.fumbles_lost_total);
    r.takeaways = num(r.def_interceptions) + num(r.fumble_recovery_opp);
    teams[r.team].weeks[r.week] = r;
  });
  Object.values(teams).forEach((t) => Object.values(t.weeks).forEach((r) => {
    const o = teams[r.opponent_team] && teams[r.opponent_team].weeks[r.week];
    r.opp_yds = o ? o.yds : '';
  }));

  const pfrIdx = {};
  pfr.forEach((x) => { if (x.game_type === 'REG' || !x.game_type) pfrIdx[`${x.week}|${x.team}|${x.pfr_player_name}`] = x; });

  const players = {};
  let maxWeek = 0;
  pl.forEach((r) => {
    if (r.season_type !== 'REG') return;
    maxWeek = Math.max(maxWeek, r.week);
    let p = players[r.player_id];
    if (!p) p = players[r.player_id] = { id: r.player_id, name: r.player_display_name || r.player_name, pos: r.position, headshot: r.headshot_url, team: r.team, weeks: {}, last: 0 };
    if (r.week >= p.last) { p.last = r.week; p.team = r.team; if (r.position) p.pos = r.position; if (r.headshot_url) p.headshot = r.headshot_url; }
    const x = pfrIdx[`${r.week}|${r.team}|${r.player_display_name}`];
    if (x) {
      r.pressures = x.def_pressures; r.hurries = x.def_times_hurried; r.cov_tgt = x.def_targets; r.cov_cmp = x.def_completions_allowed;
      r.cov_yds = x.def_yards_allowed; r.cov_td = x.def_receiving_td_allowed; r.missed = x.def_missed_tackles; r.comb = x.def_tackles_combined;
    }
    p.weeks[r.week] = r;
  });
  Object.values(players).forEach((p) => { p.group = POS_TO_GROUP[p.pos] || null; });
  Object.values(teams).forEach((t) => Object.keys(t.weeks).forEach((w) => { maxWeek = Math.max(maxWeek, +w); }));
  const pfrWeek = pfr.reduce((m, x) => Math.max(m, num(x.week)), 0);

  const regGames = G.filter((g) => g.game_type === 'REG');
  // Last week whose games are all final; the current week may still be in progress.
  let fullWeek = maxWeek;
  while (fullWeek > 1 && regGames.some((g) => g.week === fullWeek && !finished(g))) fullWeek--;
  return { season, players, teams, games: regGames, gameById, maxWeek, fullWeek, pfrWeek };
}

/* ---------- queries ---------- */
function recs(ent, a, b) { const out = []; for (let w = a; w <= b; w++) if (ent.weeks[w]) out.push(ent.weeks[w]); return out; }
function teamGames(model, team, a, b) { const t = model.teams[team]; return t ? recs(t, a, b).length : 0; }

function groupMembers(model, gk, a, b) {
  const G = GROUPS[gk];
  return Object.values(model.players).filter((p) => {
    if (G.pos && G.pos.indexOf(p.pos) < 0) return false;
    const g = recs(p, a, b);
    if (!g.length) return false;
    return G.filter ? G.filter(g) : true;
  });
}

/* Ranked rows for a group + metric over weeks a..b. */
function ranking(model, gk, m, a, b, conf) {
  const G = GROUPS[gk];
  let rows = groupMembers(model, gk, a, b)
    .filter((p) => !conf || conf === 'All' || (TEAMS[p.team] && TEAMS[p.team][2] === conf))
    .map((p) => { const g = recs(p, a, b); return { p, g, v: m.a(g), q: G.qual ? G.qual(g, Math.max(1, teamGames(model, p.team, a, b))) : true }; });
  // Rates and lower-is-better counts (INT, sacks taken…) need volume, or backups with 0 attempts would lead.
  if (m.rate || m.low) rows = rows.filter((r) => r.q);
  rows.sort((x, y) => (m.low ? x.v - y.v : y.v - x.v) || x.p.name.localeCompare(y.p.name));
  return rows;
}

function divisionEntities(model) {
  return DIVS.map((d) => ({ id: d, name: d, members: Object.keys(TEAMS).filter((ab) => TEAMS[ab][3] === d) }));
}
function avgWeeks(model, abbrs) {
  const weeks = {};
  for (let w = 1; w <= model.maxWeek; w++) {
    const rs = abbrs.map((ab) => model.teams[ab].weeks[w]).filter(Boolean);
    if (!rs.length) continue;
    const o = {};
    Object.keys(rs[0]).forEach((k) => { if (typeof rs[0][k] === 'number') o[k] = rs.reduce((s, r) => s + num(r[k]), 0) / rs.length; });
    weeks[w] = o;
  }
  return weeks;
}

function standings(model) {
  const rec = {};
  Object.keys(TEAMS).forEach((ab) => { rec[ab] = { w: 0, l: 0, t: 0, pf: 0, pa: 0 }; });
  model.games.forEach((g) => {
    if (g.home_score === '' || g.away_score === '') return;
    const h = rec[g.home_team], a = rec[g.away_team]; if (!h || !a) return;
    h.pf += g.home_score; h.pa += g.away_score; a.pf += g.away_score; a.pa += g.home_score;
    if (g.home_score > g.away_score) { h.w++; a.l++; } else if (g.home_score < g.away_score) { a.w++; h.l++; } else { h.t++; a.t++; }
  });
  return rec;
}

window.Statline = window.Statline || {};
Object.assign(window.Statline, { TEAMS, DIVS, GROUPS, TEAM_METRICS, OL_METRICS, fmt, load, recs, ranking, teamGames, groupMembers, divisionEntities, avgWeeks, standings, sum, num, parseCSV, toObjects, build });
})();
