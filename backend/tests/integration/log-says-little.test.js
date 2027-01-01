/**
 * Runs the main flows, good and bad, and searches every line the server wrote
 * for what may never be in one.
 */

import supertest from 'supertest';
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure';

import './setup.js';

import { initializeDatabase, createPool } from '../../database/init.js';
import { app, setPool } from '../../server.js';

const secret = generateSecretKey(), me = getPublicKey(secret), other = getPublicKey(generateSecretKey());
const WORD = 'zzsecret', ADDRESS = '203.0.113.77';
const CONSOLE = ['log', 'info', 'warn', 'error', 'debug'], STREAMS = ['stdout', 'stderr'];
const lines = [], real = {};
let pool, token;

const call = async (method, path, body, status) => {
  const req = supertest(app)[method](path).set('User-Agent', WORD + 'browser').set('X-Forwarded-For', ADDRESS)
    .set('Referer', `https://tasks.test/list/1?q=${WORD}`).set('Cookie', `auth_token=${WORD}cookie`);
  if (token) req.set('Authorization', 'Bearer ' + token);
  const res = await (typeof body === 'string' ? req.set('Content-Type', 'application/json').send(body) : req.send(body));
  expect([method, path, res.status]).toEqual([method, path, status]);
  return res.body;
};

beforeAll(async () => {
  for (const name of CONSOLE) {
    real[name] = console[name];
    console[name] = (...args) => lines.push(args.map(String).join(' '));
  }
  for (const stream of STREAMS) {
    const write = real[stream] = process[stream].write;
    process[stream].write = function (text, ...rest) { lines.push(String(text)); return write.call(this, text, ...rest); };
  }
  process.env.LOG_LEVEL = 'debug';
  await initializeDatabase();
  pool = createPool(process.env.DB_NAME);
  setPool(pool);
}, 30_000);

afterAll(async () => {
  delete process.env.LOG_LEVEL;
  for (const name of CONSOLE) console[name] = real[name];
  for (const stream of STREAMS) process[stream].write = real[stream];
  await pool?.end();
});

test('no line holds a key, token, name, text, address or calendar address', async () => {
  // Sign in.
  const { challenge, nonce } = await call('get', '/api/auth/challenge', undefined, 200);
  const signedEvent = finalizeEvent({
    kind: 27235, created_at: Math.floor(Date.now() / 1000),
    tags: [['challenge', challenge], ['nonce', nonce]], content: JSON.stringify({ challenge, nonce }),
  }, secret);
  token = (await call('post', '/api/auth/verify', { signedEvent }, 200)).access_token;
  await call('get', '/api/user/profile', undefined, 200);

  // Lists, tasks, boards, cards, comments, labels, sharing, backup.
  const list = await call('post', '/api/lists', { name: WORD + ' list', list_type: 'completion' }, 201);
  await call('post', `/api/lists/${list.id}/templates`, { name: WORD + ' task', description: WORD, dueDate: '2027-02-01' }, 201);
  const board = await call('post', '/api/lists', { name: WORD + ' board', list_type: 'board' }, 201);
  const { columns } = await call('get', `/api/boards/${board.id}?q=${WORD}`, undefined, 200);
  const card = await call('post', `/api/boards/${board.id}/cards`, { columnId: columns[0].id, title: WORD + ' card' }, 201);
  await call('post', `/api/boards/${board.id}/cards/${card.id}/comments`, { body: WORD + ' comment' }, 201);
  await call('post', '/api/labels', { name: WORD + ' label', color: '#112233' }, 201);
  await call('post', `/api/lists/${list.id}/shares`, { pubkey: other, permission: 'read' }, 201);
  await call('delete', `/api/lists/${list.id}/shares/${other}`, undefined, 204);
  await call('post', '/api/user/import', await call('get', '/api/user/export', undefined, 200), 200);

  // The calendar.
  const calendar = (await call('post', '/api/user/ical-token', undefined, 200)).ical_token;
  await call('get', `/api/ical/${calendar}.ics`, undefined, 200);

  // What goes wrong: a body that is not JSON, a value the database refuses, no route.
  await call('post', '/api/lists', `{"name":"${WORD}",oops`, 500);
  await call('put', `/api/labels/${WORD}`, { name: WORD }, 500);
  await call('get', `/api/${WORD}`, undefined, 404);
  await call('get', '/health', undefined, 200);
  await call('post', '/api/auth/logout', undefined, 204);

  const never = [WORD, ADDRESS, token.slice(-20), ...[me, other, calendar, signedEvent.id, signedEvent.sig, challenge, nonce].map(x => x.slice(0, 9))];
  for (const word of never) expect(lines.filter(line => line.includes(word))).toEqual([]);

  // And it was our lines that were searched: these must be there.
  const all = lines.join('\n');
  for (const there of ['INFO POST /api/auth/verify 200', 'INFO DELETE /api/lists/:listId/shares/:pubkey 204', 'INFO GET /api/ical/:token.ics 200',
    'ERROR Unhandled error: SyntaxError', ' 22P02 ', 'INFO GET (no route) 404', 'DEBUG GET /health 200', me.slice(0, 8)]) {
    expect(all).toContain(there);
  }
}, 30_000);
