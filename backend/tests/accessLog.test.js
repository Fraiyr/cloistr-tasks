import { loggedUrl } from '../lib/accessLog.js';

test.each([
  ['/api/ical/0123456789abcdef.ics', '/api/ical/[hidden]'],
  ['/API/iCal/0123456789abcdef.ics?x=1', '/API/iCal/[hidden]'],
  ['/api//ical/0123456789abcdef', '/api//ical/[hidden]'],
  ['/api/%69cal/0123456789abcdef.ics', '/api/[hidden]'],
  ['/api/lists/7?q=a', '/api/lists/7?q=a'],
])('%s is logged as %s', (url, shown) => expect(loggedUrl(url)).toBe(shown));
