/**
 * Everything a person can see in Tasks, as one JSON object. Format:
 * docs/export-format.md.
 *
 * Lists and boards shared with the person are included with what they can
 * already see. Who a list is shared with is only visible to its owner and
 * admins, so `shares` is limited to those lists.
 */
export async function buildExport(pool, userId) {
  const lists = (await pool.query(`
    SELECT tl.id, tl.name, tl.description, tl.icon, tl.color, tl.sort_order, tl.list_type,
           tl.reset_enabled, tl.reset_time, tl.reset_days, tl.custom_reset_days, tl.visibility,
           tl.created_at, tl.user_id AS owner_pubkey,
           CASE WHEN tl.user_id = $1 THEN 'owner' ELSE s.permission END AS access
    FROM task_lists tl
    LEFT JOIN task_list_shares s ON s.list_id = tl.id AND s.pubkey = $1
    WHERE tl.active = true AND (tl.user_id = $1 OR s.pubkey IS NOT NULL)
    ORDER BY tl.user_id <> $1, tl.sort_order, tl.id
  `, [userId])).rows;

  const visible = lists.map(l => l.id);
  const managed = lists.filter(l => l.access === 'owner' || l.access === 'admin').map(l => l.id);
  const rows = async (sql, ids = visible, ...more) => (await pool.query(sql, [ids, ...more])).rows;

  return {
    version: 1,
    exported_at: new Date().toISOString(),
    lists,
    shares: await rows(`
      SELECT list_id, pubkey, permission, created_at FROM task_list_shares
      WHERE list_id = ANY($1) ORDER BY list_id, created_at`, managed),
    templates: await rows(`
      SELECT id, list_id, name, description, time_slot, estimated_minutes, sort_order,
             priority, due_date::text, recurring_deadline, parent_template_id,
             reminder_offset_minutes, created_at
      FROM task_templates WHERE list_id = ANY($1) AND active = true
      ORDER BY list_id, sort_order`),
    // The person's own labels, plus any that show on tasks in lists shared with them.
    labels: await rows(`
      SELECT id, name, color FROM labels
      WHERE user_id = $2 OR id IN (
        SELECT ttl.label_id FROM task_template_labels ttl
        JOIN task_templates tt ON tt.id = ttl.template_id
        WHERE tt.list_id = ANY($1) AND tt.active = true)
      ORDER BY name`, visible, userId),
    template_labels: await rows(`
      SELECT ttl.template_id, ttl.label_id FROM task_template_labels ttl
      JOIN task_templates tt ON tt.id = ttl.template_id
      WHERE tt.list_id = ANY($1) AND tt.active = true`),
    task_history: await rows(`
      SELECT t.template_id, t.reset_date::text, t.completed_at FROM tasks t
      JOIN task_templates tt ON tt.id = t.template_id
      WHERE tt.list_id = ANY($1) AND tt.active = true
      ORDER BY t.reset_date DESC, t.template_id`),
    board_columns: await rows(`
      SELECT id, list_id, name, color, sort_order, collapsed, is_done
      FROM board_columns WHERE list_id = ANY($1) ORDER BY list_id, sort_order`),
    board_cards: await rows(`
      SELECT id, column_id, list_id, title, description, priority, due_date::text,
             COALESCE(imported_author_pubkey, author_pubkey) AS author_pubkey,
             imported_author_pubkey IS NOT NULL AS author_unverified,
             assignee_pubkey, sort_order, created_at
      FROM board_cards WHERE list_id = ANY($1) ORDER BY list_id, sort_order`),
    board_card_links: await rows(`
      SELECT cl.card_id, cl.url, cl.title, cl.added_by, cl.created_at FROM card_links cl
      JOIN board_cards bc ON bc.id = cl.card_id
      WHERE bc.list_id = ANY($1) ORDER BY cl.id`),
    board_comments: await rows(`
      SELECT id, list_id, card_id, parent_comment_id, author_pubkey, author_label, body,
             created_at, updated_at
      FROM card_comments WHERE list_id = ANY($1) AND deleted_at IS NULL
      ORDER BY created_at, id`),
    board_tags: await rows(`
      SELECT id, list_id, name, color FROM board_tags WHERE list_id = ANY($1)`),
    board_card_tags: await rows(`
      SELECT bct.card_id, bct.tag_id FROM board_card_tags bct
      JOIN board_cards bc ON bc.id = bct.card_id WHERE bc.list_id = ANY($1)`),
    board_checklists: await rows(`
      SELECT ci.card_id, ci.text, ci.done, ci.sort_order FROM card_checklist_items ci
      JOIN board_cards bc ON bc.id = ci.card_id
      WHERE bc.list_id = ANY($1) ORDER BY ci.card_id, ci.sort_order`),
  };
}
