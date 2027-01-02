/**
 * What ends here when our signer says that a person signed out everywhere or
 * deleted the account, and what does not when it says nothing.
 */
import http from 'http';
import { jest } from '@jest/globals';
import supertest from 'supertest';
import jwt from 'jsonwebtoken';

import './setup.js';

const sendNotification = jest.fn(async () => ({}));
jest.unstable_mockModule('web-push', () => ({ default: { sendNotification, setVapidDetails: () => {} } }));
const { initializeDatabase, createPool } = await import('../../database/init.js');
const { app, setPool } = await import('../../server.js');
const { asksAboutEnds, learnCalendarEnds, _forget } = await import('../../lib/signerEnds.js');
const { notifyBoardContributors } = await import('../../lib/notify.js');

const ME = '5a'.repeat(32), OTHER = '5b'.repeat(32), SECRET = 's'.repeat(32);
const KEYS = ['SIGNER_INTERNAL_URL', 'SIGNER_INTERNAL_API_SECRET', 'VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY'];
const before = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
const real = Date.now;
const START = Math.floor(real() / 1000);
let pool, signer, answer, asked, ahead = 0;

const clean = async () => {
  for (const pk of [ME, OTHER]) {
    await pool.query('DELETE FROM sign_in_cutoffs WHERE pubkey = $1', [pk]);
    await pool.query('DELETE FROM push_subscriptions WHERE user_pubkey = $1', [pk]);
    await pool.query('DELETE FROM users WHERE id = $1', [pk]);
  }
};
beforeAll(async () => {
  await initializeDatabase();
  pool = createPool(process.env.DB_NAME);
  setPool(pool);
  signer = http.createServer((req, res) => {
    const pubkey = new URL(req.url, 'http://x').searchParams.get('pubkey');
    asked.push([req.url, req.headers.authorization]);
    const [status, body] = answer(pubkey);
    if (status === 0) return req.socket.destroy();
    if (status === 'hang') return undefined;
    res.writeHead(status, { 'content-type': 'application/json', location: '/elsewhere' });
    return res.end(JSON.stringify(body));
  });
  await new Promise((r) => { signer.listen(0, '127.0.0.1', r); });
  process.env.SIGNER_INTERNAL_URL = `http://127.0.0.1:${signer.address().port}/`;
  process.env.SIGNER_INTERNAL_API_SECRET = SECRET;
  process.env.VAPID_PUBLIC_KEY = 'pub';
  process.env.VAPID_PRIVATE_KEY = 'priv';
  Date.now = () => real() + ahead * 1000;
});
beforeEach(async () => { await clean(); _forget(); asked = []; ahead = 0; answer = says(null); sendNotification.mockClear(); });
afterAll(async () => {
  Date.now = real;
  for (const k of KEYS) if (before[k] === undefined) delete process.env[k]; else process.env[k] = before[k];
  signer.closeAllConnections();
  await new Promise((r) => { signer.close(r); });
  await clean();
  await pool.end();
});

const says = (endedBefore, deleted = false, who = ME) => (pubkey) => [200, { pubkey, ended_before: pubkey === who ? endedBefore : null, account_deleted: pubkey === who && deleted }];
const token = (began = START - 100, pubkey = ME) => jwt.sign({ pubkey, sid: `${pubkey.slice(0, 4)}-${began}`, auth_time: began }, process.env.JWT_SECRET, { expiresIn: '12h' });
const call = (method, path, t) => supertest(app)[method]('/api' + path).set('Authorization', `Bearer ${t}`);
const read = async (t) => (await call('get', '/lists', t)).status;
const write = async (t) => (await call('post', '/lists', t).send({ name: 'zz' })).status;
const address = async (t) => { await call('get', '/user/profile', t); return (await call('post', '/user/ical-token', t)).body.ical_token; };
const feed = async (a) => (await supertest(app).get(`/api/ical/${a}.ics`)).status;

test('asks as agreed: by key, with our own secret', async () => {
  expect(await read(token())).toBe(200);
  expect(asked).toEqual([[`/internal/v1/sessions-ended?pubkey=${ME}`, `Bearer ${SECRET}`]]);
});

test.each([['signed out everywhere', false], ['account deleted', true]])('%s: earlier sign-ins neither read, write nor renew; a later one does', async (_, deleted) => {
  const T = START - 50;
  answer = says(T, deleted);
  for (const began of [T - 1000, T - 1]) {
    expect([await read(token(began)), await write(token(began)), (await call('post', '/auth/refresh', token(began))).status]).toEqual([401, 401, 401]);
  }
  await call('get', '/user/profile', token(T));
  expect([await read(token(T)), await write(token(T))]).toEqual([200, 201]);
  expect(await read(token(T - 1000, OTHER))).toBe(200);
});

test('a token renewed after the event still counts from its first sign-in', async () => {
  const renewed = (await call('post', '/auth/refresh', token())).body.access_token;
  expect(jwt.decode(renewed).iat).toBeGreaterThan(START - 50);
  _forget();
  answer = says(START - 50);
  expect(await read(renewed)).toBe(401);
});

test('an answer counts two minutes for reading, 30 seconds before a write', async () => {
  const t = token();
  await call('get', '/user/profile', t);
  answer = says(START - 50);
  ahead = 29;
  expect(await write(t)).toBe(201);
  ahead = 110;
  expect(await read(t)).toBe(200);
  expect(asked).toHaveLength(1);
  expect(await write(t)).toBe(401);
  expect(await read(t)).toBe(401);
});

test('and after two minutes reading asks again', async () => {
  const t = token();
  expect(await read(t)).toBe(200);
  answer = says(START - 50);
  ahead = 121;
  expect(await read(t)).toBe(401);
});

const SILENCE = [
  ['does not answer', () => [0]], ['hangs', () => ['hang']],
  ...[302, 400, 401, 404, 405, 500, 503].map((s) => [`says ${s}`, () => [s, {}]]),
  ['speaks of somebody else', () => [200, { pubkey: 'c3'.repeat(32), ended_before: START, account_deleted: true }]],
  ['leaves the time out', (pubkey) => [200, { pubkey, account_deleted: true }]],
  ['gives milliseconds', (pubkey) => [200, { pubkey, ended_before: real(), account_deleted: true }]],
  ['gives a text', (pubkey) => [200, { pubkey, ended_before: String(START), account_deleted: true }]],
];
test.each(SILENCE)('the signer %s: nobody is signed out, and nobody it ended comes back', async (_, silent) => {
  const t = token(), old = token(START - 100, OTHER);
  await call('get', '/user/profile', t);
  answer = says(START - 50, false, OTHER);
  expect(await read(old)).toBe(401);
  _forget(); // as after a restart
  answer = silent;
  expect([await read(t), await write(t), await read(old)]).toEqual([200, 201, 401]);
}, 15000);

test('somebody known to be signed out is refused at once, without asking the signer', async () => {
  answer = says(START - 50);
  expect(await read(token())).toBe(401);
  _forget(); asked = []; answer = () => ['hang'];
  const t0 = real();
  expect([await read(token()), await write(token())]).toEqual([401, 401]);
  expect(asked).toHaveLength(0);
  expect(real() - t0).toBeLessThan(1000);
});

test('an older answer, as another pod may have, never lowers the time that is there', async () => {
  const stored = async () => (await pool.query('SELECT EXTRACT(EPOCH FROM not_before)::int AS t FROM sign_in_cutoffs WHERE pubkey = $1', [ME])).rows[0].t;
  answer = says(START - 10);
  await read(token(START - 5));
  expect(await stored()).toBe(START - 11);
  _forget(); answer = says(START - 50);
  expect(await read(token(START - 5))).toBe(200); // asks, and is told the older time
  expect(asked).toHaveLength(2);
  expect(await stored()).toBe(START - 11);
  expect(await read(token(START - 30))).toBe(401);
});

test('after a failure the same key is not asked about again for ten seconds', async () => {
  const t = token();
  answer = () => [503, {}];
  await read(t); await read(t); await write(t);
  expect(asked).toHaveLength(1);
  ahead = 11;
  answer = says(START - 50);
  expect(await read(t)).toBe(401);
});

test('after three failures in a row nobody waits for the signer, and one request finds it back', async () => {
  const person = (n) => token(START - 100, n.toString(16).padStart(2, '0').repeat(32));
  // One that was ended before the silence stays out through the pause.
  answer = says(START - 50);
  expect(await read(token())).toBe(401);
  asked = []; ahead = 130; answer = () => ['hang'];
  await Promise.all([1, 2, 3].map((n) => read(person(n))));
  expect(asked).toHaveLength(3);
  const t0 = real();
  expect(await Promise.all([4, 5, 6, 7].map((n) => read(person(n))))).toEqual([200, 200, 200, 200]);
  expect(await read(token())).toBe(401);
  expect(real() - t0).toBeLessThan(1500);
  expect(asked).toHaveLength(3);
  // The pause is over, the signer still silent: one asks, the others go on.
  ahead += 11;
  expect(await Promise.all([4, 5, 6, 7].map((n) => read(person(n))))).toEqual([200, 200, 200, 200]);
  expect(asked).toHaveLength(4);
  // It is back: the first finds out, and then everybody is asked about again.
  ahead += 11; answer = says(null);
  await read(person(5));
  await Promise.all([6, 7].map((n) => read(person(n))));
  expect(asked).toHaveLength(7);
});

test('many requests at once ask once', async () => {
  const t = token();
  await Promise.all([1, 2, 3, 4, 5].map(() => read(t)));
  expect(asked).toHaveLength(1);
});

describe('calendar addresses', () => {
  test('signed out everywhere: goes on', async () => {
    const a = await address(token());
    _forget(); answer = says(START - 50);
    expect(await feed(a)).toBe(200);
  });

  test('account deleted: ends, once; a later sign-in with the same key makes a new one that stays', async () => {
    const a = await address(token());
    _forget(); answer = says(START - 50, true);
    expect(await feed(a)).toBe(404);
    const later = token(START - 10);
    expect((await call('get', '/user/ical-token', later)).body).toEqual({ ical_token: null, ended: true });
    const b = await address(later);
    _forget();
    expect(await learnCalendarEnds(pool)).toBe(true);
    expect([await feed(b), await feed(a)]).toEqual([200, 404]);
    _forget(); answer = says(START - 5, true); // deleted a second time
    expect(await feed(b)).toBe(404);
  });

  test('signed out first, account deleted later: ends, though that sign-in is no longer asked about', async () => {
    const t = token(START - 100), a = await address(t);
    _forget(); answer = says(START - 50);
    expect(await learnCalendarEnds(pool)).toBe(true);
    expect((await call('get', '/user/profile', t)).status).toBe(401);
    expect(await feed(a)).toBe(200);
    _forget(); answer = says(START - 5, true);
    expect((await call('get', '/user/profile', t)).status).toBe(401);
    expect(await learnCalendarEnds(pool)).toBe(true);
    expect((await pool.query('SELECT ical_token FROM user_settings WHERE user_id = $1', [ME])).rows).toEqual([{ ical_token: null }]);
  });

  test('one that nobody opens ends by the daily look', async () => {
    const a = await address(token());
    _forget(); answer = says(START - 50, true);
    expect(await learnCalendarEnds(pool)).toBe(true);
    _forget(); answer = () => [503, {}];
    expect(await feed(a)).toBe(404);
    await address(token(START, OTHER));
    _forget();
    expect(await learnCalendarEnds(pool)).toBe(false); // to be tried again soon
  });
});

test.each([['signed out everywhere', false], ['account deleted', true]])('%s: no more notifications to earlier sign-ins', async (_, deleted) => {
  const owner = token(START - 100, OTHER);
  await call('get', '/user/profile', token()); await call('get', '/user/profile', owner);
  const board = (await call('post', '/lists', owner).send({ name: 'zz', list_type: 'board' })).body.id;
  expect((await call('post', `/lists/${board}/shares`, owner).send({ pubkey: ME, permission: 'read' })).status).toBeLessThan(300);
  const on = (t, n) => call('post', '/push/subscribe', t).send({ endpoint: `https://push.example/ends-${n}`, keys: { p256dh: 'k', auth: 'a' } });
  const notify = () => notifyBoardContributors(pool, board, OTHER, 'New card', 'x');
  expect((await on(token(), 1)).status).toBe(201);
  await notify();
  expect(sendNotification).toHaveBeenCalledTimes(1);
  _forget(); answer = says(START - 50, deleted);
  await notify();
  expect(sendNotification).toHaveBeenCalledTimes(1);
  expect((await pool.query('SELECT 1 FROM push_subscriptions WHERE user_pubkey = $1', [ME])).rowCount).toBe(0);
  expect((await on(token(START - 10), 2)).status).toBe(201);
  await notify();
  expect(sendNotification).toHaveBeenCalledTimes(2);
});

describe('settings', () => {
  const url = 'http://signer:7779';
  test('both or neither', () => {
    expect(asksAboutEnds({})).toBe(false);
    expect(asksAboutEnds({ SIGNER_INTERNAL_URL: url, SIGNER_INTERNAL_API_SECRET: SECRET })).toBe(true);
    expect(() => asksAboutEnds({ SIGNER_INTERNAL_URL: url })).toThrow(/SIGNER_INTERNAL_API_SECRET is missing/);
    expect(() => asksAboutEnds({ SIGNER_INTERNAL_API_SECRET: SECRET })).toThrow(/SIGNER_INTERNAL_URL is missing/);
    expect(() => asksAboutEnds({ SIGNER_INTERNAL_URL: url, SIGNER_INTERNAL_API_SECRET: 'short' })).toThrow(/32/);
  });

  test('off: nobody is asked', async () => {
    const url = process.env.SIGNER_INTERNAL_URL;
    delete process.env.SIGNER_INTERNAL_URL; delete process.env.SIGNER_INTERNAL_API_SECRET;
    try {
      answer = says(START);
      expect(await read(token())).toBe(200);
      expect(asked).toEqual([]);
    } finally { process.env.SIGNER_INTERNAL_URL = url; process.env.SIGNER_INTERNAL_API_SECRET = SECRET; }
  });
});
