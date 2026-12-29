// @vitest-environment jsdom
/**
 * The Tasks server not answering is not the same as being signed out.
 *
 * A failed check used to drop the saved sign-in, including the session shared
 * with every other Cloistr app, and show the sign-in screen.
 */

import React from 'react';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { vi } from 'vitest';

const shared = vi.hoisted(() => ({ cleared: 0 }));

vi.mock('@cloistr/auth', () => ({ useNostrAuth: () => ({ authState: {}, signer: null }) }));
vi.mock('@cloistr/ui', () => ({
  withSignerRetry: (f) => f(), saveSharedSession: () => {}, renewSession: () => {},
  clearSharedSession: () => { shared.cleared++; },
}));
vi.mock('@cloistr/ui/styles', () => ({}));
vi.mock('@cloistr/ui/components', () => {
  const Pass = ({ children }) => children;
  return {
    ToastProvider: Pass, SharedAuthProvider: Pass,
    useSharedSession: () => ({ isResolving: false, hasSharedSession: true }),
    SignerRecovery: () => 'signer recovery', AuthRestoreGate: () => 'restoring',
    Header: () => null, Footer: () => null,
  };
});
vi.mock('../lib/nostr', () => ({
  hasNostrExtension: () => false, waitForNostrExtension: async () => false, formatPubkey: (p) => p,
}));
vi.mock('../lib/useRelayReconnect', () => ({ useRelayReconnect: () => {} }));
vi.mock('../lib/serviceConfig', () => ({ serviceConfig: { signerUrl: 'https://signer.test' } }));
vi.mock('../lib/push', () => ({ registerServiceWorkerIfGranted: async () => {} }));
vi.mock('../components/LoginScreen', () => ({ default: () => 'sign-in screen' }));

import App from '../App';

const reply = (status, body = {}) => ({ ok: status < 300, status, json: async () => body, text: async () => '' });
let answers;

beforeEach(() => {
  shared.cleared = 0;
  localStorage.setItem('access_token', 'tok');
  localStorage.setItem('token_expiry', new Date(Date.now() + 86_400_000).toISOString());
  window.matchMedia = () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} });
  const board = { id: 1, name: 'Plans', list_type: 'board', access: 'owner' };
  answers = {
    '/auth/token-info': () => reply(200, { user: { id: 'u', pubkey: 'a'.repeat(64) } }),
    '/lists': () => reply(200, [board]),
  };
  global.fetch = vi.fn(async (url) => {
    const path = String(url).replace(/^.*\/api/, '');
    return (answers[path] || (() => reply(200, [])))();
  });
});
afterEach(() => { cleanup(); localStorage.clear(); });

const down = {
  'no answer': () => { throw new TypeError('Failed to fetch'); },
  'a 502 while it restarts': () => reply(502),
};

describe.each(Object.entries(down))('server down on load: %s', (_name, fail) => {
  test('says so, keeps the sign-in, and Try again recovers', async () => {
    const ok = answers['/auth/token-info'];
    answers['/auth/token-info'] = fail;
    render(<App />);

    const retry = await screen.findByRole('button', { name: 'Try again' });
    expect(screen.getByText("Can't reach Tasks right now")).toBeTruthy();
    expect(screen.queryByText('sign-in screen')).toBeNull();
    expect(localStorage.getItem('access_token')).toBe('tok');
    expect(shared.cleared).toBe(0);

    answers['/auth/token-info'] = ok;
    fireEvent.click(retry);
    expect(await screen.findByText('Plans')).toBeTruthy();
  });

  test('lists that fail to load are not called empty', async () => {
    const ok = answers['/lists'];
    answers['/lists'] = fail;
    render(<App />);
    const retry = await screen.findByRole('button', { name: 'Try again' });
    expect(screen.queryByText('No task lists yet!')).toBeNull();

    answers['/lists'] = ok;
    fireEvent.click(retry);
    expect(await screen.findByText('Plans')).toBeTruthy();
  });
});

test('a rejected sign-in still goes to the sign-in screen', async () => {
  answers['/auth/token-info'] = () => reply(401);
  render(<App />);
  expect(await screen.findByText('sign-in screen')).toBeTruthy();
  expect(localStorage.getItem('access_token')).toBeNull();
});

test('a board tile does not claim to have no tasks', async () => {
  render(<App />);
  expect(await screen.findByText('Plans')).toBeTruthy();
  expect(screen.queryByText('No tasks')).toBeNull();
});
