// Cold-load proof for the per-card deep link, /card/<id>.
//
// Serves the BUILT bundle (frontend/dist) with the same SPA fallback nginx
// uses (try_files ... /index.html), a fake /config.js and a stub backend, and
// drives real Chromium with a stub NIP-07 extension. Proves:
//   - signed out, /card/231 survives sign-in and lands on card #231
//   - signed in, a cold load of /card/231 opens card #231 on its board
//   - a missing or unreadable card shows a clear message
//   - "Copy link" copies the card URL
//   - Escape on an open card closes only the card; the board stays open
//
// Not part of `npm test` (the unit suite has no browser). CI runs it in the
// `browser` job, after sharing.mjs. By hand:
//   npm run build && node e2e/card-deeplink.mjs
// It needs playwright-core and a Playwright Chromium; point PLAYWRIGHT_FROM at
// any node_modules directory that has playwright-core if this one does not.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools';
import { cspHeader, watchCsp } from './csp.mjs';
const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(process.env.PLAYWRIGHT_FROM ? path.join(process.env.PLAYWRIGHT_FROM, 'x') : import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require('playwright-core')); }

const DIST = path.resolve(here, '../dist');
const SHOTS = process.env.SHOTS_DIR || null;
const PORT = 4417, ORIGIN = `http://localhost:${PORT}`;
const SK = generateSecretKey(), PK = getPublicKey(SK);
const card = (id, title, column_id) => ({ id, column_id, title, description: 'Deep-link target', priority: 3,
  due_date: null, author_pubkey: PK, assignee_pubkey: null, sort_order: id, external_id: null,
  external_source: null, created_at: '2026-10-01T00:00:00Z', updated_at: '2026-10-01T00:00:00Z', tags: [], checklist: null });
const BOARD = { id: 7, name: 'Fleet board', list_type: 'board', access: 'read', active: true, description: '', total_tasks: 0, completed_tasks: 0 };
const OTHER = { id: 3, name: 'Morning routine', list_type: 'checklist', access: 'owner', active: true, description: '', total_tasks: 0, completed_tasks: 0 };
const apiLog = [];

function api(req, res, url) {
  const j = (code, body) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
  const p = url.pathname; apiLog.push(req.method + ' ' + p);
  if (p === '/api/auth/challenge') return j(200, { challenge: 'c', nonce: 'n' });
  if (p === '/api/auth/verify') return j(200, { access_token: 'tok', expires_at: new Date(Date.now() + 864e5).toISOString(), user: { id: PK, pubkey: PK } });
  if (p === '/api/auth/token-info') return j(200, { user: { id: PK, pubkey: PK } });
  if (p === '/api/lists') return j(200, [OTHER, BOARD]);
  if (p === '/api/cards/231') return j(200, { id: 231, list_id: 7, column_id: 2, access: 'read' });
  if (p.startsWith('/api/cards/')) return j(404, { error: 'Card not found' });
  if (p === '/api/boards/7') return j(200, { access: 'read', tags: [], columns: [
    { id: 1, name: 'Backlog', color: null, sort_order: 0, collapsed: false, cards: [card(12, 'Some other card', 1)] },
    { id: 2, name: 'Doing', color: null, sort_order: 1, collapsed: false, cards: [card(231, 'Card two-three-one', 2)] } ] });
  if (p === '/api/user/profile') return j(200, {});
  return j(200, []);
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, ORIGIN);
  if (url.pathname.startsWith('/api/')) return api(req, res, url);
  if (url.pathname === '/config.js') { res.writeHead(200, { 'content-type': 'application/javascript' });
    return res.end(`window.__CLOISTR_CONFIG__=${JSON.stringify({ appUrl: ORIGIN, environment: 'staging', baseDomain: 'localhost',
      relayUrl: 'wss://127.0.0.1:9', signerUrl: 'http://127.0.0.1:9', blossomUrl: 'http://127.0.0.1:9', discoveryUrl: 'http://127.0.0.1:9' })};`); }
  let f = path.join(DIST, url.pathname);
  if (!f.startsWith(DIST) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(DIST, 'index.html'); // try_files fallback
  const type = { '.js': 'application/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml', '.json': 'application/json' }[path.extname(f)] || 'application/octet-stream';
  res.writeHead(200, { 'content-type': type, ...cspHeader('http://127.0.0.1:9', 'wss://127.0.0.1:9') }); fs.createReadStream(f).pipe(res);
});
await new Promise(r => server.listen(PORT, r));

