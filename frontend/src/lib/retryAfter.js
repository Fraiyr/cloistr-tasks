// How long a busy server asked us to wait, in milliseconds, or null if it did
// not say. Retry-After is seconds or a date. At least a second, so a 0 cannot
// make a tight loop; at most ten minutes, so a bad value cannot stop Tasks.
export function retryAfterMs(response) {
  const value = response?.headers?.get?.('Retry-After')?.trim();
  if (!value) return null;
  const ms = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - Date.now();
  if (Number.isNaN(ms)) return null;
  return Math.min(Math.max(ms, 1000), 10 * 60 * 1000);
}
