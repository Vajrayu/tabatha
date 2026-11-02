# Tabatha 1.3.9: audit of 2 Nov 2026 (3 passes)

Scope: everything changed since the last 3-pass audit (`7ff20c0`, 1 Nov), which is most of 1.3.9's newest code: the capture run, Trails (recording, the view, jumping, restarts), the walkthrough, the stale-window handling, Recently closed folding, opening at the top. Plus a full sweep of the whole extension's message handling, permissions, unsafe DOM and remote code. Committed as `e1939a7` (with the hand-test fixes of the same day).

## 1. Summary and recommendation

**READY WITH CAVEATS.** Every finding below is fixed, and each fix has a check that fails without it. All 27 tests run for this audit pass (one at a time), and the store zip passes the core tests on its own. The caveats are the things the test browser can't do:
- A real unloaded tab: Playwright crashes when Chrome really unloads one, so the test fakes it.
- Chrome's real restart and session restore.
- Ctrl+Shift+T as a keypress: the API it uses is tested.
- Windows and Brave.

All of these are in the hand test.

## 2. Findings

### High
| # | Finding | Where | Effect | Fix and evidence |
|---|---|---|---|---|
| H1 | **Capture got stuck on tabs Chrome had unloaded.** 1.3.9 started including tabs Chrome hadn't loaded since it started. Showing such a tab in a window that isn't in front doesn't load it, and the progress card was in front. | `lib/sweep.js` | Capture all sat on each such tab. Per-card Capture preview said "didn't load" every time. Found in the hand test. | The tab's window comes forward, the card goes back on top, then the tab is shown, and if it's still unloaded Chrome is told to load it (`tabs.reload`). It waits up to 10 s, captures, then the tab goes back to sleep. `t-capasleep` 4/4. |
| H2 | **A still-loading page was skipped after 10 s** (a change on 1 Nov). | `lib/sweep.js`, `constants.js` | Sites that never report "loaded" (Workday, LinkedIn, Gmail) all failed. | Shoot after 3 s if the page shows anything. `t-capslow` 3/3: a never-finishing page in another window is captured in about 3.5 s. |
| H3 | **A failure while a capture run started left it "running" forever.** `getMru()` was awaited outside the `try`. | `lib/sweep.js` | Every later capture was refused until Chrome restarted. | Moved inside the `try`. `t-capguard` makes the storage read fail once; the next capture works. |
| H4 | **Removing a trail said "That didn't work. Chrome said no."** The "N without preview" counter read `.tab` from page cards, which have none. | `switcher.js` `missingPreviews` | The trail was removed but the redraw threw, which also affected other Trails redraws. | Count tab cards only. `t-trails` checks "N pages removed from your trails". |

### Medium
| # | Finding | Where | Effect | Fix and evidence |
|---|---|---|---|---|
| M1 | Every open scrolled down to the selected card. | `switcher.js` `render`/`select` | As Pro with insights on, that card sat below the fold, so the list opened mid-way. | A redraw follows the selection only once the user moves it. `t-opentop` 2/2: the list stays at the top for the first 2.5 s, and arrows still bring the card into view. |
| M2 | Trails came apart at a restart: tab ids change, so restored tabs started new trails. | `background.js`, `lib/trails.js` | A site's tabs looked separate, and an unloaded tab showed as a page leading to itself. | In Chrome's first 3 min, a restored tab continues the trail its page was on (`continuationFor`). An address change while an unloaded tab is still loading is the same page. `t-trailjoin` 4/4. |
| M3 | Going to a trail page from Tabatha opened a new tab, which became a new trail. | `switcher.js` `choose`, `background.js` `TRAIL_JUMP` | Trails multiplied. | The trail's tab goes back to that page (no new step, "You are here"). With the tab closed, a new tab joins the trail. `t-trails`: 10 reloads plus 5 revisits add nothing. |
| M4 | A new tab's "join this trail" note lost a race with Chrome's address event. | `background.js` `onCreated` | The reopened page started its own trail. | Noted before any `await`. `t-trails` |
| M5 | Real titles were lost. The title event arrived before the step was written (which waits on the restart check), and the placeholder title was then rejected. Found by the regression run. | `background.js` | Trails showed "localhost" instead of page titles. | Read the tab's title when the step is written; ignore Chrome's address-as-title placeholder. `t-trails` 31/31 |
| M6 | People updating from before 1.3.7 met the tour's tasks and then the walkthrough. | `switcher.js` `startUpdate` | Two walkthroughs in a row. | One walkthrough. `t-walk` 22/22 |
| M7 | The walkthrough was only marked seen on Done, Skip or Esc. | `switcher.js` `finish` | Leaving any other way brought it back on the next open. | Closing Tabatha marks it seen once shown. `t-walkonce` 3/3 |
| M8 | Ctrl+Shift+T brought Tabatha's own window back as an empty page. | `switcher.js`, `background.js` `STALE_PAGE` | A dead window, and the user's real closed tab not restored. | It closes and restores the closed tab before it. A reload only closes; in Chrome's first 30 s it only closes. Measured: Ctrl+Shift+T reports `back_forward`, a reload `reload`. `t-stalepage` 4/4 |
| M9 | Closing the progress card with its own × didn't stop the run. | `lib/sweep.js` | Tabs kept flipping with no card. | Closing it is Stop. `t-capguard` |
| M10 | After a run, focus could land in another window: the card closed after the refocus. | `lib/sweep.js` | The user ended up in the wrong window. | Close the card first. A window is brought forward only when its screenshot fails. `t-multiwin` 8/8 |

