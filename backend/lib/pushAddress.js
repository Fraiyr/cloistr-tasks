// A notification address comes from the browser, so anybody signed in can name
// one, and this server calls it. Only the browsers' own push services, only https
// on port 443, only to the public internet, never to ourselves. What a name points to can change after it was
// saved, so that is checked on the very answer the connection is made with.
import dns from 'node:dns';
import https from 'node:https';
import net from 'node:net';

const MAX_MS = 15000;
const MAX_ANSWER_BYTES = 65536;

const v4 = new net.BlockList();
for (const [address, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3],
]) v4.addSubnet(address, bits, 'ipv4');

// Public IPv6 is 2000::/3, less what is for documents or carries an IPv4 address inside.
const v6Public = new net.BlockList();
v6Public.addSubnet('2000::', 3, 'ipv6');
const v6Not = new net.BlockList();
for (const [address, bits] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]]) v6Not.addSubnet(address, bits, 'ipv6');

export function isPublicAddress(address) {
  const family = net.isIP(address);
  if (family === 4) return !v4.check(address, 'ipv4');
  return family === 6 && v6Public.check(address, 'ipv6') && !v6Not.check(address, 'ipv6');
}

const refused = (why) => Object.assign(new Error('Notification address refused: ' + why), { code: 'PUSH_ADDRESS_REFUSED' });

// Chrome and everything built on it, Firefox, Safari, Edge. A server of your own
// adds others with PUSH_SERVICES='ntfy.example, *.push.example'; '*' is any public one.
const SERVICES = ['fcm.googleapis.com', 'updates.push.services.mozilla.com', '*.push.apple.com', '*.notify.windows.com'];
const known = (host) => [...SERVICES, ...(process.env.PUSH_SERVICES || '').toLowerCase().split(/[\s,]+/).filter(Boolean)]
  .some((name) => name === '*' || name === host || (name.startsWith('*.') && host.endsWith(name.slice(1))));

/**
 * The address as it may be called, or null. Names only, in plain letters: the
 * push library reads addresses with an older parser, which takes
 * 'https://10.0.0.1;.example.com/' for 10.0.0.1.
 */
export function pushUrl(endpoint) {
  if (typeof endpoint !== 'string' || endpoint.length > 2048) return null;
  let url;
  try { url = new URL(endpoint); } catch { return null; }
  const plain = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(url.hostname) && !net.isIP(url.hostname);
  return url.protocol === 'https:' && !url.port && !url.username && !url.password && plain && known(url.hostname) ? url.href : null;
}

const ownHost = () => { try { return new URL(process.env.APP_URL).hostname; } catch { return null; } };

/** dns.lookup that answers only when every address of the name is public and none is ours. */
export function publicLookup(resolve = dns.lookup) {
  const all = (name) => new Promise((done, fail) => resolve(name, { all: true }, (e, list) => (e ? fail(e) : done(list))));
  return (hostname, options, callback) => {
    const own = ownHost();
    const ours = own ? all(own).catch((e) => { if (e.code === 'ENOTFOUND') return []; throw e; }) : [];
    Promise.all([all(hostname), ours]).then(([found, mine]) => {
      if (!found.length || !found.every(({ address }) => isPublicAddress(address))) throw refused('not public');
      if (found.some(({ address }) => mine.some((m) => m.address === address))) throw refused('our own');
      return found;
    }).then(
      (found) => (options?.all ? callback(null, found) : callback(null, found[0].address, found[0].family)),
      (error) => callback(error),
    );
  };
}

/** Every connection to a push service is made here. It never follows a redirect: node's https does not. */
export class PushAgent extends https.Agent {
  constructor({ resolve } = {}) {
    super({ keepAlive: false });
    this.publicLookup = publicLookup(resolve);
  }

  createConnection(options, callback) {
    // An address in numbers is connected to without a lookup, so it is refused here.
    if (net.isIP(options.host) || Number(options.port) !== 443 || options.socketPath) throw refused('not a name on port 443');
    const socket = super.createConnection({ ...options, lookup: this.publicLookup }, callback);
    // The library keeps the whole answer, and its own timeout is only for silence.
    const began = Date.now();
    const watch = setInterval(() => {
      if (Date.now() - began > MAX_MS || socket.bytesRead > MAX_ANSWER_BYTES) socket.destroy(refused('too slow or too long an answer'));
    }, 100);
    watch.unref();
    socket.once('close', () => clearInterval(watch));
    return socket;
  }
}
