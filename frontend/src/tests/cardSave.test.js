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

test('a card saved earlier with an npub is corrected on its next save', async () => {
  open({ assignee_pubkey: nip19.npubEncode(THEM) });
  fireEvent.change(screen.getByPlaceholderText('Card title'), { target: { value: 'Launch day' } });
  save();
  await waitFor(() => expect(saved).toHaveLength(1));
  expect(saved[0]).toEqual({ title: 'Launch day', assigneePubkey: THEM, clear: [] });
});

test('a blank title is refused with a reason', async () => {
  open();
  fireEvent.change(screen.getByPlaceholderText('Card title'), { target: { value: ' ' } });
  save();
  expect((await screen.findByRole('alert')).textContent).toBe('A card needs a title.');
  expect(saved).toEqual([]);
});

test('something that is not a key is refused with a reason', async () => {
  open();
  fireEvent.change(assignee(), { target: { value: 'npub1tooshort' } });
  save();
  expect((await screen.findByRole('alert')).textContent).toMatch(/not a valid npub/);
  expect(saved).toEqual([]);
});

test('clearing the assignee and due date says so', async () => {
  open({ assignee_pubkey: THEM, due_date: '2027-01-05', description: 'words' });
  fireEvent.click(screen.getByText('Clear'));
  fireEvent.change(document.querySelector('input[type=date]'), { target: { value: '' } });
  save();
  await waitFor(() => expect(saved).toHaveLength(1));
  expect(saved[0].clear.sort()).toEqual(['assigneePubkey', 'dueDate']);
});

test('only what was changed is sent, so another person\'s edits survive', async () => {
  open({ description: 'words' });
  const title = screen.getByPlaceholderText('Card title');
  fireEvent.change(title, { target: { value: 'Launch day' } });
  save();
  await waitFor(() => expect(onCardUpdated).toHaveBeenCalled());
  expect(saved[0]).toEqual({ title: 'Launch day', clear: [] });
  // And measured from the last save, not from when the card was opened.
  fireEvent.change(title, { target: { value: 'Launch' } });
  save();
  await waitFor(() => expect(saved).toHaveLength(2));
  expect(saved[1]).toEqual({ title: 'Launch', clear: [] });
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

test.each([
  ['someone else', 'c'.repeat(64), /Imported from a file\. It says npub1.* opened this card; that is not verified\./],
  ['the importer', 'a'.repeat(64), /^Imported from a file\.$/],
])('an imported card is marked when its file names %s', (_name, imported_author_pubkey, text) => {
  open({ author_pubkey: 'a'.repeat(64), imported_author_pubkey });
  expect(document.querySelector('.board-card-imported').textContent).toMatch(text);
});

test('a card made in Tasks has no such mark', () => {
  open({ author_pubkey: THEM, imported_author_pubkey: null });
  expect(document.querySelector('.board-card-imported')).toBeNull();
});
