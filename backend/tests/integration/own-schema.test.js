// In production our tables are in a schema of their own, not in "public". A start
// must find them there: else it runs the initial script again, which takes the
// triggers off the three busiest tables and puts them back.
import { initializeDatabase, createPool } from '../../database/init.js';

const DB = 'cloistr_tasks_own_schema_test', before = process.env.DB_NAME;
let admin;

beforeAll(async () => {
  admin = createPool('postgres');
  await admin.query(`DROP DATABASE IF EXISTS ${DB}`);
  await admin.query(`CREATE DATABASE ${DB}`);
  await admin.query(`ALTER DATABASE ${DB} SET search_path = tasks, public`);
  const pool = createPool(DB);
  await pool.query('CREATE SCHEMA tasks');
  await pool.end();
  process.env.DB_NAME = DB;
});
afterAll(async () => {
  process.env.DB_NAME = before;
  await admin.query(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`);
  await admin.end();
});

test('a second start leaves the tables in our own schema alone', async () => {
  const look = async () => {
    const pool = createPool(DB);
    const { rows } = await pool.query(`
      SELECT t.oid, t.tgname, c.relnamespace::regnamespace::text AS schema
      FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid WHERE NOT t.tgisinternal ORDER BY t.tgname`);
    await pool.end();
    return rows;
  };
  await initializeDatabase();
  const first = await look();
  expect(first.length).toBeGreaterThan(3);
  expect(first.every((r) => r.schema === 'tasks')).toBe(true);
  await initializeDatabase();
  expect(await look()).toEqual(first);
}, 60_000);
