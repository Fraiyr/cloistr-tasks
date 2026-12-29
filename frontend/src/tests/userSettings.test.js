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
import AddListModal from '../components/AddListModal';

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

test('the timezone list includes the saved zone and others beyond the big cities', async () => {
  server.profile.reset_timezone = 'America/Phoenix';
  await open();
  const zones = [...screen.getByLabelText('Timezone').options].map(o => o.value);
  expect(screen.getByLabelText('Timezone').value).toBe('America/Phoenix');
  expect(zones).toContain('Asia/Tokyo');
  expect(zones).toContain('America/Halifax');
  expect(new Set(zones).size).toBe(zones.length);
});

test('a new list follows the reset time in Settings unless given its own', async () => {
  const sent = [];
  const apiCall = async (_url, options) => { sent.push(JSON.parse(options.body)); return { ok: true, json: async () => ({}) }; };
  const { container } = render(<AddListModal onClose={() => {}} onSave={() => {}} apiCall={apiCall} />);
  fireEvent.change(container.querySelector('input[type="text"]'), { target: { value: 'Chores' } });
  expect(screen.getByLabelText(/Reset time/).value).toBe('');
  fireEvent.submit(container.querySelector('form'));
  await waitFor(() => expect(sent).toHaveLength(1));
  expect(sent[0].reset_time).toBe('');
});
