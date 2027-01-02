// middleware/auth.js - Nostr authentication with JWT sessions
import dotenv from 'dotenv';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import promClient from 'prom-client';
import { log } from '../lib/log.js';

dotenv.config();

// JWT secret — required from the environment; no fallback.
const KNOWN_DEV_SECRETS = [
  'cloistr-tasks-jwt-secret-change-in-production',
  'cloistr-dev-secret-change-in-production',
];
const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) {
  log.error('FATAL: JWT_SECRET environment variable is not set. Refusing to start.');
  process.exit(1);
}
if (KNOWN_DEV_SECRETS.includes(JWT_SECRET)) {
  log.error(
    'FATAL: JWT_SECRET is set to a known placeholder. Generate a real secret:\n  node -e "console.log(require(\'crypto\').randomBytes(48).toString(\'base64\'))"',
  );
  process.exit(1);
}
const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || '24h';

// Verify JWT token and extract user info
function verifyJWT(token) {
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    return {
      id: decoded.pubkey, // Use pubkey as user ID
      pubkey: decoded.pubkey,
      username: decoded.username || null,
      email: decoded.email || null,
      firstName: decoded.firstName || null,
      lastName: decoded.lastName || null,
      roles: decoded.roles || []
    };
  } catch (error) {
    log.error('JWT verification failed:', error.message);
    return null;
  }
}

// A sign-in lasts this long at most; then it takes a new one.
const MAX_SESSION_SECONDS = 30 * 24 * 3600;

/**
 * The sign-in a (verified) token belongs to:
 *   id      the same in every token renewed from it
 *   began   when it began, as far as the token says
 *   since   the same, but null in tokens from before this was kept
 *   signer  true: made through our signer; 'unsettled': the signer did not say
 *   grace   renewed without an answer from the signer
 */
function sessionOf(token) {
  const { sid, auth_time: since, signer, grace, iat, pubkey } = jwt.decode(token);
  return { pubkey, began: since || iat, id: sid || crypto.createHash('sha256').update(token).digest('hex'), since: since || null, signer: signer || false, grace: !!grace };
}

/**
 * May this sign-in be renewed? `live` is the signer's answer ('live', 'none',
 * 'unknown'), or null when it need not be asked. Returns the claims and length
 * of the next token, or { refused: true }, or { later: true }.
 */
function renewal(session, live, now = Math.floor(Date.now() / 1000)) {
  const since = session.since || now;
  if (now - since >= MAX_SESSION_SECONDS) return { refused: true };
  const next = (seconds, more) => ({ claims: { sid: session.id, auth_time: since, ...more }, seconds });
  if (live === null) return next();
  if (live === 'live') return next(undefined, { signer: true });
  if (live === 'none') return { refused: true };
  return session.grace || !session.since ? { later: true } : next(3600, { signer: session.signer, grace: true });
}
const asksSigner = (session) => !!session.signer || !session.since;

// Has this sign-in been ended, by signing out of it or on all devices, here or at
// our signer? server.js supplies the answer, a fresher one before a write.
const writes = (req) => !['GET', 'HEAD', 'OPTIONS'].includes(req.method);
let sessionEnded = async () => false;
const setSessionEnded = (check) => { sessionEnded = check; };

// Issue a new JWT for authenticated user. A new sign-in, unless the claims say
// which one it belongs to.
function issueJWT(pubkey, additionalClaims = {}, seconds) {
  const now = Math.floor(Date.now() / 1000);
  const payload = {
    pubkey,
    sid: crypto.randomUUID(),
    auth_time: now,
    ...additionalClaims,
    iat: now
  };

  let token = jwt.sign(payload, JWT_SECRET, { expiresIn: seconds || JWT_EXPIRES_IN });
  const end = payload.auth_time + MAX_SESSION_SECONDS;
  if (jwt.decode(token).exp > end) token = jwt.sign({ ...payload, exp: end }, JWT_SECRET);

  // Calculate expiration timestamp
  const decoded = jwt.decode(token);
  const expiresAt = new Date(decoded.exp * 1000).toISOString();

  return {
    token,
    expiresAt,
    expiresIn: decoded.exp - decoded.iat
  };
}

