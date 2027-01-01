// @vitest-environment jsdom
// @vitest-environment-options {"url": "https://tasks.cloistr.xyz/"}
/**
 * A tab acts as the person it shows, and as nobody else.
 *
 * The saved sign-in is shared by every tab. When somebody else signs in in a
 * second tab, the first one used to pick up their token at its next renewal and
 * go on sending with it, under the first person's name and lists.
 *
 * "The other tab" here is a write to localStorage plus the storage event a
 * browser sends for it. The server is a stub that answers by token.
 */

import React, { useEffect, useState } from 'react';
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react';
import { vi } from 'vitest';

const nostr = vi.hoisted(() => ({ authState: {}, signer: null }));
vi.mock('@cloistr/auth', async (original) => ({ ...await original(), useNostrAuth: () => nostr }));
vi.mock('../lib/nostr', async (original) => ({ ...await original(), waitForNostrExtension: async () => false }));

import { setActivePubkeyCookie } from '@cloistr/ui';
import { AuthProvider, useAuth } from '../components/AuthContext';

const ANNA = 'a'.repeat(64), BEN = 'b'.repeat(64);
const later = (ms = 4 * 60_000) => new Date(Date.now() + ms).toISOString();
const reply = (status, body = {}) => new Response(JSON.stringify(body), { status });
let loadsLists, refuseLists, drawn, sent, named, stale, renewal, wrongToken;

const owner = (token) => (token?.startsWith('anna') ? ANNA : token?.startsWith('ben') ? BEN : null);

const Form = ({ apiCall }) => {
  const [text, setText] = useState('');
  useEffect(() => { if (loadsLists) apiCall('/lists').catch(() => {}); }, []);
  return (
    <>
      <input aria-label="Title" value={text} onChange={e => setText(e.target.value)} />
      <button onClick={() => apiCall('/lists', { method: 'POST', body: '{}' }).catch(() => {})}>Save</button>
    </>
  );
};
const Probe = () => {
  const { user, isAuthenticated, logout, apiCall } = useAuth();
  if (!isAuthenticated()) return <p>signed out</p>;
  drawn.push(user.pubkey);
  return (
    <div key={user.pubkey}>
      <p>{user.pubkey === ANNA ? 'Anna' : 'Ben'}</p>
      <button onClick={logout}>Sign out</button>
      <Form apiCall={apiCall} />
    </div>
  );
};
const tree = () => <AuthProvider><Probe /></AuthProvider>;

const save = (name, pubkey, expiry = later()) => {
  localStorage.setItem('access_token', `${name}-1`);
  localStorage.setItem('token_expiry', expiry);
  localStorage.setItem('user_pubkey', pubkey);
};
const otherTab = async (change) => {
  const before = { access_token: localStorage.getItem('access_token'), user_pubkey: localStorage.getItem('user_pubkey') };
  change();
  await act(async () => {
    for (const [key, oldValue] of Object.entries(before)) {
      const newValue = localStorage.getItem(key);
      if (oldValue !== newValue) window.dispatchEvent(new StorageEvent('storage', { key, oldValue, newValue, storageArea: localStorage }));
    }
  });
};
const signOutThere = () => ['access_token', 'token_expiry', 'user_pubkey'].forEach(k => localStorage.removeItem(k));
const lists = () => sent.filter(([path]) => path === '/lists').map(([, token]) => token);

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  nostr.authState = {};
  nostr.signer = null;
  refuseLists = false;
  loadsLists = false;
  drawn = [];
  sent = [];
  named = [];
  wrongToken = false;
  stale = new Set();
  renewal = null;
  global.fetch = vi.fn(async (url, options = {}) => {
    const path = String(url).replace(/^.*\/api/, '');
    const token = options.headers?.Authorization?.replace('Bearer ', '');
    sent.push([path, token]);
    named.push([path, options.headers?.['X-Tasks-Account']]);
    if (wrongToken && path === '/lists') return reply(409, { code: 'ACCOUNT_CHANGED' });
    if (path === '/auth/challenge') return reply(200, { challenge: 'c', nonce: 'n' });
    if (path === '/auth/verify') {
      const { pubkey } = JSON.parse(options.body).signedEvent;
      return reply(200, { access_token: pubkey === ANNA ? 'anna-9' : 'ben-9', expires_at: later(), user: { id: pubkey, pubkey } });
    }
    if (refuseLists && path === '/lists') return reply(403, { action: 'login_required' });
    if (stale.has(token)) return reply(403, { action: 'login_required' });
    if (path === '/auth/token-info') return reply(200, { user: { id: owner(token), pubkey: owner(token) } });
    if (path === '/auth/refresh') {
      if (renewal) await renewal;
      return reply(200, { access_token: token.replace(/-.*/, '-2'), expires_at: later() });
    }
    return reply(200, []);
  });
  save('anna', ANNA);
});
afterEach(() => { cleanup(); vi.useRealTimers(); localStorage.clear(); });

