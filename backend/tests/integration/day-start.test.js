/**
 * When a list's day starts: at the reset time, in the owner's timezone.
 *
 * These run against made-up moments (startToday and list_day take the time as
 * an argument), so they cover daylight-saving nights and timezone changes.
 */

import supertest from 'supertest';
import jwt from 'jsonwebtoken';

import './setup.js';

import { initializeDatabase, createPool } from '../../database/init.js';
import { app, setPool } from '../../server.js';
import { startToday } from '../../lib/dailyTasks.js';

const auth = (user) => `Bearer ${jwt.sign({ pubkey: user }, process.env.JWT_SECRET, { expiresIn: '1h' })}`;

let pool, request, n = 0;

beforeAll(async () => {
  await initializeDatabase();
  pool = createPool(process.env.DB_NAME);
  setPool(pool);
  request = supertest(app);
}, 30_000);

afterAll(async () => { if (pool) await pool.end(); });

/** A new user with one list and one task that has no rows yet. */
async function setup({ timezone, time, listTime }) {
  const user = (0xd0000 + n++).toString(16).padStart(64, '7');
  const saved = await saveSettings(user, { reset_timezone: timezone, reset_time: time });
  expect(saved.status).toBe(200);
  const list = (await request.post('/api/lists').set('Authorization', auth(user))
    .send({ name: 'Day start', list_type: 'recurring', reset_time: listTime })).body;
  const task = (await request.post(`/api/lists/${list.id}/templates`).set('Authorization', auth(user))
    .send({ name: 'Stretch' })).body;
  await pool.query('DELETE FROM tasks WHERE template_id = $1', [task.id]);
  return { user, list, task };
}

const saveSettings = (user, body) =>
  request.put('/api/user/settings').set('Authorization', auth(user)).send(body);

const dayAt = async (list, at) =>
  (await pool.query('SELECT list_day($1, $2::timestamptz)::text AS day', [list.id, at])).rows[0].day;

const rows = async (task) => (await pool.query(
  `SELECT reset_date::text AS day, completed_at IS NOT NULL AS ticked
     FROM tasks WHERE template_id = $1 ORDER BY reset_date`, [task.id])).rows;

const tick = (task, day) =>
  pool.query('UPDATE tasks SET completed_at = NOW() WHERE template_id = $1 AND reset_date = $2', [task.id, day]);

/** Open the list every 15 minutes between two moments. */
async function openAllThrough({ user, list }, from, to) {
  const seen = [];
  for (let t = Date.parse(from); t <= Date.parse(to); t += 15 * 60_000) {
    const at = new Date(t).toISOString();
    await startToday(pool, user, list.id, at);
    seen.push(await dayAt(list, at));
  }
  return seen;
}

describe('the day starts at the reset time in the owner\'s timezone', () => {
  test('New York, 06:00: still yesterday at 05:59, today at 06:00', async () => {
    const { list } = await setup({ timezone: 'America/New_York', time: '06:00' });
    expect(await dayAt(list, '2026-01-15T10:59:00Z')).toBe('2026-01-14');
    expect(await dayAt(list, '2026-01-15T11:00:00Z')).toBe('2026-01-15');
  });

  test('changing the time in Settings moves a list that has no time of its own', async () => {
    const { user, list } = await setup({ timezone: 'UTC', time: '06:00' });
    expect(await dayAt(list, '2026-01-15T05:00:00Z')).toBe('2026-01-14');
    await saveSettings(user, { reset_time: '04:00' });
    expect(await dayAt(list, '2026-01-15T05:00:00Z')).toBe('2026-01-15');
  });

  test('a list\'s own time wins, and clearing it goes back to Settings', async () => {
    const { user, list } = await setup({ timezone: 'UTC', time: '06:00', listTime: '09:00' });
    expect(await dayAt(list, '2026-01-15T08:00:00Z')).toBe('2026-01-14');
    const res = await request.put(`/api/lists/${list.id}`).set('Authorization', auth(user)).send({ reset_time: '' });
    expect(res.status).toBe(200);
    expect(res.body.reset_time).toBeNull();
    expect(await dayAt(list, '2026-01-15T08:00:00Z')).toBe('2026-01-15');
  });

  test('saving a list without mentioning its time keeps the time', async () => {
    const { user, list } = await setup({ timezone: 'UTC', time: '06:00', listTime: '09:00' });
    const res = await request.put(`/api/lists/${list.id}`).set('Authorization', auth(user)).send({ name: 'Renamed' });
    expect(res.body.reset_time).toBe('09:00:00');
  });

  test('a timezone that does not exist is refused in plain words', async () => {
    const { user } = await setup({ timezone: 'UTC', time: '06:00' });
    const res = await saveSettings(user, { reset_timezone: 'Mars/Olympus' });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('That timezone is not recognised');
  });
});

