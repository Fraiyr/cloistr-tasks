// Who may be called for a notification. Anybody signed in can name the address.
import { EventEmitter } from 'node:events';
import https from 'node:https';
import webpush from 'web-push';
import { isPublicAddress, publicLookup, PushAgent, pushUrl } from '../lib/pushAddress.js';

test.each([
  'http://push.example/a', 'https://push.example:8443/a', 'https://10.0.0.1/', 'https://127.1/', 'https://0x7f000001/', 'https://2130706433/',
  'https://[::1]/', 'https://[::ffff:10.0.0.1]/', 'https://10.0.0.1;.push.example/', "https://10.0.0.1'.push.example/", 'https://a:b@push.example/',
  'https://localhost/', 'https://kubernetes/', 'https://push.example./', 'file:///etc/passwd', 'nonsense', '', null, undefined, 7, { a: 1 },
  ['https://push.example/a'], 'https://push.example/' + 'a'.repeat(2100),
])('refused: %p', (address) => expect(pushUrl(address)).toBeNull());

test.each([
  'https://fcm.googleapis.com/fcm/send/abc:APA91b_-x', 'https://updates.push.services.mozilla.com/wpush/v2/gAAAA', 'https://web.push.apple.com/QOx-_1',
  'https://wns2-by3p.notify.windows.com/w/?token=BQYAAA%3d%3d', 'https://push.example:443/a',
])('a push service: %s', (address) => expect(pushUrl(address)).toBe(new URL(address).href));

describe('which services', () => {
  const before = process.env.PUSH_SERVICES;
  afterEach(() => { process.env.PUSH_SERVICES = before; });
  const ok = (host) => pushUrl(`https://${host}/x`) !== null;

  test('without a setting only the browsers own, and nothing that merely looks like one', () => {
    delete process.env.PUSH_SERVICES;
    expect(['fcm.googleapis.com', 'web.push.apple.com', 'wns2-by3p.notify.windows.com', 'updates.push.services.mozilla.com'].map(ok)).toEqual([true, true, true, true]);
    expect(['push.example', 'evil-fcm.googleapis.com', 'fcm.googleapis.com.evil.example', 'push.apple.com', 'evilpush.apple.com', 'x.notify.windows.com.evil.example'].map(ok))
      .toEqual([false, false, false, false, false, false]);
  });
  test('a server of your own adds to them', () => {
    process.env.PUSH_SERVICES = 'ntfy.example, *.Up.example';
    expect(['ntfy.example', 'a.up.example', 'fcm.googleapis.com', 'other.example'].map(ok)).toEqual([true, true, true, false]);
  });
  test('any service: still no address in numbers, still https', () => {
    process.env.PUSH_SERVICES = '*';
    expect([ok('other.example'), ok('10.0.0.1'), pushUrl('http://other.example/')]).toEqual([true, false, null]);
  });
});

test.each(['0.0.0.0', '10.1.2.3', '100.64.0.1', '127.0.0.1', '169.254.169.254', '172.16.0.1', '172.31.255.255', '192.168.1.1', '198.18.0.1', '224.0.0.1',
  '255.255.255.255', '::', '::1', '::ffff:8.8.8.8', '64:ff9b::a00:1', 'fc00::1', 'fd12::1', 'fe80::1', 'ff02::1', '2001::1', '2001:db8::1', '2002:a00:1::', 'x', ''])(
  'not public: %s', (address) => expect(isPublicAddress(address)).toBe(false));
test.each(['8.8.8.8', '172.15.0.1', '172.32.0.1', '100.128.0.1', '2001:4860:4860::8888', '2a00:1450:4001::5f'])(
  'public: %s', (address) => expect(isPublicAddress(address)).toBe(true));

const names = (table) => (name, options, cb) => (table[name]
  ? cb(null, table[name].map((address) => ({ address, family: address.includes(':') ? 6 : 4 })))
  : cb(Object.assign(new Error('no such name'), { code: 'ENOTFOUND' })));
const look = (table, name, options = { all: true }) => new Promise((done) => publicLookup(names(table))(name, options, (e, ...found) => done(e ? e.code : found)));

describe('the answer the connection is made with', () => {
  const before = process.env.APP_URL;
  afterEach(() => { if (before === undefined) delete process.env.APP_URL; else process.env.APP_URL = before; });

  test('public passes, in both forms node asks for', async () => {
    delete process.env.APP_URL;
    expect(await look({ p: ['8.8.8.8'] }, 'p')).toEqual([[{ address: '8.8.8.8', family: 4 }]]);
    expect(await look({ p: ['8.8.8.8'] }, 'p', {})).toEqual(['8.8.8.8', 4]);
  });
  test('one private address among public ones is enough to refuse', async () => {
    expect(await look({ p: ['8.8.8.8', '10.0.0.1'] }, 'p')).toBe('PUSH_ADDRESS_REFUSED');
    expect(await look({ p: [] }, 'p')).toBe('PUSH_ADDRESS_REFUSED');
  });
  test('another name for our own address is refused', async () => {
    process.env.APP_URL = 'https://tasks.test';
    expect(await look({ p: ['8.8.4.4'], 'tasks.test': ['8.8.8.8', '8.8.4.4'] }, 'p')).toBe('PUSH_ADDRESS_REFUSED');
    expect(await look({ p: ['8.8.4.4'] }, 'p')).toEqual([[{ address: '8.8.4.4', family: 4 }]]);
  });
});

describe('through the push library', () => {
  const vapid = webpush.generateVAPIDKeys();
  const keys = { p256dh: vapid.publicKey, auth: 'AAAAAAAAAAAAAAAAAAAAAA' };
  const send = (endpoint, agent) => webpush.sendNotification({ endpoint, keys }, 'x',
    { agent, vapidDetails: { subject: 'mailto:a@b.test', ...vapid } }).then(() => 'sent', (e) => e.code);

  test('a name that points inside is not connected to', async () => {
    expect(await send('https://push.example/a', new PushAgent({ resolve: names({ 'push.example': ['127.0.0.1'] }) }))).toBe('PUSH_ADDRESS_REFUSED');
  });
  test('an address in numbers and another port are refused even if the first check missed them', async () => {
    for (const a of ['https://127.0.0.1/', 'https://[::1]/', 'https://10.0.0.1;.push.example/', 'https://push.example:8443/']) {
      expect(await send(a, new PushAgent({ resolve: names({}) }))).toBe('PUSH_ADDRESS_REFUSED');
    }
  });
  test('an endless answer is cut off', async () => {
    const connect = https.Agent.prototype.createConnection;
    const socket = Object.assign(new EventEmitter(), { bytesRead: 1e6 });
    const cut = new Promise((done) => { socket.destroy = (e) => { socket.emit('close'); done(e.code); }; });
    https.Agent.prototype.createConnection = () => socket;
    try { new PushAgent().createConnection({ host: 'push.example', port: 443 }); } finally { https.Agent.prototype.createConnection = connect; }
    expect(await cut).toBe('PUSH_ADDRESS_REFUSED');
  });
});
