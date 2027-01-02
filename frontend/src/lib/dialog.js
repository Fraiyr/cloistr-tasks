import React, { useEffect, useRef } from 'react';

/**
 * What makes a box on top of the page a dialog: it is announced as one, the
 * keyboard stays in the top one, and when it closes the focus goes back to
 * where it came from. Escape is lib/escapeKey.js.
 *
 * Not @cloistr/ui's Modal (0.60): one Escape closes every open one, and a new
 * onClose, so any re-render here, takes the cursor out of the field.
 */

const open = []; // refs to the boxes, the top one last
const STOPS = 'a[href], button, input, select, textarea, summary, [contenteditable="true"], [tabindex]';
const shown = (el) => !!el?.isConnected && el.getClientRects().length > 0;
const top = () => open[open.length - 1]?.current;
// #main takes the focus from a click on the backdrop, which lies in it.
const nowhere = () => [null, document.body, document.getElementById('main')].includes(document.activeElement);

function onTab(e) {
  const box = top();
  if (e.key !== 'Tab' || e.defaultPrevented || !box) return;
  const at = document.activeElement;
  const inside = box.contains(at);
  // Somebody else's dialog on top of ours (the shared Sign In), or a menu.
  const other = !inside && at?.closest('[role="dialog"], [role="menu"]');
  if (other && !open.some((ref) => ref.current === other)) return;

  const stops = [...box.querySelectorAll(STOPS)].filter((el) => el.tabIndex >= 0 && !el.disabled && shown(el));
  const ahead = e.shiftKey ? Node.DOCUMENT_POSITION_PRECEDING : Node.DOCUMENT_POSITION_FOLLOWING;
  if (inside && stops.some((el) => el !== at && at.compareDocumentPosition(el) & ahead)) return;
  e.preventDefault();
  (stops[e.shiftKey ? stops.length - 1 : 0] || box).focus();
}

/** Props for the box. Call it where the box opens, and with false while it is closed. */
export function useDialog(label, isOpen = true) {
  const box = useRef(null);
  const from = useRef(null);
  const wasOpen = useRef(false);
  // While rendering, since autoFocus moves the focus before any effect runs.
  if (isOpen && !wasOpen.current) from.current = document.activeElement;
  wasOpen.current = isOpen;

  useEffect(() => {
    if (!isOpen) return undefined;
    if (open.length === 0) document.addEventListener('keydown', onTab);
    open.push(box);
    if (!box.current?.contains(document.activeElement)) box.current?.focus();
    return () => {
      open.splice(open.lastIndexOf(box), 1);
      if (open.length === 0) document.removeEventListener('keydown', onTab);
      if (!nowhere()) return; // already somewhere else, such as in the next dialog
      const back = from.current !== document.body && shown(from.current) ? from.current : top() || document.getElementById('main');
      back?.focus({ preventScroll: true });
    };
  }, [isOpen]);

  // What had the focus went away ("Loading...", a deleted row): stay in the box.
  useEffect(() => {
    if (isOpen && box.current && top() === box.current && nowhere()) box.current.focus({ preventScroll: true });
  });

  return { ref: box, role: 'dialog', 'aria-modal': true, 'aria-label': label, tabIndex: -1 };
}

/** The same as a component, for a box inside another component's markup. */
export function DialogBox({ label, children, ...props }) {
  return React.createElement('div', { ...props, ...useDialog(label) }, children);
}

/** Close on a click beside the box, not on one in a dialog opened from it. */
export const onBackdrop = (close) => (e) => { if (e.target === e.currentTarget) close(); };
