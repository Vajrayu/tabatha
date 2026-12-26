# Tabatha Privacy Policy

_Last updated: 26 December 2026 (version 1.3.11: Trails removed, and saved trails deleted). Earlier versions of this policy are kept at the end, under "Changes to this policy"._

Tabatha is a Chrome extension that shows previews of your open tabs when you press Alt+Q. This policy explains what it handles and what it doesn't. In short: **nothing leaves your computer, unless you choose to share usage counts** (off until you say yes; see below).

## What Tabatha handles

To work, Tabatha uses the following on your device:

| Data | Why | Where it's kept | How long |
|---|---|---|---|
| **Title and address (URL) of each open tab**, plus the address of its site icon | To show and search them in the switcher, and to be able to list a tab after you close it | Read from Chrome when the switcher opens. A copy is kept in `chrome.storage.session`: in memory only, never written to disk | Until the tab closes or Chrome quits |
| **Screenshots of tabs** (downscaled JPEG thumbnails, max 560 px), saved together with the page address (URL) they belong to | To show a preview of each tab, including after you restart Chrome | `chrome.storage.local`: **saved on your computer's disk**, inside your Chrome profile folder | Kept for as long as a tab with that page is open. After that, deleted 7 days after it was last captured or used. At most 300 previews / about 6 MB (previews of open tabs are removed last). Uninstalling Tabatha deletes them. |
| **Order in which you used your tabs** (tab ID numbers only) | To list the most recently used tabs first | `chrome.storage.session` | Until Chrome quits |
| **Recently closed tabs and windows** | To show them in "Recently closed" and reopen them | Read from Chrome's own recently-closed list when the switcher opens. Not stored by Tabatha (see the next row for its own list). | Only while the switcher is open |
| **Tabs you closed: title, address (URL) and icon address**, and when you closed them | To find and reopen tabs beyond Chrome's own 25-item list, and to search them | `chrome.storage.local`: **saved on your computer's disk**, inside your Chrome profile folder | Deleted automatically after 7 days, at most 200 entries. Uninstalling Tabatha deletes them. |
| **Saved tab groups: each group's name and colour, and the title and address (URL) of its tabs** (only if you switch on tab groups, see Permissions) | To keep a tab group after Chrome has forgotten it (its window or its last tab was closed), and let you reopen it | `chrome.storage.local`: **saved on your computer's disk**, inside your Chrome profile folder | Kept until you remove the group in Tabatha (or uninstall it). While a group is open, its saved copy follows it. At most 100 groups and about 2 MB (beyond that, the oldest closed groups are dropped). |
| **The outcome of the last preview attempt**: when it happened, "saved" or the error text Chrome gave, and the site's host name (for example `example.com`), never page content | To tell you why a preview is missing (for example that Chrome is limiting Tabatha's site access) | `chrome.storage.session`: in memory only | Until Chrome quits |
| **"How is Tabatha working for you?" counters**: when Tabatha was installed, how many times you opened it, the day you last opened it, how many times the question was shown, and whether you have answered it. Your answer itself is not stored | To ask a couple of times, never too often, never on the first open of a day, and never again once you answer | `chrome.storage.local` on your computer | Until you uninstall Tabatha. Never sent anywhere. |
| **Usage counts (1.3.9), only if you say yes to "Help Tabatha improve?"**: off until you choose it. Then, for the current week, how many times you used each feature (for example opening Tabatha, searching, switching, closing, restoring, the map, workspaces; and which answer you picked when Tabatha asked how it is working, "Love it", "It's okay" or "Needs work", only as a count), and a random number made on your computer to tell weeks apart. Once a week Tabatha **sends** last week's counts, with which settings are on, a rough size (for example "11–50 tabs", "2–4 windows"), the number of workspaces, Tabatha's version, its language, Free or Pro, and the kind of computer (Windows, Mac, Linux, ChromeOS). **Never** an address, page, title, site name or any text | To learn which features help and what to improve | Counted in `chrome.storage.local` on your computer; sent once a week to Tabatha's server (Supabase, the same one the website's feedback form uses), where it is kept per week | On your computer: until sent (a week that can't be sent is tried again for up to 3 weeks). Switching it off deletes what was not sent and the random number. Ask hello@viewtabatha.com to delete what was sent. Never shared or sold. |
| **Window names kept after a restart (1.3.9, Pro)**: a name you give a window, with the addresses (URLs) of up to 100 of its tabs, so the name finds its window again when Chrome restarts | To keep your window names | `chrome.storage.local`: **saved on your computer's disk** | Until you clear the name, or 90 days after its window was last seen. Without Pro, names stay in memory until Chrome quits, as before. |
| **"Use Alt+Q" note counters**: on which day, and how many times, Tabatha noticed you flipping through tabs one by one (for example with Ctrl+Tab), how many times it showed its note, and whether you chose "Don't show again". Only these counts: not which tabs, not which sites, no keystrokes | To suggest Alt+Q at most once a day and three times in all | `chrome.storage.local` on your computer, plus the time Tabatha was last opened in `chrome.storage.session` (memory only) | Until you uninstall Tabatha. Never sent anywhere. |
| **A first-run flag**: whether the welcome notice and tour have been shown, and (1.3.5) whether you have answered the "Want previews for all of them?" card | To show them only once | `chrome.storage.local` on your computer | Until you uninstall Tabatha |
| **Starred pages: the address (URL) and title of each page you star**, and when you starred it | To show your starred tabs with the Starred filter, and to reopen a starred page that is no longer open. The preview of a starred page is kept like an open tab's | `chrome.storage.local`: **saved on your computer's disk**, inside your Chrome profile folder | Until you unstar the page (or uninstall Tabatha). At most 300 (beyond that, the oldest stars are dropped). Not Chrome bookmarks: they stay inside Tabatha. |
| **Layout choices**: how you sort the switcher, how you group it (tab groups, site, last used or none), which sections you collapsed (a group's name and colour, or a site's name), whether the side panel is open and which of its tabs, and the bookmark folder you used last (its ID number) | To open the switcher the way you left it | `chrome.storage.local` on your computer | Until you uninstall Tabatha |
| **Settings**: the language you chose for Tabatha (or "auto"), whether it opens when Chrome starts, whether it offers to bring back windows, whether it shows recently closed tabs, and whether it shows its notes on pages (duplicate tabs, the Alt+Q tip) | To show Tabatha in your language, and to open it at start-up only if you asked | `chrome.storage.local` on your computer | Until you change them or uninstall Tabatha |
| **Small display notes**: the day Y-bit last peeked from behind the corner buttons, the day you said "Not now" to the note that Alt+Q isn't set (1.3.4), the Tabatha version you updated from, kept only until the walkthrough of what changed has been shown (1.3.5), the order you dragged saved groups into, and (in memory only) the names you give your windows in the switcher (until Chrome quits), how many previews the last "capture previews" run took, whether "Open Tabatha when Chrome starts" is still waiting for a Chrome window to get focus and until when (at most a minute, 1.3.6), which pages Chrome refused to screenshot and which sites (for example `https://docs.google.com`, the site only, no page addresses) hid or covered Tabatha's in-page view (1.3.5) | So Y-bit peeks at most once a day, your order is kept, Tabatha stops offering a capture Chrome will refuse, and opens as its own window straight away on sites where the in-page view can't take clicks | `chrome.storage.local`; the refused pages and the sites in `chrome.storage.session` (memory only) | Until you uninstall Tabatha; the refused pages and the sites until Chrome quits |
| **Your Chrome bookmarks** (only if you switch on bookmarks, see Permissions) | To show them in the side panel, and to add, rename, move or delete one when you ask | Read from and written to Chrome's own bookmarks when you use the panel. **Tabatha keeps no copy of them.** Chrome may sync bookmarks to your Google account if you have Chrome sync on, as it does for any bookmark | Chrome keeps them as usual |
| **Tab counts and first-seen times** (1.3.7): how many tabs were open (the day's highest and last count, and the most ever at once), and when Tabatha first saw each page that is open now (its address and a time) | For the metrics strip you can turn on: tabs compared with yesterday, your record, the oldest open tab | `chrome.storage.local`: **saved on your computer's disk** | Counts: 8 weeks. The record: one number and its date, kept until you remove Tabatha. First-seen times: while the page is open (dropped when no tab has it). |
| **Your Chrome history** (Pro only, and only if you switch on "Search my Chrome history too", see Permissions) | To show pages you visited in the last 90 days among the search results, while you type a search | Read from Chrome's own history while you search. **Tabatha keeps no copy of it** and never changes it | Chrome keeps it as usual |
| **Your open windows, written down so Tabatha can bring them back (1.3.7)**: for each normal window, the title and address (URL) of its tabs, which are pinned, the names and colours of its tab groups, which tab it showed and its number ("Window 2"); never Incognito windows, never names you gave windows | To offer back the windows Chrome didn't restore after a restart or a crash ("Bring back windows"), and to list windows you closed ("Closed windows" in the window list) | `chrome.storage.local`: **saved on your computer's disk**, inside your Chrome profile folder. Rewritten every few seconds while you use Chrome; at most 500 tabs a window and about 1 MB for the current session, the previous session, and 1 MB for closed windows | The current and the previous session are replaced as sessions pass. Closed windows are deleted after 7 days (at most 60). Uninstalling Tabatha deletes everything. |
| **"Your week" counts (1.3.7)**: for each day, how many tabs you opened and closed, and for how many seconds each **site** (its host name only, for example `example.com`, never a page address or title) was the tab you were looking at in the Chrome window in front. Counted in normal windows only, never Incognito | To show you, with Pro (1.3.9), the time spent on each site and your top sites over today, 7 or 30 days, in the metrics strip | `chrome.storage.local` on your computer (the counts waiting to be written are kept in memory for up to 30 seconds) | The last 8 weeks (56 days); older days are deleted as new ones are added. Never sent anywhere, and only counts: no page, title or address is kept. Uninstalling Tabatha deletes them. |
| **The text of pages you look at (1.3.9), only if you turn on "Search inside pages you visit"**: off when you install Tabatha. When on, the visible text of a page you have looked at for a few seconds (up to 20,000 characters), with its address (URL), title and when it was read; from 1.3.10 also what the page says about itself without showing it as text: its description, its pictures' descriptions (alt text) and a shop's product details such as name, colour and brand (up to 3,000 characters), so a search like "black shoe" finds a page whose photo showed one. Never what you type into the page's fields. Never read: Incognito, banking, payment, email, health, government, password-manager and sign-in sites (a list built into Tabatha), and pages you never looked at, unless you click "Read them and search" (which reads the open tabs that have no text yet, with the same exceptions; sleeping tabs are never woken). Also a count of how many searches inside pages you made today (Free has 3 a day) | So a search in the switcher finds a page by the words in it, and shows the words around the match | IndexedDB in Tabatha's own storage: **saved on your computer's disk**, inside your Chrome profile folder | Kept while a tab has that page open; otherwise deleted after 7 days (90 days with Pro); at most 2,000 pages. Turning the setting off, or "Forget all page text", deletes all of it at once. Uninstalling Tabatha deletes it. Never sent anywhere. |
| **The Pro licence note and Pro's memory (1.3.7, only if you have Pro)**: a note signed by the Tabatha website (your email address, the plan, the date), kept as it was given to Tabatha; and the longer memory Pro adds: closed tabs for 90 days (up to 2,000, about 1 MB), closed windows for 90 days, and up to 60 past sessions (windows as described above, about 1.5 MB together) | To switch Pro on without asking a server (Tabatha checks the note's signature on your computer, offline) and to keep what Pro promises | `chrome.storage.local` on your computer | The note until you sign out of Pro or uninstall Tabatha. If Pro turns off, whatever is beyond the Free limits is deleted at the next start. |
| **Pro and welcome notes (1.3.7)**: the day a Pro suggestion was last shown, until when Pro suggestions stay quiet after you said "Not right now", whether the one-time Pro card has been shown, the day Y-bit last peeked at the Pro button; the first-run tour's progress (which task you were on, and whether the welcome page answered); and whether "Offer to bring back windows after a restart" is on | So Pro is mentioned rarely and never twice, the tour continues where you left it, and Settings are kept | `chrome.storage.local` on your computer | Until you uninstall Tabatha |

Screenshots are taken of the visible tab only, and only in normal windows. Tabatha never captures Incognito windows (it isn't allowed to run in them).

Right after you install Tabatha, a small "Press Alt+Q" notice is shown once on an ordinary web page. It is written by Tabatha, shows fixed text, and reads nothing from the page.

The shortcut listener that runs on web pages only checks whether you pressed Alt+Q, Alt+Shift+Q or Alt+S. It doesn't read page content and doesn't record any other keystrokes. Page text is read only if you turn on "Search inside pages you visit" (see the table), by a separate, one-time read of the page you are looking at, or of your open tabs when you click "Read them and search".

The number on Tabatha's toolbar icon is your count of open tabs, worked out on your computer each time a tab opens or closes. "Copy links" puts the addresses of the tabs you chose on your clipboard, only when you click it.

## What Tabatha does not do

- It does **not** send any data anywhere, with one exception you choose: **usage counts** (1.3.9). Its security policy blocks every network request except to one address, Tabatha's usage-report endpoint (`https://yypdvmcjwxekodsyfokx.supabase.co/functions/v1/usage`), and Tabatha sends there only if you said yes to "Help Tabatha improve?" or ticked it in Settings. Until then nothing is counted.
- The switcher has an optional **Buy Me a Coffee** button. Only if you click it, Chrome opens buymeacoffee.com in a new tab, like any link. Tabatha sends nothing to that site and loads nothing from it before you click.
- The switcher has **Help** and **Feedback** links, a **Pro · join the waitlist** button, and the "How is Tabatha working for you?" question has **Review**, **Tell me what would help** and **Join the Tabatha Pro waitlist** buttons. Only if you click one, Chrome opens the Tabatha website (tabatha-vert.vercel.app) or the Chrome Web Store in a new tab. The link tells the website only where you clicked (for example `extension-prompt`), Tabatha's version and its interface language (en, ru or es), and for the survey the answer you picked (good, okay or bad). Tabatha itself sends nothing: nothing reaches the website unless you fill in its form and press its button. What you choose to send there (a message, your email for the waitlist) is covered by the website's privacy page.
- **When you remove Tabatha**, Chrome opens a page on the Tabatha website asking, optionally, why. Its address carries only Tabatha's version and interface language. Removing Tabatha sends nothing by itself; your answer is sent only if you pick one and press Send.
- **What the website stores when you send something** (feedback, the Pro waitlist, the survey, the uninstall answer, a vote or a feature request): what you wrote or picked, your email only if you add it, the page language and Tabatha's version, and a one-way scrambled form of your IP address (it can't be turned back into the address; it is used only to stop spam floods). Feedback messages also keep your browser's name and version, to help with bug reports. Nothing is shared or sold; ask on the feedback page to have anything deleted.
- **The Tabatha website and the extension talk in one narrow way (1.3.7).** A new install opens the welcome page on the Tabatha website (its address carries only Tabatha's version, the interface language and the extension's id, so the page can find it). While that page is open it can ask Tabatha whether it is installed and hear three events ("opened", "tour done", "flipped"), and the website's account page can hand Tabatha the Pro note and ask it to sign out. Only the Tabatha website's own addresses are allowed to do this (Chrome checks it, and Tabatha checks again); nothing about your tabs is ever told to a page.
- **Capture all previews** is a button you press. Tabatha then shows each of your tabs for a moment to take its screenshot, skips tabs Chrome has put to sleep, and puts you back on your tabs. The screenshots are stored as described above and go nowhere.
- It does **not** use analytics, tracking, advertising or third-party code.
- It does **not** sell, share or transfer your data to anyone.
- It does **not** use your data for anything other than showing you your tabs.
- It does **not** have accounts or require sign-in. (Pro, if you choose it, is switched on by a signed note from your account on the Tabatha website; Tabatha checks it on your computer and never contacts a server about it.)
- It does **not** upload or share the previews it saves on your disk. They stay in your Chrome profile folder on your computer.

## Permissions

| Permission | Used for |
|---|---|
| `tabs` | Listing, switching to, closing and screenshotting your tabs |
| `storage` | Keeping previews and the 7-day closed-tab list on your computer (`storage.local`) and a little temporary state in memory (`storage.session`) |
| `unlimitedStorage` (1.3.11) | Lets the data above (kept only on your computer) go past Chrome's 10 MB limit; nothing new is collected |
| `scripting` | Showing the switcher on top of the current page |
| `favicon` | Showing site icons from Chrome's local icon cache |
| `sessions` | Showing and reopening recently closed tabs |
| `search` (1.3.7) | When you type in the switcher and nothing matches, "Search the web" hands your words to **your own Chrome search engine** (the one you chose in Chrome's settings), exactly as typing them in the address bar would, and only when you press Enter or click it. Tabatha sends nothing itself and learns nothing about the result |
| `tabGroups` (optional) | Not requested when you install Tabatha. Only if you click "Turn on tab groups", Chrome asks you for it. It lets Tabatha show your Chrome tab groups as sections (with their names and colours) and keep a saved copy of them. You can take it back at any time at chrome://extensions. |
| `bookmarks` (optional) | Not requested when you install Tabatha. Only if you click "Turn on bookmarks" in the side panel (or use "Bookmark" on a tab), Chrome asks you for it. It lets Tabatha show your Chrome bookmarks in the panel and add, rename, move or delete them when you ask. Tabatha keeps no copy. You can take it back at any time at chrome://extensions. |
| `history` (optional, Pro) | Not requested when you install Tabatha. Only if you tick "Search my Chrome history too" in Settings (Pro), Chrome asks you once (its prompt says "Read and change your browsing history on all your signed-in devices"). Tabatha only reads it, while you search, and keeps no copy. Untick it and the permission is given back |
| Access to all sites | Chrome only lets extensions screenshot a tab, or draw on top of it, if they have access to that site. If you have set Tabatha's "Site access" to "On click" in chrome://extensions, Tabatha says so and offers a button to allow all sites |

## Children

Tabatha is a general-purpose tool and does not knowingly handle any information about children.

## Changes

If this policy changes, the new version will be published here with a new date. The full history is in this repository's commit log.

## Contact

Questions or concerns: email viewtabatha@gmail.com, or open an issue at https://github.com/Vajrayu/tabatha/issues.

## Store
https://chromewebstore.google.com/detail/edjglhlabdmgacehahfdjjffapbkaekk?utm_source=privacy

## Changes to this policy (newest first)

**26 December 2026 (1.3.11): Trails removed**
- Removed: **trails**. Tabatha no longer records the addresses a tab moves through. Trails saved by earlier versions are deleted from your computer when Tabatha updates.
- Changed: the shortcut listener on web pages checks for Alt+Q, Alt+Shift+Q and Alt+S (the text said only Alt+Q). It still records no other keystrokes.
- Added: the `unlimitedStorage` permission, so saving doesn't fail for people with many tabs. It collects nothing new.

**10 November 2026 (1.3.10): what search inside pages keeps from a page**
- Changed: when "Search inside pages you visit" is on, Tabatha also keeps a page's own description, its pictures' descriptions (alt text) and product details (name, colour, brand), up to 3,000 characters a page, alongside its visible text. Same rules as before: off unless you turn it on, never from sensitive sites or the sites you list, kept on your computer only, deleted with the rest of the page text. Never sent anywhere.

**1 November 2026 (1.3.9): search inside pages and usage counts (both off unless you turn them on)**
- Added: **Settings → Sites**: the sites you list (kept with your settings on your computer) get no previews and their pages are never read; what was kept for them is deleted when you add them.
- Added: **trails**: the addresses each tab moves through and which tab opened which, kept on your computer for the Trails view, 7 days (90 with Pro). On for everyone; Settings → "Keep trails" off deletes them.
- Added: **window names that survive a restart** (Pro): a name you give a window is kept with that window's addresses on your computer.
- Added: **usage counts**, the first thing Tabatha itself can send, and only if you choose it ("Help Tabatha improve?", asked once after a few days, or in Settings). Counts of feature use, settings on/off, rough tab and window counts, version, language, Free/Pro and the kind of computer, once a week; never addresses, pages, titles, sites or text. The security policy now allows that one address (it was `connect-src 'none'`).
- Added: "Search inside pages you visit", off by default for everyone. When you turn it on, the visible text of pages you look at for a few seconds (and of your open tabs when you click "Read them and search") is kept on your computer (IndexedDB), never from Incognito, banking, payment, email, health, government, password-manager or sign-in sites; kept while the page is open, otherwise 7 days (90 with Pro), at most 2,000 pages. Turning it off or "Forget all page text" deletes it all. Nothing is sent anywhere.
- Changed: "Your week" counts are now shown (Pro: time per site and top sites). What is counted is unchanged.
- Added: a count for the "Alt+Q Q" tip (how many times it was shown and whether you chose "Don't show again"; not which tabs).

**28 October 2026 (1.3.8): one more setting**
- Added: Settings remembers whether Tabatha shows recently closed tabs, the duplicate-tab note and the Alt+Q tip (on your computer, like the other settings). Nothing else changed.

**22 October 2026 (1.3.7): bringing windows back, "Your week" counts, Pro, and a welcome page**
- Added: your open windows are written down on your computer (title and address of each tab, pinned tabs, group names and colours; never Incognito) so Tabatha can offer back the windows Chrome didn't restore, and list windows you closed. Closed windows are kept 7 days.
- Added: "Your week" counts (tabs opened and closed per day, and seconds per site by host name only, 8 weeks, on your computer). Version 1.3.7 only counts.
- Added: Tabatha Pro (optional, paid, from the Tabatha website). Pro is switched on by a signed note kept on your computer and checked offline. Pro keeps closed tabs and closed windows for 90 days and up to 60 past sessions, all on your computer.
- Added: the `search` permission (no warning from Chrome), used only for "Search the web" with your own Chrome search engine, only when you ask. Reminders about Pro are counted and spaced on your computer.
- Added: a new install opens a welcome page on the Tabatha website. The page and Tabatha exchange short events only (opened, tour done, flipped, the Pro note); never your tabs.
- Changed: the website address is now viewtabatha.com. Closed tabs are kept 7 days (Free) as before; Pro keeps 90.
- Added (25 Oct): an optional **`history`** permission for Pro's "Search my Chrome history too", asked for only when you tick it in Settings. Tabatha reads your Chrome history while you search, shows matching pages from the last 90 days, keeps no copy and changes nothing.
- Added (25 Oct): a metrics strip you can turn on (tabs open; with Pro, time per site today, tabs opened and closed, your record, the oldest open tab, a playful clutter score). For it Tabatha now also keeps, on your computer: the number of tabs open per day (highest and last, 8 weeks) and the most ever at once (one number and its date), and when it first saw each page that is open now (dropped once no tab has the page). Nothing is sent anywhere.
- Unchanged: the extension itself makes no network requests and has no analytics. No permission with an install warning was added.

**16 October 2026 (1.3.6): the start-up open waits for Chrome**
- Added, in memory only: whether "Open Tabatha when Chrome starts" is waiting for a Chrome window to get focus, and until when (at most a minute). It is gone once Tabatha opens, the minute is up, or Chrome quits.
- Changed: the "Done: N previews." count after a capture run (memory only) is now kept until you have seen the note, for up to 10 minutes, instead of being read once when Tabatha reopens.
- Unchanged: no new permissions; the extension makes no network requests and has no analytics.

**14 October 2026 (1.3.5): a walkthrough of what changed, a capture card, and a list in memory**
- Added: how you group the switcher (a layout choice, like the sort). The Tabatha version you updated from, kept on your computer only until the walkthrough of what changed has been shown, then deleted. Whether you have answered the card that offers to capture previews. In memory only: the names you give windows in the switcher (gone when Chrome quits), how many previews the last capture run took (for one "Done" note), and the sites (site address only, never page addresses) where a dark-mode extension or the page itself hid or covered Tabatha's in-page view, kept until Chrome quits, so Tabatha opens there as its own window straight away.
- Changed: new installs open Tabatha when Chrome starts (you can turn it off in Settings). The capture run now takes the tabs you choose, no longer at most 100. It still only shows each tab for a moment; nothing is sent anywhere.
- Unchanged: no new permissions; the extension makes no network requests and has no analytics.

**12 October 2026 (1.3.4): one date**
- Added: if you press "Not now" on the note that says Alt+Q isn't set, Tabatha keeps the date on your computer, so the note stays away for a week.
- Unchanged: no new permissions; the extension makes no network requests and has no analytics.

**12 October 2026 (website forms, wording)**
- Clarified: what the website keeps when you send something. It always kept a scrambled (one-way) form of the sender's IP address to stop spam, and the browser's name and version; this was not written down before. From now on the browser's name and version are kept only with feedback messages, not with the waitlist, survey or uninstall answers.
- Unchanged: the extension itself makes no network requests and has no analytics.

**12 October 2026 (1.3.3, before submission): settings and the contact address**
- Added: **Settings** (language, "open Tabatha when Chrome starts"), saved on your computer.
- Added: small display notes (Y-bit's daily peek, the order of saved groups, pages Chrome refused to screenshot), on your computer or in memory.
- Added: the contact email viewtabatha@gmail.com.
- Changed: "Sleep" now marks tabs and unloads them as Tabatha closes; nothing new is stored for it.
- Still true: the extension itself makes no network requests and has no analytics.

**11 October 2026 (1.3.3): bookmarks panel, quick actions, the "use Alt+Q" note, the Pro waitlist and the uninstall page**
- Added: an optional **`bookmarks`** permission, asked for only when you turn on bookmarks. Tabatha reads and changes Chrome's own bookmarks when you ask, and keeps no copy.
- Added: small counters for the **"use Alt+Q" note** (how often it noticed one-by-one tab flipping, and how often it showed the note), kept on your computer.
- Changed: the review reminder is now the question **"How is Tabatha working for you?"**, asked a little sooner (after 3 days and 15 opens), at most twice; it keeps the day you last opened Tabatha. Your answer is not stored or sent.
- Added: buttons that open the website's **Pro waitlist** and **survey** pages, and Chrome now opens a website page **after you remove Tabatha**. Each address carries only where you clicked, the version and the interface language (and, for the survey, the answer you picked). Nothing is sent unless you press Send on the website.
- Added: the number of open tabs on the toolbar icon, worked out on your computer.
- Changed: layout choices now also remember the side panel and the last bookmark folder used.
- Still true: the extension itself makes no network requests and has no analytics.

**8 October 2026 (1.3.3): stars and layout choices**
- Added: **starred pages**. When you star a tab, Tabatha saves that page's address and title on your computer, and keeps its preview while it is starred. Nothing is added to Chrome's bookmarks.
- Added: **layout choices** (sort order, collapsed sections) are saved on your computer.
- Still true: nothing leaves your computer.

**4 October 2026 (1.3.2, still being submitted): tab groups, welcome tour, review reminder and "Capture all previews"**
- Added: **saved tab groups**. If you switch on tab groups, Tabatha keeps a copy of each tab group's name, colour and tabs (title and address) on your computer until you remove it, so a group survives its window being closed. This uses a new *optional* permission, `tabGroups`, which is only requested when you click "Turn on tab groups".
- Added: a **review reminder** and a **first-run tour**. They use small counters and flags kept on your computer (see the table). The review reminder's buttons open the Chrome Web Store or the website's feedback page only when you click them.
- Added: Help and Feedback links to the Tabatha website (tabatha-vert.vercel.app); they open only when clicked.
- Added: a one-time "Press Alt+Q" notice shown on a web page right after install.
- Added: a **"Capture all previews"** button, and a message in the switcher when Chrome is limiting Tabatha's site access or a screenshot fails. The message uses the outcome of the last preview attempt, kept in memory only (see the table).
- Unchanged: nothing is sent anywhere by Tabatha, there are no analytics, and no required permission was added.

**2 October 2026 (1.3.2): tab previews and closed tabs are now saved on disk**
- Changed: tab screenshots used to be kept in memory only and wiped when Chrome closed. They are now saved on your computer (`chrome.storage.local`, keyed by page address) so previews are still there after you restart Chrome. A preview is kept for as long as a tab with that page is open, and deleted 7 days after it was last captured or used once no open tab has it. They are capped at 300 previews / about 6 MB (previews of open tabs are removed last), and removed when you uninstall Tabatha.
- Replaced: "It does **not** save anything to disk. Everything is gone when you close Chrome." and "Previews of closed tabs are deleted after 30 minutes." Both no longer apply.
- Added: Tabatha now keeps its own list of the tabs you closed (title, address, icon address, time), saved on your computer for 7 days (up to 200), so you can search and reopen tabs that Chrome's own recently-closed list (25 items) has already forgotten. Tabs from Incognito windows are never recorded (Tabatha doesn't run there).
- Unchanged: nothing is sent anywhere, there are no analytics, and no new permissions.

**30 September 2026 (1.3.1)**
- Added: the paragraph about the optional Buy Me a Coffee button.
- (Superseded by the 2 October entry above: previews are now kept on disk.)
- No new permissions.

**27 September 2026 (1.3.0)**
- First version of this policy.
