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

describe.each([['null', null], ['an empty string', '']])('%s', (_name, blank) => {
  test('clears a card\'s assignee, due date and description', async () => {
    const card = await add({ assigneePubkey: MEMBER, dueDate: '2027-01-05', description: 'words' });
    expect(card.assignee_pubkey).toBe(MEMBER);
    const res = await save(card, { assigneePubkey: blank, dueDate: blank, description: blank });
    expect(res.body).toMatchObject({ assignee_pubkey: null, due_date: null, description: null, title: 'Launch' });
  });

  test('clears a list\'s description', async () => {
    await call('put', '/lists/' + board, { description: 'for spring' });
    expect((await call('put', '/lists/' + board, { description: blank })).body).toMatchObject({ description: null, name: 'Plans' });
  });
});

test('a field that is left out keeps its value', async () => {
  const card = await add({ assigneePubkey: MEMBER, dueDate: '2027-01-05', description: 'words', priority: 2 });
  const res = await save(card, { title: 'Launch day' });
  const { access, updated_at, ...before } = card;
  expect(res.body).toMatchObject({ ...before, title: 'Launch day' });
  await call('put', '/lists/' + board, { description: 'kept' });
  expect((await call('put', '/lists/' + board, { name: 'Plans' })).body.description).toBe('kept');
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
