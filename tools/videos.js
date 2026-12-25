// Celtic videos for the script's ☰ 🎬 Videos board (2.68).
// Run every 15 minutes by .github/workflows/videos.yml on GitHub's machines (a page on kerrydalestreet.co.uk can't read YouTube's feeds:
// they send no Access-Control-Allow-Origin). Each channel's own feed (youtube.com/feeds/videos.xml?channel_id=UC..., the latest 15
// videos, no key needed) is read and everything written to one small JSON file, published on the repository's "feeds" branch,
// which the script reads from raw.githubusercontent.com (CORS *).
//   node tools/videos.js <previous videos.json or nothing> <output videos.json>
// A channel is found from its handle (youtube.com/@handle), trying each handle listed, then YouTube's channel search for its
// name; the id found is kept in the file so later runs go straight to the feed. A channel whose feed fails keeps its last videos.
const fs = require('fs');

const channels = [
  { key: 'celtic', name: 'Celtic FC', handles: ['CelticFC', 'celticfc', 'CelticTV'], search: 'Celtic FC official' },
  { key: 'acsom', name: 'A Celtic State of Mind', handles: ['ACelticStateOfMind', 'acsom', 'ACSOMpodcast', 'acelticstateofmindpodcast'],
    search: 'A Celtic State of Mind' },
  { key: 'huddle', name: 'The Huddle Breakdown', handles: ['TheHuddleBreakdown', 'huddlebreakdown', 'thehuddlebreakdownpodcast'],
    search: 'The Huddle Breakdown Celtic' },
  { key: 'ryan118', name: 'Ryan118', handles: ['Ryan118', 'ryan118celtic', 'Ryan118Celtic'], search: 'Ryan118 Celtic' },
  { key: 'cynic', name: 'The Cynic', handles: ['90minutecynic'], search: '90 minute cynic' },
  // highlights (2.87): broadcasters and the league; only Celtic highlight videos are kept from these (hlOnly), and kept for
  // 45 days, as a broadcaster's feed only holds its 15 newest videos and Celtic's soon drop out of it
  { key: 'sky', name: 'Sky Sports', hl: true, handles: ['SkySportsFootball', 'skysportsfootball'], search: 'Sky Sports Football' },
  { key: 'tnt', name: 'TNT Sports', hl: true, handles: ['TNTSportsFootball', 'tntsportsfootball'], search: 'TNT Sports Football' },
  { key: 'tntmain', name: 'TNT Sports', hl: true, handles: ['tntsports', 'TNTSports'], search: 'TNT Sports' },
  { key: 'premier', name: 'Premier Sports', hl: true, handles: ['PremierSportsTV', 'premiersports', 'PremierSportsUK'], search: 'Premier Sports TV' },
  { key: 'bbcsco', name: 'BBC Sport Scotland', hl: true, handles: ['BBCSportScotland', 'bbcsportscotland', 'BBCScotlandSport'], search: 'BBC Sport Scotland' },
  { key: 'spfl', name: 'SPFL', hl: true, handles: ['spfl', 'SPFL', 'spfltv'], search: 'SPFL official' }
];
// a Celtic highlights video: Celtic named, and highlights / a score / goals in the title (not press conferences, previews, interviews)
const hlOnly = v => /\bceltic\b/i.test(v.title) && /highlight|\b\d{1,2}\s*[-–]\s*\d{1,2}\b|\bgoals?\b|extended/i.test(v.title) &&
  !/press conference|preview|interview|reacts?\b|podcast|\bwomen\b|\bwfc\b|\bu1\d\b|\bu2\d\b|\bcolts\b|\bb team\b/i.test(v.title);

