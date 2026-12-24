// حالة كل سحب محفوظة. لا نعتمد على مؤقّت يفقد المشاركين عند إعادة التشغيل.
function setupGiveaways(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS giveaways (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT NOT NULL,
      channel_id TEXT NOT NULL,
      message_id TEXT NOT NULL UNIQUE,
      prize TEXT NOT NULL,
      slots INTEGER NOT NULL CHECK(slots BETWEEN 1 AND 10),
      ends_at INTEGER NOT NULL,
      state TEXT NOT NULL DEFAULT 'open' CHECK(state IN ('open','closed','cancelled','missing')),
      winners TEXT NOT NULL DEFAULT '[]',
      entry_count INTEGER NOT NULL DEFAULT 0,
      settled_at INTEGER,
      revision INTEGER NOT NULL DEFAULT 0,
      shown INTEGER NOT NULL DEFAULT 0,
      retry_at INTEGER NOT NULL DEFAULT 0,
      UNIQUE (guild_id, id)
    );
    CREATE TABLE IF NOT EXISTS giveaway_entries (
      guild_id TEXT NOT NULL,
      draw_id INTEGER NOT NULL,
      user_id TEXT NOT NULL,
      PRIMARY KEY(guild_id, draw_id, user_id),
      FOREIGN KEY(guild_id, draw_id) REFERENCES giveaways(guild_id, id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS giveaway_due ON giveaways(guild_id, state, ends_at);
  `);
}

function saveDraw(db, draw) {
  const { lastInsertRowid } = db.prepare(`INSERT INTO giveaways
    (guild_id, channel_id, message_id, prize, slots, ends_at) VALUES (?, ?, ?, ?, ?, ?)`)
    .run(draw.guild_id, draw.channel_id, draw.message_id, draw.prize, draw.slots, draw.ends_at);
  return lastInsertRowid;
}

function enterOrLeave(db, guildId, channelId, messageId, userId, join, now = Date.now()) {
  return db.transaction(() => {
    const row = db.prepare(`SELECT id, entry_count FROM giveaways WHERE guild_id = ? AND channel_id = ?
      AND message_id = ? AND state = 'open' AND ends_at > ?`).get(guildId, channelId, messageId, now);
    if (!row) return null;
    const action = join
      ? 'INSERT OR IGNORE INTO giveaway_entries (guild_id, draw_id, user_id) VALUES (?, ?, ?)'
      : 'DELETE FROM giveaway_entries WHERE guild_id = ? AND draw_id = ? AND user_id = ?';
    const changed = db.prepare(action).run(guildId, row.id, userId).changes;
    if (!changed) return { changed: false, count: row.entry_count };
    const count = row.entry_count + (join ? 1 : -1);
    db.prepare('UPDATE giveaways SET entry_count = ?, revision = revision + 1 WHERE id = ?').run(count, row.id);
    return { changed: true, count };
  })();
}

// تثبيت النتيجة وحذف قائمة المشاركين في معاملة واحدة قبل تحديث بطاقة ديسكورد.
function settle(db, guildId, id, state, winners, now) {
  return db.transaction(() => {
    const timeCheck = state === 'cancelled' ? 'ends_at > ?' : 'ends_at <= ?';
    const result = db.prepare(`UPDATE giveaways SET state = ?, winners = ?, settled_at = ?,
      revision = revision + 1, retry_at = 0 WHERE guild_id = ? AND id = ? AND state = 'open' AND ` + timeCheck)
      .run(state, JSON.stringify(winners), now, guildId, id, now);
    if (!result.changes) return null;
    db.prepare('DELETE FROM giveaway_entries WHERE guild_id = ? AND draw_id = ?').run(guildId, id);
    return db.prepare('SELECT * FROM giveaways WHERE guild_id = ? AND id = ?').get(guildId, id);
  })();
}

function endEarly(db, guildId, id, cancel, now = Date.now()) {
  if (cancel) return Boolean(settle(db, guildId, id, 'cancelled', [], now));
  return Boolean(db.prepare(`UPDATE giveaways SET ends_at = ?, retry_at = 0 WHERE guild_id = ?
    AND id = ? AND state = 'open' AND ends_at > ?`).run(now, guildId, id, now).changes);
}

function missingPost(db, draw, now) {
  db.transaction(() => {
    // لا نُعيد السحب عند حذف البطاقة. تظل نتيجة السحب المحسوم متاحة للإدارة.
    db.prepare(`UPDATE giveaways SET state = CASE WHEN state = 'open' THEN 'missing' ELSE state END,
      settled_at = COALESCE(settled_at, ?), shown = revision WHERE guild_id = ? AND id = ?`)
      .run(now, draw.guild_id, draw.id);
    db.prepare('DELETE FROM giveaway_entries WHERE guild_id = ? AND draw_id = ?').run(draw.guild_id, draw.id);
  })();
}

module.exports = { setupGiveaways, saveDraw, enterOrLeave, endEarly, settle, missingPost };
