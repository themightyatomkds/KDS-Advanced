// Referee watch (3.30): who refereed each Celtic game, for the referee on the script's ⚽ Fixtures card and its Referees board.
// Run every 15 minutes by .github/workflows/videos.yml on GitHub's machines, so a phone reads one small file (refs.json, on the
// repository's "feeds" branch) instead of asking the BBC hundreds of times.
//   node tools/refs.js <previous refs.json or nothing> <output refs.json>
// From the BBC scores pages' own data (no key, unofficial): Celtic's games a month at a time (sport-data-scores-fixtures, team:celtic;
// nothing before January 2020), then each game's team sheet (match-lineups: officials[] and every player's cards).
// ESPN names no referees. The first run reads everything (about 450 small requests); after that only what's new: games not in the
// file yet, the last three days' again (late corrections) and who is named for the games in the next fortnight.
// Checked 24 Dec 2026: all 375 competitive games since January 2020 have a referee, goals add up to the score in every one, cards
// agree with ESPN's. Missed penalties aren't there for every game, so only penalties scored are counted. Friendlies left out.
const fs = require('fs');

const base = 'https://web-cdn.api.bbci.co.uk/wc-poll-data/container/';
const urn = 'urn:bbc:sportsdata:football:';
const firstMonth = '2020-01';
const day = 864e5;
const ymd = ms => new Date(ms).toISOString().slice(0, 10);
const wait = ms => new Promise(ok => setTimeout(ok, ms));

// a busy or failing answer is asked again after 3, 10 and 20 seconds
async function get(url) {
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(25000) });
      if (r.ok) return await r.json();
      if (r.status !== 429 && r.status < 500) throw Object.assign(new Error(r.status + ' ' + url), { final: true });
      throw new Error(r.status + ' ' + url);
    } catch (e) {
      if (e.final || i >= 3) throw e;
      await wait([3, 10, 20][i] * 1000);
    }
  }
}
// at most n at a time
async function each(list, n, fn) {
  const left = list.slice();
  await Promise.all(Array.from({ length: Math.min(n, left.length) }, async () => { while (left.length) await fn(left.shift()); }));
}
const monthsFrom = (from, to) => {
  const out = [];
  for (let [y, m] = from.split('-').map(Number); ; m === 12 ? (y++, m = 1) : m++) {
    const x = y + '-' + String(m).padStart(2, '0');
    if (x > to) return out;
    out.push(x);
  }
};

// a letter for each competition (the script has their names); anything else keeps the BBC's name
const comps = [[/friendl/i, ''], [/scottish premiership/i, 'P'], [/league cup/i, 'L'], [/scottish cup/i, 'S'], [/champions league/i, 'C'],
  [/conference league/i, 'K'], [/europa league/i, 'E']];
const compOf = name => { const c = comps.find(([re]) => re.test(name)); return c ? c[1] : name; };
// the round, where it says more than the competition
const roundOf = label => {
  const x = label.includes(' - ') ? label.split(' - ').pop().trim() : '';
  return /phase$|six$|league stage|^group /i.test(x) ? '' : x.replace(/^knockout round play-offs$/i, 'Knockout play-off').replace(/(final|play-off)s$/i, '$1');
};
const oppNames = { KR: 'KR Reykjavik', 'Bodø / Glimt': 'Bodø/Glimt', 'Bayer 04 Leverkusen': 'Bayer Leverkusen', 'Inverness CT': 'Inverness Caledonian Thistle' };
const oppOf = t => oppNames[t.fullName] || String(t.fullName || '').replace(/^St\. /, 'St ');

