// Installing Tasks as an app. The browser offers it once, early, by firing
// beforeinstallprompt; keep that event so Settings can use it later.
let offer = null;
const listeners = new Set();
const set = (value) => { offer = value; listeners.forEach(fn => fn()); };

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); set(e); });
  window.addEventListener('appinstalled', () => set(null));
}

export function onInstallChange(fn) {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** 'prompt': can install now. 'ios': only by hand, from Safari. null: nothing to offer. */
export function installOption() {
  if (window.matchMedia('(display-mode: standalone)').matches || navigator.standalone) return null;
  if (offer) return 'prompt';
  // An iPad calls itself a Mac, but no Mac has a touch screen.
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent)
    || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  return ios ? 'ios' : null;
}

export async function install() {
  const event = offer;
  if (!event) return;
  set(null); // the browser accepts each offer only once
  await event.prompt();
}
