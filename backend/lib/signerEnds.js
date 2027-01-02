// What our signer says about a person's sign-ins: signed out everywhere, password
// changed, account recovered or deleted. It answers by public key, on a port only
// our servers reach. What it says goes into sign_in_cutoffs, so an outage or a
// restart forgets nothing, and sessions and notifications need no rule of their own.
//
// No answer never signs anybody out: what is known already goes on to count.
// Off unless SIGNER_INTERNAL_URL and SIGNER_INTERNAL_API_SECRET are both set.
import { log } from './log.js';

export const MAX_AGE = { read: 120_000, write: 30_000 }; // write: also a renewal or a send
const TIMEOUT_MS = 2000;
const AGAIN_AFTER_FAILURE_MS = 10_000;
const MOST_KEYS = 10_000;

const known = new Map(); // pubkey -> { at, answer, failedAt, asking, stored }
// After a few failures in a row nobody waits for the signer: for the length of the
// pause all go on with what is known, and then ONE request finds out whether it is back.
const FAILURES_TO_PAUSE = 3;
const signer = { failures: 0, pausedUntil: 0 };
export const _forget = () => { known.clear(); signer.failures = 0; signer.pausedUntil = 0; }; // for tests

/** Are we to ask? Throws when it is half set up: that must not look like "off". */
export function asksAboutEnds(env = process.env) {
  const { SIGNER_INTERNAL_URL: url, SIGNER_INTERNAL_API_SECRET: secret } = env;
  if (!url && !secret) return false;
  if (!url) throw new Error('SIGNER_INTERNAL_API_SECRET is set, SIGNER_INTERNAL_URL is missing');
  if (!secret) throw new Error('SIGNER_INTERNAL_URL is set, SIGNER_INTERNAL_API_SECRET is missing');
  if (secret.length < 32) throw new Error('SIGNER_INTERNAL_API_SECRET is shorter than 32 characters');
  if (!/^https?:\/\//.test(url)) throw new Error('SIGNER_INTERNAL_URL is not an http address');
  return true;
}

async function ask(pubkey) {
  const url = `${process.env.SIGNER_INTERNAL_URL.replace(/\/+$/, '')}/internal/v1/sessions-ended?pubkey=${pubkey}`;
  const res = await fetch(url, {
    headers: { authorization: `Bearer ${process.env.SIGNER_INTERNAL_API_SECRET}` },
    redirect: 'error',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (res.status !== 200) throw Object.assign(new Error('no answer'), { code: `status ${res.status}` });
  const { pubkey: about, ended_before: before, account_deleted: deleted } = await res.json();
  // A time ahead of ours would lock the person out until then.
  const sound = before === null || (Number.isSafeInteger(before) && before > 0 && before * 1000 < Date.now() + 300_000);
  if (about !== pubkey || !sound) throw Object.assign(new Error('no answer'), { code: 'not the agreed answer' });
  return { before, deleted: deleted === true };
}

/** The signer's answer, at most maxAge old; else the last one, or null. */
async function answerAbout(pubkey, maxAge) {
  const entry = known.get(pubkey) || {};
  known.delete(pubkey); // the last asked about stays longest
  known.set(pubkey, entry);
  if (known.size > MOST_KEYS) known.delete(known.keys().next().value);

  const now = Date.now();
  if (entry.answer && now - entry.at < maxAge) return entry;
  if (entry.failedAt && now - entry.failedAt < AGAIN_AFTER_FAILURE_MS) return entry;
  if (!entry.asking && signer.failures >= FAILURES_TO_PAUSE) {
    if (now < signer.pausedUntil) return { ...entry, failedAt: now };
    signer.pausedUntil = now + AGAIN_AFTER_FAILURE_MS; // this one asks, the others still do not wait
  }
  entry.asking ||= ask(pubkey)
    .then((answer) => { signer.failures = 0; Object.assign(entry, { answer, at: now, failedAt: null }); })
    .catch((error) => {
      entry.failedAt = Date.now();
      signer.failures += 1;
      signer.pausedUntil = entry.failedAt + AGAIN_AFTER_FAILURE_MS;
      log.warn(`The signer did not say which sign-ins have ended: ${error.code || error.name}`);
    })
    .finally(() => { entry.asking = null; });
  await entry.asking;
  return entry;
}

/**
 * Bring sign_in_cutoffs up to date for this person. Resolves to false when the
 * signer could not be asked; throws only when our own database fails.
 */
export async function learnEnds(pool, pubkey, maxAge) {
  if (!asksAboutEnds() || !/^[0-9a-f]{64}$/.test(pubkey)) return true;
  const entry = await answerAbout(pubkey, maxAge);
  const { answer } = entry;
  const news = answer && `${answer.before} ${answer.deleted}`;
  if (answer?.before && entry.stored !== news) {
    // Over is what began before `before`; the table says "up to and including".
    await pool.query(
      `INSERT INTO sign_in_cutoffs (pubkey, not_before) VALUES ($1, to_timestamp($2))
       ON CONFLICT (pubkey) DO UPDATE SET not_before = GREATEST(sign_in_cutoffs.not_before, EXCLUDED.not_before)`,
      [pubkey, answer.before - 1],
    );
    await pool.query(
      'DELETE FROM push_subscriptions WHERE user_pubkey = $1 AND COALESCE(signed_in_at, created_at) <= to_timestamp($2)',
      [pubkey, answer.before - 1],
    );
    // A deleted account takes its calendar address along, once: somebody who holds
    // the key themselves may sign in again and make a new one.
    if (answer.deleted) {
      await pool.query(
        `WITH news AS (
           UPDATE sign_in_cutoffs SET account_deleted_at = to_timestamp($2)
           WHERE pubkey = $1 AND (account_deleted_at IS NULL OR account_deleted_at < to_timestamp($2))
           RETURNING pubkey)
         UPDATE user_settings SET ical_token = NULL, ical_ended_at = NOW()
         FROM news WHERE user_id = news.pubkey AND ical_token IS NOT NULL`,
        [pubkey, answer.before],
      );
    }
    entry.stored = news;
  }
  return !entry.failedAt;
}

/**
 * Calendar addresses nobody opens: the signer forgets after 31 days, so ask about
 * their owners daily. Resolves to false when it gave up, to be tried again soon.
 */
export async function learnCalendarEnds(pool) {
  const { rows } = await pool.query('SELECT user_id FROM user_settings WHERE ical_token IS NOT NULL');
  let failed = 0;
  for (const { user_id: pubkey } of rows) {
    if (!(await learnEnds(pool, pubkey, MAX_AGE.read)) && ++failed === 3) return false;
  }
  return failed === 0;
}

/** Twice a day, from a minute after the start; half an hour after a failure. */
export function watchCalendarEnds(pool) {
  const run = async () => {
    const done = await learnCalendarEnds(pool).catch((error) => { log.error('Calendar addresses not checked:', error); return false; });
    setTimeout(run, done ? 12 * 3600_000 : 1800_000).unref();
  };
  setTimeout(run, 60_000).unref();
}
