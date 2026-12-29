/**
 * Links on a card (specs/tasks-core/design-card-links.md): an address and a
 * title, seen by people on the board and by nobody else.
 */

import crypto from 'crypto';
import supertest from 'supertest';
import jwt from 'jsonwebtoken';
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure';

import './setup.js';

process.env.APP_URL = 'https://tasks.test';

import { initializeDatabase, createPool } from '../../database/init.js';
import { app, setPool } from '../../server.js';

const SK = generateSecretKey();
const WRITER = getPublicKey(SK);
const [OWNER, READER, STRANGER, FRESH] = ['6a', '7b', '8c', '9d'].map(x => x.repeat(32));
const bearer = (u) => `Bearer ${jwt.sign({ pubkey: u }, process.env.JWT_SECRET, { expiresIn: '1h' })}`;
const PAGE = 'https://pages.cloistr.test/naddr1abc';

let pool, request, board, card, url;
const call = (method, path, user, body) => {
  const r = request[method](path);
  if (user) r.set('Authorization', bearer(user));
  return body ? r.send(body) : r;
};

/** What another Cloistr app sends: signed by the person, covering the body. */
function signed(method, path, body, { payload = true, sendBody = body } = {}) {
  const raw = JSON.stringify(body);
  const tags = [['u', 'https://tasks.test' + path], ['method', method], ['nonce', crypto.randomUUID()]];
  if (payload) tags.push(['payload', crypto.createHash('sha256').update(raw).digest('hex')]);
  const event = finalizeEvent({ kind: 27235, created_at: Math.floor(Date.now() / 1000), tags, content: '' }, SK);
  return request[method.toLowerCase()](path)
    .set('Authorization', 'Nostr ' + Buffer.from(JSON.stringify(event)).toString('base64'))
    .set('Content-Type', 'application/json')
    .send(JSON.stringify(sendBody));
}

beforeAll(async () => {
  await initializeDatabase();
  pool = createPool(process.env.DB_NAME);
  setPool(pool);
  request = supertest(app);
  await pool.query('DELETE FROM task_lists WHERE user_id = ANY($1)', [[OWNER, READER, STRANGER, FRESH]]);
  for (const u of [OWNER, WRITER, READER, STRANGER, FRESH]) await call('get', '/api/lists', u);

  board = (await call('post', '/api/lists', OWNER, { name: 'Linked', list_type: 'board' })).body;
  await call('post', `/api/lists/${board.id}/shares`, OWNER, { pubkey: WRITER, permission: 'write' });
  await call('post', `/api/lists/${board.id}/shares`, OWNER, { pubkey: READER, permission: 'read' });
  const { columns } = (await call('get', `/api/boards/${board.id}`, OWNER)).body;
  card = (await call('post', `/api/boards/${board.id}/cards`, OWNER, { columnId: columns[0].id, title: 'Has links' })).body;
  url = `/api/cards/${card.id}/links`;
}, 30_000);

beforeEach(() => pool.query('DELETE FROM card_links').catch(() => {}));
afterAll(async () => { if (pool) await pool.end(); });

