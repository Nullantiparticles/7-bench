// 7Protox performance benchmark.
//
// Runs a simulated Protox match in Chromium (uncapped ~3,000 FPS game loop, mouse locked,
// HUD counters updating, a 1,000 Hz mouse, and chat messages with emotes, painted names and
// mentions arriving the whole time), first without 7Protox and then with it, and records
// how the frame rate and the slowest frames change.
//
// Usage (from the 7protox-worker folder):
//   node bench/bench.mjs                    test src/7protox.user.js and save its row
//   node bench/bench.mjs --note "Chat extras"   ...with a short note for the table
//   node bench/bench.mjs --version 3.6.3    re-test archived versions from bench/versions (comma list ok)
//   node bench/bench.mjs --all              re-test every archived version
//   node bench/bench.mjs --dry              print results without saving
//
// Results go to src/perf.js, which the home page reads. The page shows "No 7Protox"
// and the 3 newest versions. Needs Playwright: npm i -D playwright && npx playwright install chromium
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { chromium } from 'playwright';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const { CHANGELOG } = await import(path.join(HERE, '..', 'src', 'changelog.js'));
const ROOT = path.join(HERE, '..');
const SRC = path.join(ROOT, 'src', '7protox.user.js');
const VERSIONS = path.join(HERE, 'versions');
const OUT = path.join(ROOT, 'src', 'perf.js');
const RUNS = +(process.env.RUNS || 5);
const SECS = +(process.env.SECS || 10);

const args = process.argv.slice(2);
const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
const DRY = args.includes('--dry');

const versionOf = (code) => (code.match(/@version\s+([\d.]+)/) || [])[1];
const cmp = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0); return 0; };

// A real WebP emote image, served like the 7TV CDN does (cached), so image cost is realistic.
const EMOTE_WEBP = 'UklGRroDAABXRUJQVlA4WAoAAAAQAAAAPwAAPwAAQUxQSIIAAAABDzD/ERHCTWTbbnOUyw9BUD40fWiC8iGoDA63uM/ZACL6PwF8456DInVWpWS7lO0uySSpgWIdVEuw2Qy75WeutsDdBAqbRyXqHq3R9KhG6X1bNP+fGqX3rdH0qETdI6LmiXsAV1tgt/zMZjNUS1CsA6wB7pIAdilblZIVqTP2zCcBVlA4IBIDAADQEACdASpAAEAAPm0ukkWkIqGUB1RABsS2AxQAcMKV/wH4gdCxerqPGkcS+BMoP5oZyP4l/QD4AP0b6TXmA/ZD1kPQj6AH+M/mfWH+gB+wHpf+xB+5npS5oAZkXmgTU+ox+zPsLfq6nnwZDnU2S41TQf23M3sE1CP23YWc2264RTjI7+B10LjVt1GEy4FsAAD++kx//3zX/++P3//eyR4/wCC+EOljG2rDeFrFvdT0E2rvGeaay+P1/PG+xKW4dVOI3q34/jgyKFsmCI6dIzd8eM8ESkLF7cmCdl7qSnr3f4d1zCyP3f9wOpBiNJ194q6Uz636+QizUjgc3aTq+fJljXvAIAGbqD7bq9DNZpfIKm8cY4ZQaGtQkr6ES10bQcwSFJGeRG47HYSTJ4gUKrUqJKa2fNsUGYqI8qLz+4wnOZy6QVb9Xnqy0vnGJD1FGBRn1tIXiB9Aapx+bxaMjjzzVaB4qeg+rkVgxXv6qrQYjhN9CaGZbCxDDG3dSKvS3qtSAkvarOdnKcqO07ZFs2twMvuQU+gSfYGV694NKqy7g0fX3zHHza6Q6lwOtLtBf4frzAjW/vXzYKGUeCtOf9QEHEgmvChkDNq13Fx5TRtSFT9tuc1vwwPVRQ7nL4ftc4Ubu6jmEuqiCFbVMRPdEf7vy8bBK7jWFZoyZHJObDQh5zVQZrmgH8xfmX9EExP77doH97g4OL1DEbEU5wNMl7xwwlhg+9KbA7yeUl9/DEd9iujMtbIfXfw50f15hwp2s65filh/gdqtOMQO7P8/siBv3CpJaotH/78Ygkzfrp1hKkJtX/1wEeylHJ41pFFIrbB9/EyVYLMv2XZxdfxY+IALXIFj+j8DjiioANip/X8xGVf9UWn2tk4F2jTHAxqE6uLUPxzpr6GGzYyO8GxWToRfIgRUlx0w/byhG9NO4aqvgcMEuaIFPyx9IYorpDSAFiPgHiOGBpNcwgH63kn0SdQ6RiF1mIqx5ba30pW5yJOggeH384F//vf7/97pP/+9lmaQgrQkLKzYdbU6ZfFdiOpd4AA=';
const serveEmote = (r) => r.fulfill({ status: 200, contentType: 'image/webp', headers: { 'Cache-Control': 'public, max-age=31536000' }, body: Buffer.from(EMOTE_WEBP, 'base64') });

