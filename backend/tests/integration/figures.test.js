// The figures are for our monitoring: not on the port the public names lead to,
// and with no real path in them.
import './setup.js';
import supertest from 'supertest';
import { app, figures } from '../../server.js';

const SECRET = 'cafe'.repeat(16);
const read = async () => (await supertest(figures).get('/metrics')).text;

test.each(['/metrics', '/METRICS', '/Metrics/', '/metrics/', '/%6detrics', '//metrics'])('the public port does not know %s', async (path) => {
  const res = await supertest(app).get(path);
  expect(res.status).toBe(404);
  expect(res.text).not.toContain('http_requests_total');
});

test('their own port answers that one path only', async () => {
  expect(await read()).toContain('http_requests_total');
  for (const path of ['/', '/METRICS', '/health', '/api/lists']) expect((await supertest(figures).get(path)).status).toBe(404);
  expect((await supertest(figures).post('/metrics')).status).toBe(404);
});

test('a path is the one that was written: no other case, no slash at the end', async () => {
  for (const path of ['/API/auth/config', '/api/Auth/config', '/api/auth/config/']) expect((await supertest(app).get(path)).text).toContain('Endpoint not found');
  expect((await supertest(app).get('/api/auth/config')).status).toBe(200);
});

test('no real path in a label, whatever was asked', async () => {
  await supertest(app).propfind(`/api/ical/${SECRET}.ics`);
  await supertest(app).get(`/nowhere/${SECRET}`);
  await supertest(app).post(`/api/lists/${SECRET}/share`).set('content-type', 'application/json').send('{bad');
  await supertest(app).get('/api/auth/config');
  const text = await read();
  expect(text).not.toContain(SECRET);
  expect(text).toContain('route="(no route)"');
  expect(text).toContain('route="/api/auth/config"');
});