describe('who can do what', () => {
  test('a writer adds a link, a reader sees it but cannot add or remove', async () => {
    const made = await call('post', url, WRITER, { url: PAGE, title: ' Launch plan ' });
    expect(made.status).toBe(201);
    expect(made.body).toMatchObject({ url: PAGE, title: 'Launch plan', added_by: WRITER });

    const seen = await call('get', url, READER);
    expect(seen.body.map(l => l.title)).toEqual(['Launch plan']);
    expect((await call('post', url, READER, { url: PAGE + '2' })).status).toBe(403);
    expect((await call('delete', `${url}/${made.body.id}`, READER)).status).toBe(403);

    expect((await call('delete', `${url}/${made.body.id}`, OWNER)).status).toBe(204);
    expect((await call('get', url, READER)).body).toEqual([]);
  });

  test('on a public board, signed-out visitors and strangers get no links from any route', async () => {
    await call('post', url, OWNER, { url: PAGE, title: 'Secret title' });
    expect((await call('put', `/api/lists/${board.id}`, OWNER, { visibility: 'public' })).status).toBe(200);

    expect((await call('get', url)).status).toBe(401);
    expect((await call('post', url, null, { url: PAGE })).status).toBe(401);
    expect((await call('get', url, STRANGER)).status).toBe(404);
    for (const user of [null, STRANGER]) {
      const page = await call('get', `/api/public/boards/${board.id}`, user);
      expect(page.status).toBe(200);
      expect(page.text).toContain('Has links');
      expect(page.text).not.toMatch(/Secret title|naddr1abc|link_count/);
    }
  });

  test('a link is only removed through its own card', async () => {
    const other = (await call('post', `/api/boards/${board.id}/cards`, OWNER, { columnId: card.column_id, title: 'Other' })).body;
    const made = (await call('post', url, OWNER, { url: PAGE })).body;
    expect((await call('delete', `/api/cards/${other.id}/links/${made.id}`, OWNER)).status).toBe(404);
    expect((await call('get', url, OWNER)).body).toHaveLength(1);
  });
});

describe('what counts as a link', () => {
  test.each(['http://pages.cloistr.test/x', 'javascript:alert(1)', 'data:text/html,x', 'not a link', '', 'https://user:pw@site.test/', 'https://site.test/' + 'x'.repeat(2048)])(
    'refuses "%s"', async (bad) => {
      const res = await call('post', url, OWNER, { url: bad });
      expect(res.status).toBe(400);
      expect(res.body.error).toBe('Enter a full web address that starts with https://');
    });

  test('a title over 200 characters is refused', async () => {
    expect((await call('post', url, OWNER, { url: PAGE, title: 'x'.repeat(201) })).status).toBe(400);
  });

  test('the same address again gives the link that is already there', async () => {
    const first = await call('post', url, OWNER, { url: PAGE, title: 'One' });
    const again = await call('post', url, WRITER, { url: PAGE, title: 'Two' });
    expect(again.status).toBe(200);
    expect(again.body).toMatchObject({ id: first.body.id, title: 'One' });
  });
});

describe('from another Cloistr app, signed by the person', () => {
  test('a signed request that covers its body adds a link', async () => {
    const res = await signed('POST', url, { url: PAGE, title: 'From Pages' });
    expect(res.status).toBe(201);
    expect(res.body.added_by).toBe(WRITER);
  });

  test('a body the signature does not cover, or does not match, is refused', async () => {
    expect((await signed('POST', url, { url: PAGE }, { payload: false })).status).toBe(401);
    expect((await signed('POST', url, { url: PAGE }, { sendBody: { url: 'https://evil.test/' } })).status).toBe(401);
    expect((await call('get', url, OWNER)).body).toEqual([]);
  });
});

test('the board says how many links each card has', async () => {
  await call('post', url, OWNER, { url: PAGE });
  const cards = (await call('get', `/api/boards/${board.id}`, READER)).body.columns.flatMap(c => c.cards);
  expect(cards.find(c => c.id === card.id).link_count).toBe(1);
});

test('links survive export and import; an unsafe one in a file is left out', async () => {
  await call('post', url, OWNER, { url: PAGE, title: 'Launch plan' });
  const data = (await call('get', '/api/user/export', OWNER)).body;
  expect(data.board_card_links).toEqual([expect.objectContaining({ card_id: card.id, url: PAGE, title: 'Launch plan', added_by: OWNER })]);
  data.board_card_links.push({ card_id: card.id, url: 'javascript:alert(1)' });

  const res = await call('post', '/api/user/import', FRESH, data);
  expect(res.status).toBe(200);
  const again = (await call('get', '/api/user/export', FRESH)).body;
  expect(again.board_card_links.map(l => [l.url, l.title, l.added_by])).toEqual([[PAGE, 'Launch plan', FRESH]]);
});
