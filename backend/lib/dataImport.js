/**
 * Import an export file (docs/export-format.md) as new lists the person owns.
 *
 * Rows go in a thousand at a time: one query per row took minutes for a large
 * file, longer than the page waits. The new ids are reserved first, so rows that
 * point at each other can be written without reading anything back.
 */

import crypto from 'crypto';
import { nip19 } from 'nostr-tools';
import { isDoneColumnName } from '../utils.js';
import { cleanLinkUrl, cleanLinkTitle, LINK_TITLE_MAX } from './cardLinks.js';

const BATCH = 1000;

// A small file can still take a lot of memory once it is unpacked: 25 MB of "{}"
// is eight million objects, and every field name that has not been seen before
// costs far more than its text. An export has a few dozen names. Measured on the
// largest files these allow, the server stays inside its 512 MB.
const MAX_ENTRIES = 100_000;
const MAX_VALUES = 1_500_000;
const MAX_FIELD_NAMES = 300;

/**
 * Count what is in the raw text before it is unpacked (express.json's `verify`).
 * Entries are lists, tasks, cards and so on; values are the fields inside them.
 */
export function refuseTooManyEntries(_req, _res, text) {
  const names = new Set();
  let entries = 0, values = 0, start = -1, last = [0, 0];
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (start >= 0) {
      if (c === 0x5c) i++; // a backslash hides the next character
      else if (c === 0x22) {
        last = [start, i];
        start = -1;
      }
    } else if (c === 0x22) start = i + 1;
    else if (c === 0x3a) { // : so the text before it was a field name
      names.add(text.latin1Slice(last[0], Math.min(last[1], last[0] + 100)));
      if (names.size > MAX_FIELD_NAMES) break;
    } else if (c === 0x7b || c === 0x5b) entries++; // { [
    else if (c === 0x2c) values++; // ,
  }
  if (entries > MAX_ENTRIES || values > MAX_VALUES || names.size > MAX_FIELD_NAMES) {
    throw Object.assign(new Error('too many entries'), { type: 'import.too.many' });
  }
}

const importedDate = (v) => (v && !Number.isNaN(Date.parse(v)) ? new Date(v) : null);
const importedPubkey = (v) => (/^[0-9a-f]{64}$/.test(v) ? v : null);
// The columns hold local time without a zone, which is how pg writes a Date.
const stamp = (d) => d && new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 23);

/** Insert rows whose keys are the column names. `columns` is { name: type }. */
async function insertAll(client, table, columns, rows, onConflict = '') {
  const names = Object.keys(columns).join(', ');
  const types = Object.entries(columns).map(([name, type]) => `${name} ${type}`).join(', ');
  let added = 0;
  for (let i = 0; i < rows.length; i += BATCH) {
    const result = await client.query(
      `INSERT INTO ${table} (${names}) SELECT ${names} FROM jsonb_to_recordset($1::jsonb) AS r(${types}) ${onConflict}`,
      [JSON.stringify(rows.slice(i, i + BATCH))],
    );
    added += result.rowCount;
  }
  return added;
}

/** Give each row a new id. Returns the rows and a Map from old id to new id. */
async function withNewIds(client, table, rows) {
  if (!rows.length) return { rows, ids: new Map() };
  const reserved = await client.query(
    `SELECT nextval(pg_get_serial_sequence($1, 'id'))::int AS id FROM generate_series(1, $2)`, [table, rows.length]);
  const ids = new Map();
  const numbered = rows.map(({ old, ...row }, i) => {
    ids.set(old, reserved.rows[i].id);
    return { id: reserved.rows[i].id, ...row };
  });
  return { rows: numbered, ids };
}

/** The same file always gives the same value, whatever its line breaks. */
export const fileHash = (data) => crypto.createHash('sha256').update(JSON.stringify(data)).digest('hex');

/** When this person last imported this file, if any list from it is still there. */
export async function earlierImport(db, userId, hash) {
  const result = await db.query(`
    SELECT i.created_at FROM data_imports i
    WHERE i.user_id = $1 AND i.file_hash = $2
      AND EXISTS (SELECT 1 FROM task_lists l WHERE l.id = ANY(i.list_ids) AND l.user_id = $1 AND l.active = true)
    ORDER BY i.created_at DESC LIMIT 1
  `, [userId, hash]);
  return result.rows[0]?.created_at || null;
}

