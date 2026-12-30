// How one person looks at one list: sorted and grouped. Remembered per list in
// this browser and never sent to the server, so it changes nothing for others.
import { localToday, normaliseLabels } from './taskHelpers';

export const SORTS = [['priority', 'Priority'], ['manual', 'My order'], ['due', 'Due date'], ['name', 'Name']];
export const GROUPS = [['none', 'None'], ['priority', 'Priority'], ['due', 'Due date'], ['label', 'Label']];
const DEFAULT = { sort: 'priority', group: 'none' };
const KEY = 'list-view:';
const PRIORITIES = ['high', 'medium', 'low'];

const has = (choices, value) => choices.some(([v]) => v === value);
const rank = (task) => { const i = PRIORITIES.indexOf(task.priority); return i === -1 ? 1 : i; };
const due = (task) => (task.due_date ? task.due_date.split('T')[0] : null);
const byName = (a, b) => (a.template_name || '').localeCompare(b.template_name || '', undefined, { sensitivity: 'base', numeric: true });
const byHand = (a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0) || byName(a, b);

const COMPARE = {
  priority: (a, b) => rank(a) - rank(b) || byHand(a, b),
  manual: byHand,
  due: (a, b) => (due(a) || '9999').localeCompare(due(b) || '9999') || byHand(a, b),
  name: (a, b) => byName(a, b) || byHand(a, b),
};

export const sortTasks = (tasks, sort) => [...tasks].sort(COMPARE[sort] || COMPARE.priority);

/** [{ key, title, tasks }], empty groups left out. A task is in every group it has a label for. */
export function groupTasks(tasks, group, today = localToday()) {
  let sections;
  if (group === 'priority') {
    sections = ['High', 'Medium', 'Low'].map((title, i) => ({ key: title, title, tasks: tasks.filter(t => rank(t) === i) }));
  } else if (group === 'due') {
    const when = (t) => { const d = due(t); return !d ? 'No date' : d < today ? 'Overdue' : d === today ? 'Today' : 'Later'; };
    sections = ['Overdue', 'Today', 'Later', 'No date'].map(title => ({ key: title, title, tasks: tasks.filter(t => when(t) === title) }));
  } else if (group === 'label') {
    const labels = new Map(tasks.flatMap(t => normaliseLabels(t.labels)).map(l => [l.id, l.name]));
    sections = [...labels].sort((a, b) => a[1].localeCompare(b[1]))
      .map(([id, title]) => ({ key: id, title, tasks: tasks.filter(t => normaliseLabels(t.labels).some(l => l.id === id)) }));
    sections.push({ key: 'none', title: 'No label', tasks: tasks.filter(t => !normaliseLabels(t.labels).length) });
  } else {
    sections = [{ key: 'all', title: null, tasks }];
  }
  return sections.filter(s => s.tasks.length);
}

/** Why tasks cannot be dragged right now, or null when they can. */
export function whyNoDragging({ canWrite, isFiltering, sort, group }) {
  if (!canWrite) return "You can view this list, but not reorder it.";
  const todo = [
    sort !== 'manual' && sort !== 'priority' && 'sort by My order or Priority',
    group !== 'none' && 'set Group to None',
    isFiltering && 'clear the search and filters',
  ].filter(Boolean);
  return todo.length ? `To drag tasks, ${todo.join(' and ')}.` : null;
}

export function loadView(listId) {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY + listId)) || {};
    return {
      sort: has(SORTS, saved.sort) ? saved.sort : DEFAULT.sort,
      group: has(GROUPS, saved.group) ? saved.group : DEFAULT.group,
    };
  } catch {
    return { ...DEFAULT };
  }
}

export function saveView(listId, view) {
  try { localStorage.setItem(KEY + listId, JSON.stringify(view)); } catch { /* storage full or blocked: not worth an error */ }
}

export function clearViews() {
  Object.keys(localStorage).filter(k => k.startsWith(KEY)).forEach(k => localStorage.removeItem(k));
}