describe('daylight saving: each day happens exactly once', () => {
  // Reset times inside the hour that is skipped in March and repeated in November.
  test.each([
    ['clocks go forward', '02:30', '2026-03-07T12:00:00Z', '2026-03-10T12:00:00Z', ['2026-03-07', '2026-03-08', '2026-03-09', '2026-03-10']],
    ['clocks go back', '01:30', '2026-10-31T12:00:00Z', '2026-11-03T12:00:00Z', ['2026-10-31', '2026-11-01', '2026-11-02', '2026-11-03']],
  ])('%s', async (_name, time, from, to, days) => {
    const s = await setup({ timezone: 'America/New_York', time });
    const seen = await openAllThrough(s, from, to);
    expect([...seen].sort()).toEqual(seen); // never goes back a day
    expect((await rows(s.task)).map(r => r.day)).toEqual(days);
  });
});

describe('changing timezone neither repeats nor skips a day', () => {
  test('moving west keeps today and its ticks, then starts tomorrow unticked', async () => {
    const s = await setup({ timezone: 'Asia/Tokyo', time: '06:00' });
    // 07:00 on the 15th in Tokyo.
    await startToday(pool, s.user, s.list.id, '2026-01-14T22:00:00Z');
    await tick(s.task, '2026-01-15');

    await saveSettings(s.user, { reset_timezone: 'America/Los_Angeles' });
    const seen = await openAllThrough(s, '2026-01-14T22:15:00Z', '2026-01-16T15:00:00Z');

    expect(new Set(seen)).toEqual(new Set(['2026-01-15', '2026-01-16']));
    expect(await rows(s.task)).toEqual([
      { day: '2026-01-15', ticked: true },
      { day: '2026-01-16', ticked: false },
    ]);
  });

  test('moving east starts the next day once', async () => {
    const s = await setup({ timezone: 'America/Los_Angeles', time: '06:00' });
    // 14:00 on the 14th in Los Angeles, already 07:00 on the 15th in Tokyo.
    await startToday(pool, s.user, s.list.id, '2026-01-14T22:00:00Z');
    await tick(s.task, '2026-01-14');

    await saveSettings(s.user, { reset_timezone: 'Asia/Tokyo' });
    await openAllThrough(s, '2026-01-14T22:15:00Z', '2026-01-15T20:45:00Z');

    expect(await rows(s.task)).toEqual([
      { day: '2026-01-14', ticked: true },
      { day: '2026-01-15', ticked: false },
    ]);
  });
});

test('every page agrees on the day when it differs from the UTC date', async () => {
  // One of these zones is always on a different date from UTC right now.
  const timezone = new Date().getUTCHours() < 12 ? 'Etc/GMT+12' : 'Pacific/Kiritimati';
  const { user, list } = await setup({ timezone, time: '00:00' });
  const parent = (await request.post(`/api/lists/${list.id}/templates`).set('Authorization', auth(user))
    .send({ name: 'Parent' })).body;
  await request.post(`/api/lists/${list.id}/templates`).set('Authorization', auth(user))
    .send({ name: 'Child', parentTemplateId: parent.id });

  const utc = (await pool.query('SELECT CURRENT_DATE::text AS d')).rows[0].d;
  expect((await rows(parent))[0].day).not.toBe(utc);
  expect(await rows(parent)).toHaveLength(1);

  const tasks = (await request.get(`/api/lists/${list.id}/tasks`).set('Authorization', auth(user))).body;
  expect(tasks.map(t => t.template_name).sort()).toEqual(['Parent', 'Stretch']);
  const summary = (await request.get('/api/lists').set('Authorization', auth(user))).body.find(l => l.id === list.id);
  expect(Number(summary.total_tasks)).toBe(3);
  const subs = (await request.get(`/api/templates/${parent.id}/subtasks`).set('Authorization', auth(user))).body;
  expect(subs[0].task_id).not.toBeNull();
});
