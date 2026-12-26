const { Events, PermissionFlagsBits: P } = require('discord.js');
const settings = require('../config/server');
const { commandText, canManageRoom } = require('../utils/adminCommand');
const { logError } = require('../utils/errors');

// بلاك لست / بلاك ليست / black list ، ومع «فك» للإزالة
const word = '(?:(?:ال)?بلاك(?:\\s*(?:ال)?(?:لست|ليست))?|black\\s*list)';
const pattern = new RegExp(`^!?\\s*(فك\\s*${word}|un\\s*black\\s*list|${word})\\s+(?:<@!?(\\d{17,20})>|(\\d{17,20}))\\s*$`, 'iu');

function store(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS blacklist (
    guild_id TEXT, user_id TEXT, roles TEXT NOT NULL, channels TEXT NOT NULL, PRIMARY KEY(guild_id, user_id))`);
  return {
    get: (g, u) => db.prepare('SELECT * FROM blacklist WHERE guild_id=? AND user_id=?').get(g, u),
    save: (g, u, roles, channels) => db.prepare('INSERT OR REPLACE INTO blacklist VALUES (?,?,?,?)')
      .run(g, u, JSON.stringify(roles), JSON.stringify(channels)),
    remove: (g, u) => db.prepare('DELETE FROM blacklist WHERE guild_id=? AND user_id=?').run(g, u)
  };
}

const creating = new Map(); // نمنع إنشاء الرتبة مرتين في نفس اللحظة
function ensureRole(guild) {
  const found = guild.roles.cache.find(r => r.name === settings.BLACKLIST_ROLE_NAME);
  if (found) return Promise.resolve(found);
  if (!creating.has(guild.id)) {
    creating.set(guild.id, guild.roles.create({
      name: settings.BLACKLIST_ROLE_NAME, colors: { primaryColor: settings.BLACKLIST_ROLE_COLOR },
      permissions: [], reason: 'Blacklist'
    }).finally(() => creating.delete(guild.id)));
  }
  return creating.get(guild.id);
}

// نمنع رؤية الروم، أو نسمح برؤية روم التذاكر فقط.
async function lockChannel(channel, role) {
  if (!channel.permissionOverwrites) return true; // الثريدات تتبع الروم الأم
  const ticket = channel.id === settings.TICKET_CHANNEL_ID;
  const current = channel.permissionOverwrites.cache.get(role.id);
  if (ticket ? current?.allow.has(P.ViewChannel) : current?.deny.has(P.ViewChannel)) return true;
  try {
    await channel.permissionOverwrites.edit(role, ticket
      ? { ViewChannel: true, ReadMessageHistory: true, SendMessages: false }
      : { ViewChannel: false }, { reason: 'Blacklist' });
    return true;
  } catch {
    return false;
  }
}

async function lockAll(guild) {
  const role = await ensureRole(guild);
  let failed = 0;
  for (const channel of guild.channels.cache.values()) if (!await lockChannel(channel, role)) failed++;
  return { role, failed };
}

async function add(guild, target, db) {
  const data = store(db);
  const { role, failed } = await lockAll(guild);
  const top = guild.members.me.roles.highest.position;
  const saved = data.get(guild.id, target.id);
  const removable = target.roles.cache.filter(r => r.id !== guild.id && r.id !== role.id && !r.managed && r.position < top);
  const roles = saved ? JSON.parse(saved.roles) : removable.map(r => r.id);
  const channels = saved ? JSON.parse(saved.channels) : [];
  data.save(guild.id, target.id, roles, channels); // نحفظ الرتب قبل سحبها
  const keep = target.roles.cache.filter(r => r.id !== guild.id && !removable.has(r.id)).map(r => r.id);
  const member = await target.roles.set([...new Set([...keep, role.id])], 'Blacklist');
  // لو لسه شايف روم بسبب رتبة مانقدرش نسحبها (زي البوستر) أو صلاحية باسمه، نقفله عليه هو.
  for (const channel of guild.channels.cache.values()) {
    if (channel.id === settings.TICKET_CHANNEL_ID || !channel.permissionOverwrites ||
        channel.permissionOverwrites.cache.has(target.id)) continue;
    const visible = keep.some(id => channel.permissionOverwrites.cache.get(id)?.allow.has(P.ViewChannel));
    if (!visible) continue;
    await channel.permissionOverwrites.edit(member, { ViewChannel: false }, { reason: 'Blacklist' })
      .then(() => channels.push(channel.id)).catch(() => {});
  }
  data.save(guild.id, target.id, roles, channels);
  return failed;
}

async function remove(guild, target, db) {
  const data = store(db);
  const saved = data.get(guild.id, target.id);
  const role = await ensureRole(guild);
  const restore = saved ? JSON.parse(saved.roles).filter(id => guild.roles.cache.has(id)) : [];
  const keep = target.roles.cache.filter(r => r.id !== guild.id && r.id !== role.id).map(r => r.id);
  await target.roles.set([...new Set([...keep, ...restore])], 'Unblacklist');
  for (const id of saved ? JSON.parse(saved.channels) : []) {
    await guild.channels.cache.get(id)?.permissionOverwrites.delete(target.id, 'Unblacklist').catch(() => {});
  }
  data.remove(guild.id, target.id);
}

async function handleBlacklist(message, { config, db }) {
  const match = pattern.exec(commandText(message.content));
  if (!match || message.guildId !== config.GUILD_ID) return false;
  const reply = content => message.reply({ content, allowedMentions: { parse: [] } }).then(() => true);
  const guild = message.guild;
  const actor = await guild.members.fetch({ user: message.author.id, force: true });
  if (!canManageRoom(actor, config.OWNER_ID) && actor.id !== guild.ownerId) return reply('🔒 الأمر ده للإدارة العليا فقط.');
  const target = await guild.members.fetch({ user: match[2] || match[3], force: true }).catch(() => null);
  if (!target) return reply('العضو مش موجود.');
  const boss = [guild.ownerId, config.OWNER_ID].includes(actor.id);
  if (target.user.bot || [actor.id, guild.ownerId, config.OWNER_ID].includes(target.id) ||
      target.roles.highest.position >= guild.members.me.roles.highest.position) {
    return reply('🔒 مقدرش أنفذ ده على العضو ده (ارفع رتبة البوت فوق رتبته).');
  }
  if (/^(فك|un)/iu.test(match[1])) {
    await remove(guild, target, db);
    return reply('✅ اتشال من البلاك ليست ورجعت رتبه.');
  }
  if (target.permissions.has(P.Administrator) && !boss) {
    return reply('🔒 الأونر بس يقدر يحط إداري في البلاك ليست.');
  }
  const failed = await add(guild, target, db);
  return reply('⛔ اتحط في البلاك ليست.' + (failed ? ` ⚠️ مقدرتش أعدل ${failed} روم، راجع صلاحيات البوت.` : ''));
}

function startBlacklist({ client, config, db }, isActive) {
  const data = store(db);
  const guild = client.guilds.cache.get(config.GUILD_ID);
  if (guild) lockAll(guild).catch(error => logError('البلاك ليست', error));
  const onChannel = channel => {
    if (!isActive() || channel.guild?.id !== config.GUILD_ID) return;
    ensureRole(channel.guild).then(role => lockChannel(channel, role)).catch(error => logError('البلاك ليست', error));
  };
  const onJoin = member => {
    if (!isActive() || member.guild.id !== config.GUILD_ID || !data.get(member.guild.id, member.id)) return;
    ensureRole(member.guild).then(role => member.roles.add(role, 'Blacklist')).catch(error => logError('البلاك ليست', error));
  };
  client.on(Events.ChannelCreate, onChannel);
  client.on(Events.GuildMemberAdd, onJoin);
  return () => { client.off(Events.ChannelCreate, onChannel); client.off(Events.GuildMemberAdd, onJoin); };
}

module.exports = { handleBlacklist, startBlacklist, pattern };
