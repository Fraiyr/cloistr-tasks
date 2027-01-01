import { log } from './log.js';
// Does this browser hold a live session at our signer that owns this key? The
// browser sends the signer's cookie to every Cloistr app.
//   'live'    yes
//   'none'    no cookie, a session that has ended, or somebody else's
//   'unknown' the signer did not say
// SIGNER_URL is the signer's address inside the cluster. Unset (a server of your
// own without our signer): no sign-in is tied to one.
export async function signerSession(req, pubkey) {
  const base = process.env.SIGNER_URL;
  const token = /(?:^|;\s*)auth_token=([^;]+)/.exec(req.headers.cookie || '')?.[1];
  // Anything that is not a token gets no benefit of the doubt.
  if (!base || !token || token.length > 4096 || !/^[\w.-]+$/.test(token)) return 'none';
  try {
    const res = await fetch(`${base.replace(/\/+$/, '')}/api/v1/keys`, {
      headers: { authorization: `Bearer ${token}` }, redirect: 'error', signal: AbortSignal.timeout(4000),
    });
    // Only this is a no. A 403 or 404 can be a wrong address or something in
    // between, and must not sign everybody out.
    if (res.status === 401) return 'none';
    if (!res.ok) return 'unknown';
    const keys = await res.json();
    return keys.some(k => k.pubkey === pubkey || k.upstream_pubkey === pubkey) ? 'live' : 'none';
  } catch (error) {
    log.warn('Signer did not answer:', error.name);
    return 'unknown';
  }
}
