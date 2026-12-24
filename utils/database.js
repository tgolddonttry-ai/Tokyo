const { mkdirSync } = require('node:fs');
const { dirname } = require('node:path');
const Database = require('better-sqlite3');
const { setupTicketTables } = require('./ticketStore');
const { setupAutoReplies } = require('../handlers/autoReplies');
const { setupSuggestions } = require('../handlers/suggestions');
const { setupGiveaways } = require('./giveawayStore');
const { setupProtection } = require('./protectionStore');
const { setupRewards } = require('./rewardStore');
const { setupLogs } = require('./logStore');

function openDatabase(filename) {
  mkdirSync(dirname(filename), { recursive: true });
  const db = new Database(filename);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  setupTicketTables(db);
  setupAutoReplies(db);
  setupProtection(db);
  setupSuggestions(db);
  setupGiveaways(db);
  setupRewards(db);
  setupLogs(db);
  db.exec('CREATE TABLE IF NOT EXISTS dm_opt_out (guild_id TEXT, user_id TEXT, PRIMARY KEY(guild_id, user_id))');
  db.exec(`CREATE TABLE IF NOT EXISTS dm_opt_in (
    guild_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    PRIMARY KEY (guild_id, user_id)
  );
  CREATE TABLE IF NOT EXISTS dm_cooldown (
    application_id TEXT PRIMARY KEY,
    until_ms INTEGER NOT NULL
  )`);
  db.exec(`CREATE TABLE IF NOT EXISTS channel_locks (
    guild_id TEXT NOT NULL,
    channel_id TEXT NOT NULL,
    changes TEXT NOT NULL,
    PRIMARY KEY (guild_id, channel_id)
  )`);
  return db;
}

module.exports = { openDatabase };