// ---- the test page: a busy Protox-like page
const NAMES = ['Nul', 'aizen', 'air', 'rin', 'cartoonydeve', 'peace', 'Kin', 'vexa'];
const PAGE = `<!doctype html><html><body style="margin:0;background:#334;font:14px sans-serif;color:#fff;height:100vh">
<div id="grid" style="display:grid;width:200px"><a>Support us Patreon</a><a><svg width=10 height=10></svg><span>Download</span><b>Client</b></a></div>
<div id="hud"><span id="fps">1700</span> FPS <span id="ping">100</span> Ping <span id="timer">4:09</span>
<span id="kb1">0.01 KB/s</span><span id="kb2">1.92 KB/s</span><span id="pk1">1 PKT/s</span><span id="pk2">32 PKT/s</span></div>
<div id="scoreboard">${NAMES.concat(NAMES).map((n, i) => `<div class="row"><span class="nm">${n}</span><span>${i}</span></div>`).join('')}</div>
<div id="panel" style="position:absolute;left:20px;bottom:20px;width:420px;height:220px;overflow:hidden;background:rgba(20,30,60,.7);padding:6px 8px;box-sizing:border-box">
  <div id="msgs"></div>
  <div id="inputrow">[G] <input id="chatbox" placeholder="Press Enter to chat..." style="background:none;border:0;color:#ccd;font:inherit;width:300px"></div>
</div>
<div id="menus" style="display:none">${Array.from({ length: 1500 }, (_, i) => `<div class="menuItem"><span class="label">Item ${i}</span><span class="val">${i}</span></div>`).join('')}</div>
</body></html>`;

// Tampermonkey stand-ins with emotes, linked/painted players and no network.
const GM = `
const em=(n,id,zw)=>({name:n,flags:zw?1:0,data:{animated:false,flags:0,host:{url:'//x/'+id,files:[{name:'1x.webp',width:32,height:32},{name:'2x.webp',width:64,height:64}]}}});
const GLOBAL={name:'Global',emotes:[em('KEKW','K1'),em('Clap','C1'),em('PogU','P1'),em('OMEGALUL','O1'),em('RainTime','R1',true)]};
const store = { lastSeenVersion: '9.9.9', freeName: 'Nul', registryTokens: { nul: 't' },
  cosCache: { nul: { paint: { bg: 'linear-gradient(90deg,#f0f,#0ff)', filter: '' }, color: null, badge: null }, rin: { paint: { bg: 'linear-gradient(90deg,#ff0,#f00)', filter: '' }, color: null, badge: null } } };
window.GM_getValue=(k,d)=>k in store?JSON.parse(JSON.stringify(store[k])):d; window.GM_setValue=(k,v)=>{store[k]=v};
window.GM_registerMenuCommand=()=>{}; window.GM_info={script:{version:'9.9.9'}}; window.unsafeWindow=window;
window.GM_xmlhttpRequest=(o)=>{ setTimeout(()=>{
  if(o.url.indexOf('emote-sets/global')>=0) return o.onload({status:200,response:GLOBAL});
  if(o.url.indexOf('/links')>=0) return o.onload({status:200,response:{links:{},sets:{},overrides:{aizen:{paint:'P1'}},choices:{rin:{paint:'P1'},nul:{paint:'P1'}},global:[],free:[],reserved:['melee'],clans:{NERV:{paint:'P1',owners:[]}},version:'9.9.9'}});
  if(o.url.indexOf('7tv.io/v3/gql')>=0) return o.onload({status:200,response:{data:{cosmetics:{paints:[{id:'P1',name:'Snowfall',function:'LINEAR_GRADIENT',angle:90,stops:[{at:0,color:-16776961},{at:1,color:-65281}],shadows:[]}],badges:[]}}}});
  o.onerror&&o.onerror(new Error('offline'));
}, 5); };`;

