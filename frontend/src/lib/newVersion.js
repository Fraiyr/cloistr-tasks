// Is a newer Tasks live than the one this tab is running? A tab can stay open for
// days across releases, and an old page may still save things the old way.
import { useEffect, useState } from 'react';

/* global __BUILD_COMMIT__ */
// Written into the bundle at build time (vite.config.mjs); empty in development.
const OWN = typeof __BUILD_COMMIT__ === 'string' ? __BUILD_COMMIT__ : '';
const CHECK_EVERY_MS = 5 * 60 * 1000;

/** The commit that is live if it is not this tab's own, else null. */
export async function findNewVersion(own = OWN) {
  if (!own) return null;
  try {
    const response = await fetch('/version.json', { cache: 'no-store' });
    if (!response.ok) return null;
    const { commit } = await response.json();
    return typeof commit === 'string' && commit && commit !== own ? commit : null;
  } catch {
    return null; // offline, or mid-release: ask again next time
  }
}

/** The newer commit, looked for when the tab is returned to, at most every 5 minutes. */
export function useNewVersion(own = OWN) {
  const [version, setVersion] = useState(null);
  useEffect(() => {
    let live = true;
    let checkedAt = Date.now(); // this page has only just loaded
    const check = async () => {
      if (document.visibilityState !== 'visible' || Date.now() - checkedAt < CHECK_EVERY_MS) return;
      checkedAt = Date.now();
      const found = await findNewVersion(own);
      if (live) setVersion(found);
    };
    document.addEventListener('visibilitychange', check);
    window.addEventListener('focus', check);
    return () => {
      live = false;
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('focus', check);
    };
  }, [own]);
  return version;
}
