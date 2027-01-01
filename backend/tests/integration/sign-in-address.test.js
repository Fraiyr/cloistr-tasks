/**
 * A sign-in event says which address it is for, as NIP-98 asks.
 */

import supertest from 'supertest';
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure';

import './setup.js';

import { initializeDatabase, createPool } from '../../database/init.js';
import { app, figures, setPool } from '../../server.js';

const SITE = 'https://tasks.example', HERE = SITE + '/api/auth/verify';
const sk = generateSecretKey(), pk = getPublicKey(sk);
const before = process.env.APP_URL;
let pool;

beforeAll(async () => {
  process.env.APP_URL = SITE;
  await initializeDatabase();
  pool = createPool(process.env.DB_NAME);
  setPool(pool);
});
afterAll(async () => {
  if (before === undefined) delete process.env.APP_URL; else process.env.APP_URL = before;
  await pool.query('DELETE FROM users WHERE id = $1', [pk]);
  await pool.end();
});

const challenge = async () => (await supertest(app).get('/api/auth/challenge')).body;
const signIn = (issued, tags) => supertest(app).post('/api/auth/verify').send({ signedEvent: finalizeEvent({
  kind: 27235, created_at: Math.floor(Date.now() / 1000), tags,
  content: JSON.stringify({ challenge: issued.challenge, nonce: issued.nonce }),
}, sk) });
const counted = async () => Number((await supertest(figures).get('/metrics')).text
  .match(/tasks_sign_ins_without_address_total\{[^}]*\} (\d+)/)?.[1] || 0);

test('for this address: signed in, and not counted', async () => {
  const n = await counted();
  expect((await signIn(await challenge(), [['u', HERE], ['method', 'POST']])).status).toBe(200);
  expect(await counted()).toBe(n);
});

test.each([
  ['another site', [['u', 'https://elsewhere.example/api/auth/verify'], ['method', 'POST']]],
  ['another path here', [['u', SITE + '/api/cards'], ['method', 'POST']]],
  ['another method', [['u', HERE], ['method', 'GET']]],
  ['the right one second', [['u', 'https://elsewhere.example/'], ['u', HERE], ['method', 'POST']]],
])('for %s: refused, and the challenge is not used up', async (_name, tags) => {
  const issued = await challenge();
  const res = await signIn(issued, tags);
  expect(res.status).toBe(401);
  expect(res.body.access_token).toBeUndefined();
  expect((await signIn(issued, [['u', HERE], ['method', 'POST']])).status).toBe(200);
});

test.each([['no address', []], ['an address but no method', [['u', HERE]]]])('%s: counted', async (_name, tags) => {
  const n = await counted();
  await signIn(await challenge(), tags);
  expect(await counted()).toBe(n + 1);
});
