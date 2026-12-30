/**
 * "You own your data" is met by export: it must hold everything a person can
 * see, no more, and an import must bring it back.
 */

import supertest from 'supertest';
import jwt from 'jsonwebtoken';
import { nip19 } from 'nostr-tools';

import './setup.js';

import { initializeDatabase, createPool } from '../../database/init.js';
import { app, setPool } from '../../server.js';

const [OWNER, WRITER, READER, STRANGER, FRESH] = ['1a', '2b', '3c', '4d', '5e'].map(x => x.repeat(32));
const auth = (u) => `Bearer ${jwt.sign({ pubkey: u }, process.env.JWT_SECRET, { expiresIn: '1h' })}`;

let pool, request, board, card;

const post = async (user, url, body, status = 201) => {
  const res = await request.post(url).set('Authorization', auth(user)).send(body);
  expect([url, res.status]).toEqual([url, status]);
  return res.body;
};
const exportFor = async (user) => {
  const res = await request.get('/api/user/export').set('Authorization', auth(user));
  expect(res.status).toBe(200);
  return res.body;
};
const importFor = (user, data) => request.post('/api/user/import').set('Authorization', auth(user)).send(data);

beforeAll(async () => {
  await initializeDatabase();
  pool = createPool(process.env.DB_NAME);
  setPool(pool);
  request = supertest(app);
  // Start clean when the database is reused between runs.
  await pool.query('DELETE FROM task_lists WHERE user_id = ANY($1)', [[OWNER, WRITER, READER, STRANGER, FRESH]]);
  for (const u of [OWNER, WRITER, READER, STRANGER, FRESH]) {
    await request.get('/api/lists').set('Authorization', auth(u));
  }

  board = await post(OWNER, '/api/lists', { name: 'Shared board', list_type: 'board' });
  await post(OWNER, `/api/lists/${board.id}/shares`, { pubkey: WRITER, permission: 'write' });
  await post(OWNER, `/api/lists/${board.id}/shares`, { pubkey: READER, permission: 'read' });
  const { columns } = (await request.get(`/api/boards/${board.id}`).set('Authorization', auth(OWNER))).body;
  card = await post(WRITER, `/api/boards/${board.id}/cards`, { columnId: columns[0].id, title: 'Opened by writer', dueDate: '2027-03-01' });
  await post(WRITER, `/api/boards/${board.id}/cards/${card.id}/comments`, { body: 'first' });
  await post(OWNER, `/api/boards/${board.id}/cards/${card.id}/comments`, { body: 'second' });
  await post(OWNER, '/api/lists', { name: 'Private board', list_type: 'board' });
}, 30_000);

afterAll(async () => { if (pool) await pool.end(); });

describe('what an export holds', () => {
  test('the owner gets comments with authors, who opened each card, and who it is shared with', async () => {
    const data = await exportFor(OWNER);
    expect(data.board_comments.map(c => [c.body, c.author_pubkey])).toEqual([['first', WRITER], ['second', OWNER]]);
    const exported = data.board_cards.find(c => c.title === 'Opened by writer');
    expect(exported.author_pubkey).toBe(WRITER);
    expect(exported.due_date).toBe('2027-03-01');
    expect(data.shares.map(s => [s.pubkey, s.permission]).sort()).toEqual([[WRITER, 'write'], [READER, 'read']].sort());
  });

  test('a member gets the board they are on, but not who else is on it, nor the owner\'s other boards', async () => {
    const data = await exportFor(READER);
    expect(data.lists.map(l => [l.name, l.access, l.owner_pubkey])).toEqual([['Shared board', 'read', OWNER]]);
    expect(data.board_cards.map(c => c.title)).toEqual(['Opened by writer']);
    expect(data.board_comments).toHaveLength(2);
    expect(data.shares).toEqual([]);
  });

  test('someone with no access gets nothing', async () => {
    const data = await exportFor(STRANGER);
    expect(data.lists).toEqual([]);
    expect(data.board_cards).toEqual([]);
    expect(data.board_comments).toEqual([]);
    expect(data.shares).toEqual([]);
  });
});

describe('importing it back', () => {
  test('cards, openers and comments return; other people\'s words are marked, and nobody is re-invited', async () => {
    const res = await importFor(FRESH, await exportFor(OWNER));
    expect(res.status).toBe(200);
    expect(res.body.stats.comments).toBe(2);
    expect(res.body.stats.shares_not_restored).toBe(2);

    const again = await exportFor(FRESH);
    const back = again.board_cards.find(c => c.title === 'Opened by writer');
    expect(back.author_pubkey).toBe(WRITER);
    expect(back.due_date).toBe('2027-03-01');
    expect(again.board_comments.map(c => c.body)).toEqual(['first', 'second']);
    // A file can claim anything, so an imported comment is never signed as someone else.
    for (const c of again.board_comments) expect(c.author_pubkey).toBe(FRESH);
    expect(again.board_comments[0].author_label).toContain(nip19.npubEncode(WRITER));
    expect(again.shares).toEqual([]);
  });

  test('a finished task in a completion list does not come back unfinished', async () => {
    const list = await post(STRANGER, '/api/lists', { name: 'Once', list_type: 'completion' });
    const task = await post(STRANGER, `/api/lists/${list.id}/templates`, { name: 'Renew passport' });
    await pool.query(`UPDATE tasks SET reset_date = CURRENT_DATE - 5, completed_at = NOW() - INTERVAL '5 days' WHERE template_id = $1`, [task.id]);
    expect((await importFor(STRANGER, await exportFor(STRANGER))).status).toBe(200);

    const lists = (await request.get('/api/lists').set('Authorization', auth(STRANGER))).body;
    const copy = lists.find(l => l.name === 'Once' && l.id !== list.id);
    const tasks = (await request.get(`/api/lists/${copy.id}/tasks`).set('Authorization', auth(STRANGER))).body;
    expect(tasks).toEqual([]);
  });

  test('a backup bigger than 100 KB imports', async () => {
    const data = { version: 1, lists: [{ id: 1, name: 'Big', list_type: 'recurring' }],
      templates: Array.from({ length: 300 }, (_, i) => ({ id: i + 1, list_id: 1, name: `Task ${i}`, description: 'x'.repeat(1000) })) };
    const res = await importFor(FRESH, data);
    expect(res.status).toBe(200);
    expect(res.body.stats.templates).toBe(300);
  });
});
