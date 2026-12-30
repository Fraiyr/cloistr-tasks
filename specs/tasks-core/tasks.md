Status: REQUIREMENTS SIGNED
Owner: cloistr-tasks
Tier: none
Signed-requirements: cloistr-orchestrator 2026-12-30 1cf11bebcc6a93192550d93bd260e5a688c5d25f0dea37c73b18306795580126
Signed-design:

# Tasks core: work

State on 2026-12-30. An item is ticked when it is on master.

## Built, waiting to merge (in this order)

- [ ] Import follow-up: batches, limits, no second copy, indexes on links between tables (R47, R47b). MR !145
- [ ] Card links, the Tasks part, and a card that fits a phone for a writer (R57, R51). MR !137
- [ ] New version prompt (R63). MR !146
- [ ] Signing out in another Cloistr app also signs out of Tasks (R3). Branch `fix/sign-out-elsewhere-closes-tasks`; waits for @cloistr/ui 0.58.2

## To do

- [ ] End-to-end tests in CI, in a real browser, for sharing a board and a list between two accounts (R42, R44)
- [ ] Check live, with the @cloistr/ui upgrade: switching keys (R5), token renewal (R6), how long to stay signed in (R7), browser notifications (R49)
- [ ] Install on a real Android phone and an iPhone (R59). By hand; cloistr-orchestrator arranges it with the operator
- [ ] Reload within 2 seconds (R62). Tasks' own part is done; the shared sign-in restore is with cloistr-signer
- [ ] An address for one Space thread (R57) and "Attach to a card" in Space and Pages (R58). Those apps' owners

## Done

- [x] Settings, start of day, lists that reset by themselves (R15, R46). MR !129 to !131
- [x] Sharing and new card tags work again (R32, R42, R44). MR !138
- [x] Swiping on a phone scrolls (R61). MR !139
- [x] Opening Tasks leaves the shared sign-in alone (R3). MR !140
- [x] Clearing fields, assigning by npub, admins' board settings, the shared theme (R11, R26, R28, R30, R46). MR !141
- [x] Faster page load, the Tasks part (R62). MR !142
- [x] Server not answering, full export and import, simpler forms, list addresses, Undo, sort, group, install (R36, R47a, R53, R54, R59, R60). MR !144