async function month(m) {
  const last = new Date(Date.UTC(+m.slice(0, 4), +m.slice(5), 0)).getUTCDate();
  const d = await get(`${base}sport-data-scores-fixtures?selectedStartDate=${m}-01&selectedEndDate=${m}-${last}&todayDate=${ymd(Date.now())}&urn=${urn}team:celtic`);
  if (!Array.isArray(d.eventGroups)) throw new Error('no games in the answer for ' + m);
  return d.eventGroups.flatMap(g => (g.secondaryGroups || []).flatMap(s => (s.events || []).map(e => {
    const home = (e.home || {}).urn === urn + 'team:celtic', label = s.displayLabel || '';
    const comp = compOf((e.tournament || {}).name || label), round = roundOf(label);
    return { e, id: e.id, start: Date.parse(e.startDateTime), date: String(e.startDateTime).slice(0, 10), comp, round, us: home ? e.home : e.away,
      them: home ? e.away : e.home, side: home ? 'homeTeam' : 'awayTeam', other: home ? 'awayTeam' : 'homeTeam',
      // the cup semi-finals and finals are at Hampden
      at: /^[SL]$/.test(comp) && /final$/i.test(round) && !/quarter/i.test(round) ? 'N' : home ? 'H' : 'A', status: e.status };
  }))).filter(g => g.comp && g.us && g.them);
}
const sheet = id => get(`${base}match-lineups?urn=${encodeURIComponent(urn + 'event:' + id)}`);
const nameOf = o => [o.shortFirstName || o.firstName, o.shortLastName || o.lastName].filter(Boolean).join(' ').trim();
const official = (d, type) => (d.officials || []).find(o => o.type === type && nameOf(o));
function cards(team) {
  const p = (team || {}).players || {};
  const all = [...(p.starters || []), ...(p.substitutes || [])].flatMap(x => x.cards || []).map(c => c.type);
  return [all.filter(t => t === 'Yellow Card').length, all.filter(t => t === 'Red Card' || t === 'Two Yellow Cards').length];
}
const goals = x => /^\d+$/.test(String(x)) ? Number(x) : NaN;
const pensScored = t => (t.actions || []).flatMap(p => p.actions || []).filter(a => a.type === 'Penalty').length;

const [prevPath, outPath] = process.argv.length > 3 ? process.argv.slice(2) : [null, process.argv[2] || 'refs.json'];
let last = {};
try { last = (prevPath && JSON.parse(fs.readFileSync(prevPath, 'utf8'))) || {}; } catch (e) { /* none yet */ }
// Nothing new this time: the last good file stays up as it is. The run only fails, which makes GitHub send an email, once that file
// is over a day old, and the file then notes when (warned): one email a day at most, however often the job runs
function nothingNew(why) {
  const hours = t => (Date.now() - (Number(t) || 0)) / 36e5;
  console.log(why + '; the last good file is ' + (last.at ? hours(last.at).toFixed(1) + 'h old' : 'missing') + ' and stays as it is');
  if (hours(last.at) <= 24 || hours(last.warned) <= 24) return;
  fs.writeFileSync(outPath, JSON.stringify({ ...last, warned: Date.now() }));
  process.exitCode = 1;
}

