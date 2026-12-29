Status: DESIGN DRAFT
Owner: cloistr-tasks
Covers: R57, R58
Approved by: cloistr-orchestrator, 2026-12-29. No operator signature is needed:
  the spec is Tier none and the feature is the operator's own request.
Signed-design:

# Links between cards, Space threads and Pages: design

## In short

A card gets a list of links. A link is a web address and a title, nothing more.
Tasks never reads the thread or page behind it. This is the loosest tie that
does the job, as the operator asked ("we have to be careful with how tightly we
integrate them").

## What exists today (2026-12-29)

- **Cards** have a permanent address, `/card/<id>`, that can be pasted anywhere.
- **Pages** documents have a permanent address: `/<naddr>`, which survives a new
  title. The readable form `/<author>/<slug>` is resolved to it.
- **Space threads have no address.** `/threads` opens the list; nothing opens one
  thread. A card cannot link to a thread until Space adds this.

## What a person sees

- An open card has a **Links** section: title, which app it opens in, and a
  remove button for people who can edit the card. Links open in a new tab.
- "Add link" takes an address and an optional title, and says that everyone on
  the board will see both. With no title, the link
  reads "Pages document", "Space thread", or the site's name.
- The card face shows a link count.
- Someone without access to the linked document sees the other app's own "no
  access" page. Tasks does not check, and says nothing about it.

## Storage

One new table (additive migration):

`card_links(id, card_id, url, title, added_by, created_at)`, unique on
`(card_id, url)`, deleted with its card.

- `url`: `https` only, at most 2,048 characters.
- `title`: at most 200 characters, optional.
- Included in export and import (R47a, R47b).

## API

| Route | Needs | Does |
|---|---|---|
| `GET /api/cards/:id/links` | read | lists links, oldest first |
| `POST /api/cards/:id/links` `{url, title}` | write | adds one; the same address again returns the existing link |
| `DELETE /api/cards/:id/links/:linkId` | write | removes one |

All accept the Tasks token or a signed Nostr request (NIP-98), as
`GET /api/cards` already does. A signed request that sends a body must also
carry the `payload` tag, the SHA-256 of that body, so the signature covers what
is being added.

## Links back (R58)

The same table serves both directions. When someone attaches a card to a thread
or page, that app keeps its own link to `/card/<id>` and also calls `POST` with
the address of the thread or page, signed by the person. If that call fails, the
other app's link still works; only the entry on the card is missing.

Tasks does not search other apps for mentions of a card. That would need access
to private threads and pages.

## Privacy

- **Public boards:** signed-out readers get no links, neither on the page nor
  from the routes above, which refuse them (401); a signed-in person who is not
  on the board gets 404. A title can give away
  what a private document is about.
- **No previews:** the server never opens a link, so no other site learns that a
  card points to it, and an address cannot be used to reach internal services.

## Renames

The address is permanent, so the link keeps working. The title on the card is
the text it was given and does not follow a rename; anyone who can edit the card
can remove the link and add it again. Following renames would mean reading
the other app's data, which this design avoids.

## Work and order

1. **Tasks:** table, routes, Links section, export. Useful at once for Pages and
   any other address.
2. **Space:** an address for one thread. Needed before R57 is met for threads.
3. **Space and Pages:** "Attach to a card". Needed for R58.

Steps 2 and 3 belong to those apps' owners.

## Tests

Adding needs write access; a reader sees links but cannot change them; the same
address twice gives one link; `http:` and `javascript:` addresses are refused;
the public board page contains no links; links survive export and import; a
signed request from another app adds a link.

## Decided

A link's title does not follow renames.
