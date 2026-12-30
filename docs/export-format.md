# Cloistr Tasks export format (version 1)

"Export All Data" in Settings downloads one UTF-8 JSON file. It holds everything
you can see in Tasks: your own lists and boards, and those shared with you. Any
program that reads JSON can use it, and "Import Data" reads it back.

- People are Nostr public keys in 64-character hex.
- `id` values only link records inside the file. Import gives new ones.
- Days are `YYYY-MM-DD`. Moments are ISO 8601, in UTC.
- Unknown keys are ignored on import, and any key below may be missing.

| Key | One entry per | Fields that need explaining |
|---|---|---|
| `lists` | list or board | `list_type`: `recurring`, `completion` or `board`. `access`: your level (`owner`, `admin`, `write`, `read`). `reset_time`: empty means "same as Settings" |
| `shares` | person a list is shared with | Only for lists you own or administer |
| `templates` | task or sub-task | `parent_template_id` is set on a sub-task |
| `labels`, `template_labels` | label; label on a task | |
| `task_history` | task per day | `completed_at` is empty if it was not ticked that day |
| `board_columns` | column | `is_done`: cards here count as finished |
| `board_cards` | card | `author_pubkey`: who opened it. `author_unverified`: true if that name came from an imported file. `priority`: 1 (highest) to 10 |
| `board_card_links` | link on a card | `url` is an `https` address. `title` may be empty |
| `board_comments` | comment | `card_id` is empty for a comment on the board itself |
| `board_tags`, `board_card_tags` | tag; tag on a card | |
| `board_checklists` | checklist item | |

## What import does differently

- Everything is added as new lists and boards that you own. Nothing you already
  have is changed: a label with the same name as one of yours is not added, and
  imported tasks use yours.
- Imported boards are private and shared with nobody.
- A file can claim anything, so who wrote what is never taken as fact. Comments
  are stored as yours, and every one is labelled "imported", with the key of the
  person the file names, even when that is you. Cards are marked the same way.
- A file you have already imported is not added again while any list from it is
  still there, unless you confirm that you want a second copy.
- One import runs at a time. Others are asked to try again in a minute.
- A file can hold up to 100,000 entries (lists, tasks, cards, comments and days of
  history together). One with more is refused and nothing is added.
- The largest file accepted is 25 MB. Names and titles can be up to 8,192
  characters (labels 2,000), and descriptions, comments and checklist items up
  to 102,400. A file that goes over is refused and nothing is added.
