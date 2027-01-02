// Sharing between two people, end to end (R42 and R44 of tasks-core).
//
// Two real Chromium sessions with two different keys, the BUILT page
// (frontend/dist), the real backend and a real Postgres. Nothing about sharing
// is stubbed: the owner uses the Contributors panel, and the other person's own
// dashboard, board and list are what is checked. The rules a page cannot show
// (a read-only person sending a change anyway) are checked against the server.
//
// Not part of `npm test`; CI runs it in the `browser` job. By hand:
//   cd frontend && npm run build
//   DB_HOST=127.0.0.1 DB_PORT=5432 DB_USER=postgres DB_PASSWORD=postgres node e2e/sharing.mjs
// It creates and uses the database named in E2E_DB_NAME, never DB_NAME.
// PLAYWRIGHT_FROM: a node_modules directory holding playwright or playwright-core.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { finalizeEvent, generateSecretKey, getPublicKey, nip19 } from 'nostr-tools';
import { cspHeader, watchCsp } from './csp.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(process.env.PLAYWRIGHT_FROM ? path.join(process.env.PLAYWRIGHT_FROM, 'x') : import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require('playwright-core')); }

const DIST = path.resolve(here, '../dist');
const PORT = 4418, API_PORT = 4419, ORIGIN = `http://localhost:${PORT}`;
const WAIT = 10000;
let failed = 0;
const cspRefused = [];

