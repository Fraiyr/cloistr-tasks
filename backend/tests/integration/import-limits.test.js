/**
 * What an import may claim, and how many run at once (audit of MR 144).
 *
 * A file can hand someone a board with words under their own name, so everything
 * imported is marked. And each import holds up to 25 MB in memory, more once it
 * is unpacked, so a few at once, or one with millions of tiny rows, could stop
 * Tasks for everybody.
 */

import http from 'http';
import jwt from 'jsonwebtoken';
import { nip19 } from 'nostr-tools';

import './setup.js';

import { initializeDatabase, createPool } from '../../database/init.js';
import { app, setPool } from '../../server.js';

const [A, B, C] = ['da', 'db', 'dc'].map(x => x.repeat(32));
const auth = (who) => `Bearer ${jwt.sign({ pubkey: who }, process.env.JWT_SECRET, { expiresIn: '1h' })}`;
let pool, server;

beforeAll(async () => {
  await initializeDatabase();
  pool = createPool(process.env.DB_NAME);
  setPool(pool);
  for (const who of [A, B, C]) {
    await pool.query('INSERT INTO users (id, pubkey, last_login) VALUES ($1, $1, NOW()) ON CONFLICT (id) DO NOTHING', [who]);
    await pool.query('INSERT INTO user_settings (user_id) VALUES ($1) ON CONFLICT DO NOTHING', [who]);
  }
  await new Promise(r => { server = app.listen(0, '127.0.0.1', r); });
});
afterAll(async () => {
  server.closeAllConnections();
  await new Promise(r => server.close(r));
  await pool.query('DELETE FROM users WHERE id = ANY($1)', [[A, B, C]]);
  await pool.end();
});

/** An import whose body has only half arrived. finish() sends the rest; quit() hangs up. */
function begin(who, body) {
  const text = Buffer.from(JSON.stringify(body));
  const half = text.length >> 1;
  const req = http.request({
    port: server.address().port, path: '/api/user/import', method: 'POST', agent: false,
    headers: { Authorization: auth(who), 'Content-Type': 'application/json', 'Content-Length': text.length },
  });
  const answer = new Promise((resolve, reject) => {
    req.on('error', reject);
    req.on('response', (res) => {
      let out = '';
      res.on('data', d => { out += d; });
      res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(out) }));
    });
  });
  answer.catch(() => {});
  req.write(text.subarray(0, half));
  return { answer, finish: () => { req.end(text.subarray(half)); return answer; }, quit: () => req.destroy() };
}
let copy = 0; // a new file each time: the same one twice is refused for another reason
const file = (more = {}) => ({ version: 1, lists: [{ id: 1, name: 'Handed over ' + ++copy, list_type: 'board' }], ...more });
const run = (who, body = file()) => begin(who, body).finish();
// Long enough for the sign-in check on a busy machine, which comes before the slot.
const settle = () => new Promise(r => setTimeout(r, 500));
const get = async (who, path) => (await fetch(`http://127.0.0.1:${server.address().port}/api${path}`, { headers: { Authorization: auth(who) } })).json();

test('one import at a time; the rest are told to try again', async () => {
  const a = begin(A, file());
  await settle();
  const again = await run(A);
  expect(again.status).toBe(429);
  expect(again.body.error).toMatch(/last import is still running/);
  const other = await run(B);
  expect(other.status).toBe(429);
  expect(other.body.error).toMatch(/busy with another import.*Try again/);
  expect((await a.finish()).status).toBe(200);
  expect((await run(B)).status).toBe(200);
  expect((await run(A)).status).toBe(200);
});

