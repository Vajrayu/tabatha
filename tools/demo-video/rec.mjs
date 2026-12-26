// Records the welcome page loops from the real extension: frames of the active page, then ffmpeg.
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
import { launch } from '../e2e/lib.mjs';
import { fileURLToPath } from 'node:url';
const SITE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'site'), OUT = process.argv[2], WHICH = process.argv[3];
const srv = http.createServer((q, r) => { try { r.setHeader('content-type','text/html; charset=utf-8'); r.end(fs.readFileSync(path.join(SITE, q.url.split('?')[0]))); } catch { r.statusCode = 404; r.end(); } }).listen(80);
const HOST = { flights: 'fares.example', pasta: 'cooking.example', budget: 'sheets.example', reviews: 'kitchenreviews.example', standup: 'notes.example', maps: 'walks.example' };
const U = (n) => `http://${HOST[n]}/${n}.html`;
const T = await launch(process.env.EXT, { viewport: { width: 1200, height: 750 }, args: ['--host-resolver-rules=MAP viewtabatha.com ~NOTFOUND, MAP *.example 127.0.0.1'] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const order = ['budget', 'maps', 'pasta', 'reviews', 'flights', 'standup'];
const pages = {};
for (const n of order) { const p = T.ctx.pages().length && Object.keys(pages).length ? await T.ctx.newPage() : T.ctx.pages()[0]; await p.goto(U(n)); pages[n] = p; }
await T.skipFirstRun();
for (const n of order) { await pages[n].bringToFront(); await sleep(1500); }
let cur = pages.standup;
await cur.bringToFront(); await sleep(1500);
const frames = []; let rec = true;
const dir = path.join(OUT, WHICH); fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
const grab = (async () => { let i = 0; while (rec) { const t = Date.now(); try { const f = path.join(dir, String(i).padStart(4, '0') + '.png'); await cur.screenshot({ path: f }); frames.push([f, t]); i++; } catch {} await sleep(40); } })();
const follow = async () => { const u = await T.sw.evaluate(async () => { const [x] = await chrome.tabs.query({ active: true, lastFocusedWindow: true }); return x.url; }); const n = order.find((k) => u.includes(k + '.html')); if (n) cur = pages[n]; };
const k = cur.keyboard; // (the q and s loops type on the page they start on)
const hud = []; const H = (keys) => hud.push([Date.now(), keys]);
if (WHICH === 'q') { // 1.3.11: Alt+Q opens Tabatha and it stays; arrows and Enter pick
  await sleep(1200);
  H(['Alt']); await k.down('Alt'); await sleep(350); H(['Alt', 'Q']); await k.press('KeyQ'); await sleep(250); H(['Alt']); await sleep(200); H([]); await k.up('Alt');
  await sleep(1300);
  H(['→']); await k.press('ArrowRight'); await sleep(250); H([]); await sleep(700);
  H(['→']); await k.press('ArrowRight'); await sleep(250); H([]); await sleep(900);
  H(['Enter']); await k.press('Enter'); setTimeout(() => H([]), 400);
  await sleep(300); await follow(); await sleep(1800);
} else if (WHICH === 'b') { // Alt+Shift+Q: there, and back
  await sleep(1200);
  for (let i = 0; i < 2; i++) {
    const kb = cur.keyboard;
    H(['Alt']); await kb.down('Alt'); await sleep(250); H(['Alt', 'Shift']); await kb.down('Shift'); await sleep(250);
    H(['Alt', 'Shift', 'Q']); await kb.down('KeyQ'); await sleep(150); await follow(); await sleep(450); await kb.up('KeyQ'); await kb.up('Shift'); await kb.up('Alt'); H([]);
    await sleep(150); await follow(); await sleep(1500);
  }
  await sleep(500);
} else {
  await sleep(1000);
  H(['Alt']); await k.down('Alt'); await sleep(300); H(['Alt', 'S']); await k.press('KeyS'); await sleep(300); await k.up('Alt'); H([]); await sleep(800);
  for (const ch of 'pasta') { H([ch]); await k.type(ch); await sleep(260); }
  H([]); await sleep(1200); H(['Enter']); await k.press('Enter'); setTimeout(() => H([]), 400);
  await sleep(300); await follow(); await sleep(1800);
}
rec = false; await grab;
// concat list with real durations
const lines = []; for (let i = 0; i < frames.length; i++) { const d = ((frames[i + 1] ? frames[i + 1][1] : frames[i][1] + 100) - frames[i][1]) / 1000; lines.push(`file '${frames[i][0]}'`, `duration ${d.toFixed(3)}`); }
lines.push(`file '${frames.at(-1)[0]}'`);
fs.writeFileSync(path.join(dir, 'list.txt'), lines.join('\n'));
fs.writeFileSync(path.join(dir, 'hud.json'), JSON.stringify({ frames: frames.map(([f, t]) => [path.basename(f), t]), hud }));
console.log(WHICH, frames.length, 'frames', ((frames.at(-1)[1] - frames[0][1]) / 1000).toFixed(1), 's');
await T.close(); srv.close();
