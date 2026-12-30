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

  test('a label the person already has keeps its colour and is counted as skipped', async () => {
    const name = 'Errands';
    await pool.query('DELETE FROM labels WHERE user_id = $1', [FRESH]);
    await post(FRESH, '/api/labels', { name, color: '#111111' });
    const res = await importFor(FRESH, { version: 1,
      labels: [{ id: 1, name, color: '#ff0000' }, { id: 2, name: 'New one', color: '#00ff00' }],
      lists: [{ id: 1, name: 'Labelled', list_type: 'recurring' }],
      templates: [{ id: 1, list_id: 1, name: 'Post letter' }],
      template_labels: [{ template_id: 1, label_id: 1 }] });
    expect(res.status).toBe(200);
    expect(res.body.stats).toMatchObject({ labels: 1, labels_skipped: 1 });

    const data = await exportFor(FRESH);
    const label = data.labels.find(l => l.name === name);
    expect(label.color).toBe('#111111');
    // The imported task still gets the existing label.
    expect(data.template_labels.some(tl => tl.label_id === label.id)).toBe(true);
  });

  test.each([
    ['a comment', { board_comments: [{ id: 1, list_id: 1, card_id: null, body: 'x'.repeat(102_401) }] }, 'body'],
    ['a card title', { board_cards: [{ id: 1, list_id: 1, column_id: 1, title: 'x'.repeat(8193) }] }, 'title'],
    ['a label name', { labels: [{ id: 1, name: 'x'.repeat(2001) }] }, 'name'],
  ])('%s that is too long refuses the whole file and adds nothing', async (_n, extra, field) => {
    const before = (await exportFor(FRESH)).lists.length;
    const res = await importFor(FRESH, { version: 1, lists: [{ id: 1, name: 'Nope', list_type: 'board' }], ...extra });
    expect(res.status).toBe(400);
    expect(res.body.error).toContain(field);
    expect((await exportFor(FRESH)).lists).toHaveLength(before);
  });

  test('a file over 25 MB is refused as too large, but only once signed in', async () => {
    const data = { version: 1, padding: 'x'.repeat(26 * 1024 * 1024) };
    const res = await importFor(FRESH, data);
    expect(res.status).toBe(413);
    expect(res.body.error).toBe('That is too large to send');
    const anon = await request.post('/api/user/import').send({ version: 1, padding: 'x'.repeat(200_000) });
    expect(anon.status).toBe(401);
  });
});

test('the longest texts that can be saved survive export and import', async () => {
  const board2 = await post(STRANGER, '/api/lists', { name: 'Long texts', list_type: 'board' });
  const { columns } = (await request.get(`/api/boards/${board2.id}`).set('Authorization', auth(STRANGER))).body;
  const made = await post(STRANGER, `/api/boards/${board2.id}/cards`, { columnId: columns[0].id, title: 'Long' });
  // As much as fits beside the JSON around it in one 102,400-byte request.
  const fits = 'x'.repeat(102_400 - JSON.stringify({ description: '' }).length);
  const saved = await request.put(`/api/boards/${board2.id}/cards/${made.id}`).set('Authorization', auth(STRANGER)).send({ description: fits });
  expect(saved.status).toBe(200);
  await post(STRANGER, `/api/boards/${board2.id}/cards/${made.id}/comments`, { body: 'x'.repeat(102_400 - JSON.stringify({ body: '' }).length) });

  const res = await importFor(STRANGER, await exportFor(STRANGER));
  expect([res.status, res.body.error]).toEqual([200, undefined]);

  // One character more does not fit in a request at all.
  const over = await request.post(`/api/boards/${board2.id}/cards/${made.id}/comments`).set('Authorization', auth(STRANGER)).send({ body: 'x'.repeat(102_400) });
  expect(over.status).toBe(413);
});
