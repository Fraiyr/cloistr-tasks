// @vitest-environment jsdom
/** The Links section of an open card, against a stub API. */

import React from 'react';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import CardLinks, { linkName } from '../components/CardLinks';
import BoardView from '../components/BoardView';

let links, calls;
const reply = (status, body) => ({ ok: status < 300, status, json: async () => body });
const apiCall = async (url, options = {}) => {
  const method = options.method || 'GET';
  calls.push([method, url, options.body && JSON.parse(options.body)]);
  if (method === 'GET') return links === null ? reply(500, {}) : reply(200, links);
  if (method === 'DELETE') return reply(204, null);
  const body = JSON.parse(options.body);
  return body.url.startsWith('https://') ? reply(201, { id: 9, title: null, ...body }) : reply(400, { error: 'Enter a full web address that starts with https://' });
};
const show = (canWrite) => render(<CardLinks cardId={5} canWrite={canWrite} apiCall={apiCall} onChanged={() => {}} />);

beforeEach(() => { links = [{ id: 1, url: 'https://pages.cloistr.test/naddr1x', title: 'Launch plan' }]; calls = []; });
afterEach(cleanup);

test('a link opens in a new tab without telling the site where it came from', async () => {
  show(false);
  const a = await screen.findByRole('link', { name: /Launch plan/ });
  expect(a.href).toBe('https://pages.cloistr.test/naddr1x');
  expect(a.target).toBe('_blank');
  expect(a.rel).toBe('noopener noreferrer');
  // A reader can follow links, not change them.
  expect(screen.queryByRole('button')).toBeNull();
});

test('adding a link warns that the board sees the title, and shows it at once', async () => {
  show(true);
  fireEvent.click(await screen.findByRole('button', { name: '+ Add link' }));
  expect(screen.getByText('Everyone on this board will see the title and address.')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Web address'), { target: { value: 'https://site.test/a' } });
  fireEvent.change(screen.getByLabelText('Title (optional)'), { target: { value: 'Notes' } });
  fireEvent.click(screen.getByRole('button', { name: 'Add' }));
  expect(await screen.findByRole('link', { name: /Notes/ })).toBeTruthy();
  expect(calls).toContainEqual(['POST', '/cards/5/links', { url: 'https://site.test/a', title: 'Notes' }]);
});

test('a refused address shows why and keeps what was typed', async () => {
  show(true);
  fireEvent.click(await screen.findByRole('button', { name: '+ Add link' }));
  fireEvent.change(screen.getByLabelText('Web address'), { target: { value: 'pages' } });
  fireEvent.click(screen.getByRole('button', { name: 'Add' }));
  expect(await screen.findByText('Enter a full web address that starts with https://')).toBeTruthy();
  expect(screen.getByLabelText('Web address').value).toBe('pages');
});

test('removing a link', async () => {
  show(true);
  fireEvent.click(await screen.findByRole('button', { name: 'Remove link Launch plan' }));
  await waitFor(() => expect(screen.queryByRole('link')).toBeNull());
  expect(calls).toContainEqual(['DELETE', '/cards/5/links/1', undefined]);
});

test('links that fail to load are not shown as none', async () => {
  links = null;
  show(true);
  expect(await screen.findByText('Links could not be loaded.')).toBeTruthy();
});

test('a link without a title is named after where it goes', () => {
  const here = 'tasks.cloistr.xyz';
  expect(linkName({ url: 'https://pages.cloistr.xyz/naddr1x' }, here)).toBe('Pages document');
  expect(linkName({ url: 'https://space.cloistr.xyz/threads/1' }, here)).toBe('Space thread');
  expect(linkName({ url: 'https://space.cloistr.xyz/projects/1' }, here)).toBe('space.cloistr.xyz');
  expect(linkName({ url: 'https://pages.evil.test/x' }, here)).toBe('pages.evil.test');
  expect(linkName({ url: 'https://pages.cloistr.xyz/x', title: 'Mine' }, here)).toBe('Mine');
});

test('adding a link keeps the card open, with unsaved edits, and updates its count on the board', async () => {
  let count = 0;
  const board = async (url, options = {}) => {
    if (url === '/boards/2') {
      return reply(200, { access: 'owner', tags: [], columns: [{ id: 1, name: 'To Do', cards: [{ id: 5, column_id: 1, title: 'Launch', tags: [], link_count: count }] }] });
    }
    if (url === '/cards/5/links') {
      if (options.method === 'POST') { count = 1; return reply(201, { id: 9, ...JSON.parse(options.body) }); }
      return reply(200, []);
    }
    return reply(200, []);
  };
  render(<BoardView list={{ id: 2, name: 'Plans', list_type: 'board', access: 'owner' }} apiCall={board} user={{ pubkey: 'a'.repeat(64) }} onClose={() => {}} />);
  fireEvent.click(await screen.findByText('Launch'));
  fireEvent.change(screen.getByPlaceholderText('Card title'), { target: { value: 'Launch, edited' } });
  fireEvent.click(await screen.findByRole('button', { name: '+ Add link' }));
  fireEvent.change(screen.getByLabelText('Web address'), { target: { value: 'https://site.test/a' } });
  fireEvent.click(screen.getAllByRole('button', { name: 'Add' }).at(-1));
  expect(await screen.findByTitle('1 link')).toBeTruthy();
  expect(screen.getByPlaceholderText('Card title').value).toBe('Launch, edited');
});
