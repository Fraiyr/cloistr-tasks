// @vitest-environment jsdom
// @vitest-environment-options {"url": "https://tasks.cloistr.xyz/"}
/**
 * The sign-in shared by every Cloistr app is only Tasks' to change when someone
 * signs in or out in Tasks. Opening Tasks used to end it (no Tasks token yet
 * was treated as a sign-out) or relabel a password sign-in as an extension one
 * (found by cloistr-space on production, 2026-12-29).
 *
 * The cookies are written by the real @cloistr/ui session code.
 */

import React from 'react';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { vi } from 'vitest';

const nostr = vi.hoisted(() => ({ authState: {}, signer: null }));
vi.mock('@cloistr/auth', async (original) => ({ ...await original(), useNostrAuth: () => nostr }));
vi.mock('../lib/nostr', async (original) => ({ ...await original(), waitForNostrExtension: async () => false }));

import { saveSharedSession, getSharedSession, clearSharedSession, setActivePubkeyCookie, beginSignIn, signedOutAt } from '@cloistr/ui';
import { AuthProvider, useAuth } from '../components/AuthContext';

const ME = 'a'.repeat(64);
const SESSIONS = {
  extension: { method: 'nip07', pubkey: ME },
  password: { method: 'nip46', pubkey: ME },
  bunker: { method: 'nip46', pubkey: ME, bunkerUrl: 'bunker://' + ME + '?relay=wss://relay.test' },
};
const later = () => new Date(Date.now() + 86_400_000).toISOString();
const reply = (status, body = {}) => ({ ok: status < 300, status, json: async () => body, text: async () => '', clone() { return this; } });
let answers;

// The library takes a shared sign-in only from someone signing in.
const signInWith = (session) => {
  const attempt = beginSignIn();
  saveSharedSession(session, { signIn: attempt });
  attempt.done();
};

const Probe = () => {
  const { loading, isAuthenticated, logout, apiCall } = useAuth();
  return (
    <div>
      <p>{loading ? 'loading' : isAuthenticated() ? 'signed in' : 'signed out'}</p>
      <button onClick={logout}>Sign out</button>
      <button onClick={() => apiCall('/lists').catch(() => {})}>Load</button>
    </div>
  );
};
const show = () => render(<AuthProvider><Probe /></AuthProvider>);
const saveToken = (expiry = later(), savedAt = Date.now()) => {
  localStorage.setItem('access_token', 'tok');
  localStorage.setItem('token_expiry', expiry);
  localStorage.setItem('user_pubkey', ME);
  localStorage.setItem('token_saved_at', String(savedAt));
};

beforeEach(() => {
  nostr.authState = {};
  nostr.signer = null;
  answers = {
    '/auth/token-info': () => reply(200, { user: { id: ME, pubkey: ME } }),
    '/auth/challenge': () => reply(200, { challenge: 'c', nonce: 'n' }),
    '/auth/verify': () => reply(200, { access_token: 'new', expires_at: later(), user: { id: ME, pubkey: ME } }),
  };
  global.fetch = vi.fn(async (url) => (answers[String(url).replace(/^.*\/api/, '')] || (() => reply(200, [])))());
});
afterEach(() => { cleanup(); clearSharedSession(); localStorage.clear(); });

describe.each(Object.entries(SESSIONS))('with a shared %s sign-in', (_name, session) => {
  beforeEach(() => {
    signInWith(session);
    expect(getSharedSession()).toEqual(session);
  });

  test('opening Tasks for the first time leaves it alone', async () => {
    show();
    await screen.findByText('signed out');
    expect(getSharedSession()).toEqual(session);
  });

  test('an expired Tasks sign-in leaves it alone', async () => {
    saveToken(new Date(Date.now() - 1000).toISOString());
    show();
    await screen.findByText('signed out');
    expect(localStorage.getItem('access_token')).toBeNull();
    expect(getSharedSession()).toEqual(session);
  });

  test('Tasks refusing its own token leaves it alone', async () => {
    saveToken();
    answers['/auth/token-info'] = () => reply(401);
    show();
    await screen.findByText('signed out');
    expect(getSharedSession()).toEqual(session);
  });

  test('a Tasks token that cannot be renewed while in use leaves it alone', async () => {
    saveToken();
    answers['/lists'] = () => reply(401, { action: 'login_required' });
    answers['/auth/refresh'] = () => reply(401);
    show();
    await screen.findByText('signed in');
    fireEvent.click(screen.getByText('Load'));
    await screen.findByText('signed out');
    expect(getSharedSession()).toEqual(session);
  });

  test('getting a Tasks token for a restored sign-in does not change its method', async () => {
    nostr.authState = { activePubkey: ME };
    nostr.signer = { getPublicKey: async () => ME, signEvent: async (e) => ({ ...e, id: 'i', sig: 's', pubkey: ME }) };
    show();
    await screen.findByText('signed in');
    expect(localStorage.getItem('access_token')).toBe('new');
    expect(getSharedSession()).toEqual(session);
  });

  test('signing out in Tasks ends it for every app', async () => {
    saveToken();
    show();
    await screen.findByText('signed in');
    fireEvent.click(screen.getByText('Sign out'));
    await screen.findByText('signed out');
    expect(getSharedSession()).toBeNull();
    await waitFor(() => expect(localStorage.getItem('access_token')).toBeNull());
  });
});

