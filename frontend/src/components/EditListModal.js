import React, { useState } from 'react';
import IconPicker from './IconPicker';
import ContributorsPanel from './ContributorsPanel';
import { publicBoardUrl } from '../lib/publicBoard';
import { copyText } from '../lib/cardLink';
import { isListOwner } from '../lib/accessHelpers';
import { useEscapeKey } from '../lib/escapeKey';
import { useDialog, onBackdrop } from '../lib/dialog';

const getDefaultColor = () => {
  const v = getComputedStyle(document.documentElement).getPropertyValue('--cloistr-primary').trim();
  return v || '#2dd4bf';
};

function EditListModal({ list, onClose, onSave, onDelete, apiCall, user }) {
  // The list as it was when this window opened, to tell what has been changed.
  const [opened] = useState(() => ({
    name: list.name || '',
    description: list.description || '',
    icon: list.icon || '',
    color: list.color || getDefaultColor(),
    listType: list.list_type || 'recurring',
    visibility: list.visibility || 'private',
    resetEnabled: list.reset_enabled !== false,
    resetTime: list.reset_time || '',
    resetDays: list.reset_days || 'daily',
    customResetDays: list.custom_reset_days || []
  }));
  const [formData, setFormData] = useState(opened);
  const [loading, setLoading] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);

  const dialog = useDialog('Edit List');
  useEscapeKey(onClose);

  // A board stays a board: its cards have no place in a task list.
  const isBoard = list?.list_type === 'board';

  const handleSubmit = async (e) => {
    e.preventDefault();
    setLoading(true);
    
    try {
      // Only what was changed here, so two people editing one list do not undo
      // each other. That also keeps an admin from sending the visibility, which
      // only the owner may change.
      const changed = (field) => JSON.stringify(formData[field]) !== JSON.stringify(opened[field]);
      const send = (field, value = formData[field]) => (changed(field) ? value : undefined);
      const response = await apiCall('/lists/' + list.id, {
        method: 'PUT',
        body: JSON.stringify({
          name: send('name'),
          description: send('description'),
          clear: changed('description') && !formData.description.trim() ? ['description'] : [],
          icon: send('icon', formData.icon || formData.name.charAt(0).toUpperCase()),
          color: send('color'),
          list_type: send('listType'),
          visibility: send('visibility'),
          reset_enabled: send('resetEnabled'),
          reset_time: send('resetTime'),
          reset_days: send('resetDays'),
          custom_reset_days: send('customResetDays')
        })
      });
      
      if (response.ok) {
        const updatedList = await response.json();
        onSave(updatedList);
      } else {
        alert('Failed to update list');
      }
    } catch (error) {
      console.error('Error updating list:', error);
      alert('Error updating list');
    } finally {
      setLoading(false);
    }
  };

  const weekdays = [
    { value: 'monday', label: 'Monday' },
    { value: 'tuesday', label: 'Tuesday' },
    { value: 'wednesday', label: 'Wednesday' },
    { value: 'thursday', label: 'Thursday' },
    { value: 'friday', label: 'Friday' },
    { value: 'saturday', label: 'Saturday' },
    { value: 'sunday', label: 'Sunday' }
  ];

  return (
    <div className="modal-overlay" onClick={onBackdrop(onClose)} style={{ zIndex: 1100 }}>
      <div className="modal large" {...dialog} onClick={e => e.stopPropagation()}>
        <h3>Edit List</h3>
        
        <form onSubmit={handleSubmit}>
          <input
            type="text"
            placeholder="List name"
            value={formData.name}
            onChange={e => setFormData({...formData, name: e.target.value})}
            required
          />
          
          <textarea
            placeholder="Description"
            value={formData.description}
            onChange={e => setFormData({...formData, description: e.target.value})}
          />
          
          <div className="form-row">
            <IconPicker
              value={formData.icon}
              onChange={(icon) => setFormData({...formData, icon})}
              color={formData.color}
            />

            <div className="form-group">
              <label>Icon Color</label>
              <input
                type="color"
                value={formData.color}
                onChange={e => setFormData({...formData, color: e.target.value})}
                className="color-picker-square"
              />
            </div>
          </div>

          {!isBoard && (
            <div className="form-group">
              <label>List Type</label>
              <select
                value={formData.listType}
                onChange={e => setFormData({...formData, listType: e.target.value})}
              >
                <option value="recurring">Recurring Tasks (reset daily)</option>
                <option value="completion">Completion List (check off once)</option>
              </select>
              <small>Recurring tasks reset daily, completion lists stay checked when done</small>
            </div>
          )}

          {formData.listType === 'recurring' && (
            <React.Fragment>
              <div className="form-group">
                <label className="checkbox-label">
                  <input
                    type="checkbox"
                    checked={formData.resetEnabled}
                    onChange={e => setFormData({...formData, resetEnabled: e.target.checked})}
                  />
                  Enable automatic reset for this list
                </label>
              </div>

              {formData.resetEnabled && (
                <React.Fragment>
                  <div className="form-group">
                    <label htmlFor="list-reset-time">Reset time (optional)</label>
                    <input
                      id="list-reset-time"
                      type="time"
                      value={formData.resetTime}
                      onChange={e => setFormData({...formData, resetTime: e.target.value})}
                    />
                    <small>Leave empty to use the reset time in Settings.</small>
                  </div>

                  <div className="form-group">
                    <label>Reset frequency</label>
                    <select
                      value={formData.resetDays}
                      onChange={e => setFormData({...formData, resetDays: e.target.value})}
                    >
                      <option value="daily">Daily</option>
                      <option value="weekdays">Weekdays only</option>
                      <option value="weekends">Weekends only</option>
                      <option value="custom">Custom days</option>
                    </select>
                  </div>

                  {formData.resetDays === 'custom' && (
                    <div className="form-group">
                      <label>Select days for reset</label>
                      <div className="weekday-selector">
                        {weekdays.map(day => (
                          <label key={day.value} className="weekday-checkbox">
                            <input
                              type="checkbox"
                              checked={formData.customResetDays.includes(day.value)}
                              onChange={(e) => {
                                const newDays = e.target.checked
                                  ? [...formData.customResetDays, day.value]
                                  : formData.customResetDays.filter(d => d !== day.value);
                                setFormData({...formData, customResetDays: newDays});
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
            </React.Fragment>
          )}
          
          {isBoard && isListOwner(list) && (
            <div className="form-group">
              <label>Visibility</label>
              <select
                value={formData.visibility}
                onChange={e => setFormData({...formData, visibility: e.target.value})}
              >
                <option value="private">Private (contributors only)</option>
                <option value="public">Public (anyone can view)</option>
              </select>
              <small>
                {formData.visibility === 'public'
                  ? 'Anyone with the link can view this board. Only contributors can edit.'
                  : 'Only you and contributors can see this board.'}
              </small>
              {list.visibility === 'public' && formData.visibility === 'public' && (
                <div className="public-board-link">
                  <input type="text" readOnly value={publicBoardUrl(list.id)} onFocus={e => e.target.select()} aria-label="Public link" />
                  <button
                    type="button"
                    className="btn btn-secondary btn-small"
                    onClick={async () => setLinkCopied(await copyText(publicBoardUrl(list.id)))}
                  >
                    {linkCopied ? 'Copied' : 'Copy link'}
                  </button>
                </div>
              )}
            </div>
          )}

          <ContributorsPanel
            listId={list.id}
            access={list.access}
            apiCall={apiCall}
            user={user}
          />

          <div className="modal-actions">
            {isListOwner(list) && (
              <button
                type="button"
                onClick={onDelete}
                className="btn btn-danger"
                disabled={loading}
              >
                Delete List
              </button>
            )}
            <button type="button" onClick={onClose} className="btn btn-secondary" disabled={loading}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={loading}>
              {loading ? 'Saving...' : 'Save Changes'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export default EditListModal;