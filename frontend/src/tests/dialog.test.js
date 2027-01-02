// @vitest-environment jsdom
/**
 * lib/dialog.js: the keyboard stays in the top dialog and goes back where it
 * came from. e2e/card-deeplink.mjs checks the same in a real browser.
 */
import React, { useState } from 'react';
import fs from 'fs';
import path from 'path';
import { render, screen, fireEvent } from '@testing-library/react';
import { DialogBox, onBackdrop, useDialog } from '../lib/dialog';

const rects = Element.prototype.getClientRects;
beforeAll(() => { Element.prototype.getClientRects = function () { return this.isConnected ? [{}] : []; }; }); // jsdom has no layout
afterAll(() => { Element.prototype.getClientRects = rects; });

const button = (name) => screen.getByRole('button', { name });
const focused = () => document.activeElement;
const tab = (shiftKey = false) => fireEvent.keyDown(focused(), { key: 'Tab', shiftKey });

function Inner({ onClose }) {
  const dialog = useDialog('Inner');
  return <div data-testid="inner-backdrop" onClick={onBackdrop(onClose)}><div {...dialog}><input aria-label="name" autoFocus /><button onClick={onClose}>close inner</button></div></div>;
}
function Outer({ onClose }) {
  const dialog = useDialog('Outer');
  const [inner, setInner] = useState(false);
  const [loading, setLoading] = useState(true);
  const [, again] = useState(0);
  return <div data-testid="outer-backdrop" onClick={onBackdrop(onClose)}>
    {loading ? <div key="l" {...dialog}><button onClick={() => setLoading(false)}>loaded</button></div>
      : <div key="r" {...dialog}><button onClick={() => setInner(true)}>open inner</button><button disabled>no</button><button onClick={() => again(n => n + 1)}>render</button></div>}
    {inner && <Inner onClose={() => setInner(false)} />}
  </div>;
}
function Page() {
  const [on, setOn] = useState(false);
  return <main id="main" tabIndex={-1}><button onClick={() => setOn(true)}>open</button><button>behind</button>{on && <Outer onClose={() => setOn(false)} />}</main>;
}
const press = (name) => { button(name).focus(); fireEvent.click(button(name)); };

test('the whole way in and out', () => {
  render(<Page />);
  press('open');
  const outer = screen.getByRole('dialog', { name: 'Outer' });
  expect(outer.getAttribute('aria-modal')).toBe('true');
  expect(focused()).toBe(outer);

  press('loaded'); // its button is gone
  expect(focused()).toBe(screen.getByRole('dialog', { name: 'Outer' }));

  button('render').focus();
  tab();
  expect(focused()).toBe(button('open inner'));
  tab(true);
  expect(focused()).toBe(button('render')); // past the disabled one

  press('open inner');
  expect(focused()).toBe(screen.getByLabelText('name')); // autoFocus is left alone
  tab(true);
  expect(focused()).toBe(button('close inner')); // not in the dialog below

  fireEvent.click(screen.getByTestId('inner-backdrop'));
  expect(screen.queryByRole('dialog', { name: 'Inner' })).toBeNull();
  expect(screen.getByRole('dialog', { name: 'Outer' })).toBeTruthy(); // one click, one dialog
  expect(focused()).toBe(button('open inner'));

  button('behind').focus(); // strayed: the next Tab brings it back
  tab();
  expect(focused()).toBe(button('open inner'));

  fireEvent.click(screen.getByTestId('outer-backdrop'));
  expect(focused()).toBe(button('open'));
});

test('opened by nothing, as from a link: closing leads to the main area', () => {
  const { rerender } = render(<main id="main" tabIndex={-1}><DialogBox label="Card"><button>x</button></DialogBox></main>);
  button('x').focus();
  rerender(<main id="main" tabIndex={-1} />);
  expect(focused().id).toBe('main');
});

test("somebody else's dialog on top keeps its own keyboard", () => {
  render(<><DialogBox label="Ours"><button>ours</button></DialogBox><div role="dialog" aria-label="Sign In"><button>theirs</button></div></>);
  button('theirs').focus();
  expect(tab()).toBe(true); // not prevented
  expect(focused()).toBe(button('theirs'));
});

test('every pop-up of the app is one', () => {
  const dir = path.resolve(__dirname, '../components');
  for (const f of fs.readdirSync(dir)) {
    const src = fs.readFileSync(path.join(dir, f), 'utf8');
    const boxes = (src.match(/className="(modal-overlay|board-card-desc-expanded-overlay)"/g) || []).length;
    const dialogs = (src.match(/\{\.\.\.dialog\}|<DialogBox /g) || []).length;
    expect([f, dialogs]).toEqual([f, boxes]);
  }
});