// The match: an uncapped game loop (MessageChannel, ~0.3 ms of work per frame), HUD counters,
// a 1,000 Hz mouse, and a chat message every 700 ms (emotes, mentions, painted names).
const GAME = `
window.__gaps = [];
const LINES = ['KEKW', 'gg nul', 'Clap Clap Clap', 'nice shot PogU', 'OMEGALUL KEKW', 'anyone want to 1v1', 'PogU RainTime', 'lol', 'rin carrying again Clap', 'hello'];
const WHO = ${JSON.stringify(NAMES)};
let chat = 0;
const ch = new MessageChannel();
let last = performance.now(), n = 0, lastChat = performance.now();
ch.port1.onmessage = () => {
  const now = performance.now();
  __gaps.push(now - last); last = now;
  const s = performance.now(); while (performance.now() - s < 0.3) {}
  n++;
  if (n % 2 === 0) document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, movementX: 3, movementY: -1, clientX: 640, clientY: 400 }));
  if (n % 900 === 0) document.getElementById('fps').textContent = String(1600 + (n % 500));
  if (n % 1800 === 0) { document.getElementById('ping').textContent = String(95 + (n % 9)); document.getElementById('timer').textContent = '4:' + String(59 - (n / 1800 % 60 | 0)).padStart(2, '0'); }
  if (n % 600 === 0) ['kb1','kb2','pk1','pk2'].forEach((id, i) => { document.getElementById(id).textContent = (Math.random() * 3).toFixed(2) + (i < 2 ? ' KB/s' : ' PKT/s'); });
  if (now - lastChat > 700) {
    lastChat = now; chat++; window.__chatCount = chat;
    const m = document.createElement('div');
    m.innerHTML = '[G] <span class="nm"></span> <span class="tx"></span>';
    m.querySelector('.nm').textContent = WHO[chat % WHO.length] + ':';
    m.querySelector('.tx').textContent = LINES[chat % LINES.length];
    const box = document.getElementById('msgs');
    box.appendChild(m);
    if (box.children.length > 40) box.firstElementChild.remove();
    const p = document.getElementById('panel'); p.scrollTop = p.scrollHeight;
  }
  ch.port2.postMessage(0);
};
window.__measuring = true;
ch.port2.postMessage(0);`;

