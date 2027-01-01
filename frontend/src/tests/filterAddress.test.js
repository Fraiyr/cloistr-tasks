// @vitest-environment jsdom
import { filtersInAddress, moveOldFilters, showFiltersInAddress } from '../lib/filterAddress';
import { showCardInAddressBar } from '../lib/cardLink';

const at = () => window.location.pathname + window.location.search + window.location.hash;

test('the filter stands behind the #, never in the query, and comes back', () => {
  window.history.replaceState(null, '', '/list/5');
  showFiltersInAddress({ q: 'two words & more', assignee: 'ab', opener: '', tags: '1,2' });
  expect(window.location.search).toBe('');
  expect(Object.fromEntries(filtersInAddress())).toEqual({ q: 'two words & more', assignee: 'ab', tags: '1,2' });
  showCardInAddressBar(7);
  expect(at()).toMatch(/^\/card\/7#q=two/);
  showFiltersInAddress({});
  expect(at()).toBe('/card/7');
});

test('an old link is moved, and what is not a filter stays', () => {
  window.history.replaceState(null, '', '/list/5?q=bug&x=1&tags=3');
  moveOldFilters();
  expect(at()).toBe('/list/5?x=1#q=bug&tags=3');
  moveOldFilters();
  expect(at()).toBe('/list/5?x=1#q=bug&tags=3');
});
