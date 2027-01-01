/**
 * Per-card deep links: /card/<id>.
 *
 * <id> is board_cards.id, the same number shown as "#231" on a card. It is a
 * database serial, so it never changes for the life of the card, including
 * when the card moves between columns.
 *
 * The path is the canonical form. nginx's try_files falls back to index.html
 * for it, and the app reads it at startup (AuthenticatedApp) to open the
 * board that holds the card with the card's detail already open.
 */

const CARD_PATH = /^\/card\/(\d{1,10})\/?$/;

/** The card id in a pathname like "/card/231", or null if it is not one. */
export function parseCardPath(pathname) {
  const m = CARD_PATH.exec(pathname || '');
  if (!m) return null;
  const id = Number(m[1]);
  return id > 0 && id <= 2147483647 ? id : null;
}

/** The pathname for a card. */
export function cardPath(cardId) {
  return '/card/' + cardId;
}

/** The full shareable URL for a card on this deployment. */
export function cardUrl(cardId, origin = window.location.origin) {
  return origin + cardPath(cardId);
}

/** The list or board id in a pathname like "/list/12", or null if it is not one. */
export function parseListPath(pathname) {
  const m = /^\/list\/(\d{1,10})\/?$/.exec(pathname || '');
  if (!m) return null;
  const id = Number(m[1]);
  return id > 0 && id <= 2147483647 ? id : null;
}

// The open list or board: where the address returns to when a card closes.
let openListId = null;
const homePath = () => (openListId ? '/list/' + openListId : '/');

/** Opening a list adds a history entry, so Back closes it again. */
export function openListInAddressBar(listId) {
  openListId = listId;
  if (window.location.pathname !== homePath()) window.history.pushState({ openedHere: true }, '', homePath());
}

/** Closing one goes back to the dashboard entry it was opened from, if any. */
export function closeListInAddressBar() {
  openListId = null;
  if (window.history.state?.openedHere) window.history.back();
  else if (window.location.pathname !== '/') window.history.replaceState(null, '', '/');
}

/** Follow the address after Back or Forward, or on load, without changing it. */
export function setOpenList(listId) {
  openListId = listId;
}

/**
 * Point the address bar at a card while its detail is open, or back at its
 * board (or the app root) when it closes, without adding history entries. The board's filter
 * (q, assignee, ..., behind the '#') is kept either way.
 */
export function showCardInAddressBar(cardId) {
  const path = cardId ? cardPath(cardId) : homePath();
  if (window.location.pathname === path) return;
  window.history.replaceState(window.history.state, '', path + window.location.search + window.location.hash);
}

/** Copy text to the clipboard. Resolves true on success, false otherwise. */
export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
