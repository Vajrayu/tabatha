// 2 Nov (hand test: "capture gets stuck: the sleeping pages never load"): a tab Chrome unloaded (asleep, or not
// loaded since Chrome started) doesn't load just by being shown in a window that isn't in front, and the progress card is
// in front. Capture now tells Chrome to load it (tabs.reload), waits for it, shoots it, and puts it back to sleep.
// Playwright can't survive a real discard, so here Chrome reports two tabs as unloaded until they are told to load.
import { launch } from './lib.mjs';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const T = await launch(process.env.EXT);
const [a] = await T.open(['alpha']); await T.skipFirstRun();
const ids = await T.sw.evaluate(async (us) => { const w = await chrome.windows.create({ url: us[0], focused: false }); const t2 = await chrome.tabs.create({ windowId: w.id, url: us[1], active: false }); const t3 = await chrome.tabs.create({ windowId: w.id, url: us[2], active: false }); return [t2.id, t3.id]; }, [T.url('gamma'), T.url('delta'), T.url('t1')]);
await sleep(1500);
await T.sw.evaluate((ids) => {
  const asleep = new Set(ids);
  globalThis.__reloads = []; globalThis.__discards = [];
  const mark = (t) => (t && asleep.has(t.id) ? { ...t, discarded: true, status: 'unloaded' } : t);
  const get = chrome.tabs.get.bind(chrome.tabs), reload = chrome.tabs.reload.bind(chrome.tabs), getAll = chrome.windows.getAll.bind(chrome.windows);
  chrome.tabs.get = async (id) => mark(await get(id));
  chrome.windows.getAll = async (o) => (await getAll(o)).map((w) => ({ ...w, tabs: (w.tabs || []).map(mark) }));
  chrome.tabs.reload = async (id) => { globalThis.__reloads.push(id); asleep.delete(id); return reload(id); };
  chrome.tabs.discard = async (id) => { globalThis.__discards.push(id); return null; }; // (Playwright dies on a real one)
  return chrome.storage.local.set({ pvidx: {} });
}, ids);
await a.bringToFront(); await T.tap(a); await sleep(400);
const r = await T.frame(a).evaluate(() => chrome.runtime.sendMessage({ type: 'tabatha:sweep', tabIds: null, reopen: null }));
for (let k = 0; k < 40; k++) { await sleep(1000); const st = await T.sw.evaluate(async () => (await chrome.storage.session.get('sweep')).sweep); if (st && !st.running && k > 1) break; }
const out = await T.sw.evaluate(async () => ({ pv: Object.keys((await chrome.storage.local.get('pvidx')).pvidx || {}).map((u) => u.split('/').pop()), swept: (await chrome.storage.session.get('swept')).swept, reloads: globalThis.__reloads, discards: globalThis.__discards }));
T.log('Capture all counts the unloaded tabs too (they were left out before 1.3.9; the tab each window shows is skipped)', r.n === 2, JSON.stringify(r));
T.log('…tells Chrome to load each unloaded tab', ids.every((id) => out.reloads.includes(id)), JSON.stringify(out.reloads));
T.log('…and captures them (no failures)', ['delta.html', 't1.html'].every((u) => out.pv.includes(u)) && out.swept && out.swept.f === 0, JSON.stringify(out));
T.log('…then puts them back to sleep', ids.every((id) => out.discards.includes(id)), JSON.stringify(out.discards));
await T.close();