// Counts time spent inside 7Protox: every observer, timer and animation-frame callback on the
// test page is wrapped (the simulated game uses none of them), plus event listeners 7Protox
// adds while it loads. Forced layouts it causes inside those callbacks are included.
const INSTRUMENT = `
window.__work = 0;
window.__wrap = function (fn) {
  return function () { const s = performance.now(); try { return fn.apply(this, arguments); } finally { if (window.__measuring) __work += performance.now() - s; } };
};
const MO = window.MutationObserver;
window.MutationObserver = function (cb) { return new MO(__wrap(cb)); };
const sI = window.setInterval, sT = window.setTimeout, rA = window.requestAnimationFrame;
window.setInterval = function (fn, ms) { return sI(typeof fn === 'function' ? __wrap(fn) : fn, ms); };
window.setTimeout = function (fn, ms) { return sT(typeof fn === 'function' ? __wrap(fn) : fn, ms); };
window.requestAnimationFrame = function (fn) { return rA(__wrap(fn)); };
const add = EventTarget.prototype.addEventListener;
EventTarget.prototype.addEventListener = function (t, fn, o) { return add.call(this, t, window.__loading && typeof fn === 'function' ? __wrap(fn) : fn, o); };
`;

async function once(code) {
  const b = await chromium.launch();
  try {
    const pg = await b.newPage({ viewport: { width: 1280, height: 800 } });
    await pg.route('https://x/**', serveEmote);
    await pg.setContent(PAGE);
    await pg.addScriptTag({ content: "Object.defineProperty(document,'pointerLockElement',{get:()=>document.body});" });
    await pg.addScriptTag({ content: GM });
    await pg.addScriptTag({ content: INSTRUMENT });
    if (code) {
      await pg.addScriptTag({ content: 'window.__loading = true;' });
      await pg.addScriptTag({ content: code });
      await pg.addScriptTag({ content: 'window.__loading = true; setTimeout(() => { window.__loading = false; }, 1400);' });
    }
    await pg.waitForTimeout(1500);
    await pg.addScriptTag({ content: GAME });
    await pg.waitForTimeout(SECS * 1000);
    return await pg.evaluate(() => {
      window.__measuring = false;
      const g = window.__gaps.slice(200).sort((a, b) => a - b);
      const tot = g.reduce((a, b) => a + b, 0);
      const avg = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
      return {
        fps: g.length / (tot / 1000),
        low1: 1000 / avg(g.slice(Math.floor(g.length * 0.99))),
        low01: 1000 / avg(g.slice(Math.floor(g.length * 0.999))),
        top: g.slice(Math.floor(g.length * 0.985)),
        slow2: g.filter((x) => x > 2).length,
        frames: g.length,
        chat: document.querySelectorAll('#msgs img').length,
        work: window.__work,
        msgs: window.__chatCount || 0,
      };
    });
  } finally {
    await b.close();
  }
}

const median = (xs) => { const s = xs.slice().sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };
const pooledSlowest = (runs, frames, share) => {
  const all = runs.flatMap((r) => r.top).sort((a, b) => b - a).slice(0, Math.max(1, Math.round(frames * share)));
  return all.reduce((a, b) => a + b, 0) / all.length;
};
const summarize = (runs) => {
  const frames = runs.reduce((a, r) => a + r.frames, 0);
  return {
    fps: Math.round(median(runs.map((r) => r.fps))),
    // Lows from all runs' frames together: five times the slow frames to average, so steadier.
    low1: Math.round(1000 / pooledSlowest(runs, frames, 0.01)),
    low01: Math.round(1000 / pooledSlowest(runs, frames, 0.001)),
    slow2: +(100 * runs.reduce((a, r) => a + r.slow2, 0) / frames).toFixed(3),
    msPerMsg: +(median(runs.map((r) => (r.msgs ? r.work / r.msgs : 0)))).toFixed(2),
  };
};
const line = (label, r) => `${label.padEnd(11)} avg ${r.fps} FPS | 1% low ${r.low1} | 0.1% low ${r.low01} | frames over 2 ms ${r.slow2}%`;
const pct = (a, b) => { const d = Math.round((a / b - 1) * 100); return Math.abs(d) <= 2 ? 'same' : (d > 0 ? '+' : '') + d + '%'; };

