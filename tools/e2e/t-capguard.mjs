// 2 Nov audit (pass 1) of the capture run (lib/sweep.js):
// (1) a failure while it starts (reading the recent-tabs list) must not leave it "running": every later capture was refused
//     until Chrome restarted; (2) closing the progress card with its own × is Stop; (3) a card's Capture while a run is
//     going says so ("busy"), not "didn't load".
import { launch } from './lib.mjs';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const T = await launch(process.env.EXT);
const [a] = await T.open(['alpha']); await T.skipFirstRun();
// six tabs in a second window (Tabatha stays open over alpha while they are captured)
const ids = await T.sw.evaluate(async (us) => { const w = await chrome.windows.create({ url: us[0], focused: false }); const out = []; for (const u of us.slice(1)) out.push((await chrome.tabs.create({ windowId: w.id, url: u, active: false })).id); return out; }, ['gamma', 'beta', 'delta', 't1', 't2', 't3', 'words'].map((n) => T.url(n)));
await sleep(1500);
await a.bringToFront(); await T.tap(a); await sleep(500);
const send = (m) => T.frame(a).evaluate((m) => chrome.runtime.sendMessage(m), m);
const sweep = () => T.sw.evaluate(async () => (await chrome.storage.session.get('sweep')).sweep || {});
// (1) the start fails once
await T.sw.evaluate(() => { const S = chrome.storage.session; const get = S.get.bind(S); let once = true; S.get = (k) => { if (once && k === 'mru') { once = false; return Promise.reject(new Error('test: storage failed')); } return get(k); }; });
await T.sw.evaluate(() => chrome.storage.local.set({ pvidx: {} }));
await send({ type: 'tabatha:capture-one', tabId: ids[0] }).catch(() => null);
await sleep(800);
const r2 = await send({ type: 'tabatha:capture-one', tabId: ids[1] }).catch((e) => ({ err: String(e) }));
T.log('a capture whose start failed doesn\'t lock capturing out: the next one works', r2 && r2.ok === true, JSON.stringify(r2));
// (2) Capture all, then the card's × (its window closed) = Stop
await T.sw.evaluate(() => chrome.storage.local.set({ pvidx: {} }));
await send({ type: 'tabatha:sweep', tabIds: ids, reopen: null });
let card = null;
for (let k = 0; k < 30 && !card; k++) { await sleep(100); card = await T.sw.evaluate(async () => (await chrome.windows.getAll({ populate: true })).find((w) => w.type === 'popup' && (w.tabs || []).some((t) => (t.url || '').includes('sweep.html')))?.id ?? null); }
// (3) meanwhile a card's Capture: busy
const busy = await send({ type: 'tabatha:capture-one', tabId: ids[5] }).catch((e) => ({ err: String(e) }));
T.log('a card\'s Capture while Capture all runs says it is busy', busy && busy.ok === false && busy.why === 'busy', JSON.stringify(busy));
await sleep(600);
if (card) await T.sw.evaluate((id) => chrome.windows.remove(id), card);
await sleep(2500);
const st = await sweep();
const done = await T.sw.evaluate(async () => Object.keys((await chrome.storage.local.get('pvidx')).pvidx || {}).length);
T.log('closing the progress card stops the run (not all six captured, and it is over)', !!card && st.running === false && done < 6, JSON.stringify({ card, st, previews: done }));
await T.close();
