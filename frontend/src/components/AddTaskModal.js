import React, { useState, useEffect } from 'react';
import TaskFields from './TaskFields';
import { useEscapeKey } from '../lib/escapeKey';
import { useDialog, onBackdrop } from '../lib/dialog';

function AddTaskModal({ listId, onClose, onSave, apiCall, parentTemplateId }) {
  const [formData, setFormData] = useState({
    name: '',
    description: '',
    timeSlot: '',
    estimatedMinutes: '',
    priority: 'medium',
    dueDate: '',
    recurringDeadline: '',
    reminderOffsetMinutes: '',
    labelIds: [],
  });
  const [labels, setLabels] = useState([]);
  const [selectedLabels, setSelectedLabels] = useState([]);
  const [loading, setLoading] = useState(false);

  const dialog = useDialog(parentTemplateId ? 'Add Sub-task' : 'Add New Task');
  useEscapeKey(onClose);

  useEffect(() => {
    (async () => {
      try {
        const res = await apiCall('/labels');
        if (res.ok) setLabels(await res.json());
      } catch (e) {
        console.error('Error loading labels:', e);
      }
    })();
  }, [apiCall]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setLoading(true);

    try {
      const payload = {
        ...formData,
        labelIds: selectedLabels.map((l) => l.id),
      };
      if (parentTemplateId) {
        payload.parentTemplateId = parentTemplateId;
      }
      const response = await apiCall('/lists/' + listId + '/templates', {
        method: 'POST',
        body: JSON.stringify(payload),
      });

      if (response.ok) {
        onSave();
      } else {
        const err = await response.json().catch(() => ({}));
        alert(err.error || 'Failed to create task');
      }
    } catch (error) {
      console.error('Error creating task:', error);
      alert('Error creating task');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="modal-overlay" onClick={onBackdrop(onClose)}>
      <div className="modal" {...dialog} onClick={(e) => e.stopPropagation()}>
        <h3>{parentTemplateId ? 'Add Sub-task' : 'Add New Task'}</h3>

        <form onSubmit={handleSubmit}>
          <TaskFields
            formData={formData}
            setFormData={setFormData}
            labels={labels}
            selectedLabels={selectedLabels}
            setSelectedLabels={setSelectedLabels}
            autoFocus
          />

          <div className="modal-actions">
            <button type="button" onClick={onClose} className="btn btn-secondary" disabled={loading}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={loading}>
              {loading ? 'Adding...' : 'Add Task'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export default AddTaskModal;
