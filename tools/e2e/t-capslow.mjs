// 1.3.9 (1 Nov, hand test: "capture got stuck on the first one", "Capture preview says the page didn't load every
// time"): many sites never report 'complete' (they keep loading in the background). Pages here never finish (an image
// that never answers). One card's capture of such a tab in another window, and Capture all over 5 of them in two windows,
// must take each preview within a few seconds, not wait and give up.
import http from 'node:http';
import { launch } from './lib.mjs';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const never = http.createServer(() => {}).listen(0); // images from here never answer
const hang = http.createServer((q, r) => {
  r.setHeader('content-type', 'text/html'); r.end(`<!doctype html><title>Slow ${q.url}</title><body style="background:#3a7"><h1>Slow page ${q.url}</h1><img src="http://localhost:${never.address().port}/img${q.url}">`);
}).listen(0);
const H = `http://127.0.0.1:${hang.address().port}`;
const T = await launch(process.env.EXT);
const [a] = await T.open(['alpha']);
await T.skipFirstRun();
const w2 = await T.sw.evaluate(async (u) => (await chrome.windows.create({ url: u, focused: false })).id, H + '/w0');
for (let i = 1; i < 5; i++) await T.sw.evaluate(async ([w, u]) => chrome.tabs.create({ windowId: w, url: u, active: false }), [w2, H + '/w' + i]);
for (let i = 0; i < 3; i++) { const p = await T.ctx.newPage(); await p.goto(H + '/a' + i, { waitUntil: 'commit' }); }
await sleep(2500);
const sts = await T.sw.evaluate(async () => (await chrome.tabs.query({})).map((x) => x.url.split('/').pop() + ':' + x.status));
T.log('setup: 8 tabs still loading (they never finish)', sts.filter((x) => x.endsWith(':loading')).length === 8, JSON.stringify(sts));
await a.bringToFront(); await sleep(400); await T.tap(a); await sleep(300);
const f = () => T.frame(a);
await f().evaluate(() => { const i = document.getElementById('search'); i.value = 'Slow /w3'; i.dispatchEvent(new Event('input', { bubbles: true })); }); await sleep(400);

const t0 = Date.now();
await a.keyboard.down('Alt'); await a.keyboard.press('KeyP'); await a.keyboard.up('Alt');
let got = 0;
for (let k = 0; k < 20 && !got; k++) { await sleep(500); got = await T.sw.evaluate(async () => Object.keys((await chrome.storage.local.get('pvidx')).pvidx || {}).filter((u) => u.endsWith('/w3')).length); }
const dt = Date.now() - t0;
T.log('Alt+P on a never-finishing tab in the other window takes its preview within 6 s', !!got && dt < 6000, `${dt} ms`);
await f().evaluate(() => chrome.runtime.sendMessage({ type: 'tabatha:sweep', tabIds: null, reopen: null }));
const t1 = Date.now();
for (let k = 0; k < 60; k++) { await sleep(1000); const st = await T.sw.evaluate(async () => (await chrome.storage.session.get('sweep')).sweep); if (st && !st.running && k > 1) break; }
const swept = await T.sw.evaluate(async () => (await chrome.storage.session.get('swept')).swept);
const pv = await T.sw.evaluate(async () => Object.keys((await chrome.storage.local.get('pvidx')).pvidx || {}).map((u) => u.split('/').pop()));
T.log('Capture all over the rest: every one captured, none counted as failed, about 3.5 s a tab', swept && swept.n === 5 && swept.f === 0 && ['a0', 'a1', 'a2', 'w0', 'w1', 'w2', 'w4'].every((x) => pv.includes(x)) && Date.now() - t1 < 30000, JSON.stringify({ swept, pv, ms: Date.now() - t1 }));
await T.close(); hang.close(); never.close(); process.exit(0);
