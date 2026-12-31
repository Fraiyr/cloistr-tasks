// @vitest-environment jsdom
// @vitest-environment-options {"url": "https://tasks.cloistr.xyz/list/7?x=1"}
import { createAuthEvent } from '../lib/nostr';

test('a sign-in event says it is for this site, whatever page it starts from', () => {
  const event = createAuthEvent('a'.repeat(64), 'c', 'n');
  expect(event.tags).toContainEqual(['u', 'https://tasks.cloistr.xyz/api/auth/verify']);
  expect(event.tags).toContainEqual(['method', 'POST']);
});
