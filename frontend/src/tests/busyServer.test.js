// @vitest-environment jsdom
// @vitest-environment-options {"url": "https://tasks.cloistr.xyz/"}
/**
 * A server that is busy (429) or stumbling (5xx) has not refused anyone. Only a
 * refused sign-in (401 or 403) ends it; everything else waits, for as long as
 * Retry-After asks, and tries again.
 */

import React from 'react';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { vi } from 'vitest';

const nostr = vi.hoisted(() => ({ authState: {}, signer: null }));
vi.mock('@cloistr/auth', async (original) => ({ ...await original(), useNostrAuth: () => nostr }));
vi.mock('../lib/nostr', async (original) => ({ ...await original(), waitForNostrExtension: async () => false }));

import { AuthProvider, useAuth } from '../components/AuthContext';

const ME = 'a'.repeat(64);
const later = (ms = 86_400_000) => new Date(Date.now() + ms).toISOString();
const reply = (status, body = {}, headers = {}) => new Response(JSON.stringify(body), { status, headers });
const expired = () => reply(403, { error: 'Invalid or expired token', action: 'login_required' });
let answers, outcome;

const Probe = () => {
  const { loading, isAuthenticated, serverUnreachable, apiCall } = useAuth();
  return (
    <div>
      <p>{loading ? 'loading' : isAuthenticated() ? 'signed in' : serverUnreachable ? 'unreachable' : 'signed out'}</p>
      <button onClick={async () => { outcome = await apiCall('/lists').then(r => r.status, e => e.message); }}>Load</button>
    </div>
  );
};
const show = () => render(<AuthProvider><Probe /></AuthProvider>);
const calls = (path) => global.fetch.mock.calls.filter(([url]) => String(url).endsWith(path)).length;
const token = () => localStorage.getItem('access_token');
// What a refusal by the edge looks like to a browser when it lacks CORS headers.
const noAnswer = () => { throw new TypeError('Failed to fetch'); };
const inTurn = (...list) => () => (list.length > 1 ? list.shift() : list[0])();

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  nostr.authState = {};
  nostr.signer = null;
  outcome = undefined;
  localStorage.setItem('access_token', 'tok');
  localStorage.setItem('token_expiry', later());
  localStorage.setItem('user_pubkey', ME);
  answers = {
    '/auth/token-info': () => reply(200, { user: { id: ME, pubkey: ME } }),
    '/auth/refresh': () => reply(200, { access_token: 'new', expires_at: later() }),
    '/auth/challenge': () => reply(200, { challenge: 'c', nonce: 'n' }),
    '/auth/verify': () => reply(200, { access_token: 'new', expires_at: later(), user: { id: ME, pubkey: ME } }),
  };
  global.fetch = vi.fn(async (url) => (answers[String(url).replace(/^.*\/api/, '')] || (() => reply(200, [])))());
});
afterEach(() => { cleanup(); vi.useRealTimers(); localStorage.clear(); });

describe('a request whose sign-in needed renewing', () => {
  const load = async () => {
    show();
    await screen.findByText('signed in');
    fireEvent.click(screen.getByText('Load'));
    await vi.waitFor(() => expect(outcome).toBeDefined());
  };

  test.each([429, 500, 503, 404, 409])('renewed, then answered %i: still signed in, and the caller gets the answer', async (status) => {
    answers['/lists'] = inTurn(expired, () => reply(status));
    await load();
    expect(outcome).toBe(status);
    expect(token()).toBe('new');
    expect(screen.getByText('signed in')).toBeTruthy();
  });

  test('renewed, then not allowed to do this one thing: still signed in', async () => {
    answers['/lists'] = inTurn(expired, () => reply(403, { error: 'Access denied' }));
    await load();
    expect(outcome).toBe(403);
    expect(token()).toBe('new');
  });

  test.each([429, 503])('the renewal itself answered %i: still signed in, and the old sign-in is not tried again', async (status) => {
    answers['/lists'] = expired;
    answers['/auth/refresh'] = () => reply(status);
    await load();
    expect(token()).toBe('tok');
    expect(calls('/lists')).toBe(1);
    expect(outcome).toMatch(/still signed in/);
  });

  test('the renewal gets no answer at all: still signed in', async () => {
    answers['/lists'] = expired;
    answers['/auth/refresh'] = noAnswer;
    await load();
    expect(token()).toBe('tok');
    expect(calls('/lists')).toBe(1);
    expect(outcome).toMatch(/still signed in/);
    expect(screen.getByText('signed in')).toBeTruthy();
  });

  test('refused again after renewing: signed out', async () => {
    answers['/lists'] = expired;
    await load();
    expect(token()).toBeNull();
    expect(await screen.findByText('signed out')).toBeTruthy();
  });

  test('the renewal is refused: signed out', async () => {
    answers['/lists'] = expired;
    answers['/auth/refresh'] = expired;
    await load();
    expect(token()).toBeNull();
  });
});