// ---- the real backend, and the page in front of it as nginx serves it ----
const backend = spawn(process.execPath, ['server.js'], {
  cwd: path.resolve(here, '../../backend'),
  env: { ...process.env, PORT: String(API_PORT), DB_NAME: process.env.E2E_DB_NAME || 'cloistr_tasks_e2e',
    JWT_SECRET: 'e2e-only-secret-not-a-known-placeholder-51c0d2', APP_URL: ORIGIN },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let backendLog = '';
for (const s of [backend.stdout, backend.stderr]) s.on('data', d => { backendLog = (backendLog + d).slice(-2500); });

const TYPES = { '.js': 'application/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml', '.json': 'application/json' };
const server = http.createServer((req, res) => {
  const url = new URL(req.url, ORIGIN);
  if (url.pathname.startsWith('/api/')) {
    const up = http.request({ port: API_PORT, host: '127.0.0.1', path: req.url, method: req.method, headers: req.headers },
      r => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
    up.on('error', () => { res.writeHead(502); res.end(); });
    return req.pipe(up);
  }
  if (url.pathname === '/config.js') {
    res.writeHead(200, { 'content-type': TYPES['.js'] });
    return res.end(`window.__CLOISTR_CONFIG__=${JSON.stringify({ appUrl: ORIGIN, environment: 'staging', baseDomain: 'localhost',
      relayUrl: 'wss://127.0.0.1:9', signerUrl: 'http://127.0.0.1:9', blossomUrl: 'http://127.0.0.1:9', discoveryUrl: 'http://127.0.0.1:9' })};`);
  }
  let f = path.join(DIST, url.pathname);
  if (!f.startsWith(DIST) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(DIST, 'index.html');
  res.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream', ...cspHeader('http://127.0.0.1:9', 'wss://127.0.0.1:9') });
  fs.createReadStream(f).pipe(res);
});

async function backendReady() {
  for (let i = 0; i < 60; i++) {
    if (backend.exitCode !== null) break;
    if (await fetch(`http://127.0.0.1:${API_PORT}/health`).then(r => r.ok, () => false)) return;
    await new Promise(r => setTimeout(r, 500));
  }
  throw new Error('the backend did not start:\n' + backendLog);
}

// ---- a person: a key, a browser of their own, signed in through the page ----
async function person(browser, name) {
  const sk = generateSecretKey(), pubkey = getPublicKey(sk);
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  watchCsp(context, cspRefused);
  await context.exposeFunction('__sign', e => finalizeEvent(e, sk));
  await context.addInitScript(pk => {
    window.nostr = { getPublicKey: async () => pk, signEvent: e => window.__sign(JSON.parse(JSON.stringify(e))) };
  }, pubkey);
  const page = await context.newPage();
  people.push({ name, page });
  page.setDefaultTimeout(WAIT);
  page.on('dialog', d => d.accept());
  await page.goto(ORIGIN);
  await page.locator('.main-content').getByRole('button', { name: 'Sign In' }).click();
  await page.getByText(/Other (login methods|ways to sign in)/).click();
  await page.getByRole('button', { name: /extension|nip-07|browser/i }).first().click();
  await page.getByRole('button', { name: '+ Add List' }).waitFor();
  const token = await page.evaluate(() => localStorage.getItem('access_token'));
  const api = async (method, url, data) => {
    const r = await fetch(ORIGIN + '/api' + url, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: data && JSON.stringify(data) });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  return { name, pubkey, npub: nip19.npubEncode(pubkey), page, api };
}

const dashboard = async (p) => {
  await Promise.all([p.page.waitForResponse(r => new URL(r.url()).pathname === '/api/lists'), p.page.goto(ORIGIN)]);
  await p.page.getByRole('button', { name: '+ Add List' }).waitFor();
};
const nothingShared = (p) => p.page.getByText('No task lists yet!').waitFor();
const tile = (p, name) => p.page.locator('.list-card').filter({ has: p.page.getByRole('heading', { name, exact: true }) });
const people = [];
const report = async (name, e) => {
  failed++;
  console.log('FAIL ' + name + '\n     ' + String(e.message).split('\n').slice(0, 6).join('\n     '));
  if (process.env.SHOTS_DIR) for (const p of people) await p.page.screenshot({ path: path.join(process.env.SHOTS_DIR, `fail-${failed}-${p.name}.png`) }).catch(() => {});
};
const step = async (name, run) => {
  try { await run(); console.log('PASS ' + name); } catch (e) { await report(name, e); }
};
const equal = (got, want, what) => { if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`${what}: expected ${JSON.stringify(want)}, got ${JSON.stringify(got)}`); };
const refused = (r, what) => { if (r.status !== 403 && r.status !== 404) throw new Error(`${what}: expected a refusal, got ${r.status}`); };
const made = (r) => { if (r.status >= 300) throw new Error(`setup failed: ${r.status} ${JSON.stringify(r.body)}`); return r.body; };

let browser;
try {
  await new Promise(r => server.listen(PORT, r));
  await backendReady();
  browser = await chromium.launch({ args: ['--no-sandbox'] });
  const owner = await person(browser, 'owner');
  const guest = await person(browser, 'guest');

  // Setup only: sharing itself is always done by hand in the page below.
  const BOARD = 'Launch plan', LIST = 'House chores';
  const board = made(await owner.api('POST', '/lists', { name: BOARD, list_type: 'board' }));
  const list = made(await owner.api('POST', '/lists', { name: LIST, list_type: 'recurring' }));
  const detail = made(await owner.api('GET', `/boards/${board.id}`));
  const column = detail.columns[0] || made(await owner.api('POST', `/boards/${board.id}/columns`, { name: 'To Do' }));
  const newCard = (p, title) => p.api('POST', `/boards/${board.id}/cards`, { columnId: column.id, title });
  made(await newCard(owner, 'Write the announcement'));

  const openBoardSettings = async (p) => {
    await dashboard(p);
    await tile(p, BOARD).click();
    await p.page.getByTitle('Board settings').click();
    await p.page.locator('.contributors-panel').waitFor();
  };
  const share = async (p, who, level) => {
    const add = p.page.getByRole('group', { name: 'Add someone' });
    await add.getByPlaceholder(/Pubkey/).fill(who);
    await add.locator('select').selectOption(level);
    await add.getByRole('button', { name: 'Add' }).click();
    await p.page.locator('.contributor-row').waitFor();
  };
  const changeLevel = async (level) => {
    await openBoardSettings(owner);
    const [saved] = await Promise.all([
      owner.page.waitForResponse(r => r.url().endsWith('/shares') && r.request().method() === 'POST'),
      owner.page.locator('.contributor-row select').selectOption(level),
    ]);
    equal(saved.ok(), true, 'the change was accepted');
  };
  const guestOpensBoard = async (level) => {
    await dashboard(guest);
    await tile(guest, BOARD).getByText(`Shared (${level})`).waitFor();
    await tile(guest, BOARD).click();
    await guest.page.locator('.board-modal').getByText('Write the announcement').waitFor();
  };
  const addCard = guest.page.getByRole('button', { name: '+ Add card' });
  const settings = guest.page.getByTitle('Board settings');

  await step('before sharing, the other person sees neither the board nor the list', async () => {
    await dashboard(guest);
    await nothingShared(guest);
    refused(await guest.api('GET', `/boards/${board.id}`), 'opening the board');
  });

  await step('the owner shares a board by npub, and the page does not reload', async () => {
    await openBoardSettings(owner);
    await owner.page.evaluate(() => { window.__stillHere = true; });
    await share(owner, guest.npub, 'read');
    equal(await owner.page.evaluate(() => window.__stillHere === true), true, 'the same page is still open');
    equal(await owner.page.locator('.contributor-pubkey').getAttribute('title'), guest.pubkey, 'the person added');
  });

  await step('read: the board is on their dashboard, opens, and offers no changes', async () => {
    await guestOpensBoard('read');
    equal([await addCard.count(), await settings.count()], [0, 0], 'add-card and settings buttons');
    refused(await newCard(guest, 'Not allowed'), 'a card from a reader');
  });

  await step('write: after the owner changes the level, they can add a card and the owner sees it', async () => {
    await changeLevel('write');
    await guestOpensBoard('write');
    equal(await settings.count(), 0, 'settings buttons');
    await addCard.first().click();
    await guest.page.getByPlaceholder('Card title...').fill('Card from the guest');
    await guest.page.locator('.board-add-card-form').getByRole('button', { name: 'Add' }).click();
    await guest.page.locator('.board-modal').getByText('Card from the guest').waitFor();
    await dashboard(owner);
    await tile(owner, BOARD).click();
    await owner.page.locator('.board-modal').getByText('Card from the guest').waitFor();
    refused(await guest.api('POST', `/lists/${board.id}/shares`, { pubkey: 'c'.repeat(64), permission: 'read' }), 'a writer sharing the board on');
  });

  await step('admin: they can open the settings, but not make someone else an admin', async () => {
    await changeLevel('admin');
    await guestOpensBoard('admin');
    await settings.click();
    await guest.page.locator('.contributors-panel').waitFor();
    const levels = await guest.page.getByRole('group', { name: 'Add someone' }).locator('option').allInnerTexts();
    equal(levels, ['Read', 'Write'], 'levels an admin can give');
    refused(await guest.api('POST', `/lists/${board.id}/shares`, { pubkey: 'c'.repeat(64), permission: 'admin' }), 'an admin making an admin');
  });

  await step('removing them takes the board off their dashboard and closes it to them', async () => {
    await openBoardSettings(owner);
    await owner.page.getByTitle('Remove contributor').click();
    await owner.page.getByText('No contributors yet').waitFor();
    await dashboard(guest);
    await nothingShared(guest);
    refused(await guest.api('GET', `/boards/${board.id}`), 'opening the board');
    refused(await newCard(guest, 'After removal'), 'a card after removal');
  });

  await step('a list is shared by hex key, and the other person can open it', async () => {
    await dashboard(owner);
    await tile(owner, LIST).click();
    await owner.page.getByTitle('Edit List').click();
    await share(owner, guest.pubkey, 'write');
    await dashboard(guest);
    await tile(guest, LIST).getByText('Shared (write)').waitFor();
    await tile(guest, LIST).click();
    await guest.page.locator('.modal').getByRole('heading', { name: LIST }).waitFor();
    equal((await guest.api('GET', '/lists')).body.map(l => l.id), [list.id], 'lists the server gives them');
  });
  await step('the page needs nothing its Content-Security-Policy refuses', async () => equal(cspRefused, [], 'what the browser refused'));
} catch (e) {
  await report('could not run', e);
} finally {
  await browser?.close();
  server.close();
  backend.kill();
}
console.log(failed ? `${failed} FAILED\n--- backend log\n${backendLog}` : 'ALL PASS');
process.exit(failed ? 1 : 0);