const browser = await chromium.launch({ args: ['--no-sandbox'] });
// It signs for real: @cloistr/auth 2 refuses a signature that does not verify.
const NIP07 = `window.nostr = { getPublicKey: async () => '${PK}', signEvent: e => window.__sign(JSON.parse(JSON.stringify(e))) };`;
let failed = 0;
const refused = [];
const check = (ok, msg) => { console.log((ok ? 'PASS ' : 'FAIL ') + msg); if (!ok) failed++; };

async function ctx() {
  const c = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'] });
  watchCsp(c, refused);
  await c.exposeFunction('__sign', e => finalizeEvent(e, SK));
  await c.addInitScript(NIP07);
  return c;
}

// One main area, and the first Tab offers the way past the header into it.
async function mainArea(page, when) {
  check(await page.locator('main').count() === 1, when + ': the page has one main area');
  const before = page.url();
  await page.keyboard.press('Tab');
  const link = page.locator('.skip-link');
  check(await link.evaluate(el => el === document.activeElement) && (await link.boundingBox()).y >= 0, when + ': the first Tab shows the skip link');
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `skip-${when.replace(' ', '-')}.png`) });
  await page.keyboard.press('Enter');
  check(await page.evaluate(() => document.activeElement?.tagName) === 'MAIN' && page.url() === before, when + ': it leads into the main area, and the address stays');
  await page.keyboard.press('Tab');
  check(await page.evaluate(() => !!document.activeElement?.closest('main')), when + ': the next Tab is inside it');
}

// 1. Signed out, cold load /card/231: sign in, land on the card.
{
  const c = await ctx(); const page = await c.newPage();
  await page.goto(ORIGIN + '/card/231');
  await page.waitForTimeout(2500);
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'a1-signed-out.png') });
  check(page.url() === ORIGIN + '/card/231', 'signed out: URL is still /card/231 at the sign-in screen (' + page.url() + ')');
  await mainArea(page, 'signed out');
  await page.locator('.main-content').getByRole('button', { name: 'Sign In' }).click();
  await page.getByText(/Other (login methods|ways to sign in)/).click();
  await page.waitForTimeout(400);
  const btn = page.getByRole('button', { name: /extension|nip-07|browser/i }).first();
  await btn.click({ timeout: 5000 });
  const modal = page.locator('.board-card-modal');
  await modal.waitFor({ timeout: 10000 });
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'a2-card-open.png') });
  check(await modal.locator('.board-card-number').innerText() === '#231', 'after sign-in: card #231 detail is open');
  check(await page.locator('main .board-card-modal').count() === 1, 'the open card is inside the main area');
  check(/Card two-three-one/.test(await modal.innerText()), 'after sign-in: it is the right card (title matches)');
  check(await page.locator('.board-view, .board-columns, [class*="board"]').first().isVisible(), 'the board holding the card is open behind it');
  check(page.url() === ORIGIN + '/card/231', 'URL stays /card/231 while the card is open');
  await modal.getByRole('button', { name: 'Copy link' }).click();
  await page.waitForTimeout(200);
  const clip = await page.evaluate(() => navigator.clipboard.readText());
  check(clip === ORIGIN + '/card/231', 'Copy link puts the card URL on the clipboard (' + clip + ')');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'a3-after-escape.png') });
  check(new URL(page.url()).pathname === '/list/7', "closing the card leaves its board's address (" + page.url() + ')');
  check(await page.locator('.board-card-modal').count() === 0, 'Escape closed the card');
  check(await page.locator('.board-modal').isVisible(), 'the same Escape left the board open');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  check(await page.locator('.board-modal').count() === 0, 'a second Escape closes the board');
  check(new URL(page.url()).pathname === '/', 'and returns the address bar to / (' + page.url() + ')');
  await c.close();
}

