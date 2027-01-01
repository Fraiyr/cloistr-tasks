// @vitest-environment jsdom
/**
 * Signing out turns notifications off in this browser. The same person is told
 * so once, at the next sign-in, and can turn them on again; nobody else is.
 */

import React from 'react';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { vi } from 'vitest';
import NotificationsOffBar from '../components/NotificationsOffBar';
import { claimPush, stopPushHere, subscribeToPush } from '../lib/push';

const ANNA = 'a'.repeat(64), BEN = 'b'.repeat(64);
const TEXT = /Notifications were turned off when you were signed out/;
let active, calls;
const apiCall = async (url) => { calls.push(url); return { ok: true, json: async () => ({ publicKey: 'AAAA' }) }; };
const open = (pubkey, sid = 'one') => {
  localStorage.setItem('access_token', token(pubkey, sid));
  return render(<NotificationsOffBar pubkey={pubkey} apiCall={apiCall} />);
};
const token = (pubkey, sid) => 'h.' + btoa(JSON.stringify({ pubkey, sid })) + '.s';
const settle = () => new Promise(r => setTimeout(r, 30));

beforeEach(() => {
  localStorage.clear();
  calls = [];
  const subscription = () => ({ unsubscribe: async () => { active = null; return true; }, toJSON: () => ({ endpoint: 'e', keys: {} }) });
  active = subscription();
  const registration = { pushManager: { getSubscription: async () => active, subscribe: async () => { active = subscription(); return active; } } };
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { getRegistration: async () => registration, register: async () => registration, ready: Promise.resolve(registration) } });
  window.PushManager = function PushManager() {};
  window.Notification = { permission: 'granted', requestPermission: async () => 'granted' };
});
afterEach(() => { cleanup(); delete navigator.serviceWorker; delete window.PushManager; delete window.Notification; });

const annaWasHere = async () => { open(ANNA); await settle(); cleanup(); await stopPushHere(); };

test('says so to the same person until answered, then not again', async () => {
  await annaWasHere();
  open(ANNA);
  expect(await screen.findByText(TEXT)).toBeTruthy();
  cleanup(); // the page is rebuilt while a sign-in settles
  open(ANNA);
  fireEvent.click(await screen.findByRole('button', { name: 'Leave off' }));
  cleanup();
  open(ANNA);
  await settle();
  expect(screen.queryByText(TEXT)).toBeNull();
});

test('Turn on again does it, and the bar goes', async () => {
  await annaWasHere();
  open(ANNA);
  fireEvent.click(await screen.findByRole('button', { name: 'Turn on again' }));
  await waitFor(() => expect(screen.queryByText(TEXT)).toBeNull());
  expect(calls.slice(-2)).toEqual(['/push/vapid-key', '/push/subscribe']);
  expect(active).not.toBeNull();
});

test('says so when that does not work', async () => {
  await annaWasHere();
  window.Notification.requestPermission = async () => 'denied';
  open(ANNA);
  fireEvent.click(await screen.findByRole('button', { name: 'Turn on again' }));
  expect(await screen.findByText(/could not be turned on/)).toBeTruthy();
});

test('says nothing to somebody else, and Anna still hears it later', async () => {
  await annaWasHere();
  open(BEN);
  await settle();
  expect(document.body.textContent).toBe('');
  cleanup();
  open(ANNA);
  expect(await screen.findByText(TEXT)).toBeTruthy();
});

test("somebody else's tab signing itself out leaves them on", async () => {
  open(BEN);
  await settle();
  await stopPushHere(token(ANNA, 'old tab'));
  expect(active).not.toBeNull();
  await stopPushHere(token(BEN, 'one'));
  expect(active).toBeNull();
});

test('a new sign-in of the same person is told to the server, once', async () => {
  open(ANNA, 'one');
  await settle();
  cleanup();
  open(ANNA, 'one');
  await settle();
  expect(calls).toEqual(['/push/subscribe']);
  cleanup();
  open(ANNA, 'two');
  await settle();
  expect(calls).toEqual(['/push/subscribe', '/push/subscribe']);
});

test('says nothing to someone who never had them on', async () => {
  active = null;
  await annaWasHere();
  open(ANNA);
  await settle();
  expect(document.body.textContent).toBe('');
});

test('a service the server never sends to: said so, and not left looking as if on', async () => {
  const refuse = async (url) => (url === '/push/subscribe' ? { ok: false, json: async () => ({ code: 'PUSH_SERVICE_UNKNOWN' }) } : apiCall(url));
  await expect(subscribeToPush(refuse)).rejects.toThrow(/service we do not support/);
  expect(active).toBeNull();
  await subscribeToPush(apiCall);
  await claimPush(ANNA, refuse);
  expect(active).toBeNull();
});

test('a passing trouble on the server leaves them on', async () => {
  await claimPush(ANNA, async () => ({ ok: false, json: async () => { throw new Error('no json'); } }));
  expect(active).not.toBeNull();
});