### Low
- **L1:** A tab the user went to during a run could be put back to sleep. Now only tabs not in front are. Read in review; no test, because Playwright can't survive a real discard.
- **L2:** A card's Capture during Capture all said "didn't load"; now it says busy. `t-capguard`
- **L3:** Stop or "Skip this one" counted as "couldn't be captured". `t-captiers`
- **L4:** An unloaded tab was loaded twice (shown, then reloaded). Now it's reloaded only if still unloaded after being shown.
- **L5:** A trail jump could be pointed at a tab of another trail. The tab must now belong to the step's trail.

## 3. Passes and what ran
- **Pass 1 (correctness, security):**
  - Read: the capture run, trails, trailview, today's switcher diff, every `onMessage`/`onMessageExternal` handler (each checks its sender and validates its fields), and `innerHTML` uses (all fixed icon SVGs, no data).
  - Checked: the manifest (no new permissions since 1.3.8; the only change is the opt-in usage address in the CSP, disclosed in PRIVACY.md).
  - Searched for `eval`, `new Function`, `importScripts` and remote imports: none.
  - Found H3, H4, M9, L1, L2, L4, L5.
- **Pass 2 (reliability):**
  - Reviewed: restart and continuation (decided once per tab, kept in storage.session across worker restarts), the races (M4, M5), repeated events (reloads, rage clicks, duplicate jump messages), and Cmd+R on a Tabatha window (M8's reload guard).
  - Found M5 through the regression run, plus the reload case.
- **Pass 3 (performance, adversarial):**
  - Bounded work: the restart scan runs once per start and only in the first 3 min; one `tabs.get` per address change; Trails draws about 600 cards at most.
  - Malformed stored view values: validated on read.
  - Tests flagged the Stop count (L3). Two other failures there were outdated test expectations, fixed.
- **Lint:** clean (ESLint 10.12.0, 0 warnings).
- **Dependencies:** the extension has none. The tests' Playwright comes from the portfolio repo and isn't shipped.

### Test runs (one script at a time; failures included)
- **Final run (27 scripts, all pass), checks per script:**

  | Script | Checks |
  |---|---|
  | t-core | 8 |
  | t-popup | 11 |
  | t-ui | 12 |
  | t-opentop | 2 |
  | t-trails | 31 |
  | t-trailjoin | 4 |
  | t-capslow | 3 |
  | t-capasleep | 4 |
  | t-capguard | 3 |
  | t-sweep | 11 |
  | t-multiwin | 8 |
  | t-capcard | 25 |
  | t-captiers | 11 |
  | t-view | 19 |
  | t-restore | 67 |
  | t-sessions | 47 |
  | t-settings | 27 |
  | t-pages | 20 |
  | t-filters | 36 |
  | t-walk | 22 |
  | t-walkonce | 3 |
  | t-stalepage | 4 |
  | t-closedmore | 15 |
  | t-review | 19 |
  | t-audit3 | 10 |
  | t-fixes | 19 |

  Also passing in today's earlier runs on the same code paths: t-tour 37, t-group 14, t-sites 12, t-scope 6, t-tellme 2.
- **Failures on the way:**
  - t-trails: lost titles (M5, fixed).
  - t-sessions: the test opened Tabatha's page with no launch, which now closes on purpose; it now sends from a frame.
  - Crashes in t-sessions, t-fixes and t-audit3 came from two test runs overlapping (my mistake); each passes alone.
  - t-captiers: Stop counted as a failure (L3, fixed).
- **The store zip** `releases/v1.3.9/store/tabatha-1.3.9.zip` (built from `e1939a7`, git-excluded): unzipped, it equals `extension/` except the Pro code, as intended. t-core 8, t-popup 11, t-attack 6, t-capslow 3.

## 4. Not verified (needs the hand test)
- A real Chrome-unloaded tab during Capture all (faked in t-capasleep).
- A real Chrome restart: continuation, the start-up switch, the restore card.
- Ctrl+Shift+T on Brave.
- Windows (small screen, Alt+Q tap vs hold).
- A tab you went to during a run not being put to sleep (L1).

## 5. Known limits (accepted)
- A link to the page just before the one you're on counts as going back: there's no way to tell it from the back button without `webNavigation`, which would add an install warning.
- In Chrome's first 3 min, a new tab on a page an old trail ended on continues that trail.
- Small in-memory entries, like an unused trail jump or a tab that never finishes loading, are cleared only when next checked or when the tab closes.
