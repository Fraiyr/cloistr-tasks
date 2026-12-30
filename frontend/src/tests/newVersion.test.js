// @vitest-environment jsdom
/** An open tab offers to reload when a newer Tasks is live, and never does it by itself (R63). */
import React from 'react';
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react';
import { vi } from 'vitest';
import NewVersionBar from '../components/NewVersionBar';

const MINUTE = 60_000;
let live, reload;
const open = (own = 'old') => render(<><textarea aria-label="typing" /><NewVersionBar own={own} reload={reload} /></>);
const comeBack = (visible = true) => act(async () => {
  Object.defineProperty(document, 'visibilityState', { value: visible ? 'visible' : 'hidden', configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
  if (visible) window.dispatchEvent(new Event('focus'));
});
const later = (minutes) => act(async () => { vi.advanceTimersByTime(minutes * MINUTE); });
const bar = () => screen.queryByRole('status');

beforeEach(() => {
  vi.useFakeTimers();
  live = () => ({ ok: true, json: async () => ({ commit: 'new' }) });
  reload = vi.fn();
  global.fetch = vi.fn(async () => live());
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

test('offers the new version when the tab is returned to, and keeps what is being typed', async () => {
  open();
  fireEvent.change(screen.getByLabelText('typing'), { target: { value: 'half a sentence' } });
  await later(6);
  await comeBack();
  expect(bar().textContent).toMatch(/new version of Tasks is ready/);
  expect(reload).not.toHaveBeenCalled();
  expect(screen.getByLabelText('typing').value).toBe('half a sentence');
  expect(fetch).toHaveBeenCalledWith('/version.json', { cache: 'no-store' });
  fireEvent.click(screen.getByRole('button', { name: 'Reload to get the new version' }));
  expect(reload).toHaveBeenCalledTimes(1);
});

test('asks at most every five minutes, and not while the tab is hidden', async () => {
  open();
  await comeBack();
  expect(fetch).not.toHaveBeenCalled();
  await later(6);
  await comeBack(false);
  expect(fetch).not.toHaveBeenCalled();
  await comeBack();
  await comeBack();
  expect(fetch).toHaveBeenCalledTimes(1);
});

test('Later hides it until another version is live', async () => {
  open();
  await later(6);
  await comeBack();
  fireEvent.click(screen.getByRole('button', { name: 'Later' }));
  await later(6);
  await comeBack();
  expect(bar()).toBeNull();
  live = () => ({ ok: true, json: async () => ({ commit: 'newer' }) });
  await later(6);
  await comeBack();
  expect(bar()).not.toBeNull();
});

test.each([
  ['the same version is live', 'old', () => ({ ok: true, json: async () => ({ commit: 'old' }) })],
  ['the server does not answer', 'old', () => { throw new TypeError('Failed to fetch'); }],
  ['the answer is a page, not JSON', 'old', () => ({ ok: true, json: async () => { throw new SyntaxError('<'); } })],
  ['the answer is an error', 'old', () => ({ ok: false, status: 503, json: async () => ({}) })],
  ['the tab does not know its own version', '', () => ({ ok: true, json: async () => ({ commit: 'new' }) })],
])('says nothing when %s', async (_name, own, answer) => {
  live = answer;
  open(own);
  await later(6);
  await comeBack();
  expect(bar()).toBeNull();
});
