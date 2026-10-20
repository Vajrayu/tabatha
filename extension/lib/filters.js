// "Not used in 7+ days" (1.3.7, free): which tabs have not been looked at for a week. Pure, so it can be tested on its own.
// Pinned tabs and tabs playing sound are left out; a tab Chrome gives no time for is never counted as old.
import { LIMITS } from './constants.js';

export const staleMs = () => LIMITS.STALE_DAYS * 86400e3;
export function isStale(tab, now = Date.now()) {
  return !!tab && !tab.pinned && !tab.audible && Number.isFinite(tab.lastAccessed) && tab.lastAccessed > 0 && now - tab.lastAccessed > staleMs();
}
export const staleTabs = (tabs, now = Date.now()) => tabs.filter((x) => isStale(x, now));
