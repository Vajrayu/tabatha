// "Search the web" from the search box (1.3.7). Pure helpers: does the text look like an address, and which URL is it?
// An address is a scheme (https://...), or no spaces plus a dotted host with a 2+ letter ending (example.com/page),
// or localhost[:port]. Anything else is a search for the user's own Chrome search engine.
const SCHEME = /^(https?|ftp|file|chrome|chrome-extension):\/\/\S+$/i;
const HOST = /^([a-z0-9-]+\.)+[a-z]{2,}(:\d{1,5})?([/?#]\S*)?$/i;
const LOCAL = /^localhost(:\d{1,5})?([/?#]\S*)?$/i;

export function looksLikeAddress(text) {
  const s = String(text || '').trim();
  return !!s && !/\s/.test(s) && (SCHEME.test(s) || HOST.test(s) || LOCAL.test(s));
}

/** The URL to open for an address (https:// added to a bare host, http:// for localhost); '' if it isn't one. */
export function addressUrl(text) {
  const s = String(text || '').trim();
  if (!looksLikeAddress(s)) return '';
  if (SCHEME.test(s)) return s;
  return (LOCAL.test(s) ? 'http://' : 'https://') + s;
}

/** Is this tab "empty": a New Tab page or a blank page, which a search may use instead of opening another tab? */
export function isEmptyTab(tab) {
  const u = String((tab && (tab.url || tab.pendingUrl)) || '');
  return !u || u === 'about:blank' || /^chrome:\/\/newtab\/?$/.test(u) || /^chrome-search:\/\/local-ntp/.test(u);
}
