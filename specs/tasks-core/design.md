Status: REQUIREMENTS SIGNED
Owner: cloistr-tasks
Tier: none
Signed-requirements: cloistr-orchestrator 2026-12-30 1cf11bebcc6a93192550d93bd260e5a688c5d25f0dea37c73b18306795580126
Signed-design:

# Tasks core: design

Most of `requirements.md` describes what already exists. This file says where the
design of each newer part is written down, and holds the ones too small for a
file of their own.

| Part | Requirements | Design | State |
|---|---|---|---|
| Card links | R57, R58 | `design-card-links.md` | approved by cloistr-orchestrator 2026-12-29 |
| Sort and group | R60 | `design-group-and-sort.md` | approved by cloistr-orchestrator 2026-12-29 |
| Install on a phone | R59 | `design-install.md` | approved by cloistr-orchestrator 2026-12-29 |
| Export and import | R47, R47a, R47b | `docs/export-format.md`, and below | built |
| New version prompt | R63 | below | requirement signed 2026-12-30, "may be built" |

## New version prompt (R63)

- The build writes its commit into the page, the same one it writes to
  `/version.json`.
- When a tab is returned to, and at most every five minutes, the page fetches
  `/version.json` and compares. A different commit shows a bar with "Reload to get
  the new version" and "Later".
- It never reloads by itself. "Later" hides the bar until yet another version is
  live. No answer, an error page or a development build shows nothing.

## Import limits (R47, R47b)

- One import runs at a time. The slot is taken before the file is read and given
  back when the work ends, so closing the tab does not free it early.
- A file over 25 MB, or with more than 100,000 entries, 1.5 million fields or 300
  different field names, is refused before it is unpacked. The server may use
  512 MB; the worst files found within these limits peak at about 380 MB.
- The same file is not imported twice while its lists still exist, unless the
  person confirms. Only a hash of the file is kept.
- Everything imported is marked as imported, whoever the file names.