const openAsAnna = async () => {
  const view = render(tree());
  await screen.findByText('Anna');
  fireEvent.change(screen.getByLabelText('Title'), { target: { value: "Anna's words" } });
  return view;
};
const renewalDue = () => act(() => vi.advanceTimersByTimeAsync(2 * 60_000 + 500));
const press = async (name) => { await act(async () => { fireEvent.click(screen.getByText(name)); await vi.advanceTimersByTimeAsync(10); }); };

test('Ben signs in in a second tab: this tab renews and sends as Anna', async () => {
  await openAsAnna();
  await otherTab(() => save('ben', BEN));
  await renewalDue();
  await press('Save');
  expect(sent.filter(([path]) => path === '/auth/refresh').map(([, t]) => t)).toEqual(['anna-1']);
  expect(lists()).toEqual(['anna-2']);
  expect(screen.getByLabelText('Title').value).toBe("Anna's words");
});

test("renewing here leaves Ben's saved sign-in alone", async () => {
  await openAsAnna();
  await otherTab(() => save('ben', BEN));
  await renewalDue();
  expect(localStorage.getItem('access_token')).toBe('ben-1');
  expect(localStorage.getItem('user_pubkey')).toBe(BEN);
});

test('a renewal already on its way when Ben signs in does not replace his sign-in', async () => {
  let answer;
  renewal = new Promise(r => { answer = r; });
  await openAsAnna();
  await renewalDue();
  await otherTab(() => save('ben', BEN));
  await act(async () => { answer(); await vi.advanceTimersByTimeAsync(10); });
  expect(localStorage.getItem('access_token')).toBe('ben-1');
});

test("a request of Anna's that needed renewing is never repeated as Ben", async () => {
  await openAsAnna();
  await otherTab(() => save('ben', BEN));
  stale.add('anna-1');
  await press('Save');
  expect(lists()).toEqual(['anna-1']);
  expect(localStorage.getItem('access_token')).toBe('ben-1');
  expect(screen.getByText('signed out')).toBeTruthy();
});

test('Anna renewed in the other tab: this tab goes on with the newer sign-in', async () => {
  await openAsAnna();
  await otherTab(() => localStorage.setItem('access_token', 'anna-5'));
  stale.add('anna-1');
  await renewalDue();
  expect(sent.filter(([path]) => path === '/auth/refresh').map(([, t]) => t)).toEqual(['anna-5']);
  expect(screen.getByText('Anna')).toBeTruthy();
});

test('Anna signs out in the other tab: signed out here too, at once', async () => {
  await openAsAnna();
  await otherTab(signOutThere);
  expect(screen.getByText('signed out')).toBeTruthy();
});

test('Ben signs out in the other tab: Anna stays', async () => {
  await openAsAnna();
  await otherTab(() => save('ben', BEN));
  await otherTab(signOutThere);
  expect(screen.getByText('Anna')).toBeTruthy();
  await renewalDue();
  await press('Save');
  expect(lists()).toEqual(['anna-2']);
  expect(localStorage.getItem('access_token')).toBeNull(); // and saves nothing: Anna is signed in in this tab only
});

test('every request names the person this tab shows, also after a renewal', async () => {
  await openAsAnna();
  await otherTab(() => save('ben', BEN));
  await press('Save');
  await renewalDue();
  await press('Save');
  expect(named).toEqual([['/auth/token-info', undefined], ['/lists', ANNA], ['/auth/refresh', ANNA], ['/lists', ANNA]]);
});

test("the server says the token is somebody else's: this tab signs out and does not try again", async () => {
  await openAsAnna();
  wrongToken = true;
  await press('Save');
  expect(lists()).toHaveLength(1);
  expect(sent.some(([path]) => path === '/auth/refresh')).toBe(false);
  expect(screen.getByText('signed out')).toBeTruthy();
});

describe("opening Tasks as Ben while Anna's sign-in is still saved", () => {
  afterEach(() => { document.cookie = 'cloistr_auth_active_pubkey=; domain=.cloistr.xyz; path=/; max-age=0'; });

  test('his key is connected: becomes Ben without ever drawing Anna', async () => {
    nostr.authState = { activePubkey: BEN };
    nostr.signer = { getPublicKey: async () => BEN, signEvent: (e) => new Promise(r => { setTimeout(() => r({ ...e, pubkey: BEN }), 500); }) };
    render(tree());
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(await screen.findByText('Ben')).toBeTruthy();
    expect(drawn).not.toContain(ANNA);
  });

  test('his key is not connected yet: Anna is not drawn meanwhile', async () => {
    setActivePubkeyCookie(BEN);
    render(tree());
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(drawn).toEqual([]);
    expect(localStorage.getItem('user_pubkey')).toBe(ANNA); // another tab may be hers
  });

  test('the shared sign-in is her own: drawn at once', async () => {
    setActivePubkeyCookie(ANNA);
    render(tree());
    expect(await screen.findByText('Anna')).toBeTruthy();
  });
});

