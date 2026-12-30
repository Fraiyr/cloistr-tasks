// @vitest-environment jsdom
/**
 * A board's settings. An admin could not save them, because the page always
 * sent the visibility, which only the owner may change; and a board was shown
 * as "Recurring Tasks", with a type that would have turned it into a list.
 */
import React from 'react';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import EditListModal from '../components/EditListModal';
import BoardView from '../components/BoardView';

let sent;
const open = (list) => {
  sent = [];
  const apiCall = async (_url, o = {}) => { if (o.method === 'PUT') sent.push(JSON.parse(o.body)); return { ok: true, status: 200, json: async () => [] }; };
  render(<EditListModal list={{ id: 3, name: 'Plans', ...list }} apiCall={apiCall} user={{ pubkey: 'a'.repeat(64) }} onClose={() => {}} onSave={() => {}} onDelete={() => {}} />);
};
const save = async () => { fireEvent.submit(document.querySelector('form')); await waitFor(() => expect(sent).toHaveLength(1)); return sent[0]; };
afterEach(cleanup);

test('an admin saves without touching visibility, and is not offered it', async () => {
  open({ list_type: 'board', access: 'admin', visibility: 'public' });
  expect(screen.queryByText('Visibility')).toBeNull();
  fireEvent.change(screen.getByPlaceholderText('List name'), { target: { value: 'Plans 2' } });
  expect(await save()).toEqual({ name: 'Plans 2', clear: [] });
});

test('the owner still sets visibility', async () => {
  open({ list_type: 'board', access: 'owner', visibility: 'public' });
  fireEvent.change(screen.getByDisplayValue(/^Public/), { target: { value: 'private' } });
  expect(await save()).toEqual({ visibility: 'private', clear: [] });
});

test('a board is not offered a list type or a reset; a list is', () => {
  open({ list_type: 'board', access: 'owner' });
  expect(screen.queryByText('List Type')).toBeNull();
  expect(screen.queryByText('Reset frequency')).toBeNull();
  cleanup();
  open({ list_type: 'recurring', access: 'owner' });
  expect(screen.queryByText('List Type')).not.toBeNull();
  expect(screen.queryByText('Reset frequency')).not.toBeNull();
});

test('only what was changed is sent, and a refresh behind the window keeps what was typed', async () => {
  const list = { id: 3, name: 'Chores', list_type: 'recurring', access: 'owner', description: 'daily', custom_reset_days: ['monday'], reset_days: 'custom' };
  sent = [];
  const apiCall = async (_url, o = {}) => { if (o.method === 'PUT') sent.push(JSON.parse(o.body)); return { ok: true, status: 200, json: async () => [] }; };
  const ui = (l) => <EditListModal list={l} apiCall={apiCall} user={{ pubkey: 'a'.repeat(64) }} onClose={() => {}} onSave={() => {}} onDelete={() => {}} />;
  const { rerender } = render(ui(list));
  fireEvent.click(screen.getByLabelText('Friday'));
  rerender(ui({ ...list, name: 'Renamed by someone else' }));
  expect(await save()).toEqual({ custom_reset_days: ['monday', 'friday'], clear: [] });
});

test('emptying the description says so; leaving it blank does not', async () => {
  open({ list_type: 'board', access: 'owner', description: 'for spring' });
  fireEvent.change(screen.getByPlaceholderText('Description'), { target: { value: '' } });
  expect((await save()).clear).toEqual(['description']);
  cleanup();
  open({ list_type: 'board', access: 'owner' });
  expect((await save()).clear).toEqual([]);
});

test.each([['owner', true], ['admin', true], ['write', false], ['read', false]])('%s sees the settings button: %s', async (access, shown) => {
  const apiCall = async (url) => ({ ok: true, status: 200, json: async () => (url === '/boards/3' ? { access, tags: [], columns: [{ id: 1, name: 'To Do', cards: [] }] } : []) });
  render(<BoardView list={{ id: 3, name: 'Plans', list_type: 'board', access }} apiCall={apiCall} user={{ pubkey: 'a'.repeat(64) }} onClose={() => {}} />);
  await screen.findByText('To Do');
  expect(!!screen.queryByTitle('Board settings')).toBe(shown);
});
