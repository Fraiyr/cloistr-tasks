Status: REQUIREMENTS SIGNED
Owner: cloistr-tasks
Tier: none
Signed-requirements: cloistr-orchestrator 2026-12-30 1cf11bebcc6a93192550d93bd260e5a688c5d25f0dea37c73b18306795580126
Signed-design:

# Tasks core: work

State on 2026-12-30. An item is ticked when it is on master.

## Built, waiting to merge (in this order)

- [ ] Signing out in another Cloistr app also signs out of Tasks (R3). MR !150; first tried on staging
- [ ] End-to-end tests in CI, in a real browser, for sharing a board and a list between two accounts (R42, R44). MR !147

## To do

- [ ] Check live, with the @cloistr/ui upgrade: switching keys (R5), token renewal (R6), how long to stay signed in (R7), browser notifications (R49)
- [ ] Install on a real Android phone and an iPhone (R59). By hand; cloistr-orchestrator arranges it with the operator
- [ ] Reload within 2 seconds (R62). Tasks' own part is done; the shared sign-in restore is with cloistr-signer
- [ ] An address for one Space thread (R57) and "Attach to a card" in Space and Pages (R58). Those apps' owners

## Done

- [x] Settings, start of day, lists that reset by themselves (R15, R46). (merge 4739d36d, !129, and 61fe2b62, !131, which includes the closed !130; tests daily-reset, day-start, user-settings)
- [x] Sharing and new card tags work again (R32, R42, R44). (merge 28fa5347, !138; tests contributorAddNested, sharingAndTags)
- [x] Swiping on a phone scrolls (R61). (merge 85398144, !139; tests dragDropTouch)
- [x] Opening Tasks leaves the shared sign-in alone (R3). (merge e86f1fe0, !140; tests sharedSession)
- [x] Clearing fields, assigning by npub, admins' board settings, the shared theme (R11, R26, R28, R30, R46). (merge ce51a5cc, !141; tests clear-and-assign, boardCardModal, boardSettings, userSettings)
- [x] Faster page load, the Tasks part (R62). (merge 8df0e93a, !142; tests read-without-writing, signInWithoutWaiting)
- [x] Server not answering, full export and import, simpler forms, list addresses, Undo, sort, group, install (R36, R47a, R53, R54, R59, R60). (merge ddb1d777, !144; tests serverUnreachable, data-ownership, firstUse, cardLink, listView, install)
- [x] Import follow-up: batches, limits, no second copy, indexes on links between tables (R47, R47b). (merge e35321aa, !145; tests import-again, import-limits, delete-speed)
- [x] Card links, the Tasks part, and a card that fits a phone for a writer (R57, R51). (merge c215121e, !137; tests card-links, cardLinks)
- [x] New version prompt (R63). (merge d91f171c, !146; tests newVersion)
- [x] A busy server signs nobody out, and a tab only acts as the person it shows (R3, R5, R6). (merge de178cc8, !148 and !149; tests busyServer, onePersonPerTab; seen on production with two throwaway keys)