describe('signing in again on the same page', () => {
  const connect = async (view, pubkey) => {
    nostr.authState = pubkey ? { activePubkey: pubkey } : {};
    nostr.signer = pubkey ? { getPublicKey: async () => pubkey, signEvent: async (e) => ({ ...e, pubkey }) } : null;
    await act(async () => { view.rerender(tree()); await vi.advanceTimersByTimeAsync(50); });
  };

  test('after signing out: the same person gets in, without a reload', async () => {
    const view = await openAsAnna();
    await connect(view, ANNA);
    await press('Sign out');
    await act(() => vi.advanceTimersByTimeAsync(3000));
    expect(screen.getByText('signed out')).toBeTruthy(); // and not back by itself
    expect(sent.some(([path]) => path === '/auth/verify')).toBe(false);
    await connect(view, null);
    await connect(view, ANNA);
    expect(await screen.findByText('Anna')).toBeTruthy();
  });

  test('when the server refuses to renew: signed in again by the connected key', async () => {
    const view = await openAsAnna();
    await connect(view, ANNA);
    stale.add('anna-1');
    await renewalDue();
    expect(await screen.findByText('Anna')).toBeTruthy();
    expect(localStorage.getItem('access_token')).toBe('anna-9');
    expect(sent.filter(([path]) => path === '/auth/verify')).toHaveLength(1);
  });

  test('the same when a request was refused', async () => {
    const view = await openAsAnna();
    await connect(view, ANNA);
    stale.add('anna-1');
    await press('Save');
    await act(() => vi.advanceTimersByTimeAsync(50));
    expect(await screen.findByText('Anna')).toBeTruthy();
    expect(lists()).toEqual(['anna-1']); // not repeated: the person decides
  });

  test('refused when Tasks is opened, with the key already connected', async () => {
    stale.add('anna-1');
    nostr.authState = { activePubkey: ANNA };
    nostr.signer = { getPublicKey: async () => ANNA, signEvent: async (e) => ({ ...e, pubkey: ANNA }) };
    render(tree());
    await act(() => vi.advanceTimersByTimeAsync(100));
    expect(await screen.findByText('Anna')).toBeTruthy();
    expect(localStorage.getItem('access_token')).toBe('anna-9');
  });

  test('a server that refuses every fresh sign-in: one try by itself, then the sign-in screen', async () => {
    loadsLists = true; // as the real page does, each time somebody is signed in
    const view = await openAsAnna();
    await connect(view, ANNA);
    refuseLists = true;
    await press('Save');
    await act(() => vi.advanceTimersByTimeAsync(10 * 60_000));
    expect(sent.filter(([path]) => path === '/auth/verify')).toHaveLength(1);
    expect(screen.getByText('signed out')).toBeTruthy();

    // The server is well again, and the person presses Sign In with the same key.
    refuseLists = false;
    await connect(view, ANNA);
    expect(await screen.findByText('Anna')).toBeTruthy();
    expect(sent.filter(([path]) => path === '/auth/verify')).toHaveLength(2);
  });

  test('refused again more than a minute later: by itself once more', async () => {
    const view = await openAsAnna();
    await connect(view, ANNA);
    stale.add('anna-1');
    await press('Save');
    expect(await screen.findByText('Anna')).toBeTruthy();
    await act(() => vi.advanceTimersByTimeAsync(61_000));
    stale.add('anna-9');
    await press('Save');
    await act(() => vi.advanceTimersByTimeAsync(50));
    expect(sent.filter(([path]) => path === '/auth/verify')).toHaveLength(2);
  });

  test('with no key connected it is the sign-in screen', async () => {
    await openAsAnna();
    stale.add('anna-1');
    await renewalDue();
    expect(screen.getByText('signed out')).toBeTruthy();
  });
});

describe('switching account in the header', () => {
  const switchTo = async (view, pubkey) => {
    nostr.authState = { activePubkey: pubkey };
    nostr.signer = { getPublicKey: async () => pubkey, signEvent: async (e) => ({ ...e, pubkey }) };
    await act(async () => { view.rerender(tree()); await vi.advanceTimersByTimeAsync(50); });
  };

  test('in this tab: becomes Ben, and nothing Anna typed is left', async () => {
    const view = await openAsAnna();
    await switchTo(view, ANNA);
    await switchTo(view, BEN);
    expect(await screen.findByText('Ben')).toBeTruthy();
    expect(screen.getByLabelText('Title').value).toBe('');
    await press('Save');
    expect(lists()).toEqual(['ben-9']);
  });

  test('in another tab first: this one follows, and does not stay Anna', async () => {
    const view = await openAsAnna();
    await switchTo(view, ANNA);
    await otherTab(() => save('ben', BEN));
    await switchTo(view, BEN);
    expect(await screen.findByText('Ben')).toBeTruthy();
    expect(screen.getByLabelText('Title').value).toBe('');
    await press('Save');
    expect(owner(lists()[0])).toBe(BEN);
  });
});
