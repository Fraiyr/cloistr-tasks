import React, { useState, useRef, useCallback, useEffect } from 'react';

// DragDropList – reorderable list that works on both mouse and touch.
//
// Uses the Pointer Events API so mouse, touch, and stylus all work.
//
// IMPORTANT: setPointerCapture is deferred until the pointer has moved
// beyond DRAG_THRESHOLD_PX.  Capturing the pointer on pointerdown
// redirects the browser's click target to the capturing element, which
// swallows onClick handlers on child elements (the list cards' onClick
// never fires).  Deferring capture lets simple clicks propagate
// normally while still capturing once a real drag begins.

//
// Touch is different: a finger that moves is scrolling. A touch drag starts
// only after the finger has rested on an item for TOUCH_HOLD_MS. Without that,
// a swipe on a phone reordered the list and the page could not be scrolled.

const DRAG_THRESHOLD_PX = 5;
const TOUCH_HOLD_MS = 400;

// Controls inside an item handle their own events. A card that can itself be
// dragged (draggable="true") keeps its own long press.
const OWN_EVENTS = 'input, textarea, select, button:not(.task-name-button)';
const OWN_TOUCH = OWN_EVENTS + ', [draggable="true"]';

function DragDropList({ items, onReorder, renderItem, itemKey = 'id', className = '', isGrid = false, disabled = false }) {
  const [draggedIndex, setDraggedIndex] = useState(null);
  const [dragOverIndex, setDragOverIndex] = useState(null);

  // Map from item key → DOM element so we can do hit-testing in pointermove.
  const itemRefs = useRef({});
  // The item container element.
  const containerRef = useRef(null);
  // Pending drag: recorded on pointerdown, promoted to a real drag once
  // the pointer moves beyond the threshold.
  const pendingDrag = useRef(null);
  const holdTimer = useRef(null);
  // True while a touch drag is under way; read by the native listeners below.
  const touchDragging = useRef(false);

  const endTouch = useCallback(() => {
    clearTimeout(holdTimer.current);
    touchDragging.current = false;
  }, []);

  const startTouchDrag = useCallback((index) => {
    if (!pendingDrag.current) return;
    touchDragging.current = true;
    setDraggedIndex(index);
    setDragOverIndex(index);
  }, []);

  // During a touch drag the page must not scroll, the long press must not open
  // a menu, and lifting the finger must not count as a tap. React attaches
  // touchmove passively, where preventDefault does nothing, so these are native.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return undefined;
    const hold = (e) => { if (touchDragging.current && e.cancelable) e.preventDefault(); };
    const events = ['touchmove', 'touchend', 'contextmenu'];
    events.forEach(name => el.addEventListener(name, hold, { passive: false }));
    return () => {
      clearTimeout(holdTimer.current);
      events.forEach(name => el.removeEventListener(name, hold));
    };
  }, []);

  // Find which list slot the pointer is over by checking bounding boxes.
  // In grid mode, score on 2D Euclidean distance so items sharing a row
  // are distinguished by horizontal position.  In list mode, vertical
  // distance alone is correct and avoids horizontal jitter.
  const indexFromPoint = useCallback((clientX, clientY) => {
    let best = null;
    let bestDist = Infinity;
    items.forEach((item, idx) => {
      const el = itemRefs.current[item[itemKey]];
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const cx = (rect.left + rect.right) / 2;
      const cy = (rect.top + rect.bottom) / 2;
      const dist = isGrid
        ? Math.hypot(clientX - cx, clientY - cy)
        : Math.abs(clientY - cy);
      if (dist < bestDist) { bestDist = dist; best = idx; }
    });
    return best;
  }, [items, itemKey, isGrid]);

  const handlePointerDown = useCallback((e, index) => {
    // Only respond to the primary pointer (left mouse button or first touch).
    if (!e.isPrimary || disabled) return;
    const isTouch = e.pointerType === 'touch';
    if (e.target.closest(isTouch ? OWN_TOUCH : OWN_EVENTS)) return;

    // Record the intent but do NOT capture yet.  Capturing on pointerdown
    // eats the click event that child onClick handlers depend on.
    pendingDrag.current = {
      index,
      startX: e.clientX,
      startY: e.clientY,
      pointerId: e.pointerId,
      target: e.currentTarget,
      isTouch,
    };
    if (isTouch) {
      clearTimeout(holdTimer.current);
      holdTimer.current = setTimeout(() => startTouchDrag(index), TOUCH_HOLD_MS);
    }
  }, [disabled, startTouchDrag]);

  const handlePointerMove = useCallback((e, _index) => {
    if (!e.isPrimary) return;

    // If we have a pending (not yet started) drag, check the threshold.
    if (pendingDrag.current && draggedIndex === null) {
      const dx = e.clientX - pendingDrag.current.startX;
      const dy = e.clientY - pendingDrag.current.startY;
      if (Math.abs(dx) + Math.abs(dy) >= DRAG_THRESHOLD_PX) {
        if (pendingDrag.current.isTouch) {
          // Moved before the hold was up: this is a scroll, not a drag.
          clearTimeout(holdTimer.current);
          pendingDrag.current = null;
          return;
        }
        // Promote to a real drag: capture the pointer now.
        pendingDrag.current.target.setPointerCapture(pendingDrag.current.pointerId);
        setDraggedIndex(pendingDrag.current.index);
        setDragOverIndex(pendingDrag.current.index);
      }
      return;
    }

    if (draggedIndex === null) return;
    const over = indexFromPoint(e.clientX, e.clientY);
    if (over !== null) setDragOverIndex(over);
  }, [draggedIndex, indexFromPoint]);

  const handlePointerUp = useCallback((e, _index) => {
    if (!e.isPrimary) return;

    // Clear the pending drag regardless.
    pendingDrag.current = null;
    clearTimeout(holdTimer.current);
    // The touchend that follows still has to see that this was a drag.
    setTimeout(endTouch, 0);

    if (draggedIndex !== null && dragOverIndex !== null && draggedIndex !== dragOverIndex) {
      const newItems = [...items];
      const [removed] = newItems.splice(draggedIndex, 1);
      newItems.splice(dragOverIndex, 0, removed);
      onReorder(newItems);
    }
    setDraggedIndex(null);
    setDragOverIndex(null);
  }, [draggedIndex, dragOverIndex, items, onReorder, endTouch]);

  const handlePointerCancel = useCallback(() => {
    pendingDrag.current = null;
    endTouch();
    setDraggedIndex(null);
    setDragOverIndex(null);
  }, [endTouch]);

  const listClassName = isGrid ? 'drag-drop-grid' : 'drag-drop-list';

  return (
    <div ref={containerRef} className={listClassName + ' ' + className}>
      {items.map((item, index) => (
        <div
          key={item[itemKey]}
          ref={(el) => { itemRefs.current[item[itemKey]] = el; }}
          onPointerDown={(e) => handlePointerDown(e, index)}
          onPointerMove={(e) => handlePointerMove(e, index)}
          onPointerUp={(e) => handlePointerUp(e, index)}
          onPointerCancel={handlePointerCancel}
          className={[
            'drag-drop-item',
            draggedIndex === index ? 'dragging' : '',
            dragOverIndex === index && draggedIndex !== index ? 'drag-over' : '',
          ].filter(Boolean).join(' ')}
          style={{
            opacity: draggedIndex === index ? 0.5 : 1,
            // Long-pressing text would otherwise select it instead of dragging.
            WebkitTouchCallout: disabled ? undefined : 'none',
            userSelect: disabled ? undefined : 'none',
            cursor: disabled ? undefined : (draggedIndex !== null ? 'grabbing' : 'grab'),
          }}
        >
          <div className="drag-content">
            {renderItem(item, index)}
          </div>
        </div>
      ))}
    </div>
  );
}

export default DragDropList;
