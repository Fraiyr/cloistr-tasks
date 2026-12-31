/**
 * Notifications last as long as the sign-in that turned them on, no longer.
 */

import crypto from 'crypto';
import supertest from 'supertest';
import jwt from 'jsonwebtoken';

import './setup.js';

import { initializeDatabase, createPool } from '../../database/init.js';
import { app, setPool } from '../../server.js';
import { subscriptionsFor } from '../../lib/notify.js';

const ME = 'a7'.repeat(32), DAY = 86400, now = () => Math.floor(Date.now() / 1000);
let pool;
const token = (more = {}) => jwt.sign({ pubkey: ME, sid: crypto.randomUUID(), auth_time: now() - 60, ...more }, process.env.JWT_SECRET, { expiresIn: '1h' });
const call = (path, t, body) => supertest(app).post('/api' + path).set('Authorization', `Bearer ${t}`).send(body);
const turnOn = async (t, name) => { expect((await call('/push/subscribe', t, { endpoint: 'https://push.example/' + name, keys: { p256dh: 'k', auth: 'a' } })).status).toBe(201); };
const reached = async () => (await subscriptionsFor(pool, [ME])).map(s => s.endpoint.split('/').pop()).sort();

beforeAll(async () => {
  await initializeDatabase();
  pool = createPool(process.env.DB_NAME);
  setPool(pool);
});
beforeEach(() => pool.query('DELETE FROM push_subscriptions WHERE user_pubkey = $1', [ME]));
afterAll(async () => {
  for (const t of ['push_subscriptions WHERE user_pubkey', 'sign_in_cutoffs WHERE pubkey', 'users WHERE id']) await pool.query(`DELETE FROM ${t} = $1`, [ME]);
  await pool.end();
});

test('signing out ends those of that sign-in, not of another', async () => {
  const phone = token(), desk = token();
  await turnOn(phone, 'phone');
  await turnOn(desk, 'desk');
  expect(await reached()).toEqual(['desk', 'phone']);
  await call('/auth/logout', phone);
  expect(await reached()).toEqual(['desk']);
});

test('a sign-in the signer no longer confirms ends them too', async () => {
  const t = token({ signer: true }); // no signer cookie comes with the renewal
  await turnOn(t, 'lost');
  expect((await call('/auth/refresh', t)).status).toBe(401);
  expect(await reached()).toEqual([]);
});

test('they end 30 days after the sign-in, not after they were turned on', async () => {
  await turnOn(token({ auth_time: now() - 31 * DAY }), 'old');
  await turnOn(token({ auth_time: now() - 29 * DAY }), 'fresh');
  expect(await reached()).toEqual(['fresh']);
});

test('one from before this was kept counts from when it was made', async () => {
  await pool.query(`INSERT INTO push_subscriptions (user_pubkey, endpoint, p256dh, auth, created_at) VALUES
    ($1, 'https://push.example/recent', 'k', 'a', NOW() - INTERVAL '3 days'), ($1, 'https://push.example/ancient', 'k', 'a', NOW() - INTERVAL '40 days')`, [ME]);
  expect(await reached()).toEqual(['recent']);
});

test('a time per person ends every one begun before it', async () => {
  await turnOn(token(), 'before');
  await pool.query('INSERT INTO sign_in_cutoffs (pubkey, not_before) VALUES ($1, NOW())', [ME]);
  expect(await reached()).toEqual([]);
  await turnOn(token({ auth_time: now() + 2 }), 'after');
  expect(await reached()).toEqual(['after']);
});
