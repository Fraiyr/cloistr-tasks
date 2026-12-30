import React, { useState } from 'react';
import { useNewVersion } from '../lib/newVersion';

// Never reloads by itself: someone may be in the middle of typing.
function NewVersionBar({ own, reload = () => window.location.reload() }) {
  const version = useNewVersion(own);
  const [later, setLater] = useState(null);

  if (!version || version === later) return null;
  return (
    <div className="new-version-bar" role="status">
      <span>A new version of Tasks is ready. Save anything you are typing first.</span>
      <div className="new-version-actions">
        <button type="button" className="btn btn-primary btn-small" onClick={reload}>Reload to get the new version</button>
        <button type="button" className="btn btn-secondary btn-small" onClick={() => setLater(version)}>Later</button>
      </div>
    </div>
  );
}

export default NewVersionBar;
