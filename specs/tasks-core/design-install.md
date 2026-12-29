Status: DESIGN DRAFT
Owner: cloistr-tasks
Covers: R59
Approved by: cloistr-orchestrator, 2026-12-29, as a design call (spec Tier none).
Signed-design:

# Tasks on the phone's home screen: design

## In short

Most of this exists: the site already describes itself as an app that opens
full screen. What is left is a proper icon, telling people it is possible, and
checking it on real phones.

## What exists today (2026-12-29)

- `manifest.json` is live: name, icons, full-screen display.
- The icons have transparent corners. Android puts such an icon on a white
  plate, and iPhone fills it with black.
- The bar colour in the manifest is purple; the page's is teal.
- Nothing in Tasks mentions installing.
- `sw.js` (the background script for notifications) stores nothing for offline.

## Changes

1. **Icons:** a full-bleed icon for Android (`purpose: maskable`, logo inside
   the safe middle 80%) and an iPhone icon with a solid background.
2. **Manifest:** a fixed `id` and `scope` of `/`, so a later change of address
   does not create a second app; the teal bar colour; PNG icons first.
3. **Settings → "Install Tasks":**
   - Where the browser offers installing (Android, desktop Chrome and Edge): an
     **Install** button that opens the browser's own prompt.
   - On iPhone and iPad, where no page can open that prompt: "In Safari, tap
     Share, then Add to Home Screen."
   - Already installed, or not supported: the section is not shown.

   No pop-up and no banner. It is there for those who look.

## Not included: working offline

Without a connection the app opens to the browser's offline page, as the site
does today. Showing saved tasks offline would mean keeping them on the phone
and settling conflicts later. That is a separate decision.

## Known limits

- An iPhone keeps an installed app's sign-in apart from Safari's, so people
  sign in once more inside the app.
- Signing in with a browser extension does not work in an installed app on a
  phone. A Cloistr account or a remote signer does.

## Tests

The manifest names icons that exist at their stated sizes, one of them maskable
and opaque; the button appears only when the browser offers it; the iPhone text
appears only on iPhone and iPad; neither appears inside the installed app.
**By hand:** install, sign in, close and reopen on one Android phone and one
iPhone. This cannot be automated here, so R59 stays NOT CHECKED until someone
does it.
