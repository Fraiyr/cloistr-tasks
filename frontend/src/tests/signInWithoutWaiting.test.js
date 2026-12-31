// @vitest-environment jsdom
/**
 * A saved sign-in is checked at once, not after the 2 s search for a signing
 * extension. Phones have none, so every load there waited the full 2 s.
 */

import React from 'react';
import { render, waitFor, cleanup } from '@testing-library/react';
import { vi } from 'vitest';

vi.mock('@cloistr/auth', () => ({ useNostrAuth: () => ({ authState: {}, signer: null }) }));
vi.mock('@cloistr/ui', () => ({
  withSignerRetry: (f) => f(), saveSharedSession: () => {}, renewSession: () => {}, clearSharedSession: () => {},
  signedOutAt: () => 0, getActivePubkeyCookie: () => null, getSharedSession: () => null, onSignedOutElsewhere: () => () => {},
}));
vi.mock('../lib/nostr', () => ({
  hasNostrExtension: () => false, waitForNostrExtension: () => new Promise(() => {}), formatPubkey: (p) => p,
}));

import { AuthProvider, useAuth } from '../components/AuthContext';

const Probe = () => { const a = useAuth(); return a.loading ? 'loading' : a.isAuthenticated() ? 'signed in' : 'signed out'; };
const show = () => render(<AuthProvider><Probe /></AuthProvider>).container;

beforeEach(() => {
  global.fetch = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ user: { id: 'u', pubkey: 'a'.repeat(64) } }) }));
});
afterEach(() => { cleanup(); localStorage.clear(); });

test('signs in while the extension search is still running', async () => {
  localStorage.setItem('access_token', 'tok');
  localStorage.setItem('token_expiry', new Date(Date.now() + 86_400_000).toISOString());
  const page = show();
  await waitFor(() => expect(page.textContent).toBe('signed in'));
});

test('someone with no saved sign-in is not kept waiting either', async () => {
  const page = show();
  await waitFor(() => expect(page.textContent).toBe('signed out'));
});