/** Write the file's contents. Runs inside the caller's transaction. */
export async function importData(client, userId, data, hash) {
  const get = (name) => (Array.isArray(data[name]) ? data[name] : []);
  const now = new Date();

  // A label the person already has is used as it is, colour included.
  const labelRows = new Map();
  for (const l of get('labels')) if (!labelRows.has(l.name)) labelRows.set(l.name, { user_id: userId, name: l.name, color: l.color });
  const labels = await insertAll(client, 'labels', { user_id: 'varchar', name: 'text', color: 'text' },
    [...labelRows.values()], 'ON CONFLICT (user_id, name) DO NOTHING');
  const byName = new Map((await client.query(
    'SELECT id, name FROM labels WHERE user_id = $1 AND name = ANY($2)', [userId, [...labelRows.keys()]])).rows.map(l => [l.name, l.id]));
  const labelIds = new Map(get('labels').map(l => [l.id, byName.get(l.name)]));

  const { rows: [{ max }] } = await client.query(
    'SELECT COALESCE(MAX(sort_order), 0) AS max FROM task_lists WHERE user_id = $1', [userId]);
  const lists = await withNewIds(client, 'task_lists', get('lists').map((l, i) => ({
    old: l.id, name: l.name, description: l.description, icon: l.icon || '📋', color: l.color || '#3b82f6',
    user_id: userId, sort_order: max + i + 1, list_type: l.list_type || 'recurring',
    reset_enabled: l.reset_enabled !== false, reset_time: l.reset_time || null, reset_days: l.reset_days || 'daily',
    custom_reset_days: Array.isArray(l.custom_reset_days) ? l.custom_reset_days : [],
  })));
  await insertAll(client, 'task_lists', {
    id: 'int', name: 'text', description: 'text', icon: 'text', color: 'text', user_id: 'text', sort_order: 'int',
    list_type: 'text', reset_enabled: 'boolean', reset_time: 'time', reset_days: 'text', custom_reset_days: 'text[]',
  }, lists.rows);

  // A board without columns in the file gets the usual three.
  const hasColumns = new Set(get('board_columns').map(c => c.list_id));
  const defaults = get('lists').filter(l => l.list_type === 'board' && !hasColumns.has(l.id))
    .flatMap(l => ['To Do', 'In Progress', 'Done'].map((name, i) => ({ list_id: l.id, name, sort_order: i + 1 })));
  const columnRow = (c) => ({
    old: c.id, list_id: lists.ids.get(c.list_id), name: c.name, color: c.color, sort_order: c.sort_order,
    collapsed: c.collapsed || false, is_done: typeof c.is_done === 'boolean' ? c.is_done : isDoneColumnName(c.name),
  });
  const fromFile = get('board_columns').filter(c => lists.ids.has(c.list_id));
  const columnTypes = { id: 'int', list_id: 'int', name: 'text', color: 'text', sort_order: 'int', collapsed: 'boolean', is_done: 'boolean' };
  await insertAll(client, 'board_columns', columnTypes, (await withNewIds(client, 'board_columns', defaults.map(columnRow))).rows);
  const columns = await withNewIds(client, 'board_columns', fromFile.map(columnRow));
  await insertAll(client, 'board_columns', columnTypes, columns.rows);

  // Two tags with one name on a board become one, with the later colour.
  const tagKey = (t) => JSON.stringify([t.list_id, t.name]);
  const tagRows = new Map();
  for (const t of get('board_tags')) {
    if (lists.ids.has(t.list_id)) tagRows.set(tagKey(t), { old: tagKey(t), list_id: lists.ids.get(t.list_id), name: t.name, color: t.color });
  }
  const tags = await withNewIds(client, 'board_tags', [...tagRows.values()]);
  await insertAll(client, 'board_tags', { id: 'int', list_id: 'int', name: 'text', color: 'text' }, tags.rows);
  const tagIds = new Map(get('board_tags').map(t => [t.id, tags.ids.get(tagKey(t))]));

  const templateTypes = {
    id: 'int', list_id: 'int', name: 'text', description: 'text', time_slot: 'text', estimated_minutes: 'int', sort_order: 'int',
    priority: 'text', due_date: 'date', recurring_deadline: 'text', reminder_offset_minutes: 'int', parent_template_id: 'int',
  };
  const templateRow = (t, parent = null) => ({
    old: t.id, list_id: lists.ids.get(t.list_id), name: t.name, description: t.description, time_slot: t.time_slot,
    estimated_minutes: t.estimated_minutes, sort_order: t.sort_order, priority: t.priority || 'medium', due_date: t.due_date,
    recurring_deadline: t.recurring_deadline, reminder_offset_minutes: t.reminder_offset_minutes, parent_template_id: parent,
  });
  const inList = get('templates').filter(t => lists.ids.has(t.list_id));
  const parents = await withNewIds(client, 'task_templates', inList.filter(t => !t.parent_template_id).map(t => templateRow(t)));
  await insertAll(client, 'task_templates', templateTypes, parents.rows);
  const children = await withNewIds(client, 'task_templates', inList.filter(t => parents.ids.has(t.parent_template_id))
    .map(t => templateRow(t, parents.ids.get(t.parent_template_id))));
  await insertAll(client, 'task_templates', templateTypes, children.rows);
  const templateId = (old) => parents.ids.get(old) || children.ids.get(old);

  await insertAll(client, 'task_template_labels', { template_id: 'int', label_id: 'int' },
    get('template_labels').map(tl => ({ template_id: templateId(tl.template_id), label_id: labelIds.get(tl.label_id) }))
      .filter(tl => tl.template_id && tl.label_id), 'ON CONFLICT DO NOTHING');

  // Task history. Without it, finished tasks in a completion list come back.
  // Dates after today are skipped: they would hold the list on a future day.
  const today = now.toISOString().slice(0, 10);
  const listOf = new Map([...parents.rows, ...children.rows].map(t => [t.id, t.list_id]));
  const day = (h) => String(h.reset_date).slice(0, 10);
  await insertAll(client, 'tasks', { template_id: 'int', list_id: 'int', reset_date: 'date', completed_at: 'timestamp' },
    get('task_history').filter(h => templateId(h.template_id) && importedDate(h.reset_date) && day(h) <= today)
      .map(h => ({
        template_id: templateId(h.template_id), list_id: listOf.get(templateId(h.template_id)),
        reset_date: day(h), completed_at: stamp(importedDate(h.completed_at)),
      })), 'ON CONFLICT (template_id, reset_date) DO NOTHING');

  const cards = await withNewIds(client, 'board_cards',
    get('board_cards').filter(c => lists.ids.has(c.list_id) && columns.ids.has(c.column_id)).map(c => ({
      old: c.id, column_id: columns.ids.get(c.column_id), list_id: lists.ids.get(c.list_id), title: c.title,
      description: c.description, priority: c.priority || 3, due_date: c.due_date, author_pubkey: userId,
      assignee_pubkey: c.assignee_pubkey, sort_order: c.sort_order,
      // Set on every imported card, so each one can be marked as imported.
      imported_author_pubkey: importedPubkey(c.author_pubkey) || userId,
      created_at: stamp(importedDate(c.created_at) || now),
    })));
  await insertAll(client, 'board_cards', {
    id: 'int', column_id: 'int', list_id: 'int', title: 'text', description: 'text', priority: 'int', due_date: 'date',
    author_pubkey: 'text', assignee_pubkey: 'text', sort_order: 'int', imported_author_pubkey: 'text', created_at: 'timestamp',
  }, cards.rows);

  // Links, checked as if typed in: a file must not smuggle in an unsafe one.
  await insertAll(client, 'card_links', { card_id: 'int', url: 'text', title: 'text', added_by: 'text' },
    get('board_card_links').map(l => ({
      card_id: cards.ids.get(l.card_id), url: cleanLinkUrl(l.url),
      title: cleanLinkTitle(l.title)?.slice(0, LINK_TITLE_MAX) ?? null, added_by: userId,
    })).filter(l => l.card_id && l.url), 'ON CONFLICT (card_id, url) DO NOTHING');

  await insertAll(client, 'board_card_tags', { card_id: 'int', tag_id: 'int' },
    get('board_card_tags').map(ct => ({ card_id: cards.ids.get(ct.card_id), tag_id: tagIds.get(ct.tag_id) }))
      .filter(ct => ct.card_id && ct.tag_id), 'ON CONFLICT DO NOTHING');

  await insertAll(client, 'card_checklist_items', { card_id: 'int', text: 'text', done: 'boolean', sort_order: 'int' },
    get('board_checklists').filter(i => cards.ids.has(i.card_id))
      .map(i => ({ card_id: cards.ids.get(i.card_id), text: i.text, done: i.done || false, sort_order: i.sort_order })));

  // Comments, oldest first so a reply finds its parent. A file can claim
  // anything, so the importer is the author and the original writer is kept as
  // the unverified label shown beside it. Every comment is marked, above all
  // those the file gives to the importer: whoever made the file may have put
  // words in their mouth.
  const comments = await withNewIds(client, 'card_comments',
    get('board_comments').filter(c => lists.ids.has(c.list_id) && (c.card_id == null || cards.ids.has(c.card_id)) && c.body).map(c => {
      const writer = importedPubkey(c.author_pubkey);
      const label = `imported${writer ? `, by ${nip19.npubEncode(writer)}` : ''}${c.author_label ? ` (${c.author_label})` : ''}`;
      return {
        old: c.id, parent: c.parent_comment_id, list_id: lists.ids.get(c.list_id),
        card_id: c.card_id == null ? null : cards.ids.get(c.card_id), author_pubkey: userId,
        author_label: label.slice(0, 100), body: c.body, created_at: stamp(importedDate(c.created_at) || now),
      };
    }));
  await insertAll(client, 'card_comments', {
    id: 'int', list_id: 'int', card_id: 'int', parent_comment_id: 'int', author_pubkey: 'text',
    author_label: 'text', body: 'text', created_at: 'timestamp',
  }, comments.rows.map(({ parent, ...c }) => {
    // Only a comment that came earlier can be replied to.
    const id = comments.ids.get(parent);
    return { ...c, parent_comment_id: id < c.id ? id : null };
  }));

  await client.query('INSERT INTO data_imports (user_id, file_hash, list_ids) VALUES ($1, $2, $3)',
    [userId, hash, [...lists.ids.values()]]);

  return {
    lists: lists.rows.length, templates: parents.rows.length + children.rows.length,
    labels, labels_skipped: get('labels').length - labels,
    board_columns: columns.rows.length, board_cards: cards.rows.length, comments: comments.rows.length,
    // Importing never invites anyone: the person shares again if they want to.
    shares_not_restored: get('shares').length,
  };
}
