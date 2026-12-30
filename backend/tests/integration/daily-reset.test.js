/**
 * Integration tests: recurring lists start a new day on their own.
 *
 * A list's tasks are stored as one row per task per day (tasks.reset_date).
 * Before this fix the only things that created a new day's rows were the
 * "Create today's tasks" button and a cluster job that could not reach the
 * backend, so on a new day a recurring list loaded empty.
 *
 * "A new day" is simulated by moving the row the template was created with to
 * yesterday, leaving no row for today: exactly what the database looks like on
 * the first load of a new day.
 *
 * Setup:  a throwaway Postgres (see setup.js for env vars).
 */

import supertest from 'supertest';
import jwt from 'jsonwebtoken';

import './setup.js';

import { initializeDatabase, createPool } from '../../database/init.js';
import { app, setPool } from '../../server.js';

const OWNER = 'e1'.repeat(32);
const MEMBER = 'e2'.repeat(32);
const OWNER_RESET_OFF = 'e3'.repeat(32);
const OWNER_NOT_TODAY = 'e4'.repeat(32);

function auth(pubkey) {
  return `Bearer ${jwt.sign({ pubkey }, process.env.JWT_SECRET, { expiresIn: '1h' })}`;
}

let pool;
let request;
let todayName;
let otherDayName;

beforeAll(async () => {
  await initializeDatabase();
  pool = createPool(process.env.DB_NAME);
  setPool(pool);
  request = supertest(app);

  for (const pubkey of [OWNER, MEMBER, OWNER_RESET_OFF, OWNER_NOT_TODAY]) {
    await pool.query(
      `INSERT INTO users (id, pubkey, last_login) VALUES ($1, $1, NOW()) ON CONFLICT (id) DO NOTHING`,
      [pubkey],
    );
    await pool.query(
      `INSERT INTO user_settings (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING`,
      [pubkey],
    );
  }
  await pool.query(`UPDATE user_settings SET reset_enabled = false WHERE user_id = $1`, [OWNER_RESET_OFF]);

  await pool.query(
    `UPDATE user_settings
        SET reset_days = 'custom', custom_reset_days = ARRAY[EXTRACT(DOW FROM CURRENT_DATE + 1)::int]
      WHERE user_id = $1`,
    [OWNER_NOT_TODAY],
  );

  // Midnight UTC, so a list's day is the database's CURRENT_DATE used below.
  // day-start.test.js covers other reset times and timezones.
  await pool.query(`UPDATE user_settings SET reset_time = '00:00' WHERE user_id = ANY($1)`,
    [[OWNER, MEMBER, OWNER_RESET_OFF, OWNER_NOT_TODAY]]);

  const r = await pool.query(
    `SELECT to_char(CURRENT_DATE, 'FMday') AS today, to_char(CURRENT_DATE + 1, 'FMday') AS other`,
  );
  todayName = r.rows[0].today;
  otherDayName = r.rows[0].other;
}, 30_000);

afterAll(async () => {
  if (pool) await pool.end();
});

async function makeList(pubkey, fields) {
  const res = await request.post('/api/lists').set('Authorization', auth(pubkey))
    .send({ name: 'Daily reset list', ...fields });
  expect(res.status).toBe(201);
  return res.body;
}

async function makeTask(listId, pubkey, name = 'Stretch') {
  const res = await request.post(`/api/lists/${listId}/templates`).set('Authorization', auth(pubkey))
    .send({ name });
  expect(res.status).toBe(201);
  return res.body;
}

/** Turn "today" into "yesterday" for this task, ticked or not. */
async function endTheDay(templateId, { ticked }) {
  await pool.query(
    `UPDATE tasks
        SET reset_date = CURRENT_DATE - 1,
            completed_at = CASE WHEN $2 THEN NOW() - INTERVAL '1 day' ELSE NULL END
      WHERE template_id = $1`,
    [templateId, ticked],
  );
  const left = await pool.query(
    `SELECT 1 FROM tasks WHERE template_id = $1 AND reset_date = CURRENT_DATE`, [templateId],
  );
  expect(left.rows).toHaveLength(0);
}

async function loadTasks(listId, pubkey) {
  const res = await request.get(`/api/lists/${listId}/tasks`).set('Authorization', auth(pubkey));
  expect(res.status).toBe(200);
  return res.body;
}

describe('a recurring list starts a new day without anyone pressing a button', () => {
  test('a daily list that was ticked yesterday loads today with its task, unticked', async () => {
    const list = await makeList(OWNER, { list_type: 'recurring', reset_days: 'daily' });
    const tpl = await makeTask(list.id, OWNER);
    await endTheDay(tpl.id, { ticked: true });

    const tasks = await loadTasks(list.id, OWNER);
    expect(tasks).toHaveLength(1);
    expect(tasks[0].template_id).toBe(tpl.id);
    expect(tasks[0].completed_at).toBeNull();
  });

  test('loading the dashboard is enough: its counts show today\'s task', async () => {
    const list = await makeList(OWNER, { list_type: 'recurring', reset_days: 'daily' });
    const tpl = await makeTask(list.id, OWNER);
    await endTheDay(tpl.id, { ticked: true });

    const res = await request.get('/api/lists').set('Authorization', auth(OWNER));
    expect(res.status).toBe(200);
    const row = res.body.find(l => l.id === list.id);
    expect(Number(row.total_tasks)).toBe(1);
    expect(Number(row.completed_tasks)).toBe(0);
  });

  test('loading twice, or two people at once, still gives one row for today', async () => {
    const list = await makeList(OWNER, { list_type: 'recurring', reset_days: 'daily' });
    const tpl = await makeTask(list.id, OWNER);
    await endTheDay(tpl.id, { ticked: false });

    await Promise.all([loadTasks(list.id, OWNER), loadTasks(list.id, OWNER), loadTasks(list.id, OWNER)]);
    const rows = await pool.query(
      `SELECT count(*)::int AS n FROM tasks WHERE template_id = $1 AND reset_date = CURRENT_DATE`, [tpl.id],
    );
    expect(rows.rows[0].n).toBe(1);
  });

  test('a list shared with someone starts the day when they open it first', async () => {
    const list = await makeList(OWNER, { list_type: 'recurring', reset_days: 'daily' });
    const tpl = await makeTask(list.id, OWNER);
    await pool.query(
      `INSERT INTO task_list_shares (list_id, pubkey, permission) VALUES ($1, $2, 'write')`, [list.id, MEMBER],
    );
    await endTheDay(tpl.id, { ticked: true });

    const tasks = await loadTasks(list.id, MEMBER);
    expect(tasks).toHaveLength(1);
    expect(tasks[0].completed_at).toBeNull();
  });
});

