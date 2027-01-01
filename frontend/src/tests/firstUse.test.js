// @vitest-environment jsdom
/** What a first-time visitor hits: signing in, links, opening and deleting. */

import React from 'react';
import { render, screen, fireEvent, waitFor, cleanup, within } from '@testing-library/react';
import { vi } from 'vitest';

const api = vi.hoisted(() => ({ calls: [], deleteStatus: 204, lists: [], signedIn: true }));
const auth = vi.hoisted(() => {
  const reply = (status, body) => ({ ok: status < 300, status, json: async () => body });
  const task = { id: 70, template_id: 7, list_id: 1, template_name: 'Water plants', priority: 'medium', labels: [] };
  const apiCall = async (url, options = {}) => {
    const method = options.method || 'GET';
    api.calls.push([method, url, options]);
    if (url === '/lists') return reply(200, api.lists);
    if (method === 'DELETE') return reply(api.deleteStatus, null);
    if (url === '/lists/1/tasks') return reply(200, [task]);
    if (/^\/boards\/\d+$/.test(url)) return reply(200, { columns: [], access: 'owner', tags: [] });
    if (url === '/user/profile') return reply(200, {});
    return reply(200, []);
  };
  return { user: { id: 'u', pubkey: 'a'.repeat(64) }, logout: () => {}, formatPubkey: (p) => p, apiCall, loginWithSigner: async () => {}, loading: false };
});
vi.mock('../components/AuthContext', () => ({ useAuth: () => auth }));
vi.mock('@cloistr/auth', () => ({ useNostrAuth: () => ({ authState: {} }) }));
vi.mock('@cloistr/ui/components', () => ({
  Header: () => null, Footer: () => null,
  LoginModal: ({ isOpen, onClose }) => (isOpen ? <div role="dialog"><button onClick={onClose}>x</button></div> : null),
}));
vi.mock('../lib/serviceConfig', () => ({ serviceConfig: { signerUrl: 'https://signer.test' } }));
vi.mock('../lib/push', () => ({ claimPush: async () => {}, pushWasStoppedFor: () => false, registerServiceWorkerIfGranted: async () => {} }));
vi.mock('../components/ContributorsPanel', () => ({ default: () => null }));

import AuthenticatedApp from '../components/AuthenticatedApp';
import LoginScreen from '../components/LoginScreen';

const deletes = () => api.calls.filter(([m]) => m === 'DELETE').map(([, u]) => u);
const listOpen = () => screen.queryByRole('button', { name: '+ Add Task' });

beforeEach(() => {
  Object.assign(api, { calls: [], deleteStatus: 204, lists: [
    { id: 1, name: 'Chores', list_type: 'recurring', access: 'owner', total_tasks: 1, completed_tasks: 0 },
    { id: 2, name: 'Plans', list_type: 'board', access: 'owner' },
  ] });
  window.history.replaceState(null, '', '/');
  window.matchMedia = () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} });
  window.alert = vi.fn();
  window.confirm = vi.fn(() => true);
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

test('signed out: no dialog until Sign In is pressed, and it closes again', () => {
  render(<LoginScreen />);
  expect(screen.queryByRole('dialog')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Sign In' }));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button'));
  expect(screen.queryByRole('dialog')).toBeNull();
});

describe('every list has its own address', () => {
  test('opening one shows it, Back closes it, Forward opens it', async () => {
    render(<AuthenticatedApp />);
    fireEvent.click(await screen.findByText('Chores'));
    expect(window.location.pathname).toBe('/list/1');
    await waitFor(() => expect(listOpen()).not.toBeNull());
    window.history.back();
    await waitFor(() => expect(listOpen()).toBeNull());
    expect(window.location.pathname).toBe('/');
    window.history.forward();
    await waitFor(() => expect(listOpen()).not.toBeNull());
  });

  test('a reload keeps the list open, and Close returns to the dashboard', async () => {
    window.history.replaceState(null, '', '/list/1');
    render(<AuthenticatedApp />);
    await waitFor(() => expect(listOpen()).not.toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(window.location.pathname).toBe('/'));
    expect(listOpen()).toBeNull();
  });

  test('a list that is gone says so', async () => {
    window.history.replaceState(null, '', '/list/99');
    render(<AuthenticatedApp />);
    expect(await screen.findByText("This list doesn't exist, or this account can't see it.")).toBeTruthy();
    expect(window.location.pathname).toBe('/');
  });
});

test('a task name on the dashboard opens that task', async () => {
  render(<AuthenticatedApp />);
  fireEvent.click(await screen.findByRole('button', { name: 'Water plants' }));
  expect(await screen.findByRole('heading', { name: 'Edit Task' })).toBeTruthy();
  expect(await screen.findByDisplayValue('Water plants')).toBeTruthy();
});

