// @vitest-environment jsdom
/**
 * The Settings window, driven through the real AuthenticatedApp with a stub API.
 */

import React from 'react';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { vi } from 'vitest';

const server = vi.hoisted(() => ({ calendar: {}, profile: {}, puts: [], everywhere: 204, asked: [], out: 0 }));

const auth = vi.hoisted(() => {
  const reply = (status, body) => ({ ok: status < 300, status, json: async () => body });
  const apiCall = async (url, options = {}) => {
    if (url === '/user/profile') return reply(200, server.profile);
    if (url === '/user/settings') {
      server.puts.push(JSON.parse(options.body));
      return reply(200, {});
    }
    if (url === '/auth/logout-everywhere') { server.asked.push([options.method, options.body]); return reply(server.everywhere, {}); }
    if (url === '/user/ical-token') {
      if (options.method === 'POST') server.calendar = { ical_token: 'f'.repeat(64), ended: false };
      return reply(200, server.calendar);
    }
    return reply(200, []);
  };
  return { user: { id: 'u', pubkey: 'a'.repeat(64) }, logout: () => { server.out++; }, formatPubkey: (p) => p, apiCall };
});

vi.mock('../components/AuthContext', () => ({ useAuth: () => auth }));
vi.mock('@cloistr/ui/components', () => ({ Header: () => null, Footer: () => null }));
vi.mock('../lib/serviceConfig', () => ({ serviceConfig: { signerUrl: 'https://signer.test' } }));
vi.mock('../lib/push', () => ({ claimPush: async () => {}, pushWasStoppedFor: () => false,
  registerServiceWorkerIfGranted: async () => {},
  isPushSupported: () => false,
  getPermissionState: () => 'default',
  getActiveSubscription: async () => null,
}));

import { ThemeProvider } from '@cloistr/ui';
import AuthenticatedApp from '../components/AuthenticatedApp';
import AddListModal from '../components/AddListModal';

beforeEach(() => {
  localStorage.clear();
  server.calendar = { ical_token: null, ended: false };
  server.puts = [];
  server.asked = [];
  server.out = 0;
  server.everywhere = 204;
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

describe('theme', () => {
  const page = document.documentElement;
  // What the shared colours go by: the attribute, and the class that forces light.
  const looks = () => [page.getAttribute('data-theme'), page.classList.contains('cloistr-light')];
  const openThemed = async () => {
    window.matchMedia = (q) => ({ matches: /light/.test(q), addEventListener: () => {}, removeEventListener: () => {} });
    render(<ThemeProvider><AuthenticatedApp /></ThemeProvider>);
    fireEvent.click(await screen.findByTitle('Settings'));
    await screen.findByDisplayValue('7');
    return screen.getByLabelText('Theme');
  };
  afterEach(() => {
    localStorage.clear();
    document.cookie = 'cloistr-theme=; path=/; max-age=0';
    page.removeAttribute('data-theme');
    page.classList.remove('cloistr-light');
  });

  test('Dark turns the page dark on a light system, for every Cloistr app', async () => {
    fireEvent.change(await openThemed(), { target: { value: 'dark' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Settings' }));
    await waitFor(() => expect(looks()).toEqual(['dark', false]));
    expect(document.cookie).toContain('cloistr-theme=dark');
    expect(server.puts[0].theme).toBe('dark');
  });

  test('a theme chosen in another Cloistr app is kept and shown', async () => {
    document.cookie = 'cloistr-theme=dark; path=/';
    server.profile.theme = 'light';
    expect((await openThemed()).value).toBe('dark');
    expect(looks()).toEqual(['dark', false]);
  });
});

describe('sign out of Tasks on all devices', () => {
  const press = async () => {
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Sign out of Tasks on all devices' }));
  };

  test('asks first, and does nothing on Cancel', async () => {
    window.confirm = vi.fn(() => false);
    await press();
    expect(window.confirm).toHaveBeenCalledTimes(1);
    expect(server.asked).toEqual([]);
    expect(server.out).toBe(0);
  });

  test('ends them all, then signs out here', async () => {
    window.confirm = () => true;
    await press();
    await waitFor(() => expect(server.out).toBe(1));
    expect(server.asked).toEqual([['POST', '{"calendar":false}']]);
    expect(screen.queryByLabelText('End my calendar address too')).toBeNull(); // there is none
  });

  test('with a calendar address: says that it goes on, and ends it only when asked to', async () => {
    window.confirm = () => true;
    server.calendar = { ical_token: 'f'.repeat(64), ended: false };
    await open();
    const box = await screen.findByLabelText('End my calendar address too');
    expect(box.checked).toBe(false);
    expect(screen.getByText(/Otherwise it goes on working/)).toBeTruthy();
    fireEvent.click(box);
    fireEvent.click(screen.getByRole('button', { name: 'Sign out of Tasks on all devices' }));
    await waitFor(() => expect(server.out).toBe(1));
    expect(server.asked).toEqual([['POST', '{"calendar":true}']]);
  });

  test('says so when it did not work, and stays signed in', async () => {
    window.confirm = () => true;
    server.everywhere = 503;
    await press();
    expect(await screen.findByText(/did not work/)).toBeTruthy();
    expect(server.out).toBe(0);
  });
});

const ENDED_BAR = /We have ended your calendar address for safety\. Press Generate in Settings/;
const ENDED_HERE = /We have ended your calendar address for safety\. Press Generate for a new one/;

test('an ended calendar address: told on the page, then in Settings, until a new one is made', async () => {
  server.calendar = { ical_token: null, ended: true };
  render(<AuthenticatedApp />);
  await screen.findByText(ENDED_BAR);
  fireEvent.click(screen.getByRole('button', { name: 'Open Settings' }));
  await screen.findByText(ENDED_HERE);
  expect(screen.queryByText(ENDED_BAR)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Generate Feed URL' }));
  await screen.findByRole('button', { name: 'Make a new address' });
  expect(screen.queryByText(ENDED_HERE)).toBeNull();
});

test('closing the note is enough to end it on the page; Settings still says it', async () => {
  server.calendar = { ical_token: null, ended: true };
  const first = render(<AuthenticatedApp />);
  await screen.findByText(ENDED_BAR);
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  first.unmount();
  await open();
  await screen.findByText(ENDED_HERE);
  expect(screen.queryByText(ENDED_BAR)).toBeNull();
});

test('making a new address in Settings ends the note on the page, without closing it first', async () => {
  server.calendar = { ical_token: null, ended: true };
  await open();
  fireEvent.click(await screen.findByRole('button', { name: 'Generate Feed URL' }));
  await screen.findByRole('button', { name: 'Make a new address' });
  fireEvent.keyDown(document, { key: 'Escape' });
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Save Settings' })).toBeNull());
  await new Promise(r => setTimeout(r, 30));
  expect(screen.queryByText(ENDED_BAR)).toBeNull();
});

test('nobody else is told', async () => {
  await open();
  await new Promise(r => setTimeout(r, 30));
  expect(screen.queryByText(/We have ended your calendar/)).toBeNull();
});