(async () => {
  let prev = last;
  if (prev.v !== 1 || !Array.isArray(prev.games) || !Array.isArray(prev.refs)) prev = { games: [], refs: [], next: [], missing: [] };
  const now = Date.now();
  const refs = prev.refs.map(r => r.slice());
  // one place per referee, by the BBC's id (the name follows the BBC's newest spelling)
  const place = o => {
    const id = String(o.id).split(':').pop();
    let i = refs.findIndex(r => r[0] === id);
    if (i < 0) i = refs.push([id, '']) - 1;
    refs[i][1] = nameOf(o);
    return i;
  };
  const games = new Map(prev.games.map(g => [g[0], g]));   // by date: never two Celtic games in a day
  const missing = new Map((prev.missing || []).map(m => [m[0], m]));
  // from the oldest month with something still to get (a first run: all of them), up to a fortnight ahead
  const recent = ymd(now - 10 * day).slice(0, 7), ahead = ymd(now + 14 * day).slice(0, 7);
  const from = !prev.games.length ? firstMonth : [prev.from || recent, recent].sort()[0];
  const failed = [];
  const list = [];
  await each(monthsFrom(from, ahead), 4, async m => {
    try { list.push(...await month(m)); } catch (e) { failed.push(m); console.log('month', m, String(e.message || e)); }
  });
  const next = [];
  const played = list.filter(g => g.status === 'PostEvent');
  const toCome = list.filter(g => !/^(PostEvent|Cancelled|Postponed|Abandoned)$/i.test(g.status) && g.start > now - day && g.start < now + 14 * day);
  await each([...played.filter(g => !games.has(g.date) || g.start > now - 3 * day), ...toCome], 5, async g => {
    let d;
    const later = why => { failed.push(g.date.slice(0, 7)); console.log(g.date, g.them.fullName, why); };   // looked at again next time
    try { d = await sheet(g.id); } catch (e) { later(String(e.message || e)); return; }
    const ref = official(d, 'Referee');
    if (g.status !== 'PostEvent') {
      const v = official(d, 'Video Assistant Referee');
      if (ref) next.push({ start: g.start, comp: g.comp, round: g.round, opp: oppOf(g.them), at: g.at, ref: place(ref), var: v ? nameOf(v) : '' });
      return;
    }
    if (!ref) { if (!games.has(g.date)) missing.set(g.date, [g.date, oppOf(g.them)]); return; }
    const us = goals(g.us.score), them = goals(g.them.score);
    const so = [g.us, g.them].map(t => goals((t.runningScores || {}).penaltyShootout));
    const period = (g.e.periodLabel || {}).value || '', shoot = period === 'PENS';
    if (isNaN(us + them) || (shoot && isNaN(so[0] + so[1]))) { later('no score yet'); return; }
    missing.delete(g.date);
    const diff = us - them || (shoot ? so[0] - so[1] : 0);
    const [yc, rc] = cards(d[g.side]), [oyc, orc] = cards(d[g.other]);
    games.set(g.date, [g.date, g.comp, g.round, oppOf(g.them), g.at, us, them, diff > 0 ? 'W' : diff < 0 ? 'L' : 'D',
      shoot ? 'pens ' + so[0] + '-' + so[1] : period === 'AET' ? 'aet' : '', place(ref), yc, oyc, rc, orc, pensScored(g.us), pensScored(g.them)]);
  });
  const all = [...games.values()].sort((a, b) => a[0] < b[0] ? -1 : 1);
  if (!list.length || !all.length) { nothingNew('Nothing came from the BBC'); return; }
  // something failed: a referee already named for a game still to come isn't lost
  if (failed.length) (prev.next || []).forEach(n => { if (n.start > now - day && !next.some(x => ymd(x.start) === ymd(n.start))) next.push(n); });
  // where the next run starts looking: something failed, or a game without a referee yet (for two months)
  const again = [...failed, ...[...missing.keys()].filter(d => Date.parse(d) > now - 60 * day).map(d => d.slice(0, 7))].sort();
  const out = { v: 1, at: now, since: '2020-01-01', from: again[0] || recent,
    cols: ['date', 'comp', 'round', 'opp', 'at', 'us', 'them', 'res', 'how', 'ref', 'yc', 'oyc', 'rc', 'orc', 'pen', 'open'],
    refs, games: all, next: next.sort((a, b) => a.start - b.start), missing: [...missing.values()] };
  fs.writeFileSync(outPath, JSON.stringify(out));
  console.log(all.length + ' games (' + (all.length - prev.games.length) + ' new), ' + refs.length + ' referees, ' + missing.size + ' without one' +
    (failed.length ? ', to try again: ' + [...new Set(failed)].join(' ') : '') + ' | next: ' +
    (out.next.map(n => ymd(n.start) + ' ' + n.opp + ': ' + refs[n.ref][1] + (n.var ? ' (VAR ' + n.var + ')' : '')).join(', ') || 'nobody named yet'));
})().catch(e => { console.log(e); nothingNew('Stopped by the error above'); });
