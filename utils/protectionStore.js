const DAY = 24 * 60 * 60 * 1000;
const stores = new WeakMap();

function setupProtection(db) {
  // نسجّل نوع المخالفة فقط، دون نص الرسالة أو روابطها أو مرفقاتها.
  db.exec(`
    CREATE TABLE IF NOT EXISTS protection_settings (
      guild_id TEXT PRIMARY KEY,
      duplicates INTEGER NOT NULL CHECK(duplicates IN (0,1)),
      mentions INTEGER NOT NULL CHECK(mentions IN (0,1))
    );
    CREATE TABLE IF NOT EXISTS word_deadlines (
      guild_id TEXT NOT NULL,
      channel_id TEXT NOT NULL,
      message_id TEXT NOT NULL,
      warning_id TEXT,
      due_at INTEGER NOT NULL,
      PRIMARY KEY (guild_id, message_id)
    );
    CREATE TABLE IF NOT EXISTS moderation_events (
      guild_id TEXT NOT NULL,
      message_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      deleted_at INTEGER NOT NULL,
      word INTEGER NOT NULL,
      link INTEGER NOT NULL,
      image INTEGER NOT NULL,
      repeated INTEGER NOT NULL,
      mentions INTEGER NOT NULL,
      PRIMARY KEY (guild_id, message_id)
    );
    CREATE INDEX IF NOT EXISTS moderation_age ON moderation_events(deleted_at);
  `);
  const expire = db.prepare('DELETE FROM moderation_events WHERE deleted_at < ?');
  expire.run(Date.now() - 7 * DAY);
  const read = db.prepare('SELECT duplicates, mentions FROM protection_settings WHERE guild_id = ?');
  const write = db.prepare(`INSERT INTO protection_settings (guild_id, duplicates, mentions) VALUES (?, ?, ?)
    ON CONFLICT(guild_id) DO UPDATE SET duplicates = excluded.duplicates, mentions = excluded.mentions`);
  const insert = db.prepare(`INSERT INTO moderation_events
    (guild_id, message_id, user_id, deleted_at, word, link, image, repeated, mentions)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(guild_id, message_id) DO NOTHING`);
  const totals = db.prepare(`SELECT COUNT(*) AS count, COUNT(DISTINCT user_id) AS members,
    total(word) AS word, total(link) AS link, total(image) AS image,
    total(repeated) AS repeated, total(mentions) AS mentions, MAX(deleted_at) AS last
    FROM moderation_events WHERE guild_id = ? AND deleted_at >= ? AND (? IS NULL OR user_id = ?)`);
  const cache = new Map();

  function settings(guildId) {
    if (!cache.has(guildId)) {
      const row = read.get(guildId);
      cache.set(guildId, Object.freeze({ duplicates: row?.duplicates !== 0, mentions: row?.mentions !== 0 }));
    }
    return cache.get(guildId);
  }

  function configure(guildId, changes) {
    const current = settings(guildId);
    const duplicates = changes.duplicates ?? current.duplicates;
    const mentions = changes.mentions ?? current.mentions;
    write.run(guildId, Number(duplicates), Number(mentions));
    cache.delete(guildId);
    return settings(guildId);
  }

  function record(message, violations, now = Date.now()) {
    expire.run(now - 7 * DAY);
    return insert.run(message.guildId, message.id, message.author.id, now,
      Number(violations.word), Number(violations.link), Number(violations.image),
      Number(violations.repeat), Number(violations.mentions)).changes === 1;
  }

  function stats(guildId, userId = null, now = Date.now()) {
    expire.run(now - 7 * DAY);
    const period = days => totals.get(guildId, now - days * DAY, userId, userId);
    return { day: period(1), week: period(7) };
  }

  // تحتفظ المهلة بمعرّفات الرسائل فقط وتبقى صالحة بعد إعادة التشغيل.
  const pending = db.prepare('SELECT * FROM word_deadlines WHERE guild_id = ? ORDER BY due_at');
  const save = db.prepare(`INSERT INTO word_deadlines(guild_id, channel_id, message_id, warning_id, due_at)
    VALUES (?, ?, ?, ?, ?) ON CONFLICT (guild_id, message_id) DO UPDATE SET
    warning_id = excluded.warning_id, due_at = excluded.due_at`);
  const forget = db.prepare('DELETE FROM word_deadlines WHERE guild_id = ? AND message_id = ?');
  const deadlines = {
    list: guild => pending.all(guild),
    put: (guild, channel, id, warning, due) => save.run(guild, channel, id, warning, due),
    remove: (guild, id) => forget.run(guild, id)
  };
  stores.set(db, { settings, configure, record, stats, deadlines });
}

function protectionStore(db) {
  return stores.get(db);
}

module.exports = { setupProtection, protectionStore };