describe('renewing the Tasks token', () => {
  const OTHER = 'b'.repeat(64);
  // Returns the shared-session cookies written while the token was renewed.
  const renew = async (meanwhile) => {
    signInWith(SESSIONS.password);
    saveToken();
    let refused = true;
    answers['/lists'] = () => (refused ? reply(401, { action: 'login_required' }) : reply(200, []));
    answers['/auth/refresh'] = () => { refused = false; return reply(200, { access_token: 'renewed', expires_at: later() }); };
    show();
    await screen.findByText('signed in');
    meanwhile();
    const writes = vi.spyOn(document, 'cookie', 'set');
    fireEvent.click(screen.getByText('Load'));
    await waitFor(() => expect(fetch.mock.calls.filter(([u]) => String(u).endsWith('/lists'))).toHaveLength(2));
    expect(localStorage.getItem('access_token')).toBe('renewed');
    const written = writes.mock.calls.map(([c]) => c.split('=')[0]);
    writes.mockRestore();
    return written;
  };

  test('extends the shared sign-in of the same person', async () => {
    expect(await renew(() => {})).toContain('cloistr_auth_pubkey');
    expect(getSharedSession()).toEqual(SESSIONS.password);
  });

  test('also when they have switched to another of their keys', async () => {
    const session = { method: 'nip46', pubkey: OTHER };
    expect(await renew(() => { signInWith(session); setActivePubkeyCookie(ME); })).toContain('cloistr_auth_pubkey');
    expect(getSharedSession()).toEqual(session);
  });

  test('writes nothing when the shared sign-in has ended', async () => {
    expect(await renew(clearSharedSession)).toEqual([]);
    expect(getSharedSession()).toBeNull();
  });

  test('writes nothing when the shared sign-in is now that of another account', async () => {
    const theirs = { method: 'nip07', pubkey: OTHER };
    expect(await renew(() => signInWith(theirs))).toEqual([]);
    expect(getSharedSession()).toEqual(theirs);
  });
});

test('signing out ends the token on the server, and works without an answer', async () => {
  saveToken();
  show();
  await screen.findByText('signed in');
  answers['/auth/logout'] = () => { throw new TypeError('Failed to fetch'); };
  fetch.mockClear();
  fireEvent.click(screen.getByText('Sign out'));
  await screen.findByText('signed out');
  expect(fetch.mock.calls.map(([url, o]) => [String(url).replace(/^.*\/api/, ''), o.method, o.keepalive])).toEqual([['/auth/logout', 'POST', true]]);
});

describe('someone signed out in another Cloistr app', () => {
  // What that app leaves behind: the time, in a cookie on the parent domain.
  const signOutElsewhere = (at) => { document.cookie = `cloistr_signed_out_at=${at}; domain=.cloistr.xyz; path=/; secure`; };
  const asked = (path) => fetch.mock.calls.some(([url]) => String(url).endsWith(path));
  afterEach(() => { document.cookie = 'cloistr_signed_out_at=; domain=.cloistr.xyz; path=/; max-age=0'; });

  test('while Tasks was closed: it opens signed out, and asks the server for nothing', async () => {
    saveToken(later(), Date.now() - 60_000);
    signOutElsewhere(Date.now() - 1000);
    expect(signedOutAt()).toBeGreaterThan(0);
    show();
    await screen.findByText('signed out');
    expect(localStorage.getItem('access_token')).toBeNull();
    expect(asked('/auth/token-info')).toBe(false);
  });

  test('a sign-in from before the time was kept counts as made now, once', async () => {
    saveToken();
    localStorage.removeItem('token_saved_at');
    signOutElsewhere(Date.now() - 1000);
    show();
    await screen.findByText('signed in');
    signOutElsewhere(Date.now() + 1000);
    cleanup();
    show();
    await screen.findByText('signed out');
  });

  test('while Tasks is open: it signs out by itself, without a request or a reload', async () => {
    saveToken(later(), Date.now() - 60_000);
    show();
    await screen.findByText('signed in');
    fetch.mockClear();
    signOutElsewhere(Date.now() - 1000);
    fireEvent.focus(window);
    await screen.findByText('signed out');
    expect(localStorage.getItem('access_token')).toBeNull();
    expect(fetch.mock.calls.map(([url, o]) => [String(url).replace(/^.*\/api/, ''), o.headers.Authorization])).toEqual([['/auth/logout', 'Bearer tok']]);
  });

  test('before the last sign-in here: it stays signed in', async () => {
    saveToken(later(), Date.now() - 1000);
    signOutElsewhere(Date.now() - 60_000);
    show();
    await screen.findByText('signed in');
  });

  test('while Tasks is open: renewing the token does not carry it on', async () => {
    saveToken(later(), Date.now() - 60_000);
    answers['/lists'] = () => reply(401, { action: 'login_required' });
    answers['/auth/refresh'] = () => reply(200, { access_token: 'renewed', expires_at: later() });
    show();
    await screen.findByText('signed in');
    signOutElsewhere(Date.now() - 1000);
    fireEvent.click(screen.getByText('Load'));
    await screen.findByText('signed out');
    expect(asked('/auth/refresh')).toBe(false);
  });

  test('signing in again works, and is remembered as later', async () => {
    signOutElsewhere(Date.now() - 1000);
    nostr.authState = { activePubkey: ME };
    nostr.signer = { getPublicKey: async () => ME, signEvent: async (e) => ({ ...e, id: 'i', sig: 's', pubkey: ME }) };
    show();
    await screen.findByText('signed in');
    cleanup();
    show();
    await screen.findByText('signed in');
    expect(Number(localStorage.getItem('token_saved_at'))).toBeGreaterThan(signedOutAt());
  });
});
