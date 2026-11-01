# Tabatha 1.3.9 (built 1 Nov 2026)

_On top of the 1.3.8 in the store (the first 1.3.8 build). No new permission. Two new things are off until the user turns them on: search inside pages (reads page text, kept on the computer) and usage counts (the first thing the extension itself can send; its security policy now allows exactly one address). PRIVACY.md and the store's Privacy answers change with this release._

## New
- **Search inside pages** (off until turned on, Free and Pro). A search that finds nothing offers it ("Turn it on →"); Settings has the switch. When on, the visible text of a page you look at for a few seconds is kept on your computer (never Incognito, banking, payment, email, health, government, password-manager or sign-in sites). Then a search finds a tab by its words, after the title matches, with the words around the match on the card; pages no longer open come with the closed ones ("Found inside the page"). Free: 3 searches inside pages a day; Pro: no limit. Kept while the page is open, else 7 days (90 with Pro), at most 2,000 pages. Turning it off, or "Forget all page text", deletes it all.
- **Workspaces.** A window's ⋯ → "Save as workspace". The left list shows your workspaces; an open one follows its window as you add and close tabs, a closed one keeps its pages and opens again with a click (tabs asleep), and after a restart it finds its window again. Free keeps 3, Pro as many as you like.
- **The map of your tabs** (Pro). A button in the toolbar opens a living map: one dot per tab around its site, window or group, lines showing which tab was opened from which, your current tab, duplicates and sleeping tabs marked. Hover for the preview, click to go, type to light up matches, drag and zoom.
- **Alt+Q Q tip.** Going back and forth between the same two tabs (mouse, Ctrl+Tab, Ctrl+Shift+Tab) shows a small note once: Alt+Q Q jumps back to the previous tab. Once a day at most, three times in all, never on the first day; "Don't show again" and a Settings switch.
- **Time spent per site** (Pro): Today / 7 days / 30 days, every tab on a site adding to one total, with a per-day average; **Top sites** (10, by site).
- **Window names that survive a restart** (Pro). A window you rename keeps its name when Chrome restarts (it finds its window by its pages), and a closed window shows its name under Closed windows. Free: names last until Chrome quits, and the Rename card says Pro keeps them.
- **Help Tabatha improve** (opt-in). Asked once, after 3 days and 20 opens: share counts of feature use once a week. Only counts (including which answer was picked when Tabatha asked how it is working), which settings are on, rough tab and window counts, version, language, Free/Pro and the kind of computer; never addresses, pages, titles, sites or text. No: nothing is counted. Settings switches it either way.

## Changed
- **Every note can be switched off** (from uninstall answers: "too many pop-ups"). The duplicate-tab note and the restore-windows card have "Don't show again"; Settings has a switch for each, for the Alt+Q tip and the new Alt+Q Q tip.
- The walkthrough's Settings step opens Settings and names those switches; people updating see it marked "Changed".
- **A missing keyboard shortcut is said plainly.** If Chrome gave Alt+Q to another extension, Settings shows "Keyboard shortcut · Not set" in amber with what that costs (Alt+Q then works only on websites); opening Tabatha from its icon says so every time; "Not now" quiets the note for a day (was a week).
- The tip "Option+Q opens Tabatha from anywhere" (when opened from the toolbar icon) shows 3 times at most, 3 days apart; it was every time.
- Time online: the site with the most time sits in its own small box with the site's icon.
- Going back to the tab you just left no longer counts as Ctrl+Tab cycling for the Alt+Q tip.

## Fixed
- The Alt+Q Q tip could appear on the wrong tab when the back-and-forth went on for a while (a timer from the earlier round fired mid-way).
- **Search the web** (Enter, Shift+Enter or a click) left an empty about:blank tab in real Chrome (since 1.3.7). The worker now opens and searches.
- Listed in the walkthrough's "Also fixed" for people coming from 1.3.7 / 1.3.8.

## Tests
New: t-pages 13, t-spaces 10, t-map 8, t-fliptip 9, t-usage 14, t-winnames 12. Updated: t-walk 26, t-restore 65, t-settings 28, t-menus, t-ui (its scroll check now compares with where the list was; see the known issue).

## Known issue (not fixed in 1.3.9)
- Closing a card while scrolled down moves the list up a little (600 px → about 211 px in the test; 1.3.6 did the same to a lesser degree). To look at in 1.3.10.