describe('a renewal in the background', () => {
  test.each([['20', 20_000], [null, 60_000]])('answered 429 with Retry-After %s tries again after %i ms', async (header, wait) => {
    localStorage.setItem('token_expiry', later(4 * 60_000));
    answers['/auth/refresh'] = inTurn(() => reply(429, {}, header ? { 'Retry-After': header } : {}), answers['/auth/refresh']);
    show();
    await screen.findByText('signed in');
    await vi.advanceTimersByTimeAsync(2 * 60_000 + 500);
    expect(calls('/auth/refresh')).toBe(1);
    await vi.advanceTimersByTimeAsync(wait - 2000);
    expect(calls('/auth/refresh')).toBe(1);
    await vi.advanceTimersByTimeAsync(3000);
    expect(calls('/auth/refresh')).toBe(2);
    expect(token()).toBe('new');
  });
});

test('a renewal in the background that gets no answer is tried again a minute later', async () => {
  localStorage.setItem('token_expiry', later(4 * 60_000));
  answers['/auth/refresh'] = inTurn(noAnswer, answers['/auth/refresh']);
  show();
  await screen.findByText('signed in');
  await vi.advanceTimersByTimeAsync(2 * 60_000 + 500);
  expect(calls('/auth/refresh')).toBe(1);
  expect(token()).toBe('tok');
  await vi.advanceTimersByTimeAsync(61_000);
  expect(token()).toBe('new');
  expect(screen.getByText('signed in')).toBeTruthy();
});

describe('opening Tasks', () => {
  test.each([429, 503])('answered %i: says so, keeps the sign-in, and opens by itself after the wait asked for', async (status) => {
    answers['/auth/token-info'] = inTurn(() => reply(status, {}, { 'Retry-After': '7' }), answers['/auth/token-info']);
    show();
    await screen.findByText('unreachable');
    expect(token()).toBe('tok');
    await vi.advanceTimersByTimeAsync(5000);
    expect(calls('/auth/token-info')).toBe(1);
    expect(screen.queryByText('signed out')).toBeNull();
    await vi.advanceTimersByTimeAsync(3000);
    expect(await screen.findByText('signed in')).toBeTruthy();
  });

  test('no answer when signing in from the shared session is tried again', async () => {
    localStorage.clear();
    nostr.authState = { activePubkey: ME };
    nostr.signer = { getPublicKey: async () => ME, signEvent: async (e) => e };
    answers['/auth/verify'] = inTurn(noAnswer, answers['/auth/verify']);
    show();
    await vi.advanceTimersByTimeAsync(2500);
    expect(await screen.findByText('signed in')).toBeTruthy();
  });

  test('a server that stays down is not asked forever', async () => {
    answers['/auth/token-info'] = () => reply(503);
    show();
    await screen.findByText('unreachable');
    await vi.advanceTimersByTimeAsync(3 * 60 * 60_000);
    expect(calls('/auth/token-info')).toBe(6);
    expect(token()).toBe('tok');
  });

  test.each(['/auth/challenge', '/auth/verify'])('signing in from the shared session waits when %s answers 429', async (path) => {
    localStorage.clear();
    nostr.authState = { activePubkey: ME };
    nostr.signer = { getPublicKey: async () => ME, signEvent: async (e) => e };
    answers[path] = inTurn(() => reply(429, {}, { 'Retry-After': '3' }), answers[path]);
    show();
    await vi.advanceTimersByTimeAsync(2500);
    expect(calls(path)).toBe(1);
    await vi.advanceTimersByTimeAsync(2000);
    expect(await screen.findByText('signed in')).toBeTruthy();
  });
});
