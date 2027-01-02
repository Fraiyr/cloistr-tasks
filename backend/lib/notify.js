/**
 * Browser push notifications for board activity.
 *
 * Called fire-and-forget from route handlers after the DB write that
 * triggered the notification has already succeeded (same pattern as
 * logActivity() in server.js) — a notification failure must never fail
 * the request that caused it.
 */

import webpush from 'web-push';
import { learnEnds, MAX_AGE } from './signerEnds.js';
import { log } from './log.js';
import { PushAgent, pushUrl } from './pushAddress.js';

const agent = new PushAgent();

// web-push holds VAPID config at module scope. Configure lazily on first
// use rather than at import time, so tests that never set the env vars
// don't need to stub them, and a deployment without VAPID keys degrades
// gracefully instead of throwing on startup.
let vapidState = null; // true = configured, false = not configured (env vars missing)

function ensureConfigured() {
  if (vapidState !== null) return vapidState;

  const { VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT } = process.env;
  if (!VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY) {
    vapidState = false;
    return vapidState;
  }

  webpush.setVapidDetails(
    VAPID_SUBJECT || 'mailto:notifications@cloistr.xyz',
    VAPID_PUBLIC_KEY,
    VAPID_PRIVATE_KEY,
  );
  vapidState = true;
  return vapidState;
}

// Test-only: allow a fresh module under test to re-evaluate env vars set
// after import (jest's ESM module registry is otherwise a singleton).
export function _resetVapidStateForTests() {
  vapidState = null;
}

/**
 * Notify every other contributor on a board that something happened.
 *
 * Recipients are every pubkey with a share on the list (task_list_shares)
 * plus the list owner (task_lists.user_id), minus the actor who triggered
 * the notification. Each recipient's push_subscriptions rows all get the
 * same small payload.
 *
 * Never throws — callers use this fire-and-forget (`.catch(...)`), but the
 * function is defensive on its own so a bug here can never surface as a
 * 500 on the board endpoint that called it.
 *
 * @param {import('pg').Pool} pool
 * @param {number|string} listId
 * @param {string} actorPubkey - the pubkey who triggered the event; excluded from recipients
 * @param {string} title
 * @param {string} body
 */
export async function notifyBoardContributors(pool, listId, actorPubkey, title, body) {
  try {
    if (!ensureConfigured()) return;

    const recipientsResult = await pool.query(`
      SELECT pubkey FROM task_list_shares WHERE list_id = $1
      UNION
      SELECT user_id AS pubkey FROM task_lists WHERE id = $1
    `, [listId]);

    const recipients = recipientsResult.rows
      .map((row) => row.pubkey)
      .filter((pubkey) => pubkey && pubkey !== actorPubkey);

    if (recipients.length === 0) return;

    if ((await subscriptionsFor(pool, recipients)).length === 0) return;
    await Promise.all(recipients.map((pubkey) => learnEnds(pool, pubkey, MAX_AGE.write)));
    const subs = await subscriptionsFor(pool, recipients);

    // Keep the payload small (title/body/url only) — push services cap
    // message size, and a fat payload is unnecessary for a notification.
    const payload = JSON.stringify({ title, body, url: `/list/${listId}` });

    await Promise.all(subs.map((sub) => sendOne(pool, sub, payload)));
  } catch (error) {
    log.error('notifyBoardContributors error:', error);
  }
}

/**
 * Where to reach these people. Notifications last as long as the sign-in that
 * turned them on: not after signing out of it or on all devices, and 30 days at
 * most, like the sign-in itself.
 */
export async function subscriptionsFor(pool, pubkeys) {
  const { rows } = await pool.query(`
    SELECT p.id, p.endpoint, p.p256dh, p.auth
    FROM push_subscriptions p
    WHERE p.user_pubkey = ANY($1)
      AND COALESCE(p.signed_in_at, p.created_at) > NOW() - INTERVAL '30 days'
      AND NOT EXISTS (SELECT 1 FROM ended_sessions e WHERE e.session_id = p.session_id)
      AND NOT EXISTS (SELECT 1 FROM sign_in_cutoffs c
        WHERE c.pubkey = p.user_pubkey AND c.not_before >= COALESCE(p.signed_in_at, p.created_at))
  `, [pubkeys]);
  return rows;
}

async function sendOne(pool, sub, payload) {
  try {
    const endpoint = pushUrl(sub.endpoint);
    if (!endpoint) return void log.warn('Push not sent: address refused');
    await webpush.sendNotification(
      { endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
      payload,
      { agent },
    );
  } catch (error) {
    // 404/410 means the push service has permanently invalidated this
    // subscription (browser uninstalled, permission revoked, etc.) —
    // clean it up so future notifications don't keep retrying it.
    if (error.statusCode === 404 || error.statusCode === 410) {
      await pool.query('DELETE FROM push_subscriptions WHERE id = $1', [sub.id]).catch((delError) => {
        log.error('Failed to delete stale push subscription:', delError);
      });
    } else {
      // Never the message: its words can be the other server's.
      log.error(`Push send failed: ${error.statusCode ? `status ${error.statusCode}` : error.code || 'no status'}`);
    }
  }
}
