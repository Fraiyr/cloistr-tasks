// @vitest-environment jsdom
/** Saving a card: assigning by npub, clearing fields, and saying when it failed. */
import React from 'react';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { nip19 } from 'nostr-tools';
import { vi } from 'vitest';
import BoardCardModal from '../components/BoardCardModal';

const THEM = 'b'.repeat(64);
let status, saved, onCardUpdated;
const apiCall = async (url, o = {}) => {
  if (o.method === 'PUT') saved.push(JSON.parse(o.body));
  return { ok: o.method !== 'PUT' || status < 300, status, json: async () => [] };
};
const open = (card = {}) => render(
  <BoardCardModal card={{ id: 5, title: 'Launch', column_id: 1, ...card }} columns={[{ id: 1, name: 'To Do' }]} listId={2}
    access="owner" boardTags={[]} apiCall={apiCall} user={{ pubkey: 'a'.repeat(64) }} onClose={() => {}} onCardUpdated={onCardUpdated} onBoardChanged={() => {}} />,
);
const assignee = () => screen.getByPlaceholderText(/hex or npub/);
const save = () => fireEvent.click(screen.getByText('Save Changes'));

beforeEach(() => { status = 200; saved = []; onCardUpdated = vi.fn(); });
afterEach(cleanup);

test('an npub is sent as the key', async () => {
  open();
  fireEvent.change(assignee(), { target: { value: nip19.npubEncode(THEM) } });
  save();
  await waitFor(() => expect(saved).toHaveLength(1));
  expect(saved[0].assigneePubkey).toBe(THEM);
});

test('something that is not a key is refused with a reason', async () => {
  open();
  fireEvent.change(assignee(), { target: { value: 'npub1tooshort' } });
  save();
  expect((await screen.findByRole('alert')).textContent).toMatch(/not a valid npub/);
  expect(saved).toEqual([]);
});

test('clearing the assignee and due date sends blanks', async () => {
  open({ assignee_pubkey: THEM, due_date: '2027-01-05' });
  fireEvent.click(screen.getByText('Clear'));
  fireEvent.change(document.querySelector('input[type=date]'), { target: { value: '' } });
  save();
  await waitFor(() => expect(saved).toHaveLength(1));
  expect(saved[0]).toMatchObject({ assigneePubkey: null, dueDate: null });
});

test('a failed save says so and keeps the changes', async () => {
  status = 500;
  open();
  fireEvent.change(screen.getByPlaceholderText('Card title'), { target: { value: 'Launch day' } });
  save();
  expect((await screen.findByRole('alert')).textContent).toMatch(/not saved/);
  expect(screen.getByPlaceholderText('Card title').value).toBe('Launch day');
  expect(screen.getByText('Save Changes')).toBeTruthy();
  expect(onCardUpdated).not.toHaveBeenCalled();
});