// Requests that do not say which account their page shows. From pages it should
// fall to nothing once nobody has an older one open; then the name can be required.
const requestsWithoutAccount = new promClient.Counter({
  name: 'tasks_requests_without_account_total',
  help: 'Signed-in requests without X-Tasks-Account',
  labelNames: ['from'],
  registers: [],
});

// Authentication middleware - validates JWT and sets req.user
const authenticateToken = async (req, res, next) => {
  try {
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1]; // Bearer TOKEN

    if (!token) {
      return res.status(401).json({
        error: 'Access token required',
        action: 'login_required'
      });
    }

    // Verify JWT
    const user = verifyJWT(token);

    if (!user) {
      return res.status(403).json({
        error: 'Invalid or expired token',
        action: 'login_required'
      });
    }

    // A page names the account it shows. The token can be another's: tabs of one
    // browser share the saved sign-in, and somebody else may have signed in since.
    const page = req.headers['x-tasks-account'];
    if (page && page.toLowerCase() !== user.pubkey) {
      return res.status(409).json({ error: 'Another account is signed in', code: 'ACCOUNT_CHANGED' });
    }
    // Browsers send Sec-Fetch-Mode, programs do not. token-info is how a page
    // that is opening learns whose token it has; signing out may end two people's.
    if (!page && !['/api/auth/token-info', '/api/auth/logout'].includes(req.path)) {
      requestsWithoutAccount.inc({ from: req.headers['sec-fetch-mode'] ? 'page' : 'other' });
    }

    const session = sessionOf(token);
    let ended;
    try {
      ended = await sessionEnded(session, writes(req));
    } catch (error) {
      log.error('Session check failed:', error.message);
      return res.status(503).json({ error: 'Tasks is busy, please try again' });
    }
    if (ended) {
      return res.status(401).json({ error: 'This sign-in has ended', action: 'login_required' });
    }

    // Add user to request object
    req.user = user;
    req.session = session;
    next();
  } catch (error) {
    log.error('Token verification failed:', error);
    return res.status(403).json({
      error: 'Token verification failed',
      details: error.message
    });
  }
};

// Optional authentication middleware - validates token if present but doesn't require it
const optionalAuth = async (req, res, next) => {
  try {
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1]; // Bearer TOKEN

    if (!token) {
      req.user = null;
      return next();
    }

    // Verify JWT
    const user = verifyJWT(token);
    req.user = user && !(await sessionEnded(sessionOf(token), writes(req))) ? user : null;

    next();
  } catch (error) {
    log.error('Optional auth error:', error);
    req.user = null;
    next();
  }
};

// Ownership middleware - ensures user owns the resource
// Note: This requires pool to be passed as parameter since we can't use dynamic import in middleware
const requireOwnership = (pool) => {
  return async (req, res, next) => {
    try {
      if (!req.user) {
        return res.status(401).json({ error: 'Authentication required' });
      }

      // Extract resource ID from request params
      const resourceId = req.params.listId || req.params.taskId || req.params.templateId;

      if (!resourceId) {
        return res.status(400).json({ error: 'Resource ID required' });
      }

      // Check ownership based on resource type
      let query;
      if (req.params.listId) {
        query = 'SELECT user_id FROM task_lists WHERE id = $1';
      } else if (req.params.taskId) {
        query = `
          SELECT tl.user_id FROM tasks t
          JOIN task_lists tl ON t.list_id = tl.id
          WHERE t.id = $1
        `;
      } else if (req.params.templateId) {
        query = `
          SELECT tl.user_id FROM task_templates tt
          JOIN task_lists tl ON tt.list_id = tl.id
          WHERE tt.id = $1
        `;
      }

      const result = await pool.query(query, [resourceId]);

      if (result.rows.length === 0) {
        return res.status(404).json({ error: 'Resource not found' });
      }

      if (result.rows[0].user_id !== req.user.id) {
        return res.status(403).json({ error: 'Access denied' });
      }

      next();
    } catch (error) {
      log.error('Ownership check error:', error);
      res.status(500).json({ error: 'Failed to verify ownership' });
    }
  };
};

export {
  authenticateToken,
  optionalAuth,
  requireOwnership,
  verifyJWT,
  issueJWT,
  requestsWithoutAccount,
  renewal,
  asksSigner,
  setSessionEnded,
  MAX_SESSION_SECONDS,
  JWT_SECRET,
  JWT_EXPIRES_IN
};
