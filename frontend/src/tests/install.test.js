// @vitest-environment jsdom
/** Installing Tasks on a phone or computer (R59). */
import fs from 'fs';
import path from 'path';
import React from 'react';
import { render, screen, fireEvent, act, cleanup } from '@testing-library/react';
import { vi } from 'vitest';
import InstallSection from '../components/InstallSection';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)';
let standalone;
const device = (ua, touch = 0) => {
  Object.defineProperty(navigator, 'userAgent', { value: ua, configurable: true });
  Object.defineProperty(navigator, 'maxTouchPoints', { value: touch, configurable: true });
};
const offer = () => {
  const e = new Event('beforeinstallprompt', { cancelable: true });
  e.prompt = vi.fn(async () => {});
  act(() => { window.dispatchEvent(e); });
  return e;
};
const text = () => document.body.textContent;

beforeEach(() => { standalone = false; device('Mozilla/5.0 (X11; Linux x86_64)'); window.matchMedia = () => ({ matches: standalone }); });
afterEach(() => { cleanup(); act(() => { window.dispatchEvent(new Event('appinstalled')); }); });

test('nothing is shown where the browser does not offer it', () => {
  render(<InstallSection />);
  expect(text()).toBe('');
});

test('the button opens the browser prompt, and goes once used', async () => {
  render(<InstallSection />);
  const e = offer();
  expect(e.defaultPrevented).toBe(true);
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Install' })); });
  expect(e.prompt).toHaveBeenCalledTimes(1);
  expect(text()).toBe('');
});

test.each([['iPhone', IPHONE, 5, true], ['iPad', MAC, 5, true], ['Mac', MAC, 0, false]])('Add to Home Screen steps: %s', (_n, ua, touch, shown) => {
  device(ua, touch);
  render(<InstallSection />);
  expect(/Add to Home Screen/.test(text())).toBe(shown);
});

test('not shown inside the installed app', () => {
  standalone = true;
  device(IPHONE, 5);
  render(<InstallSection />);
  expect(text()).toBe('');
});

test('every icon exists at its stated size, and one is made for Android masks', () => {
  const dir = path.resolve(__dirname, '../../public');
  const { icons } = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
  for (const icon of icons) {
    const png = fs.readFileSync(path.join(dir, icon.src));
    expect(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`).toBe(icon.sizes);
    if (icon.purpose === 'maskable') expect(png[25] & 4).toBe(0); // no transparency
  }
  expect(icons.some(i => i.purpose === 'maskable')).toBe(true);
});
