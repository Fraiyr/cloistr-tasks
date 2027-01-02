/**
 * How long a sign-in lasts, and what ends it.
 */

import http from 'http';
import supertest from 'supertest';
import jwt from 'jsonwebtoken';
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure';

import './setup.js';

import { initializeDatabase, createPool } from '../../database/init.js';
import { app, setPool } from '../../server.js';

const DAY = 86400, now = () => Math.floor(Date.now() / 1000);
const sk = generateSecretKey(), pk = getPublicKey(sk);
const COOKIE = 'other=1; auth_token=signer-session; more=2';
const before = process.env.SIGNER_URL;
let pool, signer, answer, asked;

beforeAll(async () => {
  await initializeDatabase();
  pool = createPool(process.env.DB_NAME);
  setPool(pool);
  signer = http.createServer((req, res) => {
    asked.push([req.url, req.headers.authorization]);
    const [status, body] = answer;
    if (status === 0) return req.socket.destroy();
    res.writeHead(status, { 'content-type': 'application/json' });
    return res.end(JSON.stringify(body));
  });
  await new Promise(r => { signer.listen(0, '127.0.0.1', r); });
  process.env.SIGNER_URL = `http://127.0.0.1:${signer.address().port}`;
});
beforeEach(() => { asked = []; answer = [200, [{ pubkey: 'e'.repeat(64) }, { pubkey: pk }]]; });
afterAll(async () => {
  if (before === undefined) delete process.env.SIGNER_URL; else process.env.SIGNER_URL = before;
  await new Promise(r => { signer.close(r); });
  await pool.query('DELETE FROM users WHERE id = $1', [pk]);
  await pool.end();
});

const call = (method, path, token, cookie) => {
  const req = supertest(app)[method]('/api' + path).set('Authorization', `Bearer ${token}`);
  return cookie ? req.set('Cookie', cookie) : req;
};
const renew = (token, cookie) => call('post', '/auth/refresh', token, cookie);
const signIn = async (cookie) => {
  const { challenge, nonce } = (await supertest(app).get('/api/auth/challenge')).body;
  const signedEvent = finalizeEvent({ kind: 27235, created_at: now(), tags: [], content: JSON.stringify({ challenge, nonce }) }, sk);
  const req = supertest(app).post('/api/auth/verify');
  if (cookie) req.set('Cookie', cookie);
  return (await req.send({ signedEvent })).body.access_token;
};
// The same sign-in, `days` later, with a token that is itself still valid.
const aged = (token, days) => {
  const { iat, exp, ...claims } = jwt.decode(token);
  return jwt.sign({ ...claims, auth_time: claims.auth_time - days * DAY }, process.env.JWT_SECRET, { expiresIn: '1h' });
};

describe('a sign-in without our signer, such as an extension', () => {
  test('is renewed, and keeps the time it began', async () => {
    const first = await signIn();
    const res = await renew(aged(first, 3));
    expect(res.status).toBe(200);
    expect(jwt.decode(res.body.access_token).auth_time).toBe(jwt.decode(first).auth_time - 3 * DAY);
    expect(asked).toEqual([]);
  });

  test('ends 30 days after it began, however often it was renewed', async () => {
    const first = await signIn();
    const last = await renew(aged(first, 29.9));
    expect(jwt.decode(last.body.access_token).exp).toBeLessThanOrEqual(jwt.decode(first).auth_time + Math.ceil(0.1 * DAY) + 5);
    const over = await renew(aged(first, 30.1));
    expect(over.status).toBe(401);
    expect(over.body).toMatchObject({ action: 'login_required' });
  });

  test("somebody else's signer cookie in the browser does not tie it to that", async () => {
    answer = [200, [{ pubkey: 'e'.repeat(64) }]];
    const token = await signIn(COOKIE);
    expect((await renew(token)).status).toBe(200);
  });
});

