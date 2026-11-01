# Chrome Web Store dashboard: fill-in sheet for Tabatha 1.3.9

A feature update on top of the 1.3.8 in the store: search inside pages (off until turned on), workspaces, trails (a view of the switcher, kept on the computer for everyone: 7 days Free, 90 Pro), Opened on / Closed on filters (Pro), notes that can all be switched off, the Alt+Q Q tip, a plain "shortcut not set" warning, Pro's time per site and top sites, and opt-in usage counts. **No new permission** (nobody is disabled or re-asked). **Two privacy changes** (section 3): page text can be read and kept on the computer when the user turns it on, and the extension can now **send** one thing, opt-in usage counts, to one address. **The category change** (Workflow & planning) you already made in the dashboard goes through with this package.

## 0. Before you open the dashboard
- [ ] **Usage reports server:** apply the migration `private/site/supabase/migrations/20261101000000_usage.sql` and deploy the `usage` function (verify_jwt off). Until then, opted-in users' weekly sends fail quietly and are retried for 3 weeks. Claude does it on your OK.
- [ ] Your hand test on the unpacked Pro build (`releases/v1.3.9/store/tabatha-1.3.9-pro-unpacked/` after the rebuild).
- [ ] `PRIVACY.md` (1 Nov) on GitHub before publishing: push `main` with your OK (the Privacy tab links to it).
- [ ] The zip to upload is the **store build** `releases/v1.3.9/store/tabatha-1.3.9.zip` (with Pro's private code; never commit it).
- [ ] The uninstall page update (site `pro-pages` `eb15883`): deploy once 1.3.9 is live (its hints name 1.3.9).

## 1. Package
- **Upload new package** → `store/tabatha-1.3.9.zip`. Version **1.3.9**, permissions unchanged from 1.3.8 (`tabs storage scripting favicon sessions search`, optional `tabGroups bookmarks history`, host `<all_urls>`), minimum Chrome 121.
- The manifest's security policy changes `connect-src 'none'` → `connect-src https://yypdvmcjwxekodsyfokx.supabase.co/functions/v1/usage` (one address, for the opt-in usage counts).

## 2. Store listing tab
- **English description: replace it all** with the "Description (English)" block in `store-listing.md` (rewritten value-first on 1 Nov; the old one is quoted in its history). The summary comes from the package (`extDesc`, changed: "Alt+Tab for Chrome tabs with live previews: find any tab in a second, reopen what you closed, see how you got there. Private.").
- Russian and Spanish descriptions: keep the current ones until the English is approved and translated (the privacy line in them already says "unless you choose to share usage counts").
- Screenshots: add the Trails view, the bento insights and search inside pages (Claude can shoot them with `tools/screenshots/run.sh` once you OK the look).

## 3. Privacy tab
**Single purpose** (unchanged).

**Permission justifications** — `scripting` *(changed: add this sentence)*:
```
Also, only if the user turns on "Search inside pages you visit" in Settings (off by default): once a normal page has been the visible tab for a few seconds, Tabatha runs a script on it that reads its visible text (document.body.innerText), which is kept on the user's computer so the user can find the page by its words. Never on Incognito, banking, payment, email, health, government, password-manager or sign-in sites. When the user clicks "Read them and search", the same is done for the user's open tabs that have no text yet (never sleeping tabs).
```
`storage` *(changed: add)*:
```
New in 1.3.9: workspaces the user saves (a name and the title and address of each tab), and, only if the user turns it on, the text of pages the user looked at (in IndexedDB, at most 2,000 pages, deleted when switched off). Only if the user opts in to "Help Tabatha improve": counts of feature use for the current week. Trails, for everyone unless turned off in Settings: the addresses each tab moved through and which tab opened which (IndexedDB, 7 days Free, 90 with Pro). With Pro: window names kept with their windows' addresses.
```
**Remote code:** No.

**Data usage** — keep **Web history**, **Website content**, **User activity** ticked. Then, because 1.3.9 can send something:
- Tick **User activity** (if not already): the opt-in counts are counts of clicks/feature use.
- In the disclosures, say the data is **not sold**, **not used for unrelated purposes**, **not used for creditworthiness** (the three certifications, unchanged), and that **usage counts are sent only with the user's consent, to the developer's own server, to improve the product**.
- **Website content:** now also "kept on the device when the user turns on Search inside pages" (not sent).

**Privacy policy URL:** unchanged (`https://github.com/Vajrayu/tabatha/blob/main/PRIVACY.md`).

## 4. Test instructions (if asked)
Press Alt+Q. Type a word nothing matches: "Turn it on →" offers search inside pages (off by default). A window's ⋯ → "Save as workspace". Settings shows every note's switch and "Help Tabatha improve" (off by default). "Tabs | Trails" in the toolbar switches to Trails (Free shows each trail's first and last page and a Pro card for the rest).

## 5. Submit
Submit; tell Claude, so `v1.3.9` gets tagged and the trackers updated.
