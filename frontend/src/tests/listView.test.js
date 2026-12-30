// @vitest-environment jsdom
/** Sorting and grouping an open list (R60), and the date they depend on. */
import React from 'react';
import { render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react';
import { vi } from 'vitest';
import TaskListModal from '../components/TaskListModal';
import { sortTasks, groupTasks, loadView, saveView, clearViews } from '../lib/listView';
import { localToday, formatDueDate } from '../lib/taskHelpers';

const home = { id: 1, name: 'Home', color: '#16a34a' }, work = { id: 2, name: 'Work', color: '#2563eb' };
const T = (id, template_name, priority, sort_order, due_date = null, labels = []) => ({ id, template_id: id + 100, template_name, priority, sort_order, due_date, labels });
const tasks = [
  T(1, 'banana', 'low', 1, '2026-06-10T00:00:00.000Z', [work, home]),
  T(2, 'Apple', 'medium', 2),
  T(3, 'cherry', 'high', 3, '2026-06-01T00:00:00.000Z', [work]),
  T(4, 'date', 'medium', 4, '2026-06-05T00:00:00.000Z'),
];
const names = (list) => list.map(t => t.template_name);
const shape = (group) => groupTasks(tasks, group, '2026-06-05').map(g => [g.title, names(g.tasks)]);

test.each([
  ['priority', ['cherry', 'Apple', 'date', 'banana']],
  ['manual', ['banana', 'Apple', 'cherry', 'date']],
  ['due', ['cherry', 'date', 'banana', 'Apple']],
  ['name', ['Apple', 'banana', 'cherry', 'date']],
])('sort by %s', (sort, order) => expect(names(sortTasks(tasks, sort))).toEqual(order));

test('group by due date, priority and label', () => {
  expect(shape('due')).toEqual([['Overdue', ['cherry']], ['Today', ['date']], ['Later', ['banana']], ['No date', ['Apple']]]);
  expect(shape('priority')).toEqual([['High', ['cherry']], ['Medium', ['Apple', 'date']], ['Low', ['banana']]]);
  expect(shape('label')).toEqual([['Home', ['banana']], ['Work', ['banana', 'cherry']], ['No label', ['Apple', 'date']]]);
});

test('empty groups are left out', () => {
  expect(groupTasks([tasks[2]], 'due', '2026-06-05').map(g => g.title)).toEqual(['Overdue']);
});

test('the choice is per list, survives a reload, ignores junk and goes at sign-out', () => {
  saveView(1, { sort: 'name', group: 'label' });
  expect(loadView(1)).toEqual({ sort: 'name', group: 'label' });
  expect(loadView(2)).toEqual({ sort: 'priority', group: 'none' });
  localStorage.setItem('list-view:3', '{"sort":"nope","group":7}');
  localStorage.setItem('list-view:4', 'not json');
  expect(loadView(3)).toEqual({ sort: 'priority', group: 'none' });
  expect(loadView(4)).toEqual({ sort: 'priority', group: 'none' });
  localStorage.setItem('other', 'kept');
  clearViews();
  expect(Object.keys(localStorage)).toEqual(['other']);
});

test('a task due today is not overdue on a US evening', () => {
  const zone = process.env.TZ;
  process.env.TZ = 'America/New_York';
  vi.useFakeTimers({ now: new Date('2026-06-06T01:00:00Z') });
  try {
    expect(localToday()).toBe('2026-06-05');
    expect(formatDueDate('2026-06-05').label).toBe('Due today');
  } finally {
    vi.useRealTimers();
    if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone;
  }
});

describe('in an open list', () => {
  const reply = (body) => ({ ok: true, status: 200, json: async () => body });
  let calls;
  const open = async (access = 'owner') => {
    calls = [];
    const apiCall = async (url, o = {}) => {
      calls.push([o.method || 'GET', url]);
      if (url.endsWith('/toggle')) return reply({ completed_at: '2026-06-05T10:00:00Z' });
      return reply(url === '/labels' ? [] : tasks);
    };
    render(<TaskListModal list={{ id: 1, name: 'L', access }} onClose={() => {}} apiCall={apiCall} />);
    await screen.findByLabelText('Sort');
  };
  const shown = () => [...document.querySelectorAll('.task-item h4')].map(e => e.textContent);
  const hint = () => screen.queryByRole('status')?.textContent || '';
  const pick = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
  beforeEach(() => localStorage.clear());
  afterEach(cleanup);

  test('starts as it always was, and remembers a change', async () => {
    await open();
    expect(shown()).toEqual(['cherry', 'Apple', 'date', 'banana']);
    expect(hint()).toBe('');
    expect(document.querySelector('.tasks-container').textContent).not.toMatch(/[{}<>]/);
    pick('Sort', 'name');
    expect(shown()).toEqual(['Apple', 'banana', 'cherry', 'date']);
    cleanup();
    await open();
    expect(shown()).toEqual(['Apple', 'banana', 'cherry', 'date']);
  });

  test('a task under two labels is ticked in both and counted once', async () => {
    await open();
    pick('Group', 'label');
    expect(shown().filter(n => n === 'banana')).toHaveLength(2);
    fireEvent.click(within(screen.getAllByText('banana')[0].closest('.task-item')).getByRole('checkbox'));
    await waitFor(() => expect(document.querySelectorAll('.task-item input:checked')).toHaveLength(2));
    expect(screen.getByText(/1\/4 completed/)).toBeTruthy();
    expect(calls.filter(([m]) => m === 'POST')).toHaveLength(1);
  });

  test('says why dragging is off, and only then', async () => {
    await open();
    pick('Sort', 'manual');
    expect(hint()).toBe('');
    pick('Sort', 'due');
    expect(hint()).toMatch(/sort by My order or Priority/);
    pick('Group', 'due');
    expect(hint()).toBe('To drag tasks, sort by My order or Priority and set Group to None.');
    pick('Sort', 'manual');
    expect(hint()).toMatch(/Group to None/);
    pick('Group', 'none');
    fireEvent.change(screen.getByLabelText('Search tasks'), { target: { value: 'a' } });
    expect(hint()).toMatch(/clear the search/);
    cleanup();
    await open('read');
    expect(hint()).toMatch(/not reorder/);
  });
});
