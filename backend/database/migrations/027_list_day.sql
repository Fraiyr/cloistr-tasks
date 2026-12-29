-- 027_list_day.sql
--
-- The reset time and timezone in Settings were saved but never used: every
-- list changed day at midnight UTC. list_day() is now the one answer to "what
-- day is it for this list?".
--
-- Down: database/migrations/down/027_list_day.sql

-- Every list was given 06:00 when it was created, so the time in Settings
-- could never apply. No value now means "same as Settings". The stored times
-- had no effect before this migration, so dropping the default ones is safe.
ALTER TABLE task_lists ALTER COLUMN reset_time DROP DEFAULT;
UPDATE task_lists SET reset_time = NULL WHERE reset_time = '06:00';

-- The day starts at the reset time (the list's own, else the owner's) on the
-- owner's local clock.
--
-- A list never goes back to an earlier day: if a later day has already been
-- started (the owner moved west, chose a later reset time, or the clocks went
-- back) it stays on that day until the clock catches up. The 3-day limit
-- covers the largest such move and stops a stray future row freezing the list.
CREATE OR REPLACE FUNCTION list_day(p_list_id INTEGER, p_at TIMESTAMPTZ DEFAULT NOW())
RETURNS DATE AS $$
DECLARE
    v_time TIME;
    v_zone TEXT;
    v_local TIMESTAMP;
    v_day DATE;
BEGIN
    SELECT COALESCE(tl.reset_time, us.reset_time, '06:00'), COALESCE(us.reset_timezone, 'UTC')
      INTO v_time, v_zone
      FROM task_lists tl
      LEFT JOIN user_settings us ON us.user_id = tl.user_id
     WHERE tl.id = p_list_id;

    BEGIN
        v_local := p_at AT TIME ZONE v_zone;
    EXCEPTION WHEN invalid_parameter_value THEN
        v_local := p_at AT TIME ZONE 'UTC';
    END;
    v_day := (v_local - v_time::interval)::date;

    RETURN GREATEST(v_day, (
        SELECT MAX(t.reset_date)::date FROM tasks t
         WHERE t.list_id = p_list_id AND t.reset_date BETWEEN v_day AND v_day + 3
    ));
END;
$$ LANGUAGE plpgsql STABLE;