describe('a file with too many entries', () => {
  const tasks = (n) => file({ templates: Array.from({ length: n }, (_, i) => ({ id: i, list_id: 1, name: 'a' })) });
  test.each([
    ['100,001 tasks', () => tasks(100_001)],
    ['empty objects', () => file({ x: Array(100_001).fill({}) })],
    ['one endless array', () => file({ x: Array(1_500_100).fill(0) })],
    ['field names that never repeat', () => file({ x: Array.from({ length: 301 }, (_, i) => ({ ['k' + i]: 1 })) })],
  ])('%s: refused in plain words, nothing added, and the slot comes back', async (_name, make) => {
    const before = (await get(A, '/lists')).length;
    const res = await run(A, make());
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/too many entries.*100,000.*Nothing was added/);
    expect((await get(A, '/lists')).length).toBe(before);
    expect((await run(A)).status).toBe(200);
  });

  test('brackets, commas and quotes inside text are not entries', async () => {
    const text = '{[,"\\'.repeat(15_000); // each repeat would count, 45,000 in all, times three
    expect((await run(A, file({ templates: [1, 2, 3].map(id => ({ id, list_id: 1, name: 'n', description: text })) }))).status).toBe(200);
  });
});

test('a slot comes back after hanging up, a refused file and unreadable JSON', async () => {
  const cut = begin(A, file());
  await settle();
  cut.quit();
  await settle();
  expect((await run(A, { version: 99 })).status).toBe(400);
  const port = server.address().port;
  const bad = await fetch(`http://127.0.0.1:${port}/api/user/import`, {
    method: 'POST', headers: { Authorization: auth(A), 'Content-Type': 'application/json' }, body: '{"version":',
  });
  expect(bad.status).toBeGreaterThanOrEqual(400);
  await settle();
  expect((await run(A)).status).toBe(200);
});

test('hanging up while the sign-in is still being checked leaves the slot free', async () => {
  const slow = Object.create(pool, { query: { value: async (...args) => {
    if (/ended_sessions/.test(args[0])) await new Promise(r => setTimeout(r, 300));
    return pool.query(...args);
  } } });
  setPool(slow);
  try {
    const gone = begin(A, file());
    await new Promise(r => setTimeout(r, 100));
    gone.quit();
    await new Promise(r => setTimeout(r, 500));
  } finally { setPool(pool); }
  expect((await run(B)).status).toBe(200);
});

test('hanging up while the import is being written does not free the slot early', async () => {
  // Hold the import at its first write.
  const lock = await pool.connect();
  await lock.query('BEGIN');
  await lock.query('LOCK TABLE task_lists IN EXCLUSIVE MODE');
  try {
    const a = begin(A, file());
    a.finish().catch(() => {});
    await settle();
    a.quit();
    await settle();
    expect((await run(A)).status).toBe(429);
  } finally {
    await lock.query('ROLLBACK');
    lock.release();
  }
  await settle();
  expect((await run(A)).status).toBe(200);
});

test('everything imported is marked, whoever the file names', async () => {
  const card = (id, author_pubkey) => ({ id, list_id: 1, column_id: 7, title: 'card ' + id, author_pubkey });
  const note = (id, author_pubkey, author_label) => ({ id, list_id: 1, card_id: 11, body: 'note ' + id, author_pubkey, author_label });
  await run(A, file({
    lists: [{ id: 1, name: 'Marked', list_type: 'board' }],
    board_columns: [{ id: 7, list_id: 1, name: 'To Do', sort_order: 1 }],
    board_cards: [card(11, A), card(12, B), card(13, 'nonsense')],
    board_comments: [note(1, A), note(2, B, 'bee'), note(3, null, 'You'), note(4)],
  }));
  const list = (await get(A, '/lists')).find(l => l.name === 'Marked');
  const cards = (await get(A, '/boards/' + list.id)).columns.flatMap(c => c.cards);
  expect(cards.map(c => [c.title, c.author_pubkey, c.imported_author_pubkey])).toEqual([['card 11', A, A], ['card 12', A, B], ['card 13', A, A]]);
  const comments = await get(A, `/boards/${list.id}/cards/${cards[0].id}/comments`);
  expect(comments.map(c => c.author_label)).toEqual([
    `imported, by ${nip19.npubEncode(A)}`, `imported, by ${nip19.npubEncode(B)} (bee)`, 'imported (You)', 'imported',
  ]);
  const out = await get(A, '/user/export');
  expect(out.board_cards.filter(c => c.list_id === list.id).every(c => c.author_unverified)).toBe(true);
});
