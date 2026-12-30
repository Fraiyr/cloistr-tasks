/**
 * Deleting stays quick however much there is to delete.
 *
 * Every link between tables needs an index on the side that points: without one,
 * each deleted row makes Postgres read the whole pointing table. A list with
 * 100,000 imported tasks was still being deleted after 20 minutes (2026-12-30).
 */

import './setup.js';

import { initializeDatabase, createPool } from '../../database/init.js';

let pool;
beforeAll(async () => {
  await initializeDatabase();
  pool = createPool(process.env.DB_NAME);
});
afterAll(() => pool.end());

test('every foreign key has an index', async () => {
  const { rows } = await pool.query(`
    SELECT c.conrelid::regclass || '.' || a.attname AS missing
    FROM pg_constraint c
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
    WHERE c.contype = 'f' AND c.connamespace = 'public'::regnamespace
      AND NOT EXISTS (SELECT 1 FROM pg_index i WHERE i.indrelid = c.conrelid AND i.indkey[0] = c.conkey[1] AND i.indpred IS NULL)
    ORDER BY 1`);
  expect(rows.map(r => r.missing)).toEqual([]);
});
