// @vitest-environment jsdom
/**
 * The Settings window, driven through the real AuthenticatedApp with a stub API.
 */

import React from 'react';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { vi } from 'vitest';

const server = vi.hoisted(() => ({ profile: {}, puts: [] }));

const auth = vi.hoisted(() => {
  const reply = (status, body) => ({ ok: status < 300, status, json: async () => body });
  const apiCall = async (url, options = {}) => {
    if (url === '/user/profile') return reply(200, server.profile);
    if (url === '/user/settings') {
      server.puts.push(JSON.parse(options.body));
      return reply(200, {});
    }
    if (url === '/user/ical-token') return reply(200, { ical_token: null });
    return reply(200, []);
  };
  return { user: { id: 'u', pubkey: 'a'.repeat(64) }, logout: () => {}, formatPubkey: (p) => p, apiCall };
});

vi.mock('../components/AuthContext', () => ({ useAuth: () => auth }));
vi.mock('@cloistr/ui/components', () => ({ Header: () => null, Footer: () => null }));
vi.mock('../lib/serviceConfig', () => ({ serviceConfig: { signerUrl: 'https://signer.test' } }));
vi.mock('../lib/push', () => ({
  registerServiceWorkerIfGranted: async () => {},
  isPushSupported: () => false,
  getPermissionState: () => 'default',
  getActiveSubscription: async () => null,
}));

import AuthenticatedApp from '../components/AuthenticatedApp';

beforeEach(() => {
  server.puts = [];
  server.profile = { preview_task_count: 7, reset_timezone: 'America/New_York' };
  window.matchMedia = () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} });
  window.alert = vi.fn();
});
afterEach(cleanup);

const open = async () => {
  render(<AuthenticatedApp />);
  fireEvent.click(await screen.findByTitle('Settings'));
  await waitFor(() => expect(screen.queryByDisplayValue('7')).not.toBeNull());
};

test('saving an unrelated setting keeps the saved timezone', async () => {
  await open();
  fireEvent.click(screen.getByRole('button', { name: 'Save Settings' }));
  await waitFor(() => expect(server.puts).toHaveLength(1));
  expect(server.puts[0].reset_timezone).toBe('America/New_York');
});

test('no switch is offered for something that does not exist', async () => {
  await open();
  expect(screen.queryByLabelText('Email notifications')).toBeNull();
  expect(screen.queryByLabelText('Browser notifications')).toBeNull();
  expect(screen.queryByLabelText(/Automatically create daily tasks/)).toBeNull();
  // The one that works is still there.
  expect(screen.queryByLabelText(/Push notifications for board activity/)).not.toBeNull();
});
