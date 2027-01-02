import React, { useState, useEffect } from 'react';
import InstallSection from './InstallSection';
import { useThemeOptional } from '@cloistr/ui';
import {
  isPushSupported,
  getPermissionState,
  getActiveSubscription,
  subscribeToPush,
  claimPush,
  unsubscribeFromPush,
} from '../lib/push';
import { useEscapeKey } from '../lib/escapeKey';
import { useDialog, onBackdrop } from '../lib/dialog';

// Every zone the browser knows, with the saved one and this device's own first.
function timezoneOptions(saved) {
  const here = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const all = Intl.supportedValuesOf ? Intl.supportedValuesOf('timeZone') : [];
  return [...new Set([saved, here, 'UTC', ...all])].filter(Boolean);
}

function UserSettings({ onClose, apiCall, pubkey, logout, userSettings, setUserSettings, onSettingsUpdate }) {
  const [localSettings, setLocalSettings] = useState({
    previewTaskCount: 5,
    showCompletedInPreview: true,
    resetEnabled: true,
    resetTime: '06:00',
    resetTimezone: 'UTC',
    resetDays: 'daily',
    customResetDays: [],
    ...userSettings
  });
  // The theme belongs to the whole suite: ThemeProvider applies it, and shares it
  // with every Cloistr app. Tasks used to apply its own copy over the top, which
  // left the page light when Dark was chosen on a light system.
  const suite = useThemeOptional();
  const [theme, setTheme] = useState(suite?.theme || 'system');
  const [loading, setLoading] = useState(false);
  const [signOutFailed, setSignOutFailed] = useState(false);
  const [endCalendar, setEndCalendar] = useState(false);

  const signOutEverywhere = async () => {
    if (!window.confirm('Sign out of Tasks on all devices, this one too?')) return;
    setLoading(true);
    setSignOutFailed(false);
    const done = await apiCall('/auth/logout-everywhere', {
      method: 'POST',
      body: JSON.stringify({ calendar: endCalendar }),
    }).then(r => r.ok, () => false);
    setLoading(false);
    if (done) logout();
    else setSignOutFailed(true);
  };
  const [icalToken, setIcalToken] = useState(null);
  const [icalEnded, setIcalEnded] = useState(false);
  const [icalLoading, setIcalLoading] = useState(false);
  const [icalCopied, setIcalCopied] = useState(false);

  // Push notifications (board activity): the ACTUAL browser subscription state —
  // Notification permission + an active PushSubscription — since that's
  // what determines whether notifications will really arrive.
  const [pushSupported] = useState(isPushSupported());
  const [pushPermission, setPushPermission] = useState(getPermissionState());
  const [pushEnabled, setPushEnabled] = useState(false);
  const [pushLoading, setPushLoading] = useState(false);
  const [pushError, setPushError] = useState(null);

  useEffect(() => {
    if (!pushSupported) return;
    (async () => {
      try {
        const sub = await getActiveSubscription();
        setPushEnabled(!!sub);
      } catch (e) {
        console.error('Error checking push subscription state:', e);
      }
    })();
  }, [pushSupported]);

  // Update local settings when userSettings prop changes
  useEffect(() => {
    setLocalSettings(prevLocal => ({
      ...prevLocal,
      ...userSettings
    }));
  }, [userSettings]);

  useEffect(() => {
    (async () => {
      try {
        const res = await apiCall('/user/ical-token');
        if (res.ok) {
          const data = await res.json();
          setIcalToken(data.ical_token);
          setIcalEnded(Boolean(data.ended));
        }
      } catch (e) {
        console.error('Error loading iCal token:', e);
      }
    })();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const dialog = useDialog('User Settings');
  useEscapeKey(onClose);

  const handleSave = async () => {
    setLoading(true);
    try {
      const response = await apiCall('/user/settings', {
        method: 'PUT',
        body: JSON.stringify({
          preview_task_count: localSettings.previewTaskCount,
          show_completed_in_preview: localSettings.showCompletedInPreview,
          theme,
          reset_enabled: localSettings.resetEnabled,
          reset_time: localSettings.resetTime,
          reset_timezone: localSettings.resetTimezone,
          reset_days: localSettings.resetDays,
          custom_reset_days: localSettings.customResetDays
        })
      });
      
      if (response.ok) {
        if (suite && theme !== suite.theme) suite.setTheme(theme);
        setUserSettings(localSettings);
        onSettingsUpdate();
        onClose();
      } else {
        const err = await response.json().catch(() => ({}));
        alert(err.error || 'Failed to save settings');
      }
    } catch (error) {
      console.error('Error saving settings:', error);
      alert('Error saving settings');
    } finally {
      setLoading(false);
    }
  };

  const icalFeedUrl = icalToken
    ? `${window.location.origin}/api/ical/${icalToken}.ics`
    : null;

  const generateIcalToken = async () => {
    setIcalLoading(true);
    try {
      const res = await apiCall('/user/ical-token', { method: 'POST' });
      if (res.ok) {
        const data = await res.json();
        setIcalToken(data.ical_token);
        setIcalEnded(false);
      } else {
        alert('Failed to generate feed URL');
      }
    } catch (e) {
      console.error('Error generating iCal token:', e);
      alert('Error generating feed URL');
    } finally {
      setIcalLoading(false);
    }
  };

  const revokeIcalToken = async () => {
    if (!window.confirm('Revoke your calendar feed URL? Any calendar app using it will stop updating.')) return;
    setIcalLoading(true);
    try {
      const res = await apiCall('/user/ical-token', { method: 'DELETE' });
      if (res.ok || res.status === 204) {
        setIcalToken(null);
      } else {
        alert('Failed to revoke feed URL');
      }
    } catch (e) {
      console.error('Error revoking iCal token:', e);
      alert('Error revoking feed URL');
    } finally {
      setIcalLoading(false);
    }
  };

  const handleEnablePush = async () => {
    setPushLoading(true);
    setPushError(null);
    try {
      await subscribeToPush(apiCall);
      await claimPush(pubkey, apiCall);
      setPushEnabled(true);
      setPushPermission(getPermissionState());
    } catch (e) {
      console.error('Error enabling push notifications:', e);
      setPushError(e.message || 'Failed to enable push notifications');
      setPushPermission(getPermissionState());
    } finally {
      setPushLoading(false);
    }
  };

  const handleDisablePush = async () => {
    setPushLoading(true);
    setPushError(null);
    try {
      await unsubscribeFromPush(apiCall);
      setPushEnabled(false);
    } catch (e) {
      console.error('Error disabling push notifications:', e);
      setPushError(e.message || 'Failed to disable push notifications');
    } finally {
      setPushLoading(false);
    }
  };

  const copyIcalUrl = () => {
    if (!icalFeedUrl) return;
    navigator.clipboard.writeText(icalFeedUrl).then(() => {
      setIcalCopied(true);
      setTimeout(() => setIcalCopied(false), 2000);
    });
  };

  const timezones = timezoneOptions(localSettings.resetTimezone);

  const weekdays = [
    { value: 'sunday', label: 'Sunday' },
    { value: 'monday', label: 'Monday' },
    { value: 'tuesday', label: 'Tuesday' },
    { value: 'wednesday', label: 'Wednesday' },
    { value: 'thursday', label: 'Thursday' },
    { value: 'friday', label: 'Friday' },
    { value: 'saturday', label: 'Saturday' }
  ];

  return (
    <div className="modal-overlay" onClick={onBackdrop(onClose)}>
      <div className="modal large" {...dialog} onClick={e => e.stopPropagation()}>
        <div className="modal-header">
          <h2>User Settings</h2>
          <p>Customize your task manager experience</p>
        </div>
        
        <div className="settings-content">
          {/* Appearance Settings */}
          <div className="settings-section">
            <h3>Appearance</h3>
            <div className="form-group">
              <label htmlFor="theme">Theme</label>
              <select 
                id="theme"
                value={theme}
                onChange={(e) => setTheme(e.target.value)}
              >
                <option value="light">Light</option>
                <option value="dark">Dark</option>
                <option value="system">System</option>
              </select>
            </div>
          </div>

          {/* Task Display Settings */}
          <div className="settings-section">
            <h3>Task Display</h3>
            <div className="form-group">
              <label>Tasks to show in list previews</label>
              <input
                type="number"
                min="1"
                max="20"
                value={localSettings.previewTaskCount}
                onChange={(e) => setLocalSettings({
                  ...localSettings, 
                  previewTaskCount: parseInt(e.target.value) || 5
                })}
              />
              <small>Number of tasks to display in each list preview</small>
            </div>
            
            <div className="form-group">
              <label className="checkbox-label">
                <input
                  type="checkbox"
                  checked={localSettings.showCompletedInPreview}
                  onChange={(e) => setLocalSettings({
                    ...localSettings, 
                    showCompletedInPreview: e.target.checked
                  })}
                />
                Include completed tasks in previews
              </label>
            </div>
          </div>

          {/* Reset Schedule Settings */}
          <div className="settings-section">
            <h3>Reset Schedule</h3>
            <div className="form-group">
              <label className="checkbox-label">
                <input
                  type="checkbox"
                  checked={localSettings.resetEnabled}
                  onChange={(e) => setLocalSettings({
                    ...localSettings, 
                    resetEnabled: e.target.checked
                  })}
                />
                Enable automatic daily reset
              </label>
            </div>
            
            {localSettings.resetEnabled && (
              <React.Fragment>
                <div className="form-row">
                  <div className="form-group">
                    <label>Reset Time</label>
                    <input
                      type="time"
                      value={localSettings.resetTime}
                      onChange={(e) => setLocalSettings({
                        ...localSettings, 
                        resetTime: e.target.value
                      })}
                    />
                  </div>
                  
                  <div className="form-group">
                    <label htmlFor="reset-timezone">Timezone</label>
                    <select
                      id="reset-timezone"
                      value={localSettings.resetTimezone}
                      onChange={(e) => setLocalSettings({
                        ...localSettings, 
                        resetTimezone: e.target.value
                      })}
                    >
                      {timezones.map(tz => (
                        <option key={tz} value={tz}>{tz}</option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="form-group">
                  <label>Reset frequency</label>
                  <select
                    value={localSettings.resetDays}
                    onChange={(e) => setLocalSettings({
                      ...localSettings, 
                      resetDays: e.target.value
                    })}
                  >
                    <option value="daily">Every day</option>
                    <option value="weekdays">Weekdays only (Mon-Fri)</option>
                    <option value="weekends">Weekends only (Sat-Sun)</option>
                    <option value="custom">Custom days</option>
                  </select>
                </div>

                {localSettings.resetDays === 'custom' && (
                  <div className="form-group">
                    <label>Select days for reset</label>
                    <div className="weekday-selector">
                      {weekdays.map(day => (
                        <label key={day.value} className="weekday-checkbox">
                          <input
                            type="checkbox"
                            checked={localSettings.customResetDays.includes(day.value)}
                            onChange={(e) => {
                              const newDays = e.target.checked
                                ? [...localSettings.customResetDays, day.value]
                                : localSettings.customResetDays.filter(d => d !== day.value);
                              setLocalSettings({
                                ...localSettings,
                                customResetDays: newDays
                              });
                            }}
                          />
                          {day.label}
                        </label>
                      ))}
                    </div>
                  </div>
                )}
              </React.Fragment>
            )}
          </div>

          {/* Notification Settings */}
          <div className="settings-section">
            <h3>Notifications</h3>

            <div className="form-group">
              <label className="checkbox-label">
                <input
                  type="checkbox"
                  checked={pushEnabled}
                  disabled={!pushSupported || pushLoading || pushPermission === 'denied'}
                  onChange={(e) => {
                    if (e.target.checked) {
                      handleEnablePush();
                    } else {
                      handleDisablePush();
                    }
                  }}
                />
                Push notifications for board activity
              </label>
              {!pushSupported && (
                <small>Push notifications are not supported in this browser.</small>
              )}
              {pushSupported && pushPermission === 'denied' && (
                <small style={{ color: 'var(--text-secondary)' }}>
                  Notifications are blocked for this site. Allow them in your browser's site settings to enable this.
                </small>
              )}
              {pushSupported && pushPermission !== 'denied' && (
                <small>
                  Get notified in your browser when a shared board gets a new card, a card is moved, or a comment is added.
                </small>
              )}
              {pushError && (
                <small style={{ color: 'var(--danger, #d33)' }}>{pushError}</small>
              )}
            </div>
          </div>

          <InstallSection />

          {/* Data Export/Import */}
          <div className="settings-section">
            <h3>Data</h3>
            <div className="form-group">
              <div style={{ display: 'flex', gap: '0.5rem' }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={async () => {
                    try {
                      const res = await apiCall('/user/export');
                      if (!res.ok) { alert('Export failed'); return; }
                      const data = await res.json();
                      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
                      const url = URL.createObjectURL(blob);
                      const a = document.createElement('a');
                      a.href = url;
                      a.download = `cloistr-tasks-export-${new Date().toISOString().split('T')[0]}.json`;
                      a.click();
                      URL.revokeObjectURL(url);
                    } catch (e) {
                      console.error('Export error:', e);
                      alert('Export failed');
                    }
                  }}
                >
                  Export All Data
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => {
                    const input = document.createElement('input');
                    input.type = 'file';
                    input.accept = '.json';
                    input.onchange = async (e) => {
                      const file = e.target.files[0];
                      if (!file) return;
                      try {
                        const text = await file.text();
                        const data = JSON.parse(text);
                        if (!window.confirm(`Import ${data.lists?.length || 0} lists and boards, ${data.templates?.length || 0} tasks and ${data.board_cards?.length || 0} cards? They are added next to what you already have.`)) return;
                        const send = (path) => apiCall(path, { method: 'POST', body: JSON.stringify(data) });
                        let res = await send('/user/import');
                        if (res.status === 409) {
                          const { error } = await res.json();
                          if (!window.confirm(`${error}\n\nImport a second copy?`)) return;
                          res = await send('/user/import?again=1');
                        }
                        if (res.status === 413) {
                          alert('That file is too large. The limit is 25 MB.');
                        } else if (res.ok) {
                          const result = await res.json();
                          const s = result.stats;
                          alert(`Imported ${s.lists} lists and boards, ${s.templates} tasks, ${s.board_cards} cards and ${s.comments} comments.`
                            + (s.labels_skipped ? `\n\n${s.labels_skipped} labels you already have were left as they are.` : '')
                            + (s.shares_not_restored ? '\n\nNobody was invited to the imported copies. Share them again if you want to.' : ''));
                          onSettingsUpdate();
                        } else {
                          const err = await res.json().catch(() => ({}));
                          alert(err.error || 'Import failed');
                        }
                      } catch (err) {
                        console.error('Import error:', err);
                        alert('Import failed: invalid file');
                      }
                    };
                    input.click();
                  }}
                >
                  Import Data
                </button>
              </div>
              <small>Export downloads your lists, tasks, boards, comments and labels, including boards shared with you, as one JSON file. Import adds a file's contents next to what you already have.</small>
            </div>
          </div>

          {/* Calendar Feed */}
          <div className="settings-section">
            <h3>Calendar Feed</h3>
            <p style={{ color: 'var(--text-secondary)', fontSize: '0.9rem', marginBottom: '0.75rem' }}>
              Subscribe from any calendar app (Google Calendar, Apple Calendar, etc.) to see tasks with due dates.
            </p>
            {icalFeedUrl ? (
              <div className="form-group">
                <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                  <input
                    type="text"
                    readOnly
                    value={icalFeedUrl}
                    style={{ flex: 1, fontFamily: 'monospace', fontSize: '0.8rem' }}
                    onClick={(e) => e.target.select()}
                  />
                  <button
                    type="button"
                    className="btn btn-secondary btn-small"
                    onClick={copyIcalUrl}
                    disabled={icalLoading}
                  >
                    {icalCopied ? 'Copied!' : 'Copy'}
                  </button>
                </div>
                <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.5rem' }}>
                  <button
                    type="button"
                    className="btn btn-secondary btn-small"
                    onClick={generateIcalToken}
                    disabled={icalLoading}
                  >
                    Make a new address
                  </button>
                  <button
                    type="button"
                    className="btn btn-danger btn-small"
                    onClick={revokeIcalToken}
                    disabled={icalLoading}
                  >
                    Revoke
                  </button>
                </div>
                <small style={{ color: 'var(--text-secondary)' }}>
                  Anyone with this address can see your task titles and due dates. If you make a new one, the old one
                  stops working, so give the new one to every calendar that used it. Revoke ends it without a new one.
                </small>
              </div>
            ) : (
              <div className="form-group">
                {icalEnded && (
                  <p role="status" style={{ marginBottom: '0.75rem' }}>
                    We have ended your calendar address for safety. Press Generate for a new one and put it into your calendar.
                  </p>
                )}
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={generateIcalToken}
                  disabled={icalLoading}
                >
                  {icalLoading ? 'Generating...' : 'Generate Feed URL'}
                </button>
                <small>Creates a private URL you can paste into your calendar app.</small>
              </div>
            )}
          </div>

          <div className="settings-section">
            <h3>Signing out</h3>
            {icalToken && (
              <div className="form-group">
                <label className="checkbox-label">
                  <input type="checkbox" checked={endCalendar} onChange={e => setEndCalendar(e.target.checked)} />
                  End my calendar address too
                </label>
                <small>
                  Otherwise it goes on working, since you gave it to another program: whoever has it can read
                  your tasks. End it if it may have been on a device you lost.
                </small>
              </div>
            )}
            <div className="form-group">
              <button type="button" className="btn btn-danger" onClick={signOutEverywhere} disabled={loading}>
                Sign out of Tasks on all devices
              </button>
              <small style={{ color: 'var(--text-secondary)' }}>
                Ends every sign-in to Tasks made so far, also in browsers you no longer have, and stops
                notifications everywhere. <strong>If you lost a device:</strong> first sign out everywhere in
                your Cloistr account, then press this button (sign in here again if that signed you out). The
                other way round, the device can sign in to Tasks again. Without this button, Tasks can stay
                open there for up to 24 hours, and notifications can go on for up to 30 days.
              </small>
              {signOutFailed && <p role="alert" style={{ color: 'var(--error)' }}>That did not work. Nothing has changed; please try again.</p>}
            </div>
          </div>
        </div>

        <div className="modal-actions">
          <button 
            onClick={onClose} 
            className="btn btn-secondary"
            disabled={loading}
          >
            Cancel
          </button>
          <button 
            onClick={handleSave} 
            className="btn btn-primary"
            disabled={loading}
          >
            {loading ? 'Saving...' : 'Save Settings'}
          </button>
        </div>
      </div>
    </div>
  );
}

export default UserSettings;