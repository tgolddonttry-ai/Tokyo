const { PermissionFlagsBits: P, ChannelType, OverwriteType } = require('discord.js');

const { canManageBot } = require('./adminCommand');

class TicketError extends Error {}

const ticketAccess = [P.ViewChannel, P.ReadMessageHistory, P.SendMessages];

function staffIds(panel) {
  // اللوحات القديمة لها رتبة أساسية فقط
  const extras = panel.extra_roles ? JSON.parse(panel.extra_roles) : [];
  return Array.from(new Set([panel.role_id].concat(extras)));
}

function checkRole(guild, role) {
  if (!role || role.id === guild.id || role.managed) {
    throw new TicketError('اختر رتبة إدارة عادية مخصّصة للدعم، وتأكد من وجودها.');
  }
}

function botCan(channel, permissions) {
  const me = channel?.guild?.members.me;
  return Boolean(me && channel.permissionsFor(me)?.has(permissions));
}

function checkCategory(category, guild) {
  if (category?.type !== ChannelType.GuildCategory || category.guild?.id !== guild.id ||
      !botCan(category, [P.ViewChannel, P.ManageChannels, P.ManageRoles])) {
    throw new TicketError('تأكد من التصنيف وصلاحيات البوت لعرضه وإدارة القنوات والأذونات فيه.');
  }
  return checkTicketAccess(guild);
}

function checkTicketAccess(guild) {
  // عند إنشاء قناة جديدة يقيّد ديسكورد الأذونات التي يمكن ضبطها بصلاحيات البوت في السيرفر.
  const permissions = guild.members.me?.permissions;
  if (!permissions?.has(ticketAccess.concat(P.ManageChannels, P.ManageRoles))) {
    throw new TicketError('راجع صلاحيات البوت في السيرفر لعرض القنوات وإدارتها وإدارة الأذونات وإرسال الرسائل وقراءة سجلها.');
  }
  return permissions;
}

function checkLog(log, roleIds, config) {
  if (log?.type !== ChannelType.GuildText || log.guild.id !== config.GUILD_ID ||
      !botCan(log, [P.ViewChannel, P.SendMessages, P.EmbedLinks, P.AttachFiles])) {
    throw new TicketError('راجع روم اللوج وصلاحيات البوت لعرضه وإرسال الملفات والرسائل فيه.');
  }
  // نرفض نشر محادثة خاصة في قناة عامة أو مفتوحة لرتبة أخرى
  const everyone = log.permissionsFor(log.guild.roles.everyone);
  if (!everyone || everyone.has(P.ViewChannel)) {
    throw new TicketError('روم اللوج عام. امنع صلاحية عرض القناة عن @everyone.');
  }
  const permitted = new Set([config.CLIENT_ID, log.guild.ownerId].concat(roleIds));
  for (const overwrite of log.permissionOverwrites.cache.values()) {
    if (!overwrite.allow.has(P.ViewChannel, false) || permitted.has(overwrite.id)) continue;
    const role = log.guild.roles.cache.get(overwrite.id);
    if (role?.permissions?.has(P.Administrator)) continue;
    throw new TicketError('روم اللوج يسمح بالوصول لغير فريق الدعم. راجع صلاحيات عرض القناة.');
  }
}

function isStaff(interaction, ticket, config) {
  return canManageBot(interaction, config) ||
    staffIds(ticket).some(id => interaction.member?.roles?.cache?.has(id));
}

function ticketPermissions(ticket, config, permissions, category = false) {
  const access = ticketAccess.concat([P.AttachFiles, P.EmbedLinks].filter(flag => permissions?.has(flag)));
  const threads = [P.CreatePublicThreads, P.CreatePrivateThreads].filter(flag => permissions?.has(flag));
  const overwrites = [
    { id: ticket.guild_id, type: OverwriteType.Role, deny: [P.ViewChannel].concat(threads) }
  ];
  for (const id of staffIds(ticket)) {
    overwrites.push({ id, type: OverwriteType.Role, allow: access });
  }
  // البوت يرث صلاحيات الإدارة والمنشن من رتبه ولا يمنحها لنفسه في القناة.
  // لا نضيف أعضاء التذاكر إلى التصنيف المشترك.
  const users = category ? [config.CLIENT_ID] : [ticket.user_id, config.CLIENT_ID];
  for (const id of new Set(users)) {
    overwrites.push({ id, type: OverwriteType.Member, allow: access });
  }
  return overwrites;
}

module.exports = { TicketError, staffIds, checkRole, checkCategory, checkTicketAccess, checkLog, isStaff, botCan, ticketPermissions };
