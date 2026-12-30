Status: DESIGN DRAFT
Owner: cloistr-tasks
Covers: R60
Approved by: cloistr-orchestrator, 2026-12-29, as a design call (spec Tier none).
Signed-design:

# Grouping and sorting tasks within a list: design

## In short

An open list gets two choices next to its filters: **Sort** and **Group**. They
change how the list is shown to you, never the list itself. Nobody else who
shares the list sees a difference.

## What exists today (2026-12-29)

An open list already has search and filters (priority, overdue, label). The
order is fixed: high priority first, then the order people dragged tasks into.
A task dragged above one of higher priority jumps back on the next load.

## What a person sees

**Sort**

| Choice | Order |
|---|---|
| Priority (default, as today) | high, medium, low; then my order |
| My order | exactly as dragged, whatever the priority |
| Due date | earliest first, no date last; then my order |
| Name | A to Z |

**Group**

| Choice | Headings, in order |
|---|---|
| None (default, as today) | |
| Priority | High, Medium, Low |
| Due date | Overdue, Today, Later, No date |
| Label | each label A to Z, then No label |

- A heading shows how many tasks it holds. Empty groups are not shown.
- A task with two labels appears under both. It is one task: ticking it in one
  place ticks it in the other, and progress counts it once.
- Sort applies inside each group. Filters apply first.
- On a phone, search takes the first row and the choices wrap under it.

**Dragging** works in "My order" and "Priority", ungrouped. In "Priority" a task
stays among those of the same priority. Otherwise dragging is off, because the
place a task is dropped would not be where it stays.
While it is off, a line under the choices says why and what to change.

## Storage

Remembered per list in this browser (`localStorage`, key `list-view:<list id>`),
and cleared at sign-out. Not on the server: it is a viewing choice, and a phone
and a desktop may want different ones. An unknown stored value means default.

## API

One addition: `GET /api/lists/:id/tasks` also returns each task's `sort_order`,
which "My order" needs. Sorting and grouping happen in the page, which already
holds the whole list. No migration.

## Not included

Sorting on the dashboard cards or boards; saved views; custom groups.

## Tests

Each sort, with ties and missing dates; each grouping, with empty groups left
out; a two-label task ticks in both places and counts once; the choice survives
a reload and does not follow to another list; dragging is off where stated; the
bar fits at 390 px.