// 2. Signed in already, cold load /card/231: straight to the card.
{
  const c = await ctx();
  await c.addInitScript(() => { localStorage.setItem('access_token', 'tok');
    localStorage.setItem('token_expiry', new Date(Date.now() + 864e5).toISOString()); });
  const page = await c.newPage();
  await page.goto(ORIGIN + '/card/231');
  const modal = page.locator('.board-card-modal');
  await modal.waitFor({ timeout: 10000 }).catch(() => {});
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'b-signed-in.png') });
  check(await modal.count() === 1 && (await modal.locator('.board-card-number').innerText()) === '#231', 'signed in: cold load of /card/231 opens card #231');
  await c.close();
}

// 3. A card that does not exist / cannot be seen: clear message.
{
  const c = await ctx();
  await c.addInitScript(() => { localStorage.setItem('access_token', 'tok');
    localStorage.setItem('token_expiry', new Date(Date.now() + 864e5).toISOString()); });
  const page = await c.newPage();
  await page.goto(ORIGIN + '/card/999');
  const alert = page.locator('.card-link-error');
  await alert.waitFor({ timeout: 10000 }).catch(() => {});
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'c-missing.png') });
  const txt = (await alert.count()) ? await alert.innerText() : '';
  check(/Card #999 doesn't exist, or this account can't see it/.test(txt), 'missing card: clear message shown (' + txt.split('\n')[0] + ')');
  check(await page.locator('.board-card-modal').count() === 0, 'missing card: no board or card opened');
  check(new URL(page.url()).pathname === '/', 'missing card: address bar reset to /');
  await mainArea(page, 'signed in');
  await c.close();
}

// 4. The pop-ups with the keyboard only: it stays inside, and goes back where it came from.
{
  const c = await ctx();
  await c.addInitScript(() => { localStorage.setItem('access_token', 'tok');
    localStorage.setItem('token_expiry', new Date(Date.now() + 864e5).toISOString()); });
  const page = await c.newPage();
  const dialog = (name) => page.getByRole('dialog', { name, exact: true });
  const inside = (name) => dialog(name).evaluate(el => el.contains(document.activeElement));
  const focusedText = () => page.evaluate(() => document.activeElement.textContent.trim());
  const stays = async (name) => { for (const key of ['Tab', 'Shift+Tab']) for (let i = 0; i < 45; i++) { await page.keyboard.press(key); if (!await inside(name)) return false; } return true; };
  await page.goto(ORIGIN + '/');
  for (const [button, name] of [['Settings', 'User Settings'], ['Labels', 'Manage Labels'], ['+ Add List', 'Create New List']]) {
    await page.getByRole('button', { name: button }).first().focus();
    await page.keyboard.press('Enter');
    await dialog(name).waitFor();
    check(await inside(name) && await stays(name), name + ': the keyboard starts and stays inside');
    await page.keyboard.press('Escape');
    check(await dialog(name).count() === 0 && (await focusedText()).includes(button), name + ': Escape closes it, back at its button');
  }
  await page.getByRole('button', { name: 'Morning routine' }).focus();
  await page.keyboard.press('Enter');
  await dialog('Morning routine').getByRole('button', { name: '+ Add Task' }).focus();
  await page.keyboard.press('Enter');
  await dialog('Add New Task').waitFor();
  await page.keyboard.type('Water the plants');
  check(await page.evaluate(() => document.activeElement.value) === 'Water the plants', 'typing in a form over a list keeps the cursor');
  check(await stays('Add New Task'), 'a form over a list: the keyboard stays in the form');
  await page.mouse.click(5, 300);
  await page.waitForTimeout(200);
  check(await dialog('Add New Task').count() === 0 && await dialog('Morning routine').isVisible(), 'a click beside the form closes the form, not the list');
  check(await focusedText() === '+ Add Task', 'and leads back to + Add Task');
  await page.goto(ORIGIN + '/card/231');
  await dialog('Card #231: Card two-three-one').waitFor();
  check(await stays('Card #231: Card two-three-one'), 'a card over its board: the keyboard stays in the card');
  await page.keyboard.press('Escape');
  check(await inside('Fleet board') && await stays('Fleet board'), 'closing the card leads to the board');
  await page.goto(ORIGIN + '/');
  await page.getByRole('button', { name: 'Fleet board' }).focus();
  await page.keyboard.press('Enter');
  const link = page.getByRole('link', { name: 'Some other card' });
  await link.focus();
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'd-card-focus.png') });
  await page.keyboard.press('Enter');
  await dialog('Card #12: Some other card').waitFor();
  check(true, 'a board and a card on it open with Enter');
  await page.keyboard.press('Escape');
  check(await focusedText() === 'Some other card', 'Escape leads back to that card');
  await page.keyboard.press('Escape');
  check(await focusedText() === 'Fleet board', 'and then to the board on the dashboard');
  await c.close();
}