describe('deleting a list', () => {
  const remove = async () => {
    render(<AuthenticatedApp />);
    fireEvent.click(await screen.findByText('Chores'));
    fireEvent.click(await screen.findByRole('button', { name: /Edit list/ }));
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fireEvent.click(await screen.findByRole('button', { name: 'Delete List' }));
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Chores' })).toBeNull());
  };

  test('Undo brings it back and nothing is deleted', async () => {
    await remove();
    expect(window.confirm).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /^Undo/ }));
    expect(screen.getByRole('heading', { name: 'Chores' })).toBeTruthy();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(deletes()).toEqual([]);
  });

  test('without Undo it is deleted after ten seconds', async () => {
    await remove();
    expect(deletes()).toEqual([]);
    await vi.advanceTimersByTimeAsync(10_500);
    expect(deletes()).toEqual(['/lists/1']);
    expect(screen.queryByRole('button', { name: /^Undo/ })).toBeNull();
  });

  test.each([
    ['reloading or closing the page', () => window.dispatchEvent(new Event('pagehide'))],
    ['signing out', () => cleanup()],
  ])('%s in that time cancels the delete', async (_name, leave) => {
    await remove();
    leave();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(deletes()).toEqual([]);
    cleanup();
    render(<AuthenticatedApp />);
    expect(await screen.findByRole('heading', { name: 'Chores' })).toBeTruthy();
  });

  test('two deletes each keep their own ten seconds and their own Undo', async () => {
    await remove();
    await vi.advanceTimersByTimeAsync(6_000);
    fireEvent.click(screen.getByText('Plans'));
    fireEvent.click(await screen.findByTitle('Board settings'));
    fireEvent.click(await screen.findByRole('button', { name: 'Delete List' }));
    expect(deletes()).toEqual([]);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(deletes()).toEqual(['/lists/1']);
    fireEvent.click(screen.getByRole('button', { name: 'Undo deleting Plans' }));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(deletes()).toEqual(['/lists/1']);
  });

  test('Undo shows the list as it is now, not as it was', async () => {
    await remove();
    api.lists = api.lists.map(l => (l.id === 1 ? { ...l, name: 'Chores, renamed elsewhere' } : l));
    fireEvent.click(screen.getByRole('button', { name: /^Undo/ }));
    expect(await screen.findByRole('heading', { name: 'Chores, renamed elsewhere' })).toBeTruthy();
  });

  test('a list already deleted elsewhere says so and stays gone', async () => {
    api.deleteStatus = 404;
    await remove();
    await vi.advanceTimersByTimeAsync(10_500);
    expect(await screen.findByText('"Chores" was already deleted somewhere else.')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Chores' })).toBeNull();
  });

  test('if the server refuses, the list comes back with a message', async () => {
    api.deleteStatus = 500;
    await remove();
    await vi.advanceTimersByTimeAsync(10_500);
    expect(await screen.findByRole('heading', { name: 'Chores' })).toBeTruthy();
    expect(screen.getByText('"Chores" could not be deleted.')).toBeTruthy();
  });
});

test('only one dialog shows at a time when adding a task', async () => {
  render(<AuthenticatedApp />);
  fireEvent.click(await screen.findByText('Chores'));
  const search = await screen.findByLabelText('Search tasks');
  fireEvent.click(listOpen());
  expect(screen.getByRole('heading', { name: 'Add New Task' })).toBeTruthy();
  expect(search.closest('.modal').style.display).toBe('none');
});

test('new task: name and due date first, the rest behind More options', async () => {
  render(<AuthenticatedApp />);
  fireEvent.click(await screen.findByText('Chores'));
  await waitFor(() => expect(listOpen()).not.toBeNull());
  fireEvent.click(listOpen());
  const more = screen.getByText('More options').closest('details');
  expect(more.open).toBe(false);
  for (const label of ['Task name', 'Due date']) expect(more.contains(screen.getByLabelText(label))).toBe(false);
  for (const label of ['Time of day', 'Minutes it takes', 'Done by, every day', 'Reminder']) expect(more.contains(screen.getByLabelText(label))).toBe(true);
});

test('new list: name and type first, the rest behind More options', async () => {
  render(<AuthenticatedApp />);
  fireEvent.click(await screen.findByRole('button', { name: '+ Add List' }));
  const more = screen.getByText('More options').closest('details');
  expect(more.open).toBe(false);
  expect(document.activeElement).toBe(screen.getByPlaceholderText('List name'));
  expect(more.contains(screen.getByPlaceholderText('List name'))).toBe(false);
  expect(more.contains(screen.getByPlaceholderText('Description'))).toBe(true);
});
