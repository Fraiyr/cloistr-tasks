// src/components/AuthContext.js - Nostr Authentication Context
import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { useNostrAuth } from '@cloistr/auth';
// Session cookies come from @cloistr/ui, the one implementation every app
// shares: environment-scoped names and domain from the runtime config.
import {
  withSignerRetry,
  saveSharedSession,
  clearSharedSession,
  getSharedSession,
  getActivePubkeyCookie,
  renewSession,
  signedOutAt,
  onSignedOutElsewhere,
} from '@cloistr/ui';
import {
  waitForNostrExtension,
  createAuthEvent,
  formatPubkey
} from '../lib/nostr';
import { clearViews } from '../lib/listView';
import { retryAfterMs } from '../lib/retryAfter';
import { stopPushHere } from '../lib/push';

const AuthContext = createContext(null);

// The server answered and refused the sign-in. Anything else (429 from a rate
// limit, a 502 during a deploy, no network) says nothing about it, so the
// sign-in must be kept.
const signInRefused = (response) => [401, 403].includes(response.status);

// Background tries while the server is busy or down: one a minute, or when
// Retry-After says, then stop. The next request or page load checks again.
const MAX_RETRIES = 5;
const RETRY_MS = 60 * 1000;
// After a refusal the connected key signs in again by itself, this often at most.
const SIGN_IN_AGAIN_MS = 60 * 1000;
// Every request names the account this tab shows; the server refuses it (409)
// when the token is somebody else's.
const named = (pubkey) => (pubkey ? { 'X-Tasks-Account': pubkey } : {});
const isSomebodyElse = async (response) => response.status === 409
  && (await response.clone().json().catch(() => ({}))).code === 'ACCOUNT_CHANGED';
const isBusy = (response) => response.status === 429 || response.status >= 500;

// When the saved sign-in was made. Renewing the token does not move it, or an
// open tab would carry a sign-in past a sign-out made elsewhere. One from before
// this time was kept counts as made now, once.
const savedSignInTime = () => {
  if (!Number(localStorage.getItem('token_saved_at'))) localStorage.setItem('token_saved_at', String(Date.now()));
  return Number(localStorage.getItem('token_saved_at'));
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};