// 5. A card is still dragged by its title, and Ctrl+click opens it in a tab of its own.
{
  const c = await ctx();
  await c.addInitScript(() => { localStorage.setItem('access_token', 'tok');
    localStorage.setItem('token_expiry', new Date(Date.now() + 864e5).toISOString()); });
  const moves = []; let at12 = 1;
  // Not a glob: Playwright 1.49, which CI has, matches '7**' only up to the next slash.
  await c.route(/\/api\/boards\/7(\/|$)/, async (route) => {
    const q = route.request();
    if (q.method() !== 'GET') { if (q.url().endsWith('/move')) at12 = JSON.parse(q.postData()).columnId; moves.push(q.method() + ' ' + q.url() + ' ' + q.postData()); return route.fulfill({ json: {} }); }
    const r = await route.fetch(); const body = await r.json();
    if (body.columns && at12 !== 1) { const from = body.columns[0].cards, [c12] = from.splice(from.findIndex(x => x.id === 12), 1); body.columns.find(x => x.id === at12).cards.push({ ...c12, column_id: at12 }); }
    return route.fulfill({ json: body.columns ? { ...body, access: 'write' } : body });
  });
  const page = await c.newPage();
  await page.goto(ORIGIN + '/list/7');
  const link = page.getByRole('link', { name: 'Some other card' });
  await link.waitFor();
  await link.dragTo(page.locator('.board-column').nth(1));
  await page.waitForTimeout(500);
  check(moves.length === 1 && /cards\/12/.test(moves[0]), 'dragging a card by its title moves it (' + moves + ')');
  at12 = 1; await page.reload(); await link.waitFor();
  // Shift+F10 or the menu key sends this event; a headless browser does not.
  const atFocus = () => page.evaluate(() => document.activeElement.textContent.trim());
  await link.focus(); await link.dispatchEvent('contextmenu', { clientX: 200, clientY: 300 });
  const first = await atFocus(); await page.keyboard.press('ArrowDown'); const second = await atFocus(); await page.keyboard.press('ArrowUp');
  check(first === 'Move to Doing' && second === 'Open card' && await atFocus() === first, 'the menu takes the keyboard: ' + first + ', ' + second);
  await page.keyboard.press('Escape');
  check(await page.getByRole('menu').count() === 0 && await atFocus() === 'Some other card', 'Escape closes only the menu, back at the card');
  await link.dispatchEvent('contextmenu', { clientX: 200, clientY: 300 });
  await page.keyboard.press('Enter');
  await page.waitForTimeout(500);
  check(moves.length === 2 && moves[1] === moves[0] && await atFocus() === 'Some other card', 'Move to ... with Enter moves the card, and the keyboard is on it');
  await page.keyboard.press('Enter');
  check(await page.getByRole('combobox', { name: 'Move to column' }).isVisible(), 'an open card has its column chooser too');
  await page.getByRole('combobox', { name: 'Move to column' }).selectOption({ label: 'Backlog' });
  await page.waitForTimeout(500);
  check(moves.length === 3 && await page.locator('.board-card-modal').count() === 0 && await atFocus() === 'Some other card', 'moving a card from inside it closes it, and the keyboard is on it in its new column');
  await page.getByRole('button', { name: '+ Add card' }).nth(1).focus(); await page.keyboard.press('Enter');
  await page.keyboard.type('One more'); await page.keyboard.press('Enter');
  await page.waitForTimeout(500);
  const add = await page.evaluate(() => [...document.querySelectorAll('.board-add-card-btn')].indexOf(document.activeElement));
  check(moves.length === 4 && add === 1, 'after adding a card the keyboard is on + Add card of that column (' + add + ')');
  const [tab] = await Promise.all([c.waitForEvent('page'), link.click({ modifiers: ['ControlOrMeta'] })]);
  await tab.waitForURL('**/card/12', { timeout: 10000 }).catch(() => {}); // it starts as about:blank
  check(tab.url() === ORIGIN + '/card/12' && await page.locator('.board-card-modal').count() === 0, 'Ctrl+click opens the card in its own tab only');
  await c.close();
}

