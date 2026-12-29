/**
 * ContributorsPanel sits inside EditListModal's form, so it must not contain a
 * form of its own: a browser submits the nested one natively and reloads the
 * page (found live, 2026-12-29: sharing a board did nothing). Behaviour is
 * covered in sharingAndTags.test.js; jsdom does not reproduce the reload.
 */

import fs from 'fs';
import path from 'path';

const read = (name) => fs.readFileSync(path.resolve(__dirname, '../components', name), 'utf8');

test('the panel inside the Edit List form has no form and no submit button', () => {
  const editList = read('EditListModal.js');
  const start = editList.indexOf('<form onSubmit={handleSubmit}>');
  const panelAt = editList.indexOf('<ContributorsPanel');
  expect(panelAt).toBeGreaterThan(start);
  expect(panelAt).toBeLessThan(editList.indexOf('</form>', start));

  const panel = read('ContributorsPanel.js');
  expect(panel).not.toMatch(/<form[\s>]\s*(className|onSubmit)/);
  for (const button of panel.split('<button').slice(1)) expect(button).toMatch(/^\s*type="button"/);
});
