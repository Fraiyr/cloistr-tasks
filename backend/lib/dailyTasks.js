import { log } from './log.js';
/**
 * Start today for a user's lists, on demand.
 *
 * A list's tasks are stored as one row per task per day (tasks.reset_date), and
 * every read shows only today's rows. Nothing reliable created those rows on a
 * new day: the "Create today's tasks" button had to be pressed by hand, and the
 * cluster job that was meant to do it every morning could not reach the
 * backend (and would have been refused without an admin token). So a recurring
 * list loaded empty on every new day.
 *
 * Instead, whoever opens a list first on a given day starts that day for it.
 * For each active task in a non-board list the caller can see that has no row
 * for today yet:
 *
 *   - the list is due today by its OWN schedule (reset_enabled, reset_days,
 *     custom_reset_days) AND by the owner's Settings (automatic reset on, and
 *     "Reset frequency" includes today): the new row starts unticked;
 *   - otherwise: the new row carries the most recent earlier day's tick, so a
 *     weekday list is not wiped on Saturday.
 *
 * Completion lists keep their existing rule: a task finished on an earlier day
 * gets no new row, so it does not come back.
 *
 * Safe to call on every load and from several requests at once: rows that
 * already exist are left alone (NOT EXISTS, plus the UNIQUE(template_id,
 * reset_date) constraint for the race).
 *
 * "Today" is list_day() (migration 027): it starts at the reset time in the
 * owner's timezone, and never goes back to an earlier day.
 */
const START_TODAY_SQL = `
  INSERT INTO tasks (template_id, list_id, reset_date, completed_at, created_at)
  SELECT tt.id,
         tt.list_id,
         today.day,
         CASE WHEN due.fresh THEN NULL ELSE prev.completed_at END,
         NOW()
  FROM task_templates tt
  JOIN task_lists tl ON tl.id = tt.list_id
  CROSS JOIN LATERAL (SELECT list_day(tl.id, COALESCE($3::timestamptz, NOW())) AS day OFFSET 0) today
  LEFT JOIN user_settings owner_settings ON owner_settings.user_id = tl.user_id
  LEFT JOIN LATERAL (
    SELECT p.completed_at
    FROM tasks p
    WHERE p.template_id = tt.id AND p.reset_date < today.day
    ORDER BY p.reset_date DESC
    LIMIT 1
  ) prev ON true
  CROSS JOIN LATERAL (
    SELECT COALESCE(owner_settings.reset_enabled, true)
       AND COALESCE(tl.reset_enabled, true)
       AND (
             COALESCE(tl.reset_days, 'daily') = 'daily'
          OR (tl.reset_days = 'weekdays' AND EXTRACT(ISODOW FROM today.day) BETWEEN 1 AND 5)
          OR (tl.reset_days = 'weekends' AND EXTRACT(ISODOW FROM today.day) IN (6, 7))
          OR (tl.reset_days = 'custom'
              AND to_char(today.day, 'FMday') = ANY (COALESCE(tl.custom_reset_days, '{}')))
       )
       AND (
             COALESCE(owner_settings.reset_days, 'daily') = 'daily'
          OR (owner_settings.reset_days = 'weekdays' AND EXTRACT(ISODOW FROM today.day) BETWEEN 1 AND 5)
          OR (owner_settings.reset_days = 'weekends' AND EXTRACT(ISODOW FROM today.day) IN (6, 7))
          OR (owner_settings.reset_days = 'custom'
              AND EXTRACT(DOW FROM today.day)::int = ANY (COALESCE(owner_settings.custom_reset_days, '{}')))
       ) AS fresh
  ) due
  WHERE tl.active = true
    AND tt.active = true
    AND tl.list_type IS DISTINCT FROM 'board'
    AND ($2::integer IS NULL OR tl.id = $2::integer)
    AND (
      tl.user_id = $1
      OR EXISTS (SELECT 1 FROM task_list_shares s WHERE s.list_id = tl.id AND s.pubkey = $1)
    )
    AND NOT EXISTS (
      SELECT 1 FROM tasks t WHERE t.template_id = tt.id AND t.reset_date = today.day
    )
    AND NOT (
      tl.list_type = 'completion'
      AND EXISTS (
        SELECT 1 FROM tasks done
        WHERE done.template_id = tt.id
          AND done.completed_at IS NOT NULL
          AND done.reset_date < today.day
      )
    )
  ON CONFLICT (template_id, reset_date) DO NOTHING
`;

/**
 * @param {import('pg').Pool} pool
 * @param {string} userId   the caller's pubkey
 * @param {number|string|null} [listId]  limit to one list (already access-checked)
 * @param {string|null} [at]  the moment to treat as now (tests)
 * @returns {Promise<number>} rows created
 */
export async function startToday(pool, userId, listId = null, at = null) {
  const result = await pool.query(START_TODAY_SQL, [userId, listId, at]);
  return result.rowCount;
}

/**
 * startToday for a request path: a failure is logged and the load carries on,
 * because showing the list as it stands beats refusing to show it at all.
 */
export async function startTodayQuietly(pool, userId, listId = null) {
  try {
    return await startToday(pool, userId, listId);
  } catch (error) {
    log.error('Error starting today for lists:', error);
    return 0;
  }
}

/** The day a list is on now, as YYYY-MM-DD. */
export async function listDay(pool, listId) {
  const result = await pool.query('SELECT list_day($1)::text AS day', [listId]);
  return result.rows[0].day;
}
