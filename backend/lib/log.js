// Every line the server writes goes through here. Never in a line: whole keys,
// tokens, names, texts, addresses, or an error printed as it is, since a
// database error quotes the row and a JSON error the body that was sent.
const LEVELS = { error: 0, warn: 1, info: 2, debug: 3 };

export function mask(text) {
  let short = String(text);
  // The patterns are slow on a long text. Cut, a quote may have lost its end.
  if (short.length > 2000) short = short.slice(0, 2000).replace(/["'`][^]*/, '[...]');
  return short
    .replace(/"[^]*"|'[^]*'|`[^]*`/g, '[...]') // from the first quote to the last
    .replace(/"[^]*/, '[...]')
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, '[address]')
    .replace(/\S+@\S+/g, '[address]')
    .replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b|(?:[0-9a-f]{0,4}:){3,}[0-9a-f]*/gi, '[address]')
    .replace(/[\w.-]{24,}/g, (word) => word.slice(0, 8) + '...')
    .replace(/\s+/g, ' ')
    .slice(0, 200);
}

/** What went wrong and where in our code; for a database error its code, table and rule. */
export function describe(error) {
  if (!(error instanceof Error) && !error?.stack) return typeof error === 'object' ? '[object]' : mask(error);
  const where = String(error.stack).split('\n').map(line => /^\s+at .*?([\w.-]+\.js:\d+):\d+\)?$/.exec(line))
    .find(hit => hit && !/node_modules|node:/.test(hit[0]));
  return [error.name, error.code, mask(error.message), error.table && 'table=' + error.table,
    error.constraint && 'rule=' + error.constraint, where && 'at ' + where[1]].filter(Boolean).join(' ');
}

function write(level, text, detail) {
  if (LEVELS[level] > (LEVELS[String(process.env.LOG_LEVEL).toLowerCase()] ?? LEVELS.info)) return;
  const line = detail === undefined ? text : `${text.replace(/:$/, '')}: ${describe(detail)}`;
  (level === 'error' || level === 'warn' ? console.error : console.log)(`${level.toUpperCase()} ${line}`);
}

export const log = {
  error: (text, detail) => write('error', text, detail),
  warn: (text, detail) => write('warn', text, detail),
  info: (text, detail) => write('info', text, detail),
  debug: (text, detail) => write('debug', text, detail),
};
