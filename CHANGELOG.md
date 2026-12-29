# Changelog

All notable changes to **Danbooru Personal Favorite Pages** are documented in this file, every release included. The README's Changelog lists the major and minor versions only.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html). Dates are UTC, the day the release reached `main`. Up to 2.4.0 the script lived in [AkaringoP/JavaScripts](https://github.com/AkaringoP/JavaScripts): the links of those releases, and the commit hashes their entries name, are that repository's (this repository's history was rewritten from it, so its hashes differ).

## [Unreleased]

## [2.9.5] - 2026-12-29

Checked against Danbooru's code at danbooru/danbooru `47cf04b`; the live site's on 2026-12-29, `dbde9fb`, includes both changes named here.

### Fixed
- **Danbooru's new page of login sessions cannot be saved.** `/login_sessions`, where an account sees the places it is logged in and logs them out (`82111b4`, 2026-12-29), is refused as an account security page, as API keys, password and two-factor pages are.
- **A wiki address with several `~` or `_` in front is read as Danbooru reads it.** Since 2026-12-28 (`869a95d`) `/wiki_pages/~~touhou` and `/wiki_pages/_~touhou` open the wiki page of touhou; the script took them for a tag named `~touhou`, so their status, memo flag and watch looked for a tag that does not exist. Danbooru's own links (`~300`) were always read right.

## [2.9.4] - 2026-12-25

### Fixed
- **Turning a watch on says when Danbooru refuses the page for good.** A search with more tags than the account may search at once (three below Gold), or a page the account may not see, said "Danbooru could not be asked (HTTP 422). Try again later.", though trying later changes nothing. It now says the account may not see the page (403), or that Danbooru refused the search (422).

## [2.9.3] - 2026-12-24

Checked against Danbooru's code at danbooru/danbooru `b63e8c6`; the live site's on 2026-12-24, `2ba6c60`, includes both changes named here.

### Fixed
- **A user's settings page cannot be saved at its new address either.** Danbooru moved `/users/<id>/edit` to `/users/<id>/settings` on 2026-12-22 (`1c5695a`), and the new address was not among those refused; `/settings`, which Danbooru's own menu opens, always was.

## [2.9.2] - 2026-12-22

Checked against Danbooru's code at danbooru/danbooru `24960c2`; the live site's on 2026-12-22, `f3daafd`, includes every change named here but `4189d92`.

### Changed
- **Nothing left that waits for Danbooru's old jQuery UI windows.** Danbooru's windows are its own `<dialog>`s now, the post's **Edit tags** window too since 2026-12-21 (`8ac3990`), and the jQuery UI windows are gone from the site (`b34803c`). The keys **Shift+B** and **Shift+L** no longer look for a jQuery UI window to wait for, and the `?` key's window is looked for only as Danbooru opens it now. Nothing changes in use: the memo flags follow the tag box into the Edit tags window and back as before.

## [2.9.1] - 2026-12-20

### Fixed
- **PENDING goes soon after a bulk update request is approved or rejected.** A saved request, or a forum post or topic with one, kept showing **PENDING** in the list and the quick panel until the next day's round. Now, when the list page or the quick panel opens and the page's last check is an hour old or more, it is asked about again (one tab of several asks, at most once an hour). Pages without a pending request are still checked once a day.

## [2.9.0] - 2026-12-20

### Added
- **The memo flags while tagging can be small**: press the bookmark before the flags, and they become small squares with a band of the tag's colour, its first two letters and, when two pages hold memos for it, the count. Press it again for the tall flags. In the post's **Edit tags** window, where the flags stand above the tag box, the row then takes half the height (33 pixels instead of 67). The choice is kept for the browser, on every page with a tag box, and is also in Help & Settings → Settings as **Small memo flags**. Off by default.

## [2.8.2] - 2026-12-19

Written against Danbooru's code at danbooru/danbooru `0dd2471`; the live site's on 2026-12-19, `745ef3c`, includes it.

### Fixed
- **A saved post search whose address names its tags as `post[tags]=…` alone is read as Danbooru now reads it: as every post.** Since 2026-12-18 Danbooru takes a search only from `tags=` (`0dd2471`). The bell watched such a page for the tags Danbooru no longer applies, and **NEW** opened a search for them; now both go by the whole post list, as the page itself shows. Addresses with `tags=` are unchanged.

## [2.8.1] - 2026-12-19

Written against Danbooru's code at danbooru/danbooru `dcf6114`, the live site's on 2026-12-17.

### Fixed
- **The window the `?` key opens lists the Favorite Pages keys again.** Since 2026-12-15 Danbooru opens its keyboard shortcuts in a new kind of window (`5ea9b78`), which the script did not recognise; the box was still on the `/static/keyboard_shortcuts` page itself.

## [2.8.0] - 2026-12-19

### Added
- **The words "Favorite Pages" in Danbooru's menu can be hidden**: untick **Favorite Pages in the menu** in Help & Settings → Settings. The bookmark and list buttons stay, and the list page still opens from **Manage** at the foot of the quick panel, the site map and the count on your profile page. On by default, as before.

## [2.7.1] - 2026-12-16

### Changed
- **The switch at the foot of the panel on a phone now says what it does**: **Logo double tap**, with *opens this panel* under it in small letters. It still fits on one line between Close and Manage.

## [2.7.0] - 2026-12-16

### Added
- **On a phone, a double tap on the Danbooru logo opens the quick panel.** On a phone the panel button is hidden in Danbooru's closed menu, so this is a quicker way in.
  - A single tap still takes you to the front page, after a moment (0.3 s) of waiting for a second tap.
  - On a PC, and for a click with a key held, the logo works as before.
  - Turn it off with **Logo double tap** at the foot of the panel on a phone, or **Logo opens the panel on a phone** in Help & Settings → Settings. Off, the logo goes to the front page at once.

## [2.6.6] - 2026-12-13

Written against Danbooru's code at danbooru/danbooru `70794d9`, the live site's: its new tag box (`TagEditorComponent`, `5ae5759`) and the colored tag input beta (`514a1bc`, forum topic 39095).

### Fixed
- **The memo flags follow the tag box again at once** when the related tags or autocomplete change it. Danbooru's new tag box dropped the counter the flags listened to, so they caught up only up to a second later.
- **With the colored tag input beta on, the memo flags no longer push the coloured tags off the text** in the "Edit tags" window. The flags now stand above the box, not inside it.

## [2.6.5] - 2026-12-09

### Fixed
- **Pages other userscripts draw on Danbooru can be saved**: MistypedTagFixer's typo list (`/typo_list`) and HighlightImportantTags' admin page (`/important_tags`). Those scripts draw them over Danbooru's "page not found" page, so saving them was refused with `This is an error page.`

## [2.6.4] - 2026-12-07

Written against Danbooru's code at danbooru/danbooru `863ec6c` (its session cookie, `config/initializers/session_store.rb`).

### Fixed
- **On Firefox, the script's checks with Danbooru now go as you, logged in.**
  - In Firefox (Tampermonkey for Android among the managers) a userscript's own requests go out as the extension, without Danbooru's login cookie, so Danbooru answered as to a visitor who is not logged in.
  - Every saved forum topic showed **NEW** again a few minutes after it was read.
  - A watched search of more than two tags could not be checked.
  - Topics for Gold accounts and above read as **Unavailable**.
  - The script now sends them as the page itself does. The script still sends Danbooru nothing but these reads.

### Changed
- The header also asks for `unsafeWindow`, the page's own window, which these requests go through. A userscript manager may ask about it on update.

## [2.6.3] - 2026-12-06

### Changed
- **While Ctrl, ⌘ or Shift is held, the cursor over a row turns into a hand** where a click would tick the row.

### Fixed
- On a computer, **a page's or a folder's title opens only from its words.** The link used to fill its whole line, so a click to the right of a short title opened the page, and Ctrl+click there opened a new tab instead of ticking the row. On a phone the whole line still opens it, easier for a thumb.

## [2.6.2] - 2026-12-06

### Added
- **Tick a row by clicking it with a key held**, in every view of the list page and inside folders: **Ctrl+click** (**⌘+click** on a Mac) ticks or unticks the row, and **Shift+click** ticks or unticks every row from the last one you pressed, as Shift+click on the tick box already did. Click anywhere on the row but its links and buttons: Ctrl+click on a title still opens it in a new tab. A click with no key held does nothing, as before; on a phone, slide along the round marks.

## [2.6.1] - 2026-12-06

### Changed
- **The user manual is now the repository's [wiki](https://github.com/AkaringoP/Danbooru-Personal-Favorite-Pages/wiki)**, a page for each part of the script, with what every message means. The README keeps the install link, a quick start and the privacy notes, and Help's **More** link opens the manual.

### Removed
- On a phone, the words **Select all** beside the round box above the list: they looked like a button and were none. The box itself ticks the whole list page as before.

## [2.6.0] - 2026-12-06

Written against Danbooru's code at danbooru/danbooru `863ec6c` (its card and tag colours, `utilities.scss` and `040_colors.scss`).

### Added
- **Cards on the list page.** Three buttons beside the order chips show the list as a table, as cards or as small cards, and this browser remembers your pick. Cards show all a row does, up to four to a line (five on a screen 1,920 pixels wide or more, with a five-line memo); folders are tinted and ticked cards outlined. On a phone the list is cards as before, and the buttons do not show.
- **Small cards**, eight to a line: the title in two lines, the address and the type. The memo button beside the tick opens the memo in a small box, with **Edit** (the save dialog) and **Remove**, and **Undo** on the message that follows; a memo changed meanwhile, in another tab or by a sync, is left as it is. **Edit** and **Remove** (a folder's **Rename** and **Remove**) are in `⋯`. A type that does not fit shows its first four letters (`comm…`).
- In custom order, cards drag as rows do: the others make room across the grid, and a card dropped on the middle of a folder's card goes into the folder.
- **Each kind of page has a colour of its own**, from Danbooru's tag colours, in every view, the quick panel and the save dialog: posts and post searches green, wiki pages blue, artists red, users purple, forum topics and comments orange (as each theme draws those tag colours), and pools, lists and the rest grey.
- Help has a topic on the views.

## [2.5.0] - 2026-12-05

Written against Danbooru's code at danbooru/danbooru `863ec6c` (danbooru.donmai.us ran `75c9fe0`, an ancestor, on 2026-12-03).

### Changed: sync and older versions
- **Update every device you sync.** The synced list now carries folders, in a format v2.4.x cannot read. Once a device with v2.5.0 has synced, a device still on v2.4.x stops syncing and says to update the script; after the update it syncs again, and nothing it held is lost. A Backup from v2.5.0 still imports into v2.4.x, without its folders.
- On a device that stayed on v2.4.x while another moved to v2.5.0, a change of order or pin made there meanwhile can give way, after its update, to the place another device gave the same page since. Titles, memos and removals are kept as before.
- The database is now version 4, with a store for folders; your saved pages are unchanged. **Once v2.5.0 has opened it, v2.4.x and older cannot**: going back to an older version leaves the list unreadable until v2.5.0 or later is installed again. A tab still running an older version stops reading the list until it is reloaded.

### Added
- **Folders**, one level deep, up to 1,000 per account. The save dialog's **Folder** field puts a page in a folder, or in a new one; **New folder** on the list page makes an empty one.
- On the list page, folders stand among the pages in no folder, in the same order: pin them, drag them, rename or remove them (with every page in them, and **Undo**). A folder's row counts its pages, and those marked NEW or needing a look. Click a folder's name to open it (`/favorite_pages?folder=…`, so **Back** comes out again). **Unfiled** keeps the pages in no folder. The filter searches every folder at once and shows each page's folder.
- **Move to folder…** in a page's `⋯` and for ticked pages, with a name filter past 12 folders. In custom order, drag a page onto a folder: while you drag, the folders are outlined and your recent folders show in a strip at the top (with **Unfiled** in a folder, to take a page out). A page dragged off the list goes back where it was. A page moved in goes to the top of the folder, unpinned; **Undo** moves it back.
- Folders can be ticked: **Remove selected** removes them with their pages, **Export selected…** exports their pages. The `▾` by the select-all box ticks **Pages only** or **Folders only**.
- **Export selected…** shares just the ticked pages, and `Shift`+click ticks a run of rows; on a phone, with one row ticked, slide along the round marks.
- The quick panel lists folders: `→` or `Enter` opens one, `←` or **All** comes back (on a phone, **Back** too), and typing searches every folder. On a saved page in a folder, it opens in that folder.
- A Backup and sync carry folders; two folders with one name become one. Share files carry no folders: each folder's pages come where the folder stands. Pages another user's file adds go into a folder named **Imported**.
- The memo band has **Copy**, and a `▾` when there is more than its line shows. **Edit** opens the save dialog at the end of the memo.
- Export says when a list is too large to import again (over 20 MB of text), and writes a list that fits only on one line on one line.
- Help has a topic on folders.

### Changed
- **New** on the list page is **New page**; in a folder it starts in that folder.
- Hiding the memo band says it is hidden until you leave the page, and that Settings can turn it off.
- Custom order rows on a PC are no taller than in the other orders.

### Fixed
- Your own Backup of a long list in Hangul, kana or other such writing imports from its file: the size limit counted the file's bytes, up to three for each character.

## [2.4.1] - 2026-12-04

### Changed
- **The script moved to its own repository**, [AkaringoP/Danbooru-Personal-Favorite-Pages](https://github.com/AkaringoP/Danbooru-Personal-Favorite-Pages), with its history. Updates now come from there; an install from AkaringoP/JavaScripts moves over by itself with this update. Nothing else changes: the list, the settings and sync stay as they are.
- The header names the repository (`@homepageURL`) and where to report problems (`@supportURL`). The **More** link in Help and the message after a refused GitHub request point to the new repository.

## [2.4.0] - 2026-12-04

Written against Danbooru's code at danbooru/danbooru `03c4210` (2026-12-03; the styles checked later at `bbd9f40` are the same there), and GitHub's device flow and Gist API as they answered on 2026-12-03.

### Changed: permissions
- **The script now asks your userscript manager for more than before** (`@grant none` until v2.3.x): `GM_xmlhttpRequest`, `GM_getValue`, `GM_setValue` and `GM_deleteValue`, with requests to `github.com`, `api.github.com` and `gist.githubusercontent.com` (`@connect`). They are for sync through GitHub only, which is off until you turn it on; with it off, nothing is sent to GitHub. **Your manager may show the new permissions when it updates the script, or ask the first time sync reaches GitHub**: allow them to use sync.

### Added
- **Sync through GitHub.** Turn it on in **Help & Settings → Settings**, connect with GitHub's code (or a token you make), and the list stays the same on your devices: when a page opens, when you come back to the tab, every 5 minutes, and a few seconds after a change. It goes through two secret Gists in your own GitHub account, one with the list encrypted (AES-GCM) and one with its key; neither names the other, nor your Danbooru account. Each device connects once and merges its own list in; the newer change wins. Another Danbooru account in the same browser turns it on with one press.
- The Settings row shows the GitHub account and the last sync, says why a sync failed and what to do, and has **Sync now** and **Turn off…** (which can also delete the two Gists). **Connect again…** shows when GitHub refuses the token, or 7 days before a token from GitHub's page expires (the quick panel says so too).
- While sync is on, removed pages are kept as removal records for a year, so every device hears of them. A device away for longer asks first: **Merge all** or **Follow the synced list**.
- Importing your own Backup offers to turn sync on, until you dismiss the hint.
- **Undo** on the message after removing pages, from anywhere they are removed. A page saved again or changed by a sync meanwhile is left as it is.
- **Don't ask again** on the question before removing a page, and **Ask before removing a page** in Settings to turn it back on.
- **Move up** and **Move down** in a page's `⋯` menu (custom order).
- **NEW pages first in the panel** in Settings: off, the pages marked NEW keep their place with the label.
- **Select all** and **Select none** in the preview of an import that adds pages.
- After a daily check, a line above the list names the pages that newly need a look, until you dismiss it.

### Changed
- The Export choice **Sync / Backup** is now **Backup**. **Share** files carry the saved pages' addresses and titles only, with memos only if you tick **Include memos**: no pins, dates, watches or account id.
- Questions open in a window of the script's own instead of the browser's, and the page behind any of its windows stays still: keys, Tab and the browser's find in page stay in the window. A single ticked page is removed as from its row.
- The list page's view settings are a filter box with a magnifier and chips: the order, its direction, **New items** (was **New only**) and **Stale** (was **Stale only**), each with a count. The quick panel has the same top, and shows a page's memo in italics under its address; on a PC, pointing at a memo shows it whole.
- On a phone: the memo unfolds in a box under the card; ticking fills the round mark with waves; a card lifted by `≡` shows a ring until it is let go; no **New** pill beside the filter.
- A forum post's or comment's memo holds the message's own words up to a memo's 1,000 characters.
- Windows fade in and out; the phone's panel slides with a fade; Help's topics fold smoothly, and the browser's find opens the topic it finds the words in.
- A faint bell says what to leave out of a sorted search to watch it; pages that can never be watched have no bell.
- Messages stay longer; colours meet contrast guidelines in both themes; buttons on touch screens are at least 44px.
- On the upload page `Shift+B` and `Shift+L` are Danbooru's (they dock its window); use the navbar buttons there. The script's keys also wait while one of Danbooru's own windows, such as `?`, is open.
- Titles and memos are cleaned the same way whether saved, edited or imported.

### Fixed
- The save rules read an address the way Danbooru routes it, so `/login.html`, `/settings/` and the like are refused as their plain forms are.
- An upload or message-writing page (`/uploads/new`, `/uploads/batch`, `/dmails/new`) that Add imports from another file comes without what follows its `?`, so opening it never starts an upload or fills in a message.
- A deleted or banned post makes a search NEW only when the search shows it to you. Clicking NEW on a search with `or` opens only the new items.
- A wiki page whose tag is a number opens and is checked as Danbooru reads it, and order metatags such as `ordfav:` are found wherever they stand in a search.
- A forum topic's latest page is found with at most 200 posts to a page, as Danbooru allows.
- Typing in the tag box no longer stalls on many bracketed tags, and a memo edited while its flag's panel is open shows at once.
- Moving a page while the list changes in another tab moves the page you meant; a slow double click on the bookmark no longer closes the save dialog; closing Danbooru's edit window no longer leaves an empty flag row.
- A swipe in the phone's panel no longer turns the page, and a tap in the phone menu or a drag in a window no longer pulls to refresh.
- The list page, the filter, the quick panel and the NEW dot are much faster with thousands of pages.
- Keys reach the topmost window when windows are stacked, and the focus comes back where it was.
- The phone's list keeps its row stripes, and the daily checks are saved after each batch.

## [2.3.0] - 2026-12-03

Written against Danbooru's code at danbooru/danbooru `03c4210` (2026-12-02; the forum's read state at `bbd9f40`) and tested against the answers danbooru.donmai.us gave on 2026-12-03 without an account. The forum's read state was checked there logged in.

### Added
- **Watch for new items.** The bell on a list row watches a post search, a list Danbooru shows newest first (versions, notes, comments, forum posts, tag aliases and implications, BURs, mod actions, users and more), or a tag's wiki or artist page, which watches the posts with its tag. Up to 30 pages can be watched.
- When the list page or the quick panel opens, each watched page is asked about at most once every 10 minutes, and **NEW** marks one with items made after the newest you saw on this device. **Click NEW to open only those.** Opening the page itself also counts as seeing them.
- **NEW on saved forum topics** while Danbooru has them as unread for your account, like the forum's own New label. Opening the topic clears it.
- **New only** on the list page. The quick panel lists the pages marked NEW first, under **New**, and a dot on the panel button in the navbar says some page shows NEW.
- A faint bell says why a page cannot be watched. Editing a watched page into an address that cannot be watched says, before you save, that it stops the watch.
- Watches go with your own Sync / Backup exports; what you have seen stays on each device. Export files keep their format: v2.2 and v1.x import them and leave the watches out.
- Help has a topic on NEW, and the README lists every request the script makes to Danbooru.

## [2.2.0] - 2026-12-03

Written against Danbooru's code at danbooru/danbooru `317f586` (danbooru.donmai.us ran `8980b0a`, an ancestor, on 2026-12-03) and tested against the answers danbooru.donmai.us gave that day without an account.

### Added
- **Pages that changed on Danbooru.** Once a day the list page asks Danbooru about the posts, pools, forum topics, forum posts, comments, artists, BURs and wiki pages' tags you saved, and labels what changed, on the list page and in the quick panel: **Deleted**, **Banned**, **Locked**, **Unavailable** (gone, or hidden from your account), a BUR's **PENDING** / **APPROVED** / **REJECTED** / **FAILED**, a topic's **N PENDING**, **DEPRECATED**, **EMPTY** and **ALIASED → tag**. Gone pages and approved or rejected BURs fade; deprecated and empty tags are struck through.
- A page saved, edited or moved since its last check is checked the next time the list page opens, whatever the day.
- **Stale only** on the list page lists just the pages that need a look. After a check, one message names the pages that newly do, and what moved.
- **ALIASED → tag** on a saved wiki page whose tag was aliased to a tag that is not an artist's: **Replace with** the new tag's wiki, **Keep as it is**, or **Remove** (click the label, or `⋯` on a phone). Opening the old wiki page shows the same choice in a band at the top. Keep holds until the tag is aliased somewhere else.
- An artist entry merged into another when its tag was aliased moves to that artist.
- Help has a topic on the labels, Stale only and aliases.

### Changed
- **A saved wiki page whose tag was aliased no longer moves to the new tag on its own unless the tag is an artist's**, neither in the daily check nor when the old page is opened. It asks instead (above). An artist's wiki page still moves.
- The quick panel's pick starts at the page you are on when it is saved and listed, not at the first page.
- The database is now version 2, with a store for what the checks found; your saved pages are unchanged. **Once v2.2.0 has opened it, v2.1.x and older cannot**: going back to an older version leaves the list unreadable until v2.2.0 or later is installed again. A tab still running an older version stops reading the list until it is reloaded.

## [2.1.1] - 2026-12-03

Follows Danbooru as danbooru.donmai.us ran it on 2026-12-03 (danbooru/danbooru `8980b0a`). Version 2.1.0 was written against an older copy of its code (`bbd9f40`, 2026-11-11).

### Fixed
- `ch:tag` and `co:tag` in the tag box now show the tag's memo flag. Danbooru adds the tag for them since `c48ecc8` (2026-11-13); before that it only set the category.
- `-char:tag` (a `-` before any category prefix) now shows the tag's memo flag, like `-tag`. Danbooru reads it as `-tag` since `6b167f9` (2026-11-15).
- An unclosed quote in a metatag (`source:"…`) no longer hides the flags of the tags after it. Danbooru reads each of those words as a tag since `6b167f9`.
- Metatag values read as Danbooru reads them: a quoted value can end in a backslash (`ba568c0`), and `char:"Hatsune Miku"` shows the flag of `hatsune_miku`.
- The daily alias check on the list page and the memo flags' category lookup ask about at most 500 tags at a time. Danbooru answers a longer list with an error since `8f97937` (2026-11-22), so with many saved wiki pages with short names the alias check failed every day.

## [2.1.0] - 2026-12-03

### Added
- **Memos while tagging.** On the upload page and the post edit form, a tag in the tag box whose saved wiki or artist page has a memo gets a flag above the related tags (in the edit dialog, above the tag box). A click, `Enter` or a single tap opens the memo, with Copy memo, Edit memo, Open page and Remove page. A mouse over a flag, or a hold then a slide on a phone, shows its name.
- **Show this memo while tagging** in the save dialog turns a page's flag off. It is off and disabled while the memo is empty.
- **One entry per artist.** Saving an artist's wiki page while its artist page is saved (or the other way round) offers **Move it here** or Cancel. A quick save opens the dialog in that case.
- **Help & Settings** on the list page. Help folds into short topics. Settings holds the memo band, the memo flags, quick save, the latest page and date, and 20, 50 or 100 rows to a list page.

### Changed
- A memo loses the whitespace in front, and whitespace at its end becomes one space, so tags pasted from it don't open Danbooru's autocomplete. Saving, editing and importing all do this.
- The memo band's switch moved from Help to Settings.

### Fixed
- The daily alias check counts its addresses as they are sent (a parenthesis takes three characters), so a batch no longer runs past its limit.

## [2.0.1] - 2026-12-02

### Changed
- The list page's code is split into modules. Nothing changes in use.

## [2.0.0] - 2026-12-02

### Changed
- Rebuilt in TypeScript. Everything works as before.
- The install address moved to the `build` branch. A 1.x install moves over by itself through 1.1.1.

### Fixed
- Phones: only the round box ticks every row on the list page, not a tap anywhere on the "Select all" line.
- Phones: a row's `≡` handle drags only after a short hold, so a quick swipe from it scrolls the page.
- Phones: the panel keeps the page you tapped highlighted while it opens.

## [1.1.1] - 2026-12-02

### Changed
- Transition release at the old install address: its update address is now the `build` branch, so a 1.x install updates to 1.1.1 and then to 2.x. Nothing else changes.

## [1.1.0] - 2026-12-02

### Added
- A saved page with a memo shows it in a band at the top of the page. Click it for the whole memo; Edit and Hide are on the band. **Show memos on saved pages** in Help turns it off.

## [1.0.3] - 2026-12-02

### Fixed
- The export file name keeps letters of any script, so a Korean or Japanese account name no longer turns into underscores.
- When `/favorite_pages` is not Danbooru's 404 page, the list page stands down and gives the tab its own title back.

### Changed
- Sorting by type and filtering are faster with many pages (10,000 pages: 0.41 s to 0.02 s).

## [1.0.2] - 2026-11-01

### Fixed
- While a forum post or comment is being edited, the save item no longer appears in the DText editor's own menus.

## [1.0.1] - 2026-11-01

### Fixed
- The hint shown when saving a `.json` page names the list page's **New** button.

## [1.0.0] - 2026-11-01

### Added
- Saving from the navbar, `Shift+B`, a double-click or long press (saves without the dialog), or a forum post's or comment's `…` menu.
- The list page `/favorite_pages`: pins, custom order, filter, sort and removal across pages.
- The quick panel (`Shift+L`), a drawer on phones.
- Export / Import: Sync with your own export, or Add from anyone's.
- Forum topics saved at their latest page and reports at their latest date; aliased wiki pages followed.
- Help, and the keyboard shortcuts listed on Danbooru's shortcuts page.

[2.4.1]: https://github.com/AkaringoP/Danbooru-Personal-Favorite-Pages/pull/1
[2.4.0]: https://github.com/AkaringoP/JavaScripts/pull/18
[2.3.0]: https://github.com/AkaringoP/JavaScripts/pull/15
[2.2.0]: https://github.com/AkaringoP/JavaScripts/pull/14
[2.1.1]: https://github.com/AkaringoP/JavaScripts/pull/13
[2.1.0]: https://github.com/AkaringoP/JavaScripts/pull/12
[2.0.1]: https://github.com/AkaringoP/JavaScripts/pull/11
[2.0.0]: https://github.com/AkaringoP/JavaScripts/pull/9
[1.1.1]: https://github.com/AkaringoP/JavaScripts/pull/10
[1.1.0]: https://github.com/AkaringoP/JavaScripts/pull/8
[1.0.3]: https://github.com/AkaringoP/JavaScripts/pull/6
[1.0.2]: https://github.com/AkaringoP/JavaScripts/commit/f315954
[1.0.1]: https://github.com/AkaringoP/JavaScripts/commit/c07ae97
[1.0.0]: https://github.com/AkaringoP/JavaScripts/commit/95cdc5d
