// Bringing windows back (1.3.7), in the worker. Each window opens unfocused with its pages in order, pinned tabs pinned
// and tab groups regrouped (when the tabGroups permission is on). The tab each window showed loads; the rest come back
// asleep: opened, then discarded once Chrome knows their address, so Chrome stays fast. A page Chrome refuses to open
// is skipped (as in reopenGroup), so one bad address can't stop the rest.
import { markDiscarded, addOwnTabs, markOwnOpen } from './store.js';
import { LIMITS } from './constants.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Wait until Chrome has given the new tab its address (a tab discarded before that would come back blank).
async function whenAddressed(id, ms = 5000) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    const x = await chrome.tabs.get(id).catch(() => null);
    if (!x) return null;
    if (x.url && x.url !== 'about:blank') return x;
    await sleep(120);
  }
  return null;
}
async function putToSleep(id) {
  const x = await whenAddressed(id);
  if (!x || x.active) return;
  const d = await chrome.tabs.discard(id).catch(() => null);
  await markDiscarded(d && Number.isInteger(d.id) ? d.id : id, true).catch(() => {});
}

/**
 * Open these windows (snapshot windows; a `pick` array of tab indexes keeps only those tabs).
 * `onProgress(done, total)` after each tab. Resolves to { windows, tabs } that came back.
 */
export async function restoreWindows(wins, { onProgress = () => {} } = {}) {
  const total = wins.reduce((n, w) => n + (w.pick ? w.pick.length : w.tabs.length), 0);
  let done = 0, windows = 0, tabs = 0;
  const ids = []; // the windows made
  await markOwnOpen(LIMITS.RESTORE_OWN_MS).catch(() => {}); // the duplicate note stays quiet while pages pour in
  const sleepers = [];
  for (const w of wins) {
    const list = w.pick ? w.pick.filter((i) => w.tabs[i]).map((i) => ({ ...w.tabs[i], i })) : w.tabs.map((x, i) => ({ ...x, i }));
    if (!list.length) continue;
    const showIdx = list.some((x) => x.i === w.active) ? w.active : list[0].i;
    let win;
    try { win = await chrome.windows.create({ focused: false }); } catch { continue; }
    const blank = (win.tabs || []).map((x) => x.id);
    const made = []; // { id, g }
    for (const x of list) {
      try {
        const tab = await chrome.tabs.create({ windowId: win.id, url: x.u, active: x.i === showIdx, pinned: !!x.pin });
        made.push({ id: tab.id, g: x.g });
        if (x.i !== showIdx) sleepers.push(tab.id);
      } catch { /* a page Chrome refuses: skip it */ }
      onProgress(++done, total);
    }
    if (!made.length) { await chrome.windows.remove(win.id).catch(() => {}); continue; }
    await addOwnTabs(made.map((m) => m.id)).catch(() => {});
    await chrome.tabs.remove(blank).catch(() => {}); // the New Tab page a new window starts with
    if (w.gs && chrome.tabGroups && chrome.tabs.group) {
      for (let g = 0; g < w.gs.length; g++) {
        const ids = made.filter((m) => m.g === g).map((m) => m.id);
        if (!ids.length) continue;
        try {
          const gid = await chrome.tabs.group({ tabIds: ids, createProperties: { windowId: win.id } });
          await chrome.tabGroups.update(gid, { title: w.gs[g].ti, color: w.gs[g].c });
        } catch {}
      }
    }
    windows++;
    ids.push(win.id);
    tabs += made.length;
  }
  // Put the rest to sleep a few at a time, as Chrome learns their addresses.
  for (let i = 0; i < sleepers.length; i += 6) await Promise.all(sleepers.slice(i, i + 6).map(putToSleep));
  return { windows, tabs, ids };
}