// 6. Columns are as tall as the board: a card dropped far below an empty column's
// heading lands in it. A full column scrolls inside itself, a collapsed one stays short.
for (const access of ['write', 'owner']) { // an owner's columns sit in a wrapper, for reordering
  const c = await ctx();
  await c.addInitScript(() => { localStorage.setItem('access_token', 'tok');
    localStorage.setItem('token_expiry', new Date(Date.now() + 864e5).toISOString()); });
  const moves = []; let count = 5;
  await c.route(/\/api\/boards\/7(\/|$)/, (route) => {
    const q = route.request();
    if (q.method() !== 'GET') { moves.push(q.url() + ' ' + q.postData()); return route.fulfill({ json: {} }); }
    if (!q.url().endsWith('/7')) return route.fulfill({ json: [] });
    const col = (id, name, cards, collapsed = false) => ({ id, name, color: null, sort_order: id, collapsed, cards });
    return route.fulfill({ json: { access, tags: [], columns: [
      col(1, 'Backlog', Array.from({ length: count }, (_, i) => card(300 + i, 'Card number ' + i, 1))), col(2, 'Empty', []), col(3, 'Folded', [], true)] } });
  });
  const page = await c.newPage();
  await page.goto(ORIGIN + '/list/7');
  const link = page.getByRole('link', { name: 'Card number 0' }); await link.waitFor();
  const boxes = () => page.locator('.board-column').evaluateAll(els => els.map(e => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: Math.round(r.height), bottom: r.bottom }; }));
  const b = await boxes();
  check(b[0].h > 250 && b[1].h === b[0].h && b[2].h < 100, access + ': an empty column is as tall as the fullest, a collapsed one is not (' + b.map(x => x.h) + ')');
  const f = await link.boundingBox();
  await page.mouse.move(f.x + 10, f.y + 5); await page.mouse.down(); await page.mouse.move(f.x + 30, f.y + 15, { steps: 4 });
  await page.mouse.move(b[1].x + b[1].w / 2, b[0].bottom - 20, { steps: 12 }); await page.waitForTimeout(200); await page.mouse.up(); await page.waitForTimeout(500);
  check(moves.length === 1 && /cards\/300\/move .*2/.test(moves[0]), access + ': a card dropped at the foot of an empty column lands in it (' + moves + ')');
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `columns-${access}.png`) });
  count = 40; await page.reload(); await link.waitFor();
  const long = await boxes(), last = page.getByRole('link', { name: 'Card number 39' });
  const view = await page.locator('.board-container').evaluate(e => ({ bottom: e.getBoundingClientRect().bottom, scrolls: e.scrollHeight > e.clientHeight + 1 }));
  await last.scrollIntoViewIfNeeded();
  check(long[0].bottom <= view.bottom && long[1].h === long[0].h && !view.scrolls && (await last.boundingBox()).y < view.bottom, access + ': a long column scrolls inside itself, down to its last card');
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `columns-long-${access}.png`) });
  await c.close();
}

check(refused.length === 0, 'the page needs nothing its Content-Security-Policy refuses' + refused.map(t => '\n     ' + t).join(''));
console.log('API calls:', [...new Set(apiLog)].join(', '));
await browser.close(); server.close();
console.log(failed ? `${failed} FAILED` : 'ALL PASS');
process.exit(failed ? 1 : 0);
