// @vitest-environment jsdom
// @vitest-environment-options {"url": "https://tasks.cloistr.xyz/"}
/**
 * Notifications belong to the person who turned them on, in this browser: they
 * stop when that person signs out. Clicking one opens its board and leaves every
 * other tab as it is.
 */

import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { vi } from 'vitest';

const nostr = vi.hoisted(() => ({ authState: {}, signer: null }));
vi.mock('@cloistr/auth', async (original) => ({ ...await original(), useNostrAuth: () => nostr }));
vi.mock('../lib/nostr', async (original) => ({ ...await original(), waitForNostrExtension: async () => false }));

import { AuthProvider, useAuth } from '../components/AuthContext';
import { parseListPath } from '../lib/cardLink';

const ME = 'a'.repeat(64);
const Probe = () => { const { isAuthenticated, logout } = useAuth(); return isAuthenticated() ? <button onClick={logout}>Sign out</button> : <p>signed out</p>; };
let subscription;

beforeEach(() => {
  localStorage.setItem('access_token', 'tok');
  localStorage.setItem('token_expiry', new Date(Date.now() + 86_400_000).toISOString());
  localStorage.setItem('user_pubkey', ME);
  localStorage.setItem('token_saved_at', String(Date.now() - 60_000));
  subscription = { unsubscribe: vi.fn(async () => true) };
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { getRegistration: async () => ({ pushManager: { getSubscription: async () => subscription } }) } });
  window.PushManager = function PushManager() {}; window.Notification = { permission: 'granted' };
  global.fetch = vi.fn(async () => new Response(JSON.stringify({ user: { id: ME, pubkey: ME } })));
});
afterEach(() => {
  cleanup(); localStorage.clear(); delete navigator.serviceWorker; delete window.PushManager; delete window.Notification;
  document.cookie = 'cloistr_signed_out_at=; domain=.cloistr.xyz; path=/; max-age=0';
});
const show = () => render(<AuthProvider><Probe /></AuthProvider>);

test('signing out stops them in this browser', async () => {
  show();
  fireEvent.click(await screen.findByText('Sign out'));
  await waitFor(() => expect(subscription.unsubscribe).toHaveBeenCalledTimes(1));
});

test('so does a sign-out made in another Cloistr app', async () => {
  show();
  await screen.findByText('Sign out');
  document.cookie = `cloistr_signed_out_at=${Date.now()}; domain=.cloistr.xyz; path=/; secure`;
  fireEvent.focus(window);
  await screen.findByText('signed out');
  await waitFor(() => expect(subscription.unsubscribe).toHaveBeenCalledTimes(1));
});

test('left on by a sign-out from before this: stopped when Tasks is opened', async () => {
  localStorage.clear();
  show();
  await screen.findByText('signed out');
  await waitFor(() => expect(subscription.unsubscribe).toHaveBeenCalledTimes(1));
});

test('a sign-in that has only run out keeps them', async () => {
  localStorage.setItem('token_expiry', new Date(Date.now() - 1000).toISOString());
  show();
  await screen.findByText('signed out');
  await new Promise(r => setTimeout(r, 50));
  expect(subscription.unsubscribe).not.toHaveBeenCalled();
});

test('a browser without them signs out just the same', async () => {
  delete navigator.serviceWorker;
  show();
  fireEvent.click(await screen.findByText('Sign out'));
  expect(await screen.findByText('signed out')).toBeTruthy();
});

describe('clicking one', () => {
  const click = async (tabs) => {
    const on = {}, openWindow = vi.fn(async () => {});
    const self = { addEventListener: (type, run) => { on[type] = run; }, location: { origin: 'https://tasks.cloistr.xyz' },
      clients: { matchAll: async () => tabs, openWindow, claim: () => {} }, skipWaiting: () => {}, registration: {} };
    new Function('self', fs.readFileSync(path.resolve(__dirname, '../../public/sw.js'), 'utf8'))(self);
    let done;
    on.notificationclick({ notification: { close: () => {}, data: { url: '/list/7' } }, waitUntil: (p) => { done = p; } });
    await done;
    return openWindow;
  };
  const tab = (url) => ({ url, focus: vi.fn(async () => {}), navigate: vi.fn(async () => {}) });

  test('opens the board in a new tab, not over one that is in use', async () => {
    const busy = tab('https://tasks.cloistr.xyz/list/3');
    const openWindow = await click([busy]);
    expect(busy.navigate).not.toHaveBeenCalled();
    expect(openWindow).toHaveBeenCalledWith('/list/7');
  });

  test('goes to the tab that already shows it', async () => {
    const other = tab('https://tasks.cloistr.xyz/'), shown = tab('https://tasks.cloistr.xyz/list/7');
    const openWindow = await click([other, shown]);
    expect(shown.focus).toHaveBeenCalled();
    expect(other.focus).not.toHaveBeenCalled();
    expect(openWindow).not.toHaveBeenCalled();
  });
});

test('the address the server sends is one Tasks opens', () => {
  const source = fs.readFileSync(path.resolve(__dirname, '../../../backend/lib/notify.js'), 'utf8');
  const address = /url: `([^`]+)`/.exec(source)[1].replace('${listId}', '7');
  expect(parseListPath(address)).toBe(7);
});
