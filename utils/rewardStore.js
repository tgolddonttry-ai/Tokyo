const rules = require('../config/invites');

const GOAL = rules.GOAL;
const HOURS = rules.MIN_HOURS;
const DURATION = HOURS * 60 * 60 * 1000;

function setupRewards(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS reward_panels (
      guild_id TEXT NOT NULL, channel_id TEXT NOT NULL, message_id TEXT PRIMARY KEY
    );
    CREATE TABLE IF NOT EXISTS reward_links (
      guild_id TEXT NOT NULL, inviter_id TEXT NOT NULL, code TEXT NOT NULL,
      PRIMARY KEY(guild_id, inviter_id), UNIQUE(guild_id, code)
    );
    CREATE TABLE IF NOT EXISTS reward_members (
      guild_id TEXT NOT NULL, member_id TEXT NOT NULL, inviter_id TEXT NOT NULL,
      joined_at INTEGER NOT NULL, fake INTEGER NOT NULL DEFAULT 0, left_at INTEGER,
      PRIMARY KEY(guild_id, member_id),
      CHECK(inviter_id <> member_id)
    );
    CREATE INDEX IF NOT EXISTS reward_progress ON reward_members(guild_id, inviter_id, joined_at);
  `);
  if (!db.prepare('PRAGMA table_info(reward_members)').all().some(c => c.name === 'fake')) {
    db.exec('ALTER TABLE reward_members ADD COLUMN fake INTEGER NOT NULL DEFAULT 0');
  }
  if (!db.prepare('PRAGMA table_info(reward_members)').all().some(c => c.name === 'left_at')) {
    db.exec('ALTER TABLE reward_members ADD COLUMN left_at INTEGER');
  }
}

function rewardStore(db, guildId) {
  const selectLink = db.prepare('SELECT code FROM reward_links WHERE guild_id=? AND inviter_id=?');
  const owner = db.prepare('SELECT inviter_id FROM reward_links WHERE guild_id=? AND code=?');
  const putLink = db.prepare(`INSERT INTO reward_links(guild_id, inviter_id, code) VALUES (?, ?, ?)
    ON CONFLICT(guild_id, inviter_id) DO UPDATE SET code=excluded.code`);
  const insert = db.prepare(`INSERT INTO reward_members(guild_id, member_id, inviter_id, joined_at, fake) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(guild_id, member_id) DO UPDATE SET inviter_id=excluded.inviter_id, joined_at=excluded.joined_at,
      fake=excluded.fake, left_at=NULL
      WHERE excluded.joined_at>reward_members.joined_at`);
  const mark = db.prepare('UPDATE reward_members SET left_at=? WHERE guild_id=? AND member_id=? AND joined_at<=? AND left_at IS NULL');
  const list = db.prepare('SELECT member_id, joined_at, fake, left_at FROM reward_members WHERE guild_id=? AND inviter_id=? ORDER BY joined_at');
  return {
    hasLinks: () => Boolean(db.prepare('SELECT 1 FROM reward_links WHERE guild_id=? LIMIT 1').get(guildId)),
    link: inviter => selectLink.get(guildId, inviter)?.code,
    save: (inviter, code) => putLink.run(guildId, inviter, code),
    revoke: code => db.prepare('DELETE FROM reward_links WHERE guild_id=? AND code=?').run(guildId, code),
    markLeft: (id, until = Number.MAX_SAFE_INTEGER) => mark.run(Date.now(), guildId, id, until),
    list: inviter => list.all(guildId, inviter),
    record: db.transaction((code, batch, creator) => {
      const inviter = owner.get(guildId, code)?.inviter_id ?? creator;
      if (!inviter) return null;
      for (const m of batch) {
        if (m.left || m.bot || m.id === inviter || !Number.isSafeInteger(m.joinedTimestamp) || m.joinedTimestamp <= 0) continue;
        insert.run(guildId, m.id, inviter, m.joinedTimestamp, m.fake ? 1 : 0);
      }
      return inviter;
    })
  };
}

module.exports = { GOAL, HOURS, DURATION, setupRewards, rewardStore };
