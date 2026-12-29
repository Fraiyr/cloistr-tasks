/**
 * Everything the Settings form sends must still be there after a reload.
 *
 * The preview settings had no columns and were dropped without an error, and
 * "Custom days" answered 500: the form sends day names, the column is INTEGER[].
 */

import supertest from 'supertest';
import jwt from 'jsonwebtoken';

import './setup.js';

import { initializeDatabase, createPool } from '../../database/init.js';
import { app, setPool } from '../../server.js';

const USER = 'd5'.repeat(32);
const auth = () => `Bearer ${jwt.sign({ pubkey: USER }, process.env.JWT_SECRET, { expiresIn: '1h' })}`;

// The exact body UserSettings.js sends.
const form = (changes = {}) => ({
  preview_task_count: 5,
  show_completed_in_preview: true,
  theme: 'system',
  reset_enabled: true,
  reset_time: '06:00',
  reset_timezone: 'UTC',
  reset_days: 'daily',
  custom_reset_days: [],
  ...changes,
});

let pool, request;

beforeAll(async () => {
  await initializeDatabase();
  pool = createPool(process.env.DB_NAME);
  setPool(pool);
  request = supertest(app);
}, 30_000);

afterAll(async () => { if (pool) await pool.end(); });

const save = (body) => request.put('/api/user/settings').set('Authorization', auth()).send(body);
const reload = async () => {
  const res = await request.get('/api/user/profile').set('Authorization', auth());
  expect(res.status).toBe(200);
  return res.body;
};

describe('settings survive a reload', () => {
  test('a new user gets five tasks per preview, finished ones included', async () => {
    const profile = await reload();
    expect(profile.preview_task_count).toBe(5);
    expect(profile.show_completed_in_preview).toBe(true);
  });

  test('the preview size and "include completed" are saved', async () => {
    const res = await save(form({ preview_task_count: 12, show_completed_in_preview: false }));
    expect(res.status).toBe(200);
    const profile = await reload();
    expect(profile.preview_task_count).toBe(12);
    expect(profile.show_completed_in_preview).toBe(false);
  });

  test('a preview size outside 1 to 20 is brought into range', async () => {
    await save(form({ preview_task_count: 500 }));
    expect((await reload()).preview_task_count).toBe(20);
    await save(form({ preview_task_count: -3 }));
    expect((await reload()).preview_task_count).toBe(1);
  });

  test('custom reset days are saved and come back as the names the form uses', async () => {
    const res = await save(form({ reset_days: 'custom', custom_reset_days: ['monday', 'sunday'] }));
    expect(res.status).toBe(200);
    const profile = await reload();
    expect(profile.reset_days).toBe('custom');
    expect([...profile.custom_reset_days].sort()).toEqual(['monday', 'sunday']);
  });

  test('custom days are stored as weekday numbers, which the reset reads', async () => {
    await save(form({ reset_days: 'custom', custom_reset_days: ['sunday', 'saturday'] }));
    const row = await pool.query('SELECT custom_reset_days FROM user_settings WHERE user_id = $1', [USER]);
    expect([...row.rows[0].custom_reset_days].sort()).toEqual([0, 6]);
  });
});
