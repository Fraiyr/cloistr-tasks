/**
 * A board's filter stands in the page's address, so a filtered view can be
 * shared. It stands behind the '#', which a browser never sends: search words
 * in the query would end up in the log of every server on the way.
 */

const NAMES = ['q', 'assignee', 'opener', 'tags'];

/** The filter in the address, as URLSearchParams. */
export const filtersInAddress = () => new URLSearchParams(window.location.hash.slice(1));

/** Put the filter into the address without a history entry; empty values are left out. */
export function showFiltersInAddress(filters) {
  const p = filtersInAddress();
  for (const name of NAMES) if (filters[name]) p.set(name, filters[name]); else p.delete(name);
  const hash = p.toString();
  window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search + (hash ? '#' + hash : ''));
}

/** Links from before 2027 have the filter in the query. Move it before the first request. */
export function moveOldFilters() {
  const query = new URLSearchParams(window.location.search), found = {};
  for (const name of NAMES) if (query.has(name)) { found[name] = query.get(name); query.delete(name); }
  if (!Object.keys(found).length) return;
  const rest = query.toString();
  window.history.replaceState(window.history.state, '', window.location.pathname + (rest ? '?' + rest : '') + window.location.hash);
  showFiltersInAddress({ ...Object.fromEntries(filtersInAddress()), ...found });
}
