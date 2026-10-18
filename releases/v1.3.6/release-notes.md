# Tabatha 1.3.6 (built 16 Oct 2026, not submitted)

_On top of 1.3.5 (live). A fix update. No new permissions, no change to the store listing or screenshots. One new note kept in memory only, until Chrome quits: whether the start-up open is waiting for a Chrome window to get focus. The Russian and Spanish text is still the first draft._

## Alt+Q and the icon after switching your computer on
**After switching your computer on, Alt+Q and the Tabatha icon could stop working until Chrome was restarted, when Tabatha opened at start-up behind other windows. A hidden Tabatha no longer blocks a new one, and the start-up open waits until you're in Chrome.**

What happened: "Open Tabatha when Chrome starts" (on for new installs since 1.3.5) opened Tabatha a few seconds after Chrome started. After a cold boot Chrome often isn't the app in front, so that Tabatha never got focus. It only closes itself when it loses focus it once had, so it stayed open out of sight, and it answered every Alt+Q and icon click by moving its hidden selection. Opening that hidden page from chrome://extensions ended it and everything worked again.

What changed:
- **A Tabatha nobody is using doesn't count as open.** Each Alt+Q asks the open Tabatha whether it's the one in use: it has focus; or it is still opening (younger than 3 s and never focused: the "second press while it loads" case); or it is drawn in the page you are looking at (the active tab of the focused window) and Chrome confirms it's visible, in which case it takes the keyboard back. Otherwise it gives no answer, closes quietly, and a fresh Tabatha opens on that same press. Several hidden copies all close; a copy in use always wins. The decision is one small function (`lib/stale.js`).
- **The start-up open waits for Chrome to be in focus.** If no Chrome window has focus when it's due, it opens the moment you switch to a Chrome window (within a minute; after that, not at all). Not if you already opened Tabatha yourself, and not when Chrome runs with no window.
- **A safety net:** a Tabatha that never had focus and that nobody can see for 10 seconds in a row closes itself. One that is on screen stays (you may be about to click it).
- **Nothing closes on idle time.** A Tabatha you're using stays open however long you leave it; losing focus and clicking outside close it, as before.
- **"Done: N previews." is never lost:** after a capture run, Tabatha reopens and says how many previews it took; that note now counts as shown only once you've seen it (Tabatha had focus). If Tabatha reopened behind another app and you press Alt+Q first, the new one says it, and the walkthrough follows as before.

## Also fixed (already on GitHub after 1.3.5)
- **The "Also fixed since you last looked" list in the walkthrough was white text on the lime card**, hard to read. It is dark now.
- **The Pro waitlist button vanished after a quick action** (for example closing a few selected tabs), until Tabatha was opened again. It stays now.

## Walkthrough
Someone updating from 1.3.5 sees one card, "Also fixed since you last looked", with these three fixes. No screen changed, so no other step is shown.

## Tests
- Full suite (18 Oct, one script at a time): 435 of 436 checks pass in 30 scripts; the miss is t-big's first search key at 500 tabs (64 ms vs 50 ms, the same known miss as 1.3.5); 2 skips as below.
- `tools/e2e/t-staleunit.mjs` (24 checks): the decision for every row of the plan's edge-case table that is a pure decision.
- `tools/e2e/t-stale.mjs` (31 checks, 1 skip): real flows. A Tabatha window that never got focus (focus emulation turned off for that page, so it really has none) gives no answer, closes, and Alt+Q opens a fresh focused one; two such copies; a copy in use plus a hidden one; a switcher left idle 20 s still cycles; the "Done" note; the start-up wait with real focus changes, including with the service worker stopped. On the published 1.3.5 it fails 18 of 31.
- Skipped, with the reason printed: a minimised window stays "visible" in headless Chromium, so the safety net's hidden case is covered by the unit test only. The harness can't fire Chrome's real start-up event (as for the update event in 1.3.5), so the decision made at start-up itself (focused now / wait / no window) is checked by reading the code and by the hand test.