describe('a sign-in through our signer', () => {
  test('the signer is asked, with its own session, and says it lives: renewed', async () => {
    const token = await signIn(COOKIE);
    asked = [];
    expect((await renew(token, COOKIE)).status).toBe(200);
    expect(asked).toEqual([['/api/v1/keys', 'Bearer signer-session']]);
  });

  test.each([
    ['has ended', COOKIE, [401, { error: 'x' }]],
    ['is not there', undefined, [200, []]],
    ["is another person's", COOKIE, [200, [{ pubkey: 'e'.repeat(64) }]]],
  ])('the signer session %s: not renewed', async (_name, cookie, reply) => {
    const token = await signIn(COOKIE);
    answer = reply;
    const res = await renew(token, cookie);
    expect(res.status).toBe(401);
    expect(res.body.action).toBe('login_required');
    expect(res.body.access_token).toBeUndefined();
  });

  test.each([['a broken one', 'auth_token=\u00e9 x'], ['an enormous one', 'auth_token=' + 'a'.repeat(5000)]])(
    '%s in the cookie is a no, not a silence', async (_name, cookie) => {
      const token = await signIn(COOKIE);
      answer = [0];
      expect((await renew(token, cookie)).status).toBe(401);
    });

  test.each([
    ['nothing', [0]], ['503', [503, {}]], ['429', [429, {}]],
    // A wrong address or a gateway in between is no answer about the session.
    ['403', [403, {}]], ['404', [404, {}]], ['400', [400, {}]], ['a page that is not a list', [200, { ok: true }]],
  ])('the signer answers %s: one more hour, once', async (_name, reply) => {
    const token = await signIn(COOKIE);
    answer = reply;
    const hour = await renew(token, COOKIE);
    expect(hour.status).toBe(200);
    expect(jwt.decode(hour.body.access_token).exp - now()).toBeLessThanOrEqual(3600);
    const again = await renew(hour.body.access_token, COOKIE);
    expect(again.status).toBe(503); // not a refusal: the page keeps what it has and tries again
    expect(again.body.access_token).toBeUndefined();
    answer = [200, [{ pubkey: pk }]];
    const back = await renew(hour.body.access_token, COOKIE);
    expect(jwt.decode(back.body.access_token).exp - now()).toBeGreaterThan(3600);
  });

  test('the signer did not answer at sign-in: signed in, and settled at the first renewal', async () => {
    answer = [503, {}];
    const token = await signIn(COOKIE);
    expect((await call('get', '/lists', token)).status).toBe(200);
    answer = [401, {}];
    expect((await renew(token, COOKIE)).status).toBe(401);
  });
});

describe('a token from before the time was kept', () => {
  const old = () => jwt.sign({ pubkey: pk }, process.env.JWT_SECRET, { expiresIn: '1h' });
  test('works until it runs out, but only a live signer session renews it', async () => {
    expect((await call('get', '/lists', old())).status).toBe(200);
    expect((await renew(old())).status).toBe(401);
    const res = await renew(old(), COOKIE);
    expect(res.status).toBe(200);
    expect(jwt.decode(res.body.access_token).auth_time).toBeGreaterThan(now() - 10);
  });
});

describe('signing out', () => {
  test('ends the token here too, and every one renewed from it', async () => {
    const token = await signIn(), renewed = (await renew(token)).body.access_token, other = await signIn();
    expect((await call('post', '/auth/logout', renewed)).status).toBe(204);
    for (const t of [token, renewed]) {
      const res = await call('get', '/lists', t);
      expect(res.status).toBe(401);
      expect(res.body.action).toBe('login_required');
      expect((await renew(t)).status).toBe(401);
    }
    expect((await call('get', '/lists', other)).status).toBe(200);
  });

  test('also a token from before', async () => {
    const token = jwt.sign({ pubkey: pk, n: 1 }, process.env.JWT_SECRET, { expiresIn: '1h' });
    expect((await call('post', '/auth/logout', token)).status).toBe(204);
    expect((await call('get', '/lists', token)).status).toBe(401);
  });
});

