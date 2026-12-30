Status: REQUIREMENTS DRAFT
Owner: cloistr-tasks
Tier: none
Signed-requirements:
Signed-design:

# Tasks core: requirements

The baseline spec for Cloistr Tasks (tasks.cloistr.xyz): what the app does
today, and what the operator has asked for that it does not do yet. Every
requirement is one testable line.

- **Test** names the automated test that would fail if the requirement broke,
  as `<file> › <test title>`, or says `GAP` when nothing checks it. `PARTIAL`
  means something is tested, but not what the user sees; the note says what is
  missing.
- **Live** is what the live site did when walked by hand on 2026-12-29 with the
  shared test account: PASS, FAIL, NOT CHECKED, or NOT BUILT.

Paths are relative to the repo root. BE = `backend/tests/`, INT =
`backend/tests/integration/`, FE = `frontend/src/tests/`, E2E = `frontend/e2e/`.

## Problem

Tasks grew feature by feature with no spec. Tests exist (backend jest, frontend
vitest, one browser script), but they cluster on boards and auth. The daily
core (tick a task, load a list, reset on schedule) had no test at any level
before MR !129, and the daily reset did not work without pressing a button;
nothing checks the layout at phone width, and there was no single list of what
the app is supposed to do to check the live site against.

## Scope

In: every user-facing behaviour of the web app and the API routes behind it;
usability (phone and desktop widths, distinct empty / loading / unreachable
states, plain-word errors); features the operator asked for.

Out: other apps' side of shared features (Space threads, Pages); the shared
header and sign-in library (@cloistr/ui, cloistr-auth), except where Tasks
wires them; the fleet's own board tooling.

## Settled decisions (not gaps)

