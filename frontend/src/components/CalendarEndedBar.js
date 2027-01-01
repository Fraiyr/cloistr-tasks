import React, { useEffect, useState } from 'react';

const answeredKey = (pubkey) => 'calendar_ended_told_' + pubkey;

/** Told once in this browser to a person whose calendar address we ended. Settings says it until a new one is made. */
function CalendarEndedBar({ pubkey, apiCall, onOpenSettings }) {
  const [show, setShow] = useState(false);

  useEffect(() => {
    let current = true;
    setShow(false);
    try { if (localStorage.getItem(answeredKey(pubkey))) return undefined; } catch { /* no storage: tell them */ }
    apiCall('/user/ical-token')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => { if (current && data?.ended) setShow(true); })
      .catch(() => {});
    return () => { current = false; };
  }, [pubkey]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!show) return null;
  const close = () => {
    try { localStorage.setItem(answeredKey(pubkey), '1'); } catch { /* told again next time */ }
    setShow(false);
  };
  return (
    <div className="new-version-bar" role="status">
      <span>We have ended your calendar address for safety. Press Generate in Settings for a new one and put it into your calendar.</span>
      <div className="new-version-actions">
        <button type="button" className="btn btn-primary btn-small" onClick={() => { close(); onOpenSettings(); }}>Open Settings</button>
        <button type="button" className="btn btn-secondary btn-small" onClick={close}>Close</button>
      </div>
    </div>
  );
}

export default CalendarEndedBar;
