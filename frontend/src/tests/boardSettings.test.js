// @vitest-environment jsdom
/**
 * A board's settings. An admin could not save them, because the page always
 * sent the visibility, which only the owner may change; and a board was shown
 * as "Recurring Tasks", with a type that would have turned it into a list.
 */
import React from 'react';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import EditListModal from '../components/EditListModal';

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
  const body = await save();
  expect(body).toMatchObject({ name: 'Plans', list_type: 'board' });
  expect(body).not.toHaveProperty('visibility');
});

test('the owner still sets visibility', async () => {
  open({ list_type: 'board', access: 'owner', visibility: 'public' });
  expect(screen.queryByText('Visibility')).not.toBeNull();
  expect((await save()).visibility).toBe('public');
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