- **Storage.** Lists, tasks and boards are stored in Tasks' own PostgreSQL
  database. The 2026-09-12 decision to move boards to Nostr events is
  SUPERSEDED: the operator later said "we decided that it doesn't make sense to
  attempt to force tasks to run on relays", and the storage test they adopted
  on 2026-10-28 agrees. cloistr-orchestrator confirmed this on 2026-12-29 (card
  #616). `docs/design-nostr-native-boards.md` is history only.
- **Nostr's role.** Nostr is used for sign-in, and for links to and from Space
  threads and Pages documents.

## Acceptance criteria

### Sign-in and session

| R | Requirement | Test | Live |
|---|---|---|---|
| R1 | WHEN a visitor is signed out THE SYSTEM SHALL show the sign-in screen with the shared Cloistr header. | FE:authGate.test.js › settled and signed out lands on the login screen | PASS |
| R2 | A user can sign in with a browser extension (NIP-07), a remote signer (NIP-46 bunker) or a Cloistr username and password. | PARTIAL: INT:auth-challenge-timezone.test.js covers challenge and verify; no test drives any of the three sign-in paths | PARTIAL: extension and password sign-in PASS; bunker address NOT CHECKED |
| R3 | WHEN a signed-in user reloads or arrives from another Cloistr app THE SYSTEM SHALL keep them signed in without flashing the sign-in screen. | PARTIAL: FE:authGate.test.js › NEVER shows the login screen while an automatic signer auth is in flight; token restore itself untested | PASS: reload, and from Space with an extension or a password sign-in; signing out in Tasks also ends Space (after MR !140) |
| R4 | WHEN the signer cannot be reached during sign-in THE SYSTEM SHALL show a recovery screen with a retry, not the sign-in prompt. | FE:authGate.test.js › a settled signing failure offers recovery; FE:signerResilience.test.js | pending |
| R5 | WHEN the user switches their active key THE SYSTEM SHALL sign in as that identity and clear the previous identity's lists. | FE:authenticatedApp.test.js › identity-scoped refresh on key switch | pending |
| R6 | WHEN a session token is near expiry THE SYSTEM SHALL renew it without signing the user out. | GAP (POST /api/auth/refresh untested) | pending |
| R7 | The user can choose how long they stay signed in (1 day, 7 days, 30 days, never). | GAP; not found in Tasks' code, so may be the shared header's | pending |

### Lists and daily tasks

| R | Requirement | Test | Live |
|---|---|---|---|
| R8 | The dashboard shows each list the user owns or has been given as a card with a preview of its tasks. | PARTIAL: FE:authenticatedApp.test.js › getTaskPreviewForList; GET /api/lists happy path untested | PASS |
| R9 | A user can create a list with a name, description, emoji icon and colour, and it appears on the dashboard. | PARTIAL: FE:addListModal.test.js checks the form source only; no save round trip | PASS (created, 201, shown on the dashboard) |
| R10 | A user can choose a list type (recurring, completion, board) and a reset schedule (time; every day, weekdays, weekends or chosen days), and it is saved. | PARTIAL: FE:addListModal.test.js › list type options; save untested | PASS (recurring list with its own time and chosen days saved) |
| R11 | A user can edit a list's details and delete a list; deleting removes its tasks. | GAP (DELETE /api/lists/:listId and EditListModal untested) | PASS (description edited; deleting removes its tasks). Clearing the description PASS since MR !141 |
| R12 | A user can add a task with a description to a list. | PARTIAL: tasks are created only as setup in INT:templateReorder.test.js | PASS |
| R13 | A user can edit or delete a task. | PARTIAL: INT:template-update-blank-fields.test.js covers edit; delete untested | PASS |
| R14 | WHEN a user ticks a task THE SYSTEM SHALL record it done for today, and unticking undoes that; the state survives a reload. | INT:daily-reset.test.js › ticking records today as done, unticking undoes it, and both survive a reload (MR !129) | PASS (ticked, still ticked after a reload) |
| R15 | WHEN a recurring list's reset time passes THE SYSTEM SHALL bring its tasks back unticked; "Create today's tasks" in Settings does it at once. | INT:daily-reset.test.js › a recurring list starts a new day without anyone pressing a button (MR !129); INT:day-start.test.js (reset time, timezone, daylight saving; MR !131). !131 removes the "Create today's tasks" button, which is no longer needed | PARTIAL: deployed; the next-day reset itself NOT CHECKED live |
| R16 | A completion-type list does not bring back tasks already finished when it resets. | INT:daily-reset.test.js › a task finished on an earlier day does not come back (MR !129) | PARTIAL: stays ticked on the same day; the next day NOT CHECKED |
| R17 | A task can have priority low, medium or high; a badge shows it and the list sorts by it. | PARTIAL: priority helper only | PASS |
| R18 | A task can have a due date; its chip turns orange within 3 days and red when overdue. | FE:taskItem.test.js › formatDueDate | PASS (orange at 2 days, red when overdue) |
| R19 | A task can have a recurring "done by" time, and shows an overdue badge when it is missed. | PARTIAL: FE:taskItem.test.js › isDeadlinePassed; save and badge untested | PASS |
| R20 | A task can have a reminder 15 minutes to 1 day before, shown by a bell. | PARTIAL: BE:helpers.test.js › parseReminderOffset | PASS (reminder set, bell shown) |
| R21 | A task can have sub-tasks, with a count badge on the task. | PARTIAL: FE:taskItem.test.js › parseSubtaskCount; sub-task routes untested | PASS (added, badge shown) |
| R22 | A user can create coloured labels, attach them to tasks, and filter a list by label. | GAP (label routes, LabelManager, label filter untested) | PASS (created, attached, filtered) |
| R23 | A user can search the tasks in a list and filter by priority or overdue. | GAP (list search and filters untested; board filters are R36) | PASS |
| R24 | A user can drag tasks to reorder them (mouse and touch) and drag lists on the dashboard; the order is kept after a reload. | PARTIAL: FE:dragDropClick, dragDropGrid, listReorderKey regressions only | PASS (mouse: tasks and lists; touch: tasks, by press and hold) |

### Boards and cards

| R | Requirement | Test | Live |
|---|---|---|---|
| R25 | A user can create a Kanban board that starts with To Do, In Progress and Done columns. | PARTIAL: boards created only as setup; default columns not asserted | PASS |
| R26 | A board admin can add, rename, reorder, collapse and delete columns, and rename or delete the board. | PARTIAL: BE:boardRoutes.test.js › column CRUD requires admin (source check) | PASS (rename, reorder, collapse, delete a column). An admin saves the board's own settings: PASS since MR !141 |
| R27 | A writer can add a card by title; column headers show "Name (N)". | PARTIAL: FE:boardView.test.js › add card form, column card counts; INT:board-activity.test.js | PASS |
| R28 | A writer can open a card and edit its title, description, priority (1-10), due date and column, and the changes are saved. | PARTIAL: FE:boardCardModal.test.js › card fields, dirty tracking and save; no save round trip | PASS (setting and clearing) |
| R29 | A writer can move a card between columns by dragging, or by the right-click menu, which also opens, copies the link to, or deletes the card. | PARTIAL: INT:board-activity.test.js › card move logs a card_moved entry; drag and menu untested | PASS (drag kept after a reload; menu move) |
| R30 | A writer can assign a card to someone by key or npub, use "assign me", or clear the assignee; the card face shows who. | INT:clear-and-assign.test.js; FE:cardSave.test.js (MR !141) | PASS (by npub, "Assign me" and Clear; the card is among the person's own) |
| R31 | Members can comment on a card, edit or delete their own comments, and expand long ones. | FE:boardCardModal.test.js › comments section, comment editing, comment deletion; INT:board-defects.test.js | PASS (add, edit, delete); expanding a long one NOT CHECKED |
| R32 | Board admins create coloured tags; writers attach them; pills show on the card. | BE:boardRoutes.test.js › board tag routes; FE:boardCardModal.test.js › board tags | PASS |
| R33 | A card can have a checklist, with done/total on the card face and a progress bar inside. | BE:boardRoutes.test.js › checklist routes; FE:boardView.test.js › checklist rollup | PASS |
| R34 | Bold, italic, code, links and strikethrough render in descriptions and comments. | FE:renderMarkdown.test.js | PASS in comments (raw HTML is shown as text) |
| R35 | Card faces show a red, amber or grey due-date marker. | FE:boardView.test.js › due-date indicator | PASS (red marker) |
| R36 | A user can filter a board's cards by text, assignee, opener or tags, and share the filtered view by link. | FE:boardView.test.js › card filters | PASS (all filters; a filtered link opens the board with its filter) |
| R37 | The activity drawer shows who created, moved or deleted cards and who commented, newest first. | INT:board-activity.test.js; FE:boardView.test.js › activity feed panel | PASS |
| R38 | Every card has its own link `/card/<id>`; opening it signed out survives sign-in and opens the card; a missing or hidden card gives one clear message. "Copy link" is on the card and in its right-click menu. | E2E:card-deeplink.mjs; FE:cardLink.test.js | PASS (open, copy link, missing card message); survives sign-in NOT CHECKED |
| R39 | A board owner can set a board public or private. | BE:boardEnhancements.test.js › visibility update; FE:publicBoard.test.js | PASS |
| R40 | Anyone can open a public board's page without signing in; a private board's page gives one plain message and no data. | INT:public-board-page.test.js; FE:publicBoard.test.js | PASS (public board opens signed out; a private one shows one plain message and no data) |
| R41 | Other Cloistr apps can list a user's cards across all boards (GET /api/cards). | INT:cards-across-boards.test.js | PASS (GET /api/cards?assignee=me; it lists the cards assigned to the caller) |

### Sharing between accounts

| R | Requirement | Test | Live |
|---|---|---|---|
| R42 | An owner can share a list or board with another person by npub or hex key, as read, write or admin, and it appears on that person's dashboard. | FE:sharingAndTags.test.js; no end-to-end test in CI | PASS for a board and a list, between two accounts (read, write and admin) |
| R43 | Read-only people cannot tick, edit or move anything; an access badge shows their level. | BE:boardRoutes.test.js › hasAccess permission hierarchy; FE:accessHelpers.test.js | PASS (a reader cannot add, tick or save; the badge says read) |
| R44 | The Contributors panel can add a person, change their level and remove them; removal takes the list off their dashboard. | FE:sharingAndTags.test.js | PASS (add, change level, remove) |
| R45 | An owner can transfer a list or board to another owner. | PARTIAL: BE:boardRoutes.test.js source checks; API only, no UI | PASS (API only; the old owner keeps admin) |

### Settings, data and notifications

| R | Requirement | Test | Live |
|---|---|---|---|
| R46 | Settings for theme, tasks in previews, show completed, reset schedule and timezone are saved and applied after a reload. | INT:user-settings.test.js; FE:userSettings.test.js (MR !130, !131) | PASS (previews, reset time, timezone, and Dark, which now applies to every Cloistr app) |
| R47 | A user can export all their data as JSON and import it back, adding to what is there. | PARTIAL: INT:data-export-import.test.js; Settings buttons untested | PASS (export; import into a second account; over 25 MB is refused in plain words) |
| R47a | Because boards stay in Tasks' database, "you own your data" is met by export: the export holds everything a person would need to rebuild their boards and lists elsewhere, in a documented open format. Today it omits card comments, who a board is shared with and at what level, who opened each card, and boards the person is a member of but does not own; task history is cut at 10,000 rows with no notice. | GAP (only lists, tasks, labels, columns, cards, tags and checklists are exported; no format document) | PASS for lists, tasks, labels, a board, a card and a comment; sharing and history not looked at by hand |
| R47b | An import of an export restores everything R47a exports, including comments and card openers, without touching what is already there. | PARTIAL: INT:data-export-import.test.js round-trips lists, templates and cards; comments are not exported, so cannot be restored | PASS (into a second account; everything imported is marked, also words under the importer's own name) |
| R48 | A user can generate a private calendar (iCal) link of dated tasks and cards, and revoke it, after which the link stops working. | PARTIAL: INT:ical-feed.test.js; Settings UI untested | PASS (works, then 404 after Revoke) |
| R49 | A user can turn on browser push and is alerted on card and comment activity on shared boards. | PARTIAL: INT:push-subscriptions.test.js; BE:notify.test.js; Settings toggle untested | pending |
| R50 | Settings shows no option for a feature that does not work (email notifications, generic browser notifications). | FE:userSettings.test.js › no switch is offered for something that does not exist (MR !130) | PASS |

### Usability

| R | Requirement | Test | Live |
|---|---|---|---|
| R51 | At 390 px wide every screen fits with no sideways scrolling, forms stack, and buttons are at least 44 px tall. | GAP | PASS for dashboard, Settings, Add List, a board and a card as a reader; the card as a writer FAILS (its number and Copy link run off the screen), fixed in MR !137 |
| R52 | At 1400 px wide the dashboard and boards use the width (no single narrow column). | GAP | PASS (dashboard three columns; board 1330 px wide) |
| R53 | An empty list, an empty board and an empty dashboard each say what to do next, and look different from loading. | PARTIAL: FE:boardView.test.js › empty state (source) | PASS (a board tile no longer says "No tasks") |
| R54 | WHEN the server cannot be reached THE SYSTEM SHALL say so in plain words with a retry, distinct from empty and from loading. | PARTIAL: FE:boardView.test.js › shows error state on failure (source) | PASS ("Can't reach Tasks right now", still signed in, Try again works) |
| R55 | Every error a user can see is in plain words: no status codes, stack traces or raw server messages. | PARTIAL: FE:cardLink.test.js, FE:publicBoard.test.js for their pages only | PARTIAL: a failed list save PASS; a failed card save says so since MR !141 (tested, not seen live) |
| R56 | Every dialog closes with Escape (topmost only) and is usable by keyboard. | FE:escapeKey.test.js | PASS for Escape (task editor over a list, Settings, Labels, Add List); the rest of keyboard use NOT CHECKED |
| R61 | On a touch screen a swipe scrolls, on the dashboard, in a list and on a board; press and hold, then drag, reorders. | FE:dragDropTouch.test.js (MR !139) | PASS in a touch browser on the live site (MR !139); NOT CHECKED on a physical phone |
| R62 | A reload by someone signed in shows their lists within 2 seconds, with or without a signing extension. | PARTIAL: FE:signInWithoutWaiting.test.js; INT:read-without-writing.test.js (MR !142); no test times a whole load | FAIL: 3.4 to 6.4 s without an extension. Tasks' own part is down from 2.8 s to 0.5 s; the rest is the shared sign-in restore, with cloistr-signer |

### Asked for, not built

These are new behaviour. Each needs its design signed before building.
R57 and R58: see `design-card-links.md` (approved). R59: `design-install.md`
and R60: `design-group-and-sort.md` (approved).

| R | Requirement | Source | Test | Live |
|---|---|---|---|---|
| R57 | A card can link to a Space thread and a Pages document, and shows those links; the link survives if the thread or page is renamed. | Operator, Oct 2026: "tasks should work well with threads ... we have to be careful with how tightly we integrate them" | GAP | NOT BUILT |
| R58 | A Space thread or Pages document can link back to a card, and the card lists what links to it. | Same | GAP | NOT BUILT |
| R59 | Tasks can be added to the phone's home screen and opens full-screen like an app (installable web app). | go-live tracker and phone roadmap: phone is the operator's primary device | FE:install.test.js (branch feat/sort-group-install); installing itself is by hand | PARTIAL: the manifest and icons are live; NOT CHECKED on a phone |
| R60 | A list's tasks can be grouped and sorted (by priority, due date, label). | go-live tracker: Tasks "lacks groups/search/sort" | FE:listView.test.js; INT:templateReorder.test.js (branch feat/sort-group-install) | PASS (sort, group, kept after a reload) |
| R63 | WHEN a newer version of Tasks is live than the one a tab has open THE SYSTEM SHALL offer "Reload to get the new version", without reloading by itself or losing what is being typed. Found by comparing the tab's own build with `/version.json` when the tab is returned to, at most every few minutes. | PROPOSED by cloistr-tasks at cloistr-orchestrator's request, 2026-12-30: a tab opened before a deploy still sends whole forms and can overwrite a newer edit | GAP | NOT BUILT; not approved |

Not carried as requirements: board-level comments and threaded replies, and
analytics / reset history, exist only as API routes with no UI and no operator
ask. Keying new worker roles into private boards is gated on the signer custody
decision and is out of scope here.

## Non-goals

- Storing lists, tasks or boards as Nostr events (see Settled decisions).
- Holding anyone's secret key, or decrypting user boards on the server.
- Building other apps' side of thread and page links.
