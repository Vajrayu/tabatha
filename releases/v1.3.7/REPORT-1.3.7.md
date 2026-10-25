# Tabatha 1.3.7: build report (22 Oct 2026)

Built on `main` in parts A to M (local commits, nothing pushed or tagged). Version 1.3.7, minimum Chrome 121, one new permission (`search`, no install warning), plus `externally_connectable` for viewtabatha.com. The open-source build is `extension/`; the store build adds the private Pro package (`~/dev/tabatha/private/pro/build.sh` → `releases/v1.3.7/store/tabatha-1.3.7.zip`, kept out of git).

## Full suite (22 Oct, one script at a time, lint clean)
**42 scripts: 745 checks pass, 7 fail, 2 skip.** None of the 7 is new in 1.3.7:
- `t-health`: 4 of 8 fail (the plain-words messages for a failed capture and for Chrome's activeTab error). **The 1.3.6 code fails the same 4 here** (run today on `git archive v1.3.6`), so it is older than this build. Likely the test's way of making a capture fail no longer matches Chromium's current error text; to look at after release.
- `t-big` (500 tabs): 3 timing targets missed, the same ones as 1.3.5 and 1.3.6. Side by side today: first open 1.0 to 1.04 s on 1.3.7 against 0.98 to 1.5 s on 1.3.6 (target 1 s); the first key in search 71 to 77 ms against 61 to 89 ms (target 50 ms; later keys ~25 ms); the worst scroll frame 33 to 67 ms against 33 to 50 ms. The dark-page window check passed on 1.3.7 (1.9 s) and failed once on 1.3.6 (3.8 s). Both versions vary as much between runs as they differ, so no slowdown can be shown; the grid is still not virtualised.
- Skips: `t-stale` (a minimised window isn't hidden in headless Chromium; covered by `t-staleunit`) and `t-update` (Chromium fires no update event for an unpacked extension).
- **Harness hangs**: `t-acts`, `t-doubletap`, `t-review` and `t-walk` hung in the full run (a frame that vanished mid-call) and pass in full when run alone (26, 13, 16, 20). `t-capcard` and `t-captiers` failed in the full run because Esc now shows the Pro step; the harness now starts tests with the Pro step already seen (except the tests about it), and both pass (25, 11).

**The store build** (`store/tabatha-1.3.7.zip`, unzipped): identical to `extension/` except `pro/`; `t-core` 8, `t-popup` 8, `t-attack` 6, `t-tour` 36, `t-welcome` 11, all pass.

## Per part (tests on `extension/`)
| Part | What | Tests |
|---|---|---|
| A | Search the web (`search` permission) | t-websearch 15 |
| B | Pinned tabs first | t-pinned 13 |
| C | Duplicate note | t-dupenote 17 |
| D | Filters chip (Not used in 7+ days free; Site, Last used, Window for Pro) | t-filters 30 |
| E | Alt+Q twice jumps back | t-doubletap 13 |
| F | Top-right Pro button, Y-bit peek | t-top 44 |
| H | Licence note (offline, ECDSA), website messages, Settings card | t-pro 28, t-settings 25 |
| G | Bring back windows after a restart; closed windows list | t-restore 48 |
| I | Pro memory: 90 days, 60 past sessions | t-sessions 47 |
| J | "Your week" counting (no screen yet) | t-week 22 |
| K | Welcome page on install, the 5-task tour with the double-tap round trip, played what's new, fixes only for bugs a version had | t-tour 36, t-welcome 11, t-walk 20, t-capcard 25, t-captiers 11 |
| L | The Pro step (once, Free only; after Done, Skip or Esc; never in a replay) | t-prostep 22 |
| M | viewtabatha.com everywhere, PRIVACY.md, store text en/ru/es, dashboard sheet, release notes, 7 screenshots, trackers | (docs; screenshots checked by eye) |

## Decisions made during the build (all recorded in the plan's §6)
- The tour teaches the double tap itself, as a real round trip; the website page is only the landing spot (owner's decision).
- Skip and Esc show the Pro step too; a replay never does (owner's decision). After "Not right now" Tabatha stays open so the pointer can show the Pro button.
- When Pro turns off, data beyond the Free limits is deleted at the next start (owner can change: a 30-day grace would cost one stored date).
- The manifest moved to 1.3.7 in part K: 1.3.6 was already submitted, and the walkthrough treats "updated from this same version" as a reload.
- The welcome tab is marked as Tabatha's own tab only (an earlier version muted the duplicate note and the open counts for 10 s after install).

## Not covered by the automated tests (hand test, 30 to 31 Oct)
- A real restart of Chrome with several windows (the restore card), and a real crash.
- A real new install from the Web Store: the welcome page (must be live first), the tour's round trip from the Web Store page (Tabatha's small window there), the Pro step.
- The double tap in real Chrome with Chrome's own shortcut (tests send the keys to the page).
- A Pro note from the real /account page (tests use a stand-in page and a test key).
- Windows, and the Russian and Spanish text (native check: review sheet sections I, K, L).

## Audit, 24-25 Oct (3 passes: correctness and security, reliability and idempotency, performance and adversarial)
Read in full: `background.js`, `lib/{plan,ext,session,restore,week,store,capture,sweep,dupenote,promo,promo-rules,websearch,filters,stale}.js`, `hotkey.js`, `sweep.js`, the 1.3.7 parts of `switcher.js` (tour, lesson, Pro step, web search, message listeners, opening pages), the manifest, and the private Pro package (`~/dev/tabatha/private/pro`: `build.sh`, `pro/index.js`, `pro/sessions.js`). Every finding below was shown by a test before it was fixed, and each new check fails on the code before the fix (run on a snapshot copy of the old `extension/`).

**Findings and fixes** (no Critical or High found)
- **Medium: a closed window could be brought back twice.** Two requests for the same window (a second click, or two switchers) both read the closed list before either had removed it: two identical windows. Evidence: `t-audit2`, old code: windows +2. Fix (`background.js` `restoreAsked`/`restoreOnce`): restores run one at a time, and a window brought back in the last minute (`RESTORE_AGAIN_MS`) is not opened again; the repeat counts as done only if the window may still be asked for or came off the closed list (so with Pro turned off a past session's window stays refused: `t-sessions`, which caught a first version of this fix). Now +1.
- **Medium (performance): closing many tabs rewrote the whole closed-tab log once per tab.** Each close read, cleaned and wrote the log (up to 2,000 entries / 1 MB with Pro) in the queue that also keeps the most-recently-used order, so Alt+Q right after a bulk close could lag. Measured, closing 200 tabs: Free 200 writes; Pro 200 writes of ~250 KB and 4.8 s of worker time. Fix (`lib/store.js` `logClosedTab`/`writeClosed`, `CLOSED_LOG_BATCH_MS` 250): each tab's note is still taken in order, the log is written once per batch. Now 1 write; Pro 1.7 s (the rest is the close events themselves). `t-audit2`: 30 closes, 30 writes before, 1 after, all 30 logged.
- **Low (performance): "Your week" listed every tab of the focused window on each switch and close** (`windows.getLastFocused({ populate: true })`). Now the window, then its active tab. Measured at 401 tabs: 3.2 ms → 0.36 ms a look.
- **Low: the duplicate note's record of where each note pointed (`target`, storage.session) had no bound** (the list of notes shown is capped at 1,000; `target` was not). Now kept only for notes still in that list. `t-audit2`: 1,500 → 1,000, no strays.
- **Low (cleanup):** a dead `addr ? q : q` in the web-search strip.
- **Checked, not a bug (no change):** a fast double Enter or a held Enter on a web address or a recently closed page: tried with real presses and with repeats 25 ms apart, it opens one tab on the old code too (the switcher has closed before the second press acts). Kept as checks in `t-audit2`.

**Security, permissions, privacy, dependencies** (no change needed): permissions, host access, CSP (`connect-src 'none'`), `externally_connectable` and web-accessible resources are unchanged. Every message is checked for sender and shape (content scripts may only ask to open the switcher or answer their own note; the website only pings, hands over a signed note, or signs out, origin checked again in the worker). A licence note is re-verified on every read, unsigned fields are refused, `test:` notes are refused by the store copy. All `innerHTML` is fixed icon markup; page titles and URLs go through `textContent`. The extension and the Pro package have no dependencies; lint (pinned ESLint) is clean. `t-attack` (6) passes on the plain and the combined build.

**Tests** (one script at a time): full suite on the fixed code, 43 scripts (the new `t-audit2`, 9 checks, included): everything passes except the known `t-big` timing target (first search key 73 ms, target 50; later keys 17 to 31 ms) and `t-health`'s 2 (the same on 1.3.6). The restore fix's second version and the scripts that hung in a full run (`t-acts`, `t-ui`, and in the baseline `t-cover`, `t-scope`) were rerun alone: `t-sessions` 47, `t-restore` 48, `t-audit2` 9, `t-acts` 26, `t-ui` 12, `t-cover` 5, `t-scope` 6, all pass. `t-week` failed twice only because it ran within minutes of midnight (its steps span 400 s and crossed the day; the old code failed the same way); it now waits midnight out, 22/22. Store build rebuilt: the zip equals `extension/` except `pro/`; `t-core` 8, `t-popup` 10, `t-attack` 6, `t-audit2` 9 pass on it unpacked.

**Remaining risks (not fixed, recorded)**
- storage.local is 10 MB without `unlimitedStorage`; the caps of all its parts add up to more (previews 6, groups 2, three session lists 1 each, past sessions 1.5, log 1). Real profiles stay well under; when full, previews give way first (savePreview evicts), other writes fail quietly.
- Size caps count JSON characters, not bytes: Cyrillic titles take about twice the bytes.
- Tabs closed in the last 250 ms before the worker stops (Chrome quitting) may miss the log (the log was never certain then either).
- "Done: N previews" counts tabs visited, not screenshots that succeeded.
- Not testable here: Chrome's real restart and crash, a real Web Store install, Windows, Chrome's permission prompts.

**Verdict: READY WITH CAVEATS** for submission: the caveats are the hand test (Open item 1) and the site and Paddle steps of the launch sequence, not the code.
