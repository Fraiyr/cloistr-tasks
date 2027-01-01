import { describe as what, log, mask } from '../lib/log.js';

const KEY = 'ab'.repeat(32);

test.each([
  ['Unexpected token o in JSON, "{"title":"Secret plan",oops" is not valid JSON', /Secret|title/],
  ['invalid input syntax for type integer: "Secret plan"', /Secret/],
  [`no such user ${KEY}`, new RegExp(KEY.slice(0, 9))],
  ['connect ECONNREFUSED 10.1.2.3:5432', /10\.1/],
  ['mail to anna@example.com failed', /anna|example/],
  ['GET https://push.example.com/send/abc failed', /push|abc/],
  ['an "unclosed Secret', /Secret/],
])('%s is masked', (text, never) => expect(mask(text)).not.toMatch(never));

test('a very long text is masked at once, also when its closing quote is cut off', () => {
  const start = Date.now();
  expect(mask(`bad value 'Secret ${'a.'.repeat(40_000)}'`)).toBe('bad value [...]');
  expect(mask('a'.repeat(80_000)).length).toBeLessThan(20);
  expect(Date.now() - start).toBeLessThan(500);
  expect(mask('')).toBe('');
});

test('an error is named by kind, code and place, without what it carries', () => {
  const error = Object.assign(new SyntaxError('bad'), { body: '{"title":"Secret plan"', code: '23505', table: 'labels', detail: 'Key (name)=(Secret) already exists.' });
  expect(what(error)).toMatch(/^SyntaxError 23505 bad table=labels at log\.test\.js:\d+$/);
});

test('LOG_LEVEL decides what is written; without one, info and above', () => {
  const lines = [], { log: out, error: err } = console, was = process.env.LOG_LEVEL;
  console.log = console.error = (line) => lines.push(line);
  const all = (level) => {
    if (level) process.env.LOG_LEVEL = level; else delete process.env.LOG_LEVEL;
    lines.length = 0;
    for (const l of ['error', 'warn', 'info', 'debug']) log[l](l);
    return lines.length;
  };
  try {
    expect([all('error'), all('warn'), all(''), all('DEBUG'), all('nonsense')]).toEqual([1, 2, 3, 4, 3]);
  } finally {
    console.log = out; console.error = err;
    if (was === undefined) delete process.env.LOG_LEVEL; else process.env.LOG_LEVEL = was;
  }
});
