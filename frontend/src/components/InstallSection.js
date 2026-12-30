import React, { useState, useEffect } from 'react';
import { install, installOption, onInstallChange } from '../lib/install';

function InstallSection() {
  const [option, setOption] = useState(installOption);
  useEffect(() => onInstallChange(() => setOption(installOption())), []);

  if (!option) return null;
  return (
    <div className="settings-section">
      <h3>Install Tasks</h3>
      <div className="form-group">
        {option === 'prompt' && (
          <button type="button" className="btn btn-secondary" onClick={install}>Install</button>
        )}
        <small>
          {option === 'prompt'
            ? 'Adds Tasks to this device, where it opens like any other app.'
            : 'In Safari, tap Share, then Add to Home Screen. Tasks then opens like any other app. You sign in once more inside it.'}
        </small>
      </div>
    </div>
  );
}

export default InstallSection;
