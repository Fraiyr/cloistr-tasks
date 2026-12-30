/**
 * Emptying a field has to stick, and an npub has to become the person.
 *
 * Found on production 2026-12-29: removing a card's assignee or due date looked
 * saved but the old value came back, and a card assigned by npub kept the npub
 * as text, so it never showed up among that person's cards.
 */

import supertest from 'supertest';
import jwt from 'jsonwebtoken';
import { nip19 } from 'nostr-tools';

import './setup.js';

import { initializeDatabase, createPool } from '../../database/init.js';
import { app, setPool } from '../../server.js';

const OWNER = 'c7'.repeat(32), MEMBER = 'c8'.repeat(32);
const call = (method, path, body, who = OWNER) => supertest(app)[method]('/api' + path)
  .set('Authorization', `Bearer ${jwt.sign({ pubkey: who }, process.env.JWT_SECRET, { expiresIn: '1h' })}`).send(body);
let pool, board, column;

beforeAll(async () => {
  await initializeDatabase();
  pool = createPool(process.env.DB_NAME);
  setPool(pool);
  board = (await call('post', '/lists', { name: 'Plans', list_type: 'board', description: 'for spring' })).body.id;
  column = (await call('get', '/boards/' + board)).body.columns[0].id;
});
afterAll(async () => {
  await pool.query('DELETE FROM users WHERE id = ANY($1)', [[OWNER, MEMBER]]);
  await pool.end();
});

const add = async (more) => (await call('post', `/boards/${board}/cards`, { columnId: column, title: 'Launch', ...more })).body;
const save = (card, body) => call('put', `/boards/${board}/cards/${card.id}`, body);

test('naming a field in clear empties it, and only it', async () => {
  const card = await add({ assigneePubkey: MEMBER, dueDate: '2027-01-05', description: 'words' });
  const one = await save(card, { dueDate: '', clear: ['dueDate'] });
  expect(one.body).toMatchObject({ due_date: null, assignee_pubkey: MEMBER, description: 'words' });
  const all = await save(card, { clear: ['assigneePubkey', 'description', 'title', 'id'] });
  expect(all.body).toMatchObject({ assignee_pubkey: null, description: null, title: 'Launch', id: card.id });
  await call('put', '/lists/' + board, { description: 'for spring' });
  expect((await call('put', '/lists/' + board, { clear: ['description'] })).body).toMatchObject({ description: null, name: 'Plans' });
});

// A page from before `clear` existed sends every field on each save, blank if it
// was blank when the page loaded.
test.each([['left out', undefined], ['null, as an older tab sends', null], ['an empty string', '']])(
  'a field that is %s keeps its value', async (_name, blank) => {
    const card = await add({ assigneePubkey: MEMBER, dueDate: '2027-01-05', description: 'words', priority: 2 });
    const res = await save(card, { title: 'Launch day', description: blank, dueDate: blank, assigneePubkey: blank });
    const { access, updated_at, ...before } = card;
    expect(res.body).toMatchObject({ ...before, title: 'Launch day' });
    await call('put', '/lists/' + board, { description: 'kept' });
    expect((await call('put', '/lists/' + board, { name: 'Plans', description: blank })).body.description).toBe('kept');
  });

describe('who can save a board\'s settings', () => {
  const body = { name: 'Plans', description: 'new', list_type: 'board' };
  const as = async (permission) => {
    await call('delete', `/lists/${board}/shares/${MEMBER}`);
    if (permission) await call('post', `/lists/${board}/shares`, { pubkey: MEMBER, permission });
  };
  test.each([['admin', 200], ['write', 403], ['read', 403], [null, 404]])('%s gets %i', async (permission, status) => {
    await call('put', '/lists/' + board, { description: 'old' });
    await as(permission);
    expect((await call('put', '/lists/' + board, body, MEMBER)).status).toBe(status);
    const now = (await call('get', '/lists')).body.find(l => l.id === board);
    expect(now.description).toBe(status === 200 ? 'new' : 'old');
  });
  test('an admin still cannot change who may see the board', async () => {
    await as('admin');
    expect((await call('put', '/lists/' + board, { ...body, visibility: 'public' }, MEMBER)).status).toBe(403);
  });
});

test.each([[''], ['   '], [null]])('a card title of %j is refused and changes nothing', async (title) => {
  const card = await add({});
  const res = await save(card, { title, description: 'new' });
  expect(res.status).toBe(400);
  expect(res.body.error).toBe('Card title is required');
  expect((await save(card, {})).body).toMatchObject({ title: 'Launch', description: null });
});

test('an npub is stored as the person\'s key, and the card is among theirs', async () => {
  await call('post', `/lists/${board}/shares`, { pubkey: MEMBER, permission: 'read' });
  const npub = nip19.npubEncode(MEMBER);
  const made = await add({ assigneePubkey: npub }), saved = await add({});
  expect(made.assignee_pubkey).toBe(MEMBER);
  expect((await save(saved, { assigneePubkey: ` ${npub} ` })).body.assignee_pubkey).toBe(MEMBER);
  const theirs = (await call('get', '/cards?assignee=me', undefined, MEMBER)).body.map(c => c.id);
  expect(theirs).toEqual(expect.arrayContaining([made.id, saved.id]));
});

test('a cut-off npub is refused and changes nothing', async () => {
  const card = await add({ assigneePubkey: MEMBER });
  const res = await save(card, { assigneePubkey: nip19.npubEncode(OWNER).slice(0, 40) });
  expect(res.status).toBe(400);
  expect(res.body.error).toMatch(/not valid/);
  expect((await save(card, {})).body.assignee_pubkey).toBe(MEMBER);
});