// Runs without and with 7Protox take turns, so both see the same machine conditions
// (a long batch of runs drifts as the computer heats up or gets busy).
async function measure(label, code) {
  const base = [], mine = [];
  for (let i = 0; i < RUNS; i++) {
    base.push(await once(null)); process.stdout.write('.');
    mine.push(await once(code)); process.stdout.write('.');
  }
  const b = summarize(base), r = summarize(mine);
  console.log('\n  ' + line('No 7Protox', b));
  console.log('  ' + line(label, r) + ` | emotes drawn ${mine[0].chat} | 7Protox time per chat message ${r.msPerMsg} ms`);
  console.log(`  ${''.padEnd(11)} vs no 7Protox: avg ${pct(r.fps, b.fps)}, 1% low ${pct(r.low1, b.low1)}, 0.1% low ${pct(r.low01, b.low01)}`);
  return { r, b };
}

function load() {
  try {
    const txt = fs.readFileSync(OUT, 'utf8');
    return JSON.parse(txt.slice(txt.indexOf('{'), txt.lastIndexOf('}') + 1));
  } catch (e) { return { rows: [] }; }
}
function save(data) {
  data.rows.sort((a, b) => cmp(a.version, b.version));
  fs.writeFileSync(OUT, '// Written by bench/bench.mjs. Do not edit by hand: run `node bench/bench.mjs`.\n' +
    '// The home page shows "No 7Protox" and the 3 newest versions; older rows are kept for reference.\n' +
    'export const PERF = ' + JSON.stringify(data, null, 2) + ';\n');
}

// Which versions to test
let targets = [];
if (args.includes('--all')) {
  targets = fs.readdirSync(VERSIONS).filter((f) => f.endsWith('.user.js')).map((f) => f.replace('.user.js', '')).sort(cmp);
} else if (opt('--version')) {
  targets = opt('--version').split(',').map((v) => v.trim()).filter(Boolean);
} else {
  const code = fs.readFileSync(SRC, 'utf8');
  const v = versionOf(code);
  if (!v) { console.error('No @version in src/7protox.user.js'); process.exit(1); }
  fs.writeFileSync(path.join(VERSIONS, v + '.user.js'), code); // keep a copy so it can be re-tested later
  targets = [v];
}

console.log(`Simulated match: ~3,000 FPS, mouse locked, HUD updating, 1,000 Hz mouse, a chat message every 0.7 s. ${RUNS} runs of ${SECS} s each.`);
const data = load();
let base = null;
const today = new Date().toISOString().slice(0, 10);
for (const v of targets) {
  const file = path.join(VERSIONS, v + '.user.js');
  if (!fs.existsSync(file)) { console.error('Missing ' + file); continue; }
  const { r, b } = await measure(v, fs.readFileSync(file, 'utf8'));
  base = b;
  const old = data.rows.find((x) => x.version === v);
  const logged = CHANGELOG.find((c) => c.version === v);
  const note = opt('--note') || (old && old.note) || (logged && logged.title) || '';
  data.rows = data.rows.filter((x) => x.version !== v);
  const { msPerMsg, ...nums } = r;
  data.rows.push(Object.assign({ version: v, note, date: today }, nums, { msPerMsg, base }));
}
if (base) data.baseline = base;
data.method = 'Simulated Protox match in Chromium: uncapped game loop at about 3,000 FPS, mouse locked, FPS/ping/timer/network counters updating, a 1,000 Hz mouse, and a chat message with emotes, mentions and painted names every 0.7 seconds. Each version ran ' + RUNS + ' times for ' + SECS + ' seconds, taking turns with runs without 7Protox so both see the same conditions; average FPS is the middle run; the 1% and 0.1% lows and slow frames are taken from all runs together.';
data.updated = today;
// Which computer ran it, shown with the table.
data.machine = { cores: os.cpus().length, cpu: ((os.cpus()[0] || {}).model || '').replace(/\s+/g, ' ').trim(), os: os.platform() };
if (DRY) console.log('(dry run, not saved)');
else { save(data); console.log('Saved to src/perf.js. Deploy the worker to update the home page.'); }
