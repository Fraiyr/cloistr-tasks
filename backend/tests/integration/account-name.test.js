/**
 * The page names the account it shows; a token of somebody else is refused.
 *
 * Tabs of one browser share the saved sign-in. On 2026-12-30 a list one person
 * had typed was created as another, because the page had picked up their token.
 * The page no longer does that; this is the server not relying on it.
 */

import supertest from 'supertest';
import jwt from 'jsonwebtoken';

import './setup.js';

import { initializeDatabase, createPool } from '../../database/init.js';
import { app, figures, setPool } from '../../server.js';

const ANNA = 'd1'.repeat(32), BEN = 'd2'.repeat(32);
const call = (method, path, { as, page, browser } = {}) => {
  const req = supertest(app)[method]('/api' + path)
    .set('Authorization', `Bearer ${jwt.sign({ pubkey: as }, process.env.JWT_SECRET, { expiresIn: '1h' })}`);
  if (page !== undefined) req.set('X-Tasks-Account', page);
  if (browser) req.set('Sec-Fetch-Mode', 'cors');
  return req;
};
const unnamed = async (from) => {
  const text = (await supertest(figures).get('/metrics')).text;
  return Number(text.match(new RegExp(`tasks_requests_without_account_total\\{[^}]*from="${from}"[^}]*\\} (\\d+)`))?.[1] || 0);
};
let pool;

beforeAll(async () => {
  await initializeDatabase();
  pool = createPool(process.env.DB_NAME);
  setPool(pool);
});
afterAll(async () => {
  await pool.query('DELETE FROM users WHERE id = ANY($1)', [[ANNA, BEN]]);
  await pool.end();
});

test("Anna's page with Ben's token: 409, and nothing is made for either", async () => {
  const res = await call('post', '/lists', { as: BEN, page: ANNA }).send({ name: "Anna's list" });
  expect(res.status).toBe(409);
  expect(res.body.code).toBe('ACCOUNT_CHANGED');
  expect(res.body.action).toBeUndefined(); // not "sign in again": that would renew and repeat it
  for (const who of [ANNA, BEN]) expect((await call('get', '/lists', { as: who })).body).toEqual([]);
});

test("nor can it renew Ben's token", async () => {
  const res = await call('post', '/auth/refresh', { as: BEN, page: ANNA });
  expect(res.status).toBe(409);
  expect(res.body.access_token).toBeUndefined();
});

test('the right name passes, in either case', async () => {
  expect((await call('get', '/lists', { as: ANNA, page: ANNA })).status).toBe(200);
  expect((await call('get', '/lists', { as: ANNA, page: ANNA.toUpperCase() })).status).toBe(200);
});

test('no name passes for now, and is counted: pages apart from other programs', async () => {
  const before = [await unnamed('page'), await unnamed('other')];
  expect((await call('get', '/lists', { as: ANNA, browser: true })).status).toBe(200);
  expect((await call('get', '/lists', { as: ANNA })).status).toBe(200);
  expect((await call('get', '/lists', { as: ANNA, page: ANNA, browser: true })).status).toBe(200);
  // Opening Tasks: the page asks whose token it has, so it has no name to give yet.
  expect((await call('get', '/auth/token-info', { as: ANNA, browser: true })).status).toBe(200);
  expect([await unnamed('page'), await unnamed('other')]).toEqual([before[0] + 1, before[1] + 1]);
});
