// @vitest-environment jsdom
/**
 * Sharing a board and tagging a card, through the real BoardView.
 *
 * "Add" in Contributors sat in a form inside the settings form, so a browser
 * reloaded the page instead of sharing. jsdom does not reproduce the reload,
 * so the nesting itself is checked here.
 */

import React from 'react';
import { render, screen, fireEvent, waitFor, cleanup, within } from '@testing-library/react';
import { vi } from 'vitest';
import BoardView from '../components/BoardView';
import EditListModal from '../components/EditListModal';

const ME = 'a'.repeat(64), THEM = 'b'.repeat(64);
const reply = (status, body) => ({ ok: status < 300, status, json: async () => body });
let calls, shares, tags, tagStatus;

const apiCall = async (url, options = {}) => {
  const method = options.method || 'GET';
  const body = options.body && JSON.parse(options.body);
  calls.push([method, url, body]);
  if (url.endsWith('/shares') && method === 'GET') return reply(200, shares);
  if (url.endsWith('/shares')) {
    shares = [...shares.filter(s => s.pubkey !== body.pubkey), { id: 1, ...body }];
    return reply(201, shares[0]);
  }
  if (url.includes('/shares/')) { shares = []; return reply(204, null); }
  if (url === '/boards/2/tags') {
    if (tagStatus !== 201) return reply(tagStatus, { error: 'A tag with that name already exists on this board' });
    tags = [...tags, { id: 8, ...body }];
    return reply(201, tags.at(-1));
  }
  if (url === '/boards/2') return reply(200, { access: 'owner', tags, columns: [{ id: 1, name: 'To Do', cards: [{ id: 5, column_id: 1, title: 'Launch', tags: [] }] }] });
  return reply(200, []);
};
const sent = (method) => calls.filter(([m]) => m === method);

beforeEach(() => { calls = []; shares = []; tags = []; tagStatus = 201; window.confirm = () => true; window.alert = vi.fn(); });
afterEach(cleanup);

const board = { id: 2, name: 'Plans', list_type: 'board', access: 'owner', visibility: 'private' };
const showBoard = () => render(<BoardView list={board} apiCall={apiCall} user={{ pubkey: ME }} onClose={() => {}} />);

describe('sharing from the settings window', () => {
  const openSettings = async () => {
    showBoard();
    fireEvent.click(await screen.findByTitle('Board settings'));
    return screen.findByPlaceholderText(/Pubkey/);
  };

  test('no form sits inside another form', async () => {
    await openSettings();
    expect(document.querySelector('form form')).toBeNull();
  });

  test.each([
    ['Add', (input) => fireEvent.click(within(input.parentElement).getByRole('button', { name: 'Add' }))],
    ['Enter', (input) => fireEvent.keyDown(input, { key: 'Enter' })],
  ])('%s shares the board and leaves the settings open and unsaved', async (_name, press) => {
    const input = await openSettings();
    fireEvent.change(input, { target: { value: THEM } });
    press(input);
    expect(await screen.findByTitle('Remove contributor')).toBeTruthy();
    expect(sent('POST')).toEqual([['POST', '/lists/2/shares', { pubkey: THEM, permission: 'write' }]]);
    expect(sent('PUT')).toEqual([]);
    expect(screen.getByRole('heading', { name: 'Contributors' })).toBeTruthy();
  });

  test('removing someone does not also save the settings', async () => {
    shares = [{ id: 1, pubkey: THEM, permission: 'read' }];
    await openSettings();
    const button = await screen.findByTitle('Remove contributor');
    expect(button.type).toBe('button');
    fireEvent.click(button);
    await waitFor(() => expect(screen.queryByTitle('Remove contributor')).toBeNull());
    expect(sent('DELETE')).toHaveLength(1);
    expect(sent('PUT')).toEqual([]);
  });

  test('a list can be shared too, not only a board', async () => {
    render(<EditListModal list={{ id: 3, name: 'Chores', list_type: 'recurring', access: 'owner' }} user={{ pubkey: ME }} apiCall={apiCall} onClose={() => {}} onSave={() => {}} onDelete={() => {}} />);
    expect(await screen.findByPlaceholderText(/Pubkey/)).toBeTruthy();
  });
});

describe('tags on a card', () => {
  const makeTag = async (name) => {
    showBoard();
    fireEvent.click(await screen.findByText('Launch'));
    fireEvent.click(await screen.findByRole('button', { name: 'Manage Tags' }));
    fireEvent.change(screen.getByPlaceholderText('New tag name...'), { target: { value: name } });
    fireEvent.click(screen.getByRole('button', { name: 'Create' }));
  };

  test('a new tag can be put on the card straight away', async () => {
    await makeTag('urgent');
    await waitFor(() => expect(document.querySelector('.board-card-tag-select')).not.toBeNull());
    expect(within(document.querySelector('.board-card-tag-select')).getByRole('option', { name: 'urgent' })).toBeTruthy();
    expect(screen.getByPlaceholderText('Card title')).toBeTruthy();
  });

  test('a name already in use says so', async () => {
    tagStatus = 409;
    await makeTag('urgent');
    expect(await screen.findByText('A tag with that name already exists on this board')).toBeTruthy();
  });
});