export const AuthProvider = ({ children }) => {
  // Track active Nostr key for re-scope on key switch (multi-identity support)
  const { authState, signer: activeSigner } = useNostrAuth();

  const [user, setUser] = useState(null);
  const [token, setToken] = useState(null);
  const [tokenExpiry, setTokenExpiry] = useState(null);
  const [loading, setLoading] = useState(true);
  const [extensionAvailable, setExtensionAvailable] = useState(false);
  const [authError, setAuthError] = useState(null);

  // signerError is set when a NIP-46 signing attempt fails during an
  // SSO restore. It is DISTINCT from authError (which is for login-flow
  // failures) and from session state (which is never cleared on signing
  // failures). While signerError is set, App.js renders SignerRecovery
  // instead of LoginScreen so the user knows their session is intact.
  const [signerError, setSignerError] = useState(null);

  // True for the ENTIRE attemptSignerAuth run, including the waits between
  // retries. loginWithSigner clears `loading` in its own finally on every failed
  // attempt, so without this flag the gaps between retries look identical to
  // "settled, not signed in" and AppContent renders LoginScreen underneath an
  // auth attempt that is still in flight.
  //
  // Observed in production 2026-08-28 01:12:43-01:12:57 (tasks-backend access
  // log): challenge at :43 failed because the nostrconnect signer session was
  // not connected until :44.98, the 1500ms retry re-issued a challenge at :45,
  // and the exchange only completed at :57. The user was shown the sign-in
  // screen mid-flight and reloaded the page at :42 in response.
  const [signerAuthPending, setSignerAuthPending] = useState(false);

  // Who this tab is signed in as, and with what. localStorage is shared by every
  // tab and holds whoever signed in last, who may be somebody else: a request
  // from this tab must only ever use the token of the person it shows.
  const mineRef = useRef(null);
  mineRef.current = user && token ? { pubkey: user.pubkey, token } : null;
  const savedIsMine = () => {
    return !mineRef.current || localStorage.getItem('user_pubkey') === mineRef.current.pubkey;
  };

  // When this tab's person signed in. Someone who signed out of Cloistr in this
  // browser after that, in any app, is signed out here too.
  const signedInAtRef = useRef(null);
  const signedOutSince = () => signedOutAt() > (mineRef.current ? signedInAtRef.current : savedSignInTime());

  // Who Cloistr as a whole is signed in as: the connected key, or while that is
  // still connecting, the one the shared sign-in names. Null if there is none.
  const activeKeyRef = useRef(null);
  activeKeyRef.current = authState.activePubkey;
  const sharedPerson = () => activeKeyRef.current || getActivePubkeyCookie() || getSharedSession()?.pubkey || null;

  // The server ended the sign-in, not the person: the connected key signs in again.
  const [refusals, setRefusals] = useState(0);
  const refusalsSeenRef = useRef(0);
  const signedInAgainAtRef = useRef(0);

  const refreshTimerRef = useRef(null);
  const retriesRef = useRef(0);
  // Stable ref to the current signer so retrySignerAuth (exposed on context)
  // can read it without requiring a dependency that would re-create the callback
  // on every auth state change.
  const activeSignerRef = useRef(activeSigner);

  // The server did not answer the check of a saved sign-in.
  const [serverUnreachable, setServerUnreachable] = useState(false);

  const API_BASE = import.meta.env.VITE_API_URL || '/api';

  // Forget Tasks' own sign-in. The session shared with every other Cloistr app
  // is not touched: Tasks having no token, or an expired one, is not a sign-out.
  // Only logout() ends that one.
  const clearAuth = useCallback(() => {
    if (refreshTimerRef.current) {
      clearTimeout(refreshTimerRef.current);
      refreshTimerRef.current = null;
    }
    if (savedIsMine()) {
      localStorage.removeItem('access_token');
      localStorage.removeItem('token_expiry');
      localStorage.removeItem('user_pubkey');
      localStorage.removeItem('token_saved_at');
    }
    setUser(null);
    setToken(null);
    setTokenExpiry(null);
    setAuthError(null);
    setServerUnreachable(false);
  }, []);

  // Signing out ends the sign-in on the server too, so a copy of the token is
  // worth nothing. If that does not arrive, the token still runs out by itself.
  const endOnServer = useCallback((ended) => {
    if (!ended) return;
    // Notifications name cards, and the next person here must not see them.
    stopPushHere(ended).catch(() => {});
    fetch(`${API_BASE}/auth/logout`, { method: 'POST', headers: { 'Authorization': `Bearer ${ended}` }, keepalive: true })
      .catch(() => {});
  }, [API_BASE]);

  const refusedByServer = useCallback(() => {
    clearAuth();
    setRefusals(n => n + 1);
  }, [clearAuth]);

  // Schedule token refresh
  const scheduleTokenRefresh = useCallback((expiryTime) => {
    if (refreshTimerRef.current) {
      clearTimeout(refreshTimerRef.current);
    }

    const now = new Date();
    const expiry = new Date(expiryTime);
    const timeUntilExpiry = expiry.getTime() - now.getTime();

    // Refresh 2 minutes before expiry or at half the token lifetime
    const refreshIn = Math.min(timeUntilExpiry - 2 * 60 * 1000, timeUntilExpiry / 2);

    if (refreshIn > 0) {
      console.log(`Token refresh scheduled in ${Math.round(refreshIn / 1000 / 60)} minutes`);
      refreshTimerRef.current = setTimeout(() => {
        refreshToken();
      }, refreshIn);
    }
  }, []);

  const tryAgainLater = useCallback((run, response) => {
    clearTimeout(refreshTimerRef.current);
    if (retriesRef.current >= MAX_RETRIES) return;
    retriesRef.current++;
    refreshTimerRef.current = setTimeout(run, retryAfterMs(response) ?? RETRY_MS);
  }, []);

  // Refresh token. Answers 'renewed', 'refused' (and signed out), or 'busy':
  // the sign-in is kept and another try is on its way.
  const refreshToken = useCallback(async () => {
    const mine = mineRef.current;
    try {
      // The saved one may be newer: another tab of the same person renews too.
      const currentToken = savedIsMine() ? localStorage.getItem('access_token') : mine.token;
      if (!currentToken || signedOutSince()) {
        clearAuth();
        return 'refused';
      }

      const response = await fetch(`${API_BASE}/auth/refresh`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${currentToken}`,
          ...named(mine?.pubkey)
        }
      });

      if (!response.ok) {
        console.error('Token refresh failed:', response.status);
        if (signInRefused(response) || await isSomebodyElse(response)) {
          refusedByServer();
          return 'refused';
        }
        tryAgainLater(refreshToken, response);
        return 'busy';
      }

      const data = await response.json();

      // Switched to another account while the server answered.
      if (mineRef.current?.pubkey !== mine?.pubkey) return 'refused';

      retriesRef.current = 0;
      if (savedIsMine()) {
        localStorage.setItem('access_token', data.access_token);
        localStorage.setItem('token_expiry', data.expires_at);
      }

      if (mine) mineRef.current = { ...mine, token: data.access_token };
      setToken(data.access_token);
      setTokenExpiry(data.expires_at);

      scheduleTokenRefresh(data.expires_at);

      // Extend the shared session along with the token, but only this person's:
      // another tab may have signed out, or in as someone else. The active key
      // counts too, since a person can switch between their own keys.
      if (mine && [getSharedSession()?.pubkey, getActivePubkeyCookie()].includes(mine.pubkey)) {
        renewSession();
      }

      console.log('Token refreshed successfully');
      return 'renewed';
    } catch (error) {
      console.error('Token refresh error:', error);
      tryAgainLater(refreshToken);
      return 'busy';
    }
  }, [API_BASE, clearAuth, refusedByServer, scheduleTokenRefresh, tryAgainLater]);

  // Validate existing token on load
  const validateToken = useCallback(async () => {
    // Shown until a try gets an answer, so waiting never looks like signed out.
    const unreachable = (response) => {
      setServerUnreachable(true);
      tryAgainLater(validateToken, response);
      return false;
    };
    const storedToken = localStorage.getItem('access_token');
    const storedExpiry = localStorage.getItem('token_expiry');
    const savedAt = storedToken ? savedSignInTime() : null;

    if (!storedToken || !storedExpiry || signedOutAt() > savedAt) {
      endOnServer(storedToken);
      // Nobody is signed in: whoever turned on notifications here has left.
      if (!storedToken) stopPushHere().catch(() => {});
      clearAuth();
      return false;
    }

    // Check if token is expired
    const now = new Date();
    const expiry = new Date(storedExpiry);
    if (now >= expiry) {
      console.log('Token expired, clearing auth');
      clearAuth();
      return false;
    }

    try {
      // Validate with server
      const response = await fetch(`${API_BASE}/auth/token-info`, {
        headers: {
          'Authorization': `Bearer ${storedToken}`
        }
      });

      if (!response.ok && !signInRefused(response)) return unreachable(response);
      if (!response.ok) {
        refusedByServer();
        return false;
      }

      const data = await response.json();

      retriesRef.current = 0;
      setServerUnreachable(false);
      // Left by somebody who used this browser before. Not shown, not even until
      // the shared sign-in connects; not removed, another tab may still be theirs.
      const now = sharedPerson();
      if (now && data.user?.pubkey && now !== data.user.pubkey) return false;

      // Unless somebody else signed in in another tab while this one asked.
      if (data.user?.pubkey && localStorage.getItem('access_token') === storedToken) {
        localStorage.setItem('user_pubkey', data.user.pubkey);
      }
      signedInAtRef.current = savedAt;
      setUser(data.user);
      setToken(storedToken);
      setTokenExpiry(storedExpiry);

      scheduleTokenRefresh(storedExpiry);
      return true;
    } catch (error) {
      console.error('Token validation error:', error);
      return unreachable();
    }
  }, [API_BASE, clearAuth, refusedByServer, endOnServer, scheduleTokenRefresh, tryAgainLater]);

  // Sign in again with what is saved.
  const retryConnection = useCallback(async () => {
    clearTimeout(refreshTimerRef.current);
    retriesRef.current = 0;
    setLoading(true);
    await validateToken();
    setLoading(false);
  }, [validateToken]);

  // Initialize auth state
  useEffect(() => {
    const initAuth = async () => {
      setLoading(true);

      // Not awaited: with no extension (every phone) this takes the full 2 s,
      // and a saved sign-in does not depend on the answer.
      waitForNostrExtension(2000).then(setExtensionAvailable);

      await validateToken();

      setLoading(false);
    };

    initAuth();
  }, [validateToken]);

  // Signed out in another Cloistr app, now or while Tasks was closed.
  useEffect(() => {
    if (!token) return undefined;
    return onSignedOutElsewhere(() => (mineRef.current ? signedInAtRef.current : null), () => {
      endOnServer(mineRef.current?.token);
      clearAuth();
    });
  }, [token, clearAuth, endOnServer]);

  // Signed out in another tab: signed out here too. Only if it was this person
  // who signed out there.
  useEffect(() => {
    const onStorage = ({ key, oldValue, newValue }) => {
      const mine = mineRef.current;
      if (mine && key === 'user_pubkey' && !newValue && oldValue === mine.pubkey) clearAuth();
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [clearAuth]);

  // Login with an already-connected @cloistr/auth SignerInterface.
  // Used by LoginScreen after LoginModal completes (NIP-07, NIP-46, or
  // password+nostrconnect) so we never call connectNip07/connectNip46 twice.
  const loginWithSigner = useCallback(async (signer) => {
    setLoading(true);
    setAuthError(null);

    try {
      const pubkey = await signer.getPublicKey();

      // Challenge/sign/verify against the tasks backend
      const challengeResponse = await fetch(`${API_BASE}/auth/challenge`);
      if (!challengeResponse.ok) {
        const err = new Error('Failed to get challenge');
        err.transient = isBusy(challengeResponse);
        err.retryAfter = retryAfterMs(challengeResponse);
        throw err;
      }
      const { challenge, nonce } = await challengeResponse.json();

      const unsignedEvent = createAuthEvent(pubkey, challenge, nonce);
      // withSignerRetry retries ONLY for retryable failures (relay unreachable,
      // socket closed). A denial from the signer (CANCELLED, REMOTE_ERROR) is
      // rethrown immediately — retrying a refusal would re-prompt the user for
      // something they already declined, which is worse than failing once.
      const signedEvent = await withSignerRetry(() => signer.signEvent(unsignedEvent));

      const verifyResponse = await fetch(`${API_BASE}/auth/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ signedEvent })
      });

      if (!verifyResponse.ok) {
        // The error path must not assume JSON. A gateway 504 returns an HTML
        // page, and `await verifyResponse.json()` then threw
        //   SyntaxError: Unexpected token '<', "<html><bod"...
        // which MASKED the real problem — observed in production while the
        // cluster was stalling. Report the status, and use a parsed body only
        // when there actually is one.
        const raw = await verifyResponse.text().catch(() => '');
        let detail = '';
        try {
          detail = JSON.parse(raw).error || '';
        } catch {
          detail = raw.slice(0, 120);
        }
        const err = new Error(
          `Authentication failed: HTTP ${verifyResponse.status}${detail ? ` — ${detail}` : ''}`,
        );
        // Mark a busy or failing server so callers can retry rather than
        // treating it as a rejected identity.
        err.transient = isBusy(verifyResponse);
        err.retryAfter = retryAfterMs(verifyResponse);
        throw err;
      }

      const authResult = await verifyResponse.json();

      localStorage.setItem('access_token', authResult.access_token);
      localStorage.setItem('token_expiry', authResult.expires_at);
      localStorage.setItem('user_pubkey', authResult.user.pubkey);
      signedInAtRef.current = Date.now();
      localStorage.setItem('token_saved_at', String(signedInAtRef.current));

      setUser(authResult.user);
      setToken(authResult.access_token);
      setTokenExpiry(authResult.expires_at);

      scheduleTokenRefresh(authResult.expires_at);

      // The shared session is not written here. SharedAuthProvider saved it when
      // the signer connected, with the right method; this also runs for a
      // restored session, where writing 'nip07' turned a password sign-in into
      // an extension one for every other app.

      console.log('LoginModal signer login successful for:', formatPubkey(authResult.user.pubkey));
      return authResult;
    } catch (error) {
      console.error('loginWithSigner error:', error);
      setAuthError(error.message);
      throw error;
    } finally {
      setLoading(false);
    }
  }, [API_BASE, scheduleTokenRefresh]);

  // Logout
  const logout = useCallback(() => {
    clearViews();
    console.log('Logging out');
    clearSharedSession();
    new Set([mineRef.current?.token, localStorage.getItem('access_token')]).forEach(endOnServer);
    ['access_token', 'token_expiry', 'user_pubkey', 'token_saved_at'].forEach(k => localStorage.removeItem(k));
    clearAuth();
  }, [clearAuth, endOnServer]);

  // Check if authenticated
  const isAuthenticated = useCallback(() => {
    return !!token && !!user;
  }, [token, user]);

  // Get authorization headers
  const getAuthHeaders = useCallback(() => {
    if (!token) return {};
    return {
      'Authorization': `Bearer ${token}`,
      ...named(user?.pubkey)
    };
  }, [token, user?.pubkey]);

  // Make authenticated API call
  const apiCall = useCallback(async (url, options = {}) => {
    const headers = {
      'Content-Type': 'application/json',
      ...options.headers,
      ...getAuthHeaders()
    };

    try {
      let response = await fetch(`${API_BASE}${url}`, {
        ...options,
        headers
      });

      // Handle auth failures signalled by the server.
      // IMPORTANT: only enter the refresh-and-retry flow when the server
      // explicitly says `action: 'login_required'`.  A bare 403 from an
      // endpoint (e.g. "Access denied" on a shared list the user doesn't
      // own) is an application-level permission denial, NOT an expired
      // token.  Treating it as auth failure caused a false logout whenever
      // reorderLists sent a PUT for a shared list.
      if (response.status === 401 || response.status === 403) {
        // Clone so we can return the original if this is not an auth issue.
        const cloned = response.clone();
        const errorData = await response.json().catch(() => ({}));

        if (errorData.action !== 'login_required') {
          // Application-level 401/403 — return as-is for the caller.
          return cloned;
        }

        // Genuine auth failure — try to refresh the token and retry once.
        const renewal = await refreshToken();
        const mine = mineRef.current;
        // Never repeat one person's request as another.
        if (renewal === 'refused' || !mine || mine.pubkey !== user?.pubkey) {
          throw new Error('Session expired. Please log in again.');
        }
        if (renewal === 'busy') {
          // Trying again with the old token would only be refused.
          throw new Error('Tasks is busy. You are still signed in; try again in a moment.');
        }

        const newHeaders = {
          'Content-Type': 'application/json',
          ...options.headers,
          'Authorization': `Bearer ${mine.token}`,
          ...named(mine.pubkey)
        };

        response = await fetch(`${API_BASE}${url}`, {
          ...options,
          headers: newHeaders
        });

        // Only the sign-in being refused again ends it. A 429, a 503 or a
        // plain "not allowed" is the caller's answer, like on a first try.
        if (signInRefused(response)) {
          const refusal = await response.clone().json().catch(() => ({}));
          if (refusal.action === 'login_required') {
            refusedByServer();
            throw new Error('Session expired. Please log in again.');
          }
        }
      }

      if (await isSomebodyElse(response)) {
        // Nothing was done. This tab holds another person's token, so it is over.
        refusedByServer();
        throw new Error('Another account is signed in here. Please sign in again.');
      }

      return response;
    } catch (error) {
      console.error('API call error:', error);
      throw error;
    }
  }, [API_BASE, getAuthHeaders, refusedByServer, refreshToken, user?.pubkey]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      if (refreshTimerRef.current) {
        clearTimeout(refreshTimerRef.current);
      }
    };
  }, []);

  // Re-scope on active-key change: when the Header key switcher changes
  // authState.activePubkey, the stored JWT is stale for the new key. We
  // re-run the challenge/verify flow to obtain a fresh JWT for the new
  // identity and clear the old task data by resetting user state.
  //
  // Loop guard: skip if this tab is already signed in as the new activePubkey.
  // This prevents re-auth on the initial mount render, and double-fires if the
  // effect runs twice with the same key. The saved 'user_pubkey' does not
  // answer that question: another tab may have switched first.
  // Keep activeSignerRef in sync with the latest signer from useNostrAuth.
  useEffect(() => {
    activeSignerRef.current = activeSigner;
  }, [activeSigner]);

  /**
   * Attempt to exchange the current Nostr signer for a tasks backend JWT.
   *
   * Called when SharedAuthProvider restores an SSO session (the Nostr identity
   * is known but tasks has no JWT for it yet), and again when the user clicks
   * "Try again" on the SignerRecovery screen.
   *
   * On persistent failure it sets signerError (showing SignerRecovery) instead
   * of falling through to LoginScreen. The Nostr session is NEVER touched.
   */
  const attemptSignerAuth = useCallback(async () => {
    const signer = activeSignerRef.current;
    if (!signer) return;

    // Clear any previous recovery screen before trying.
    setSignerError(null);
    // Held across the whole loop — including the waits below — so the UI can
    // keep showing the restore gate instead of flashing the sign-in screen.
    setSignerAuthPending(true);

    try {
      const delays = [0, 1500, 4000];
      let lastError;
      for (const wait of delays) {
        // Retry-After counts up to 30 s here: a restore screen is on show.
        const pause = Math.max(wait, Math.min(lastError?.retryAfter ?? 0, 30 * 1000));
        if (pause) await new Promise((r) => setTimeout(r, pause));
        try {
          await loginWithSigner(signer);
          // Success: JWT obtained. signerError is already null.
          return;
        } catch (err) {
          lastError = err;
          // A rejected identity (denial, malformed request) will not change on
          // retry. Only server errors (transient=true) and network-level
          // TypeErrors are worth repeating.
          if (!err?.transient && err?.name !== 'TypeError') break;
        }
      }

      console.error('Auth from restored shared session failed:', lastError);
      // Surface the recovery screen rather than falling through to LoginScreen.
      // The Nostr session is still valid; this is a signing/backend failure.
      setSignerError(lastError);
      // Reset so the next key observation re-triggers auth (key switch or reload).
      activePubkeyRef.current = null;
    } finally {
      // Always clears: the loop above always ends in success (early return) or
      // setSignerError, so the gate this drives is bounded and cannot hang.
      setSignerAuthPending(false);
    }
  }, [loginWithSigner]); // activeSignerRef is stable; loginWithSigner is memoized

  /** Clear the recovery screen. Goes back to LoginScreen (Nostr session intact). */
  const clearSignerError = useCallback(() => {
    setSignerError(null);
  }, []);

  const activePubkeyRef = useRef(null);
  useEffect(() => {
    const newPubkey = authState.activePubkey;

    // Signed out: whoever connects next is new here, the same person included.
    if (!newPubkey) activePubkeyRef.current = null;

    // Not connected or no signer yet — nothing to re-scope
    if (!newPubkey || !activeSigner) return;

    if (refusals !== refusalsSeenRef.current) {
      refusalsSeenRef.current = refusals;
      activePubkeyRef.current = null;
      // Refused again so soon: trying on would go round without end. The sign-in
      // screen it is; the same key works there, as it connects anew.
      if (Date.now() - signedInAgainAtRef.current < SIGN_IN_AGAIN_MS) return;
      signedInAgainAtRef.current = Date.now();
    }

    // Already signed in to tasks with this key — leave it alone.
    if (mineRef.current?.pubkey === newPubkey) {
      activePubkeyRef.current = newPubkey;
      return;
    }

    const storedExpiry = localStorage.getItem('token_expiry');
    const savedIsUsable =
      !!localStorage.getItem('access_token') &&
      signedOutAt() <= savedSignInTime() &&
      localStorage.getItem('user_pubkey') === newPubkey &&
      !!storedExpiry &&
      new Date(storedExpiry) > new Date();

    // First observation of an active key.
    //
    // This used to record the key and return UNCONDITIONALLY, which meant a
    // user arriving with a restored shared session was never logged in to
    // tasks: SharedAuthProvider completes the NIP-46 restore, activePubkey
    // appears, this effect files it away, no key "switch" ever follows, and
    // AuthContext still holds no JWT — so AppContent renders LoginScreen to
    // someone who is demonstrably signed in.
    //
    // Measured against production before this change: POST
    // /api/v1/nostrconnect/session returned 200 on 6 of 6 loads, the relay
    // websocket opened every time, and all 6 still showed the sign-in screen.
    // The network path was never the problem here.
    //
    // The guard's real intent was only to avoid clobbering an ALREADY VALID
    // session on mount. Keep exactly that, and otherwise authenticate.
    if (activePubkeyRef.current === null) {
      activePubkeyRef.current = newPubkey;

      // Opening Tasks: the saved sign-in is this key's, and is being checked.
      if (savedIsUsable && !mineRef.current) return;

      // Shared session restored but tasks has no usable JWT for it: exchange
      // the signer for one instead of showing a sign-in screen.
      // Retried with backoff, because the tasks backend intermittently returns
      // 504 while the cluster is stalling. Measured over 8 production loads:
      // the exchange fired every time, 1 succeeded, 7 died on a gateway 504.
      // Without a retry a single blip drops the user onto a sign-in screen
      // despite a perfectly valid session — the exact symptom this change set
      // exists to remove.
      attemptSignerAuth();
      return;
    }

    // Key unchanged since last render — no switch occurred
    if (newPubkey === activePubkeyRef.current) return;

    // Another tab switched first and saved a sign-in for this key: use it.
    if (savedIsUsable) {
      activePubkeyRef.current = newPubkey;
      retryConnection();
      return;
    }

    // New key that doesn't match the current JWT → re-auth.
    const prevPubkey = activePubkeyRef.current;
    activePubkeyRef.current = newPubkey;

    console.log(`Key switch detected: ${prevPubkey?.slice(0, 8)} → ${newPubkey.slice(0, 8)}; re-authenticating with tasks backend`);

    loginWithSigner(activeSigner).catch((err) => {
      console.error('Re-auth after key switch failed:', err);
      // Roll back ref so the next activePubkey change can retry
      activePubkeyRef.current = prevPubkey;
    });
  }, [authState.activePubkey, activeSigner, loginWithSigner, retryConnection, refusals]);

  const value = {
    user,
    token,
    loading,
    serverUnreachable,
    retryConnection,
    extensionAvailable,
    authError,
    // Signer-resilience state (Parts 1-4)
    signerError,
    signerAuthPending,
    clearSignerError,
    retrySignerAuth: attemptSignerAuth,
    loginWithSigner,
    logout,
    isAuthenticated,
    getAuthHeaders,
    apiCall,
    formatPubkey
  };

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  );
};

export default AuthContext;
