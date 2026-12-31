// A calendar address is the only key to that calendar, so it stays out of the log.
export function loggedUrl(url) {
  const shown = url.replace(/(\/+ical)\/.*/i, '$1/[hidden]');
  // Written another way (%69cal): the server reads it the same, so hide it too.
  if (shown === url && url.includes('%')) {
    try {
      if (/\/ical\//i.test(decodeURI(url))) return '/api/[hidden]';
    } catch { return '/[unreadable]'; }
  }
  return shown;
}
