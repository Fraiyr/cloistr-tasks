/**
 * Importing a file twice, a large file, and two processes starting at once.
 */

import { execFile } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';
import supertest from 'supertest';
import jwt from 'jsonwebtoken';

import './setup.js';

import { initializeDatabase, createPool } from '../../database/init.js';
import { app, setPool } from '../../server.js';

const ME = 'ea'.repeat(32), THEM = 'eb'.repeat(32);
const auth = (who) => `Bearer ${jwt.sign({ pubkey: who }, process.env.JWT_SECRET, { expiresIn: '1h' })}`;
const send = (file, who = ME, query = '') => supertest(app).post('/api/user/import' + query).set('Authorization', auth(who)).send(file);
const get = async (route, who = ME) => (await supertest(app).get('/api' + route).set('Authorization', auth(who))).body;
let pool;

beforeAll(async () => {
  await initializeDatabase();
  pool = createPool(process.env.DB_NAME);
  setPool(pool);
  for (const who of [ME, THEM]) {
    await pool.query('INSERT INTO users (id, pubkey, last_login) VALUES ($1, $1, NOW()) ON CONFLICT (id) DO NOTHING', [who]);
    await pool.query('INSERT INTO user_settings (user_id) VALUES ($1) ON CONFLICT DO NOTHING', [who]);
  }
});
afterAll(async () => {
  await pool.query('DELETE FROM users WHERE id = ANY($1)', [[ME, THEM]]);
  await pool.end();
});

describe('the same file again', () => {
  const file = { version: 1, lists: [{ id: 1, name: 'Trip', list_type: 'recurring' }], templates: [{ id: 1, list_id: 1, name: 'Pack' }] };
  const copies = async (who) => (await get('/lists', who)).filter(l => l.name === 'Trip');

  test('is not added a second time while its list is there, unless asked for', async () => {
    expect((await send(file)).status).toBe(200);
    const again = await send(file);
    expect(again.status).toBe(409);
    expect(again.body.error).toMatch(/already imported this file/);
    expect(await copies()).toHaveLength(1);
    expect((await send(file, ME, '?again=1')).status).toBe(200);
    expect(await copies()).toHaveLength(2);
  });

  test('comes back once its lists were deleted', async () => {
    for (const l of await copies()) await supertest(app).delete('/api/lists/' + l.id).set('Authorization', auth(ME));
    expect((await send(file)).status).toBe(200);
    expect(await copies()).toHaveLength(1);
  });

  test('is new for someone else, and a changed file is new for the same person', async () => {
    expect((await send(file, THEM)).status).toBe(200);
    expect((await send({ ...file, lists: [{ ...file.lists[0], name: 'Trip 2' }] })).status).toBe(200);
  });

  test('is not remembered when the import failed', async () => {
    const bad = { version: 1, lists: [{ id: 1, name: 'Bad', list_type: 'recurring' }], templates: [{ id: 1, list_id: 1, name: 'x', due_date: 'not a date' }] };
    expect((await send(bad)).status).toBe(500);
    expect((await send(bad)).status).toBe(500);
    expect((await get('/lists')).some(l => l.name === 'Bad')).toBe(false);
  });
});

