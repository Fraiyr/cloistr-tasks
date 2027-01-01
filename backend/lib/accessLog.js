import { log } from './log.js';

/**
 * One line per request: method, route ('/api/lists/:listId', never the real path
 * or the query), status and time. Health checks and metrics only at debug.
 */
export function accessLog(req, res, next) {
  const start = process.hrtime.bigint();
  res.on('close', () => {
    const route = req.route?.path || '(no route)';
    const ms = Number((process.hrtime.bigint() - start) / 1000000n);
    const level = route === '/health' || route === '/metrics' ? 'debug' : 'info';
    log[level](`${req.method} ${route} ${res.writableFinished ? res.statusCode : 'cut off'} ${ms}ms`);
  });
  next();
}
