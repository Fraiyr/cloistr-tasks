// @vitest-environment jsdom
/**
 * On a phone, swiping over a list scrolled nothing and reordered it instead
 * (found 2026-12-29). A finger has to rest on an item before it can drag it.
 */
import React from 'react';
import { render, fireEvent, act, screen, cleanup } from '@testing-library/react';
import { vi } from 'vitest';
import DragDropList from '../components/DragDropList';

const items = [{ id: 1 }, { id: 2 }, { id: 3 }];

function pointer(el, type, y, pointerType) {
  const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: 10, clientY: y });
  Object.defineProperties(e, { isPrimary: { value: true }, pointerType: { value: pointerType }, pointerId: { value: 1 } });
  fireEvent(el, e);
}

function setup(props = {}, renderItem = item => <span>Item {item.id}</span>) {
  const onReorder = vi.fn();
  render(<DragDropList items={items} onReorder={onReorder} renderItem={renderItem} {...props} />);
  const rows = [...document.querySelectorAll('.drag-drop-item')];
  rows.forEach((row, i) => {
    row.setPointerCapture = () => {};
    row.getBoundingClientRect = () => ({ left: 0, right: 100, top: i * 50, bottom: i * 50 + 50 });
  });
  return { onReorder, rows };
}

function drag(el, pointerType, holdMs) {
  pointer(el, 'pointerdown', 25, pointerType);
  act(() => { vi.advanceTimersByTime(holdMs); });
  pointer(el, 'pointermove', 60, pointerType);
  pointer(el, 'pointermove', 125, pointerType);
  pointer(el, 'pointerup', 125, pointerType);
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => { cleanup(); vi.useRealTimers(); });

test('a swipe does not reorder', () => {
  const { onReorder, rows } = setup();
  drag(rows[0], 'touch', 50);
  expect(onReorder).not.toHaveBeenCalled();
});

test('the browser is left free to scroll', () => {
  const { rows } = setup();
  expect(rows[0].style.touchAction).not.toBe('none');
});

test('press and hold, then drag, reorders', () => {
  const { onReorder, rows } = setup();
  drag(rows[0], 'touch', 500);
  expect(onReorder.mock.calls[0][0].map(i => i.id)).toEqual([2, 3, 1]);
});

test('the page is held still only while dragging', () => {
  const { rows } = setup();
  const move = () => { const e = new Event('touchmove', { bubbles: true, cancelable: true }); rows[0].dispatchEvent(e); return e.defaultPrevented; };
  pointer(rows[0], 'pointerdown', 25, 'touch');
  expect(move()).toBe(false);
  act(() => { vi.advanceTimersByTime(500); });
  expect(move()).toBe(true);
  pointer(rows[0], 'pointercancel', 25, 'touch');
  expect(move()).toBe(false);
});

test('a mouse still drags at once', () => {
  const { onReorder, rows } = setup();
  drag(rows[0], 'mouse', 0);
  expect(onReorder).toHaveBeenCalledTimes(1);
});

test('holding a card that drags by itself does not move its column', () => {
  const { onReorder } = setup({}, item => <div draggable="true">Card {item.id}</div>);
  drag(screen.getByText('Card 1'), 'touch', 500);
  expect(onReorder).not.toHaveBeenCalled();
});

test('a filtered or read-only list cannot be dragged', () => {
  const { onReorder, rows } = setup({ disabled: true });
  drag(rows[0], 'touch', 500);
  drag(rows[0], 'mouse', 0);
  expect(onReorder).not.toHaveBeenCalled();
});