test('everything stays joined up across batches', async () => {
  const n = 2500;
  const each = (f) => Array.from({ length: n }, (_, i) => f(i + 1));
  const res = await send({
    version: 1,
    lists: [{ id: 1, name: 'Big list', list_type: 'recurring' }, { id: 2, name: 'Big board', list_type: 'board' }, { id: 3, name: 'Bare board', list_type: 'board' }],
    labels: [{ id: 5, name: 'big', color: '#111111' }, { id: 6, name: 'big', color: '#222222' }],
    templates: [...each(i => ({ id: i, list_id: 1, name: 'task ' + i, sort_order: i })), { id: n + 1, list_id: 1, name: 'child', parent_template_id: n }, { id: n + 2, list_id: 99, name: 'lost' }],
    template_labels: [{ template_id: n, label_id: 6 }, { template_id: n, label_id: 5 }],
    task_history: each(i => ({ template_id: i, reset_date: '2026-01-02', completed_at: i % 2 ? '2026-01-02T09:00:00Z' : null })),
    board_columns: [{ id: 7, list_id: 2, name: 'Doing', sort_order: 1 }, { id: 8, list_id: 2, name: 'Done', sort_order: 2 }],
    board_tags: [{ id: 1, list_id: 2, name: 'hot', color: '#ff0000' }, { id: 2, list_id: 2, name: 'hot', color: '#00ff00' }],
    board_cards: each(i => ({ id: i, list_id: 2, column_id: i % 2 ? 7 : 8, title: 'card ' + i, sort_order: i })),
    board_card_tags: [{ card_id: n, tag_id: 1 }, { card_id: n, tag_id: 2 }],
    board_checklists: [{ card_id: n, text: 'step', done: true, sort_order: 1 }],
    board_comments: each(i => ({ id: i, list_id: 2, card_id: n, body: 'note ' + i, parent_comment_id: i > 1 ? 1 : 2 })),
  });
  expect(res.body.stats).toEqual({
    lists: 3, templates: n + 1, labels: 1, labels_skipped: 1, board_columns: 2, board_cards: n, comments: n, shares_not_restored: 0,
  });
  const lists = await get('/lists');
  const id = (name) => lists.find(l => l.name === name).id;

  const { rows: [last] } = await pool.query(`
    SELECT t.id, (SELECT name FROM task_templates c WHERE c.parent_template_id = t.id) AS child,
           (SELECT array_agg(l.name) FROM task_template_labels tl JOIN labels l ON l.id = tl.label_id WHERE tl.template_id = t.id) AS labels
    FROM task_templates t WHERE t.list_id = $1 AND t.name = $2`, [id('Big list'), 'task ' + n]);
  expect(last).toMatchObject({ child: 'child', labels: ['big'] });
  const { rows: [history] } = await pool.query(`
    SELECT count(*)::int AS n, count(t.completed_at)::int AS done, bool_and((t.completed_at IS NOT NULL) = (tt.sort_order % 2 = 1)) AS matches
    FROM tasks t JOIN task_templates tt ON tt.id = t.template_id WHERE t.list_id = $1 AND t.reset_date = '2026-01-02'`, [id('Big list')]);
  expect(history).toEqual({ n, done: n / 2, matches: true });

  const board = await get('/boards/' + id('Big board'));
  expect(board.columns.map(c => [c.name, c.cards.length])).toEqual([['Doing', n / 2], ['Done', n / 2]]);
  expect(board.columns.every((c, k) => c.cards.every(x => Number(x.title.slice(5)) % 2 === (k ? 0 : 1)))).toBe(true);
  const card = board.columns[1].cards.find(c => c.title === 'card ' + n);
  expect(card.tags).toMatchObject([{ name: 'hot', color: '#00ff00' }]);
  expect(card.checklist).toMatchObject({ done: 1, total: 1 });
  const { rows: [notes] } = await pool.query(`
    SELECT count(*)::int AS n, count(parent_comment_id)::int AS replies,
           bool_and(parent_comment_id IS NULL OR parent_comment_id = (SELECT id FROM card_comments WHERE list_id = $1 AND body = 'note 1')) AS joined
    FROM card_comments WHERE list_id = $1`, [id('Big board')]);
  // Note 1 answers a later note, so it stands alone.
  expect(notes).toEqual({ n, replies: n - 1, joined: true });
  expect((await get('/boards/' + id('Bare board'))).columns.map(c => c.name)).toEqual(['To Do', 'In Progress', 'Done']);

  // Rows added by hand afterwards must not collide with the reserved ids.
  const more = await supertest(app).post(`/api/lists/${id('Big list')}/templates`).set('Authorization', auth(ME)).send({ name: 'after' });
  expect(more.status).toBe(201);
}, 30_000);

test('several processes starting on an empty database all come up', async () => {
  const name = 'cloistr_tasks_start_' + process.pid;
  const admin = createPool('postgres');
  await admin.query(`CREATE DATABASE ${name}`);
  const init = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../database/init.js');
  try {
    const codes = await Promise.all([1, 2, 3, 4].map(() => new Promise((resolve) => {
      execFile(process.execPath, [init], { env: { ...process.env, DB_NAME: name } }, (err) => resolve(err ? err.code : 0));
    })));
    expect(codes).toEqual([0, 0, 0, 0]);
  } finally {
    await admin.query(`DROP DATABASE ${name}`);
    await admin.end();
  }
}, 60_000);
