// نحفظ وجهات السجلات وحالة التوصيل فقط، لا نصوص الرسائل أو أسباب العقوبات.
function setupLogs(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS audit_settings (
      guild_id TEXT PRIMARY KEY, category_id TEXT NOT NULL, viewer_id TEXT,
      enabled INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS audit_channels (
      guild_id TEXT NOT NULL, category_id TEXT NOT NULL, kind TEXT NOT NULL,
      channel_id TEXT NOT NULL, last_sent INTEGER, problem TEXT,
      PRIMARY KEY (guild_id, category_id, kind), UNIQUE(guild_id, channel_id)
    );
  `);
}

function logStore(db, guildId) {
  const settings = db.prepare('SELECT * FROM audit_settings WHERE guild_id=?');
  const get = db.prepare('SELECT * FROM audit_channels WHERE guild_id=? AND category_id=? AND kind=?');
  const find = db.prepare('SELECT * FROM audit_channels WHERE guild_id=? AND channel_id=?');
  const set = db.prepare(`INSERT INTO audit_settings(guild_id,category_id,viewer_id) VALUES(?,?,?)
    ON CONFLICT(guild_id) DO UPDATE SET category_id=excluded.category_id,viewer_id=excluded.viewer_id,enabled=1`);
  const save = db.prepare(`INSERT INTO audit_channels(guild_id,category_id,kind,channel_id) VALUES(?,?,?,?)
    ON CONFLICT(guild_id,category_id,kind) DO UPDATE SET channel_id=excluded.channel_id,last_sent=NULL,problem=NULL
    WHERE excluded.channel_id<>audit_channels.channel_id`);
  const sent = db.prepare('UPDATE audit_channels SET last_sent=?,problem=NULL WHERE guild_id=? AND channel_id=?');
  const failed = db.prepare('UPDATE audit_channels SET problem=? WHERE guild_id=? AND channel_id=?');
  return {
    settings: () => settings.get(guildId),
    enable: (category, viewer) => set.run(guildId, category, viewer),
    pause: () => db.prepare('UPDATE audit_settings SET enabled=0 WHERE guild_id=?').run(guildId),
    get: (category, kind) => get.get(guildId, category, kind),
    find: channel => find.get(guildId, channel),
    save: (category, kind, channel) => save.run(guildId, category, kind, channel),
    sent: id => sent.run(Date.now(), guildId, id),
    failed: (id, message) => failed.run(message, guildId, id)
  };
}

module.exports = { setupLogs, logStore };
