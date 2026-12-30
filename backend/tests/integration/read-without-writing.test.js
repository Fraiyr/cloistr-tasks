/**
 * Loading a page must not wait for a database write.
 *
 * GET /api/lists and GET /api/user/profile saved last_login and default
 * settings on every request, so each page load waited for the database to store
 * something nobody had changed (0.1 to 0.8 s on production, 2026-12-29).
 */

import supertest from 'supertest';
import jwt from 'jsonwebtoken';

import './setup.js';

import { initializeDatabase, createPool } from '../../database/init.js';
import { app, setPool } from '../../server.js';

const USER = 'f7'.repeat(32);
const token = `Bearer ${jwt.sign({ pubkey: USER }, process.env.JWT_SECRET, { expiresIn: '1h' })}`;
let pool;
const get = (path) => supertest(app).get(path).set('Authorization', token);
const lastLogin = async (sql = 'SELECT last_login::text AS at FROM users WHERE id = $1') =>
  (await pool.query(sql, [USER])).rows[0]?.at;
const setAge = (age) => lastLogin(
  `UPDATE users SET last_login = NOW() - INTERVAL '${age}' WHERE id = $1 RETURNING last_login::text AS at`);

beforeAll(async () => {
  await initializeDatabase();
  pool = createPool(process.env.DB_NAME);
  setPool(pool);
});
beforeEach(() => pool.query('DELETE FROM users WHERE id = $1', [USER]));
afterAll(async () => {
  await pool.query('DELETE FROM users WHERE id = $1', [USER]);
  await pool.end();
});

test.each(['/api/lists', '/api/user/profile'])('GET %s creates a missing user, then only reads', async (path) => {
  expect((await get(path)).status).toBe(200);
  const settings = await pool.query('SELECT 1 FROM user_settings WHERE user_id = $1', [USER]);
  expect(settings.rows).toHaveLength(1);

  const before = await setAge('5 minutes');
  expect((await get(path)).status).toBe(200);
  expect(await lastLogin()).toBe(before);
});

test('last_login still moves once it is over an hour old', async () => {
  await get('/api/lists');
  const before = await setAge('2 hours');
  await get('/api/lists');
  expect(await lastLogin()).not.toBe(before);
});

test('missing settings are put back', async () => {
  await get('/api/lists');
  await pool.query('DELETE FROM user_settings WHERE user_id = $1', [USER]);
  const res = await get('/api/user/profile');
  expect(res.body.user_id).toBe(USER);
});
