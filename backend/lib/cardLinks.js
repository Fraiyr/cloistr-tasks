/** Limits for a link on a card. An address must be one that is safe to click. */
export const LINK_URL_MAX = 2048;
export const LINK_TITLE_MAX = 200;

/** The address in its standard form, or null if it is not a plain https one. */
export function cleanLinkUrl(value) {
  if (typeof value !== 'string' || value.length > LINK_URL_MAX) return null;
  let url;
  try { url = new URL(value.trim()); } catch { return null; }
  if (url.protocol !== 'https:' || url.username || url.password) return null;
  return url.href.length <= LINK_URL_MAX ? url.href : null;
}

export function cleanLinkTitle(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}
