const { PermissionFlagsBits: P } = require('discord.js');

const names = { 1: 'سبورت', 2: 'مودريتور', 3: 'أدمن', 4: 'كو أونر', 5: 'أونر' };

function table(db) {
  db.exec('CREATE TABLE IF NOT EXISTS staff_roles (guild_id TEXT, role_id TEXT, level INTEGER, PRIMARY KEY (guild_id, role_id))');
  return db;
}

function levels(db, guildId) {
  return new Map(table(db).prepare('SELECT role_id, level FROM staff_roles WHERE guild_id = ?')
    .all(guildId).map(row => [row.role_id, Number(row.level)]));
}

// مالك السيرفر ومالك البوت وأصحاب Administrator لهم أعلى مستوى.
function levelOf(member, db, config) {
  if (!member || member.user?.bot) return 0;
  if (member.id === config.OWNER_ID || member.id === member.guild.ownerId ||
      member.permissions?.has(P.Administrator)) return 5;
  let best = 0;
  for (const [roleId, level] of levels(db, member.guild.id)) {
    if (level > best && member.roles.cache.has(roleId)) best = level;
  }
  return best;
}

module.exports = { names, table, levels, levelOf };
