import React, { useId, useState } from 'react';
import LabelChip from './LabelChip';

const REMINDER_OPTIONS = [
  { value: '', label: 'No reminder' },
  { value: '15',   label: '15 min before' },
  { value: '30',   label: '30 min before' },
  { value: '60',   label: '1 hour before' },
  { value: '120',  label: '2 hours before' },
  { value: '1440', label: '1 day before' },
];

/** The fields of a task, shared by Add and Edit. Everything but the basics is folded away. */
function TaskFields({ formData, setFormData, labels, selectedLabels, setSelectedLabels, autoFocus = false, moreOpen = false }) {
  const id = useId();
  const [showLabelPicker, setShowLabelPicker] = useState(false);
  const update = (field) => (e) => setFormData((prev) => ({ ...prev, [field]: e.target.value }));
  const isSelected = (label) => selectedLabels.some((l) => l.id === label.id);
  const toggleLabel = (label) => setSelectedLabels((prev) => (
    prev.some((l) => l.id === label.id) ? prev.filter((l) => l.id !== label.id) : [...prev, label]
  ));
  const noTime = !formData.dueDate && !formData.timeSlot;

  return (
    <React.Fragment>
      <input
        type="text"
        placeholder="Task name"
        aria-label="Task name"
        value={formData.name}
        onChange={update('name')}
        required
        autoFocus={autoFocus}
      />

      <textarea
        placeholder="Description (optional)"
        aria-label="Description"
        value={formData.description}
        onChange={update('description')}
      />

      <div className="form-group">
        <label htmlFor={id + 'due'}>Due date</label>
        <input id={id + 'due'} type="date" value={formData.dueDate} onChange={update('dueDate')} />
      </div>

      <div className="form-group">
        <label>Priority</label>
        <div className="priority-selector">
          {['low', 'medium', 'high'].map((level) => (
            <button
              key={level}
              type="button"
              aria-pressed={formData.priority === level}
              className={'priority-option ' + (formData.priority === level ? 'selected ' : '') + 'priority-' + level}
              onClick={() => setFormData((prev) => ({ ...prev, priority: level }))}
            >
              {level.charAt(0).toUpperCase() + level.slice(1)}
            </button>
          ))}
        </div>
      </div>

      <details className="more-options" open={moreOpen}>
        <summary>More options</summary>
        <div className="more-options-body">

        <div className="form-row">
          <div className="form-group">
            <label htmlFor={id + 'time'}>Time of day</label>
            <input id={id + 'time'} type="text" placeholder="8:30 or morning" value={formData.timeSlot} onChange={update('timeSlot')} />
          </div>
          <div className="form-group">
            <label htmlFor={id + 'min'}>Minutes it takes</label>
            <input id={id + 'min'} type="number" min="1" value={formData.estimatedMinutes} onChange={update('estimatedMinutes')} />
          </div>
        </div>

        <div className="form-group">
          <label htmlFor={id + 'by'}>Done by, every day</label>
          <input id={id + 'by'} type="time" value={formData.recurringDeadline} onChange={update('recurringDeadline')} />
          <small>Shown as overdue if it isn't ticked by then.</small>
        </div>

        <div className="form-group">
          <label htmlFor={id + 'rem'}>Reminder</label>
          <select id={id + 'rem'} value={formData.reminderOffsetMinutes} onChange={update('reminderOffsetMinutes')} disabled={noTime}>
            {REMINDER_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>{o.label}</option>
            ))}
          </select>
          {noTime && <small>Set a due date or a time of day first.</small>}
        </div>

        {labels.length > 0 && (
          <div className="form-group">
            <label>Labels</label>
            <div className="label-chips-row">
              {selectedLabels.map((l) => (
                <LabelChip key={l.id} label={l} onRemove={toggleLabel} />
              ))}
              <button type="button" className="btn btn-secondary btn-small" onClick={() => setShowLabelPicker((v) => !v)}>
                {showLabelPicker ? 'Done' : '+ Label'}
              </button>
            </div>
            {showLabelPicker && (
              <div className="label-picker-dropdown">
                {labels.map((l) => (
                  <button
                    key={l.id}
                    type="button"
                    className={'label-picker-option' + (isSelected(l) ? ' selected' : '')}
                    onClick={() => toggleLabel(l)}
                  >
                    <LabelChip label={l} />
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
      </details>
    </React.Fragment>
  );
}

export default TaskFields;