describe('signing out of Tasks on all devices', () => {
  const everywhere = (token) => call('post', '/auth/logout-everywhere', token);
  const works = async (token) => (await call('get', '/lists', token)).status === 200;
  afterEach(() => pool.query('DELETE FROM sign_in_cutoffs WHERE pubkey = $1', [pk]));

  test('ends every sign-in of this person, and what was renewed from it; a later one works', async () => {
    const extension = await signIn(), signer = await signIn(COOKIE);
    const renewed = (await renew(extension)).body.access_token;
    const old = jwt.sign({ pubkey: pk, n: 2 }, process.env.JWT_SECRET, { expiresIn: '1h' });
    const somebody = jwt.sign({ pubkey: 'ef'.repeat(32) }, process.env.JWT_SECRET, { expiresIn: '1h' });
    const push = (token, n) => call('post', '/push/subscribe', token).send({ endpoint: 'https://renewal.push.example/' + n, keys: { p256dh: 'k', auth: 'a' } });
    expect((await push(signer, 1)).status).toBe(201);
    expect((await push(somebody, 2)).status).toBe(201);
    expect((await everywhere(extension)).status).toBe(204);
    const left = await pool.query("DELETE FROM push_subscriptions WHERE endpoint LIKE 'https://renewal.push.example/%' RETURNING endpoint");
    expect(left.rows).toEqual([{ endpoint: 'https://renewal.push.example/2' }]); // no more notifications there either
    for (const t of [extension, renewed, signer, old]) {
      expect(await works(t)).toBe(false);
      expect((await renew(t, COOKIE)).status).toBe(401);
    }
    expect(await works(somebody)).toBe(true);
    await new Promise(r => { setTimeout(r, 1100); });
    expect(await works(await signIn())).toBe(true);
  });

  test('the calendar address goes on, unless it is to end too', async () => {
    const token = await signIn();
    await call('get', '/user/profile', token);
    const address = (await call('post', '/user/ical-token', token)).body.ical_token;
    const feed = async () => (await supertest(app).get(`/api/ical/${address}.ics`)).status;
    for (const body of [undefined, { calendar: false }, { calendar: 'true' }]) {
      await pool.query('DELETE FROM sign_in_cutoffs WHERE pubkey = $1', [pk]);
      expect((await everywhere(token).send(body)).status).toBe(204);
      expect(await feed()).toBe(200);
    }
    await pool.query('DELETE FROM sign_in_cutoffs WHERE pubkey = $1', [pk]);
    expect((await everywhere(token).send({ calendar: true })).status).toBe(204);
    expect(await feed()).toBe(404);
    expect(await works(token)).toBe(false);
  });

  test('a second time moves the line, never back', async () => {
    const first = await signIn();
    await everywhere(first);
    await pool.query("UPDATE sign_in_cutoffs SET not_before = NOW() + INTERVAL '1 minute' WHERE pubkey = $1", [pk]);
    const { rows: [before] } = await pool.query('SELECT not_before FROM sign_in_cutoffs WHERE pubkey = $1', [pk]);
    await pool.query("UPDATE sign_in_cutoffs SET not_before = NOW() - INTERVAL '1 minute' WHERE pubkey = $1", [pk]);
    expect((await everywhere(await signIn())).status).toBe(204);
    const { rows: [after] } = await pool.query('SELECT not_before FROM sign_in_cutoffs WHERE pubkey = $1', [pk]);
    expect(after.not_before.getTime()).toBeGreaterThan(Date.now() - 10_000);
    expect(before.not_before.getTime()).toBeGreaterThan(after.not_before.getTime());
  });
});

test('what a page is told about its token does not include the session', async () => {
  const { user } = (await call('get', '/auth/token-info', await signIn())).body;
  expect(Object.keys(user).join()).not.toMatch(/sid|session|auth_time/);
});
