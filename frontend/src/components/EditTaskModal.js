import React, { useState, useEffect } from 'react';
import TaskFields from './TaskFields';
import AddTaskModal from './AddTaskModal';
import { useEscapeKey } from '../lib/escapeKey';
import { useDialog, onBackdrop } from '../lib/dialog';

function EditTaskModal({ task, onClose, onSave, onDelete, apiCall }) {
  const [formData, setFormData] = useState({
    name: '',
    description: '',
    timeSlot: '',
    estimatedMinutes: '',
    priority: 'medium',
    dueDate: '',
    recurringDeadline: '',
    reminderOffsetMinutes: '',
  });
  const [labels, setLabels] = useState([]);
  const [selectedLabels, setSelectedLabels] = useState([]);
  const [subtasks, setSubtasks] = useState([]);
  const [showAddSubtask, setShowAddSubtask] = useState(false);
  const [loading, setLoading] = useState(false);
  const [deleting, setDeleting] = useState(false);

  // While Add Subtask is open it is the top layer and handles Escape itself.
  const dialog = useDialog('Edit Task');
  useEscapeKey(onClose, !showAddSubtask);

  useEffect(() => {
    if (task) {
      setFormData({
        name: task.template_name || '',
        description: task.template_description || '',
        timeSlot: task.time_slot || '',
        estimatedMinutes: task.estimated_minutes || '',
        priority: task.priority || 'medium',
        dueDate: task.due_date ? task.due_date.split('T')[0] : '',
        recurringDeadline: task.recurring_deadline || '',
        reminderOffsetMinutes: task.reminder_offset_minutes != null ? String(task.reminder_offset_minutes) : '',
      });
      // Seed labels from task data (labels come back as array from the API)
      const taskLabels = Array.isArray(task.labels) ? task.labels : [];
      setSelectedLabels(taskLabels);

      // Load all user labels for the picker
      (async () => {
        try {
          const res = await apiCall('/labels');
          if (res.ok) setLabels(await res.json());
        } catch (e) {
          console.error('Error loading labels:', e);
        }
      })();

      // Load sub-tasks if this is a top-level task
      if (!task.parent_template_id) {
        loadSubtasks();
      }
    }
  }, [task]); // eslint-disable-line react-hooks/exhaustive-deps

  const loadSubtasks = async () => {
    try {
      const res = await apiCall('/templates/' + task.template_id + '/subtasks');
      if (res.ok) setSubtasks(await res.json());
    } catch (e) {
      console.error('Error loading subtasks:', e);
    }
  };

  const toggleSubtask = async (subtask) => {
    try {
      if (subtask.task_id) {
        const res = await apiCall('/tasks/' + subtask.task_id + '/toggle', { method: 'POST' });
        if (res.ok) {
          const updated = await res.json();
          setSubtasks((prev) =>
            prev.map((s) => (s.id === subtask.id ? { ...s, completed_at: updated.completed_at } : s))
          );
        }
      } else {
        // No task instance exists for today yet — create one first (the
        // template create path already provisions today's instance, but
        // subtasks added via the subtask endpoint may need manual insertion).
        const res = await apiCall('/tasks', {
          method: 'POST',
          body: JSON.stringify({ templateId: subtask.id }),
        });
        if (res.ok) loadSubtasks();
      }
    } catch (e) {
      console.error('Error toggling subtask:', e);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setLoading(true);

    try {
      const response = await apiCall('/templates/' + task.template_id, {
        method: 'PUT',
        body: JSON.stringify({
          ...formData,
          reminderOffsetMinutes: formData.reminderOffsetMinutes || null,
          labelIds: selectedLabels.map((l) => l.id),
        }),
      });

      if (response.ok) {
        onSave();
      } else {
        const err = await response.json().catch(() => ({}));
        alert(err.error || 'Failed to update task');
      }
    } catch (error) {
      console.error('Error updating task:', error);
      alert('Error updating task');
    } finally {
      setLoading(false);
    }
  };

  const handleDelete = async () => {
    if (!window.confirm('Delete this task template? It will be removed from all future days.')) return;
    setDeleting(true);
    try {
      const response = await apiCall('/templates/' + task.template_id, { method: 'DELETE' });
      if (response.ok) {
        onDelete();
      } else {
        alert('Failed to delete task');
      }
    } catch (error) {
      console.error('Error deleting task:', error);
      alert('Error deleting task');
    } finally {
      setDeleting(false);
    }
  };

  // Unfold the extra fields when the task already uses one of them.
  const usesMore = Boolean(task.time_slot || task.estimated_minutes || task.recurring_deadline
    || task.reminder_offset_minutes != null || (task.labels || []).length);

  return (
    <div className="modal-overlay" onClick={onBackdrop(onClose)}>
      <div className="modal" {...dialog} style={showAddSubtask ? { display: 'none' } : undefined} onClick={(e) => e.stopPropagation()}>
        <h3>Edit Task</h3>

        <form onSubmit={handleSubmit}>
          <TaskFields
            formData={formData}
            setFormData={setFormData}
            labels={labels}
            selectedLabels={selectedLabels}
            setSelectedLabels={setSelectedLabels}
            moreOpen={usesMore}
          />

          {/* Sub-tasks section — only for top-level tasks */}
          {!task.parent_template_id && (
            <div className="form-group subtasks-section">
              <label>Sub-tasks</label>
              {subtasks.length === 0 ? (
                <p style={{ color: 'var(--text-secondary)', fontSize: '0.9rem', fontStyle: 'italic' }}>
                  No sub-tasks yet.
                </p>
              ) : (
                <div className="subtask-list">
                  {subtasks.map((s) => (
                    <div key={s.id} className="subtask-row">
                      <input
                        type="checkbox"
                        checked={!!s.completed_at}
                        onChange={() => toggleSubtask(s)}
                        className="task-checkbox"
                      />
                      <span style={{
                        textDecoration: s.completed_at ? 'line-through' : 'none',
                        opacity: s.completed_at ? 0.6 : 1,
                        flex: 1,
                      }}>
                        {s.name}
                      </span>
                    </div>
                  ))}
                </div>
              )}
              <button
                type="button"
                className="btn btn-secondary btn-small"
                style={{ marginTop: '0.5rem' }}
                onClick={() => setShowAddSubtask(true)}
              >
                + Add Sub-task
              </button>
            </div>
          )}

          <div className="modal-actions">
            <button
              type="button"
              onClick={handleDelete}
              className="btn btn-danger"
              disabled={loading || deleting}
            >
              {deleting ? 'Deleting...' : 'Delete Task'}
            </button>
            <button type="button" onClick={onClose} className="btn btn-secondary" disabled={loading || deleting}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={loading || deleting}>
              {loading ? 'Saving...' : 'Save Changes'}
            </button>
          </div>
        </form>
      </div>

      {showAddSubtask && (
        <AddTaskModal
          listId={task.list_id}
          parentTemplateId={task.template_id}
          onClose={() => setShowAddSubtask(false)}
          onSave={() => {
            setShowAddSubtask(false);
            loadSubtasks();
          }}
          apiCall={apiCall}
        />
      )}
    </div>
  );
}

export default EditTaskModal;
