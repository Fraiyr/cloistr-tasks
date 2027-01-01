import React, { useEffect, useState } from 'react';
import { answeredPushStopped, claimPush, pushWasStoppedFor, subscribeToPush } from '../lib/push';

/** Told, until answered, to the person whose notifications a sign-out turned off here. */
function NotificationsOffBar({ pubkey, apiCall }) {
  const [state, setState] = useState(null); // null, 'off', 'failed'

  useEffect(() => {
    claimPush(pubkey, apiCall).catch(() => {});
    if (pushWasStoppedFor(pubkey)) setState('off');
  }, [pubkey]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!state) return null;
  const close = () => { answeredPushStopped(); setState(null); };
  const turnOn = () => subscribeToPush(apiCall)
    .then(() => { close(); return claimPush(pubkey, apiCall); })
    .catch(() => setState('failed'));
  return (
    <div className="new-version-bar" role="status">
      <span>
        {state === 'off'
          ? 'Notifications were turned off when you were signed out.'
          : 'Notifications could not be turned on. Your browser may be blocking them; you can try again in Settings.'}
      </span>
      <div className="new-version-actions">
        {state === 'off' && <button type="button" className="btn btn-primary btn-small" onClick={turnOn}>Turn on again</button>}
        <button type="button" className="btn btn-secondary btn-small" onClick={close}>{state === 'off' ? 'Leave off' : 'Close'}</button>
      </div>
    </div>
  );
}

export default NotificationsOffBar;