const headers = {
  'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
  'Accept-Language': 'en-GB,en;q=0.9',
  // skips the "before you continue" consent page
  Cookie: 'CONSENT=YES+cb; SOCS=CAI'
};
// YouTube sometimes answers 503 / 429 / 500 for a minute or two: asked again after 5s, 15s and 30s, but not once this has been
// going for four minutes (the whole job gets ten, and the referees come after this)
const started = Date.now();
const get = async url => {
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(url, { headers, redirect: 'follow', signal: AbortSignal.timeout(20000) });
      if (r.ok) return await r.text();
      throw Object.assign(new Error(r.status + ' ' + url), { final: r.status !== 429 && r.status < 500 });
    } catch (e) {
      if (e.final || i >= 3 || Date.now() - started > 4 * 6e4) throw e;
      await new Promise(ok => setTimeout(ok, [5, 15, 30][i] * 1000));
    }
  }
};
const unxml = s => String(s || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&#(\d+);/g, (m, n) => String.fromCharCode(+n)).replace(/&amp;/g, '&').trim();
const tag = (xml, name) => { const m = xml.match(new RegExp('<' + name + '(?:\\s[^>]*)?>([\\s\\S]*?)</' + name + '>')); return m ? unxml(m[1]) : ''; };
const attr = (xml, name, a) => { const m = xml.match(new RegExp('<' + name + '\\s[^>]*\\b' + a + '="([^"]*)"')); return m ? unxml(m[1]) : ''; };

async function fromHandle(h) {
  const html = await get('https://www.youtube.com/@' + encodeURIComponent(h));
  const id = (html.match(/<meta itemprop="identifier" content="(UC[\w-]{22})"/) ||
    html.match(/<link rel="canonical" href="https:\/\/www\.youtube\.com\/channel\/(UC[\w-]{22})"/) ||
    html.match(/"externalId":"(UC[\w-]{22})"/) || [])[1];
  const title = (html.match(/<meta property="og:title" content="([^"]*)"/) || [])[1];
  return id ? { id, title: unxml(title), how: '@' + h } : null;
}
async function fromSearch(words) {
  // sp=EgIQAg%3D%3D: channels only
  const html = await get('https://www.youtube.com/results?sp=EgIQAg%253D%253D&search_query=' + encodeURIComponent(words));
  const all = [...html.matchAll(/"channelRenderer":\{"channelId":"(UC[\w-]{22})","title":\{"simpleText":"([^"]*)"/g)];
  console.log('search "' + words + '":', all.slice(0, 5).map(m => m[2] + ' ' + m[1]).join(' | ') || 'nothing');
  return all.length ? { id: all[0][1], title: all[0][2], how: 'search "' + words + '"' } : null;
}

const sig = c => [...c.handles, c.search || ''].join('|');
async function findChannel(c, kept) {
  if (c.id) return { id: c.id, title: c.name, how: 'listed' };
  // the id found last time, unless the handles / search listed here have changed since
  if (kept && kept.id && kept.sig === sig(c)) return { id: kept.id, title: kept.title, how: kept.how };
  for (const h of c.handles) {
    try { const f = await fromHandle(h); if (f) return f; } catch (e) { console.log(c.key, '@' + h, String(e.message || e)); }
  }
  try { return await fromSearch(c.search || c.name); } catch (e) { console.log(c.key, 'search', String(e.message || e)); }
  return null;
}

async function feed(id) {
  const xml = await get('https://www.youtube.com/feeds/videos.xml?channel_id=' + id);
  const author = tag(xml.split('<entry>')[0], 'name');
  const videos = xml.split('<entry>').slice(1).map(e => {
    const vid = tag(e, 'yt:videoId');
    const link = attr(e, 'link', 'href');
    return {
      id: vid,
      title: tag(e, 'title'),
      at: Date.parse(tag(e, 'published')) || 0,
      views: Number(attr(e, 'media:statistics', 'views')) || 0,
      short: /\/shorts\//.test(link) ? 1 : 0
    };
  }).filter(v => v.id && v.title);
  return { author, videos };
}

const [prevPath, outPath] = process.argv.length > 3 ? process.argv.slice(2) : [null, process.argv[2] || 'videos.json'];
let prev = {};
try { prev = (prevPath && JSON.parse(fs.readFileSync(prevPath, 'utf8'))) || {}; } catch (e) { /* none yet */ }
// Nothing new this time: the last good file stays up as it is. The run only fails, which makes GitHub send an email, once that file
// is over a day old, and the file then notes when (warned): one email a day at most, however often the job runs
function nothingNew(why) {
  const hours = t => (Date.now() - (Number(t) || 0)) / 36e5;
  console.log(why + '; the last good file is ' + (prev.at ? hours(prev.at).toFixed(1) + 'h old' : 'missing') + ' and stays as it is');
  if (hours(prev.at) <= 24 || hours(prev.warned) <= 24) return;
  fs.writeFileSync(outPath, JSON.stringify({ ...prev, warned: Date.now() }));
  process.exitCode = 1;
}

(async () => {
  const prevCh = Object.fromEntries((prev.channels || []).map(c => [c.key, c]));
  const out = { at: Date.now(), channels: [], videos: [] };
  const one = async c => {
    const kept = prevCh[c.key];
    const ch = { key: c.key, name: c.name, sig: sig(c), id: null, title: '', how: '', url: '', ok: false, at: kept ? kept.at || 0 : 0 };
    if (c.hl) ch.hl = 1;
    const found = await findChannel(c, kept);
    let vids = (prev.videos || []).filter(v => v.ch === c.key);
    if (found) {
      Object.assign(ch, { id: found.id, title: found.title || c.name, how: found.how, url: 'https://www.youtube.com/channel/' + found.id });
      try {
        const f = await feed(found.id);
        if (f.author) ch.title = f.author;
        vids = f.videos.map(v => ({ ...v, ch: c.key }));
        if (c.hl) {
          // the newest feed's Celtic highlights, then earlier ones kept from before (45 days, newest 20)
          const fresh = vids.filter(hlOnly);
          const ids = new Set(fresh.map(v => v.id));
          const old = (prev.videos || []).filter(v => v.ch === c.key && !ids.has(v.id) && hlOnly(v));
          vids = [...fresh, ...old].filter(v => Date.now() - v.at < 45 * 864e5).sort((a, b) => b.at - a.at).slice(0, 20);
        }
        ch.ok = true;
        ch.at = out.at;
      } catch (e) { ch.error = String(e.message || e); }
    } else ch.error = 'channel not found';
    console.log(c.key, ch.ok ? 'ok' : 'FAILED', ch.id || '-', JSON.stringify(ch.title), ch.how, vids.length + ' videos', ch.error || '');
    return { ch, vids };
  };
  // four at a time: one after another, a bad spell at YouTube (nearly a minute of waiting for each channel that fails) took six minutes
  const left = channels.map((c, i) => [c, i]), got = [];
  await Promise.all([1, 2, 3, 4].map(async () => { while (left.length) { const [c, i] = left.shift(); got[i] = await one(c); } }));
  out.channels = got.map(g => g.ch);
  out.videos = got.flatMap(g => g.vids).sort((a, b) => b.at - a.at);
  if (!out.channels.some(c => c.ok)) { nothingNew('No channel came through'); return; }
  fs.writeFileSync(outPath, JSON.stringify(out));
})().catch(e => { console.log(e); nothingNew('Stopped by the error above'); });