describe('the list\'s own schedule decides whether today starts fresh', () => {
  test('on a day the list is due, yesterday\'s ticks are cleared', async () => {
    const list = await makeList(OWNER, {
      list_type: 'recurring', reset_days: 'custom', custom_reset_days: [todayName],
    });
    const tpl = await makeTask(list.id, OWNER);
    await endTheDay(tpl.id, { ticked: true });

    const tasks = await loadTasks(list.id, OWNER);
    expect(tasks).toHaveLength(1);
    expect(tasks[0].completed_at).toBeNull();
  });

  test('on a day the list is not due, yesterday\'s ticks carry over', async () => {
    const list = await makeList(OWNER, {
      list_type: 'recurring', reset_days: 'custom', custom_reset_days: [otherDayName],
    });
    const tpl = await makeTask(list.id, OWNER);
    await endTheDay(tpl.id, { ticked: true });

    const tasks = await loadTasks(list.id, OWNER);
    expect(tasks).toHaveLength(1);
    expect(tasks[0].completed_at).not.toBeNull();
  });

  test('a list with reset switched off keeps yesterday\'s ticks', async () => {
    const list = await makeList(OWNER, { list_type: 'recurring', reset_enabled: false });
    const tpl = await makeTask(list.id, OWNER);
    await endTheDay(tpl.id, { ticked: true });

    const tasks = await loadTasks(list.id, OWNER);
    expect(tasks).toHaveLength(1);
    expect(tasks[0].completed_at).not.toBeNull();
  });

  test('when the owner has switched resets off in Settings, ticks carry over', async () => {
    const list = await makeList(OWNER_RESET_OFF, { list_type: 'recurring', reset_days: 'daily' });
    const tpl = await makeTask(list.id, OWNER_RESET_OFF);
    await endTheDay(tpl.id, { ticked: true });

    const tasks = await loadTasks(list.id, OWNER_RESET_OFF);
    expect(tasks).toHaveLength(1);
    expect(tasks[0].completed_at).not.toBeNull();
  });

  test('on a day the owner\'s Settings frequency leaves out, ticks carry over', async () => {
    const list = await makeList(OWNER_NOT_TODAY, { list_type: 'recurring', reset_days: 'daily' });
    const tpl = await makeTask(list.id, OWNER_NOT_TODAY);
    await endTheDay(tpl.id, { ticked: true });

    const tasks = await loadTasks(list.id, OWNER_NOT_TODAY);
    expect(tasks).toHaveLength(1);
    expect(tasks[0].completed_at).not.toBeNull();
  });
});

describe('completion lists', () => {
  test('a task finished on an earlier day does not come back', async () => {
    const list = await makeList(OWNER, { list_type: 'completion' });
    const tpl = await makeTask(list.id, OWNER);
    await endTheDay(tpl.id, { ticked: true });

    const tasks = await loadTasks(list.id, OWNER);
    expect(tasks).toHaveLength(0);
  });

  test('a task not finished yet is still there today', async () => {
    const list = await makeList(OWNER, { list_type: 'completion' });
    const tpl = await makeTask(list.id, OWNER);
    await endTheDay(tpl.id, { ticked: false });

    const tasks = await loadTasks(list.id, OWNER);
    expect(tasks).toHaveLength(1);
    expect(tasks[0].completed_at).toBeNull();
  });
});

describe('ticking', () => {
  test('ticking records today as done, unticking undoes it, and both survive a reload', async () => {
    const list = await makeList(OWNER, { list_type: 'recurring', reset_days: 'daily' });
    await makeTask(list.id, OWNER);
    const [task] = await loadTasks(list.id, OWNER);

    const on = await request.post(`/api/tasks/${task.id}/toggle`).set('Authorization', auth(OWNER));
    expect(on.status).toBe(200);
    expect((await loadTasks(list.id, OWNER))[0].completed_at).not.toBeNull();

    const off = await request.post(`/api/tasks/${task.id}/toggle`).set('Authorization', auth(OWNER));
    expect(off.status).toBe(200);
    expect((await loadTasks(list.id, OWNER))[0].completed_at).toBeNull();
  });

  test('someone with read access cannot tick', async () => {
    const list = await makeList(OWNER, { list_type: 'recurring', reset_days: 'daily' });
    await makeTask(list.id, OWNER);
    await pool.query(
      `INSERT INTO task_list_shares (list_id, pubkey, permission) VALUES ($1, $2, 'read')`, [list.id, MEMBER],
    );
    const [task] = await loadTasks(list.id, MEMBER);

    const res = await request.post(`/api/tasks/${task.id}/toggle`).set('Authorization', auth(MEMBER));
    expect(res.status).toBe(403);
    expect((await loadTasks(list.id, OWNER))[0].completed_at).toBeNull();
  });
});
