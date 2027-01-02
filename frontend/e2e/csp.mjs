// The Content-Security-Policy that default.conf.template sends, ENFORCED here, so
// that a page which needs more than it allows fails a browser test. In the image it
// only reports, to a console nobody reads.
import fs from 'node:fs';
const template = fs.readFileSync(new URL('../default.conf.template', import.meta.url), 'utf8');
const policy = template.match(/add_header \$\{CLOISTR_CSP_HEADER\} "([^"]+)"/)?.[1];
if (!policy) throw new Error('default.conf.template sends no Content-Security-Policy');

// The stand-in services of these tests listen on plain http, which the policy refuses.
export const cspHeader = (...testServers) => ({
  'content-security-policy': policy.replace('connect-src ', () => `connect-src ${testServers.join(' ')} `),
});

// Collects what the browser refused in every page of this context.
export function watchCsp(context, refused) {
  context.on('console', m => { if (m.text().includes('Content Security Policy')) refused.push(m.text()); });
}
