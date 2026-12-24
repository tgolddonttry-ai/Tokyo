const { PermissionFlagsBits: P, PermissionsBitField } = require('discord.js');

// قد تضيف لوحة المفاتيح علامات اتجاه مخفية عند كتابة أمر عربي بجوار علامة التعجب.
function commandText(content) {
  return (content || '').normalize('NFKC').replace(/[\p{Cf}\u0640\u064B-\u065F]/gu, '').trim();
}

function adminCommand(content) {
  const text = commandText(content);
  if (text === 'مسح') return 'مسح';
  const body = text.startsWith('(') && text.endsWith(')') ? text.slice(1, -1).trim() : text;
  const match = /^![ \t]*(قفل|فتح|مسح)$/u.exec(body);
  return match?.[1] ?? null;
}

const adminOnly = 'هذا الإجراء متاح لمالك البوت ولمن لديه صلاحية Administrator في السيرفر.';

function hasAdministrator(permissions) {
  if (typeof permissions?.has === 'function') return permissions.has(P.Administrator);
  if (typeof permissions === 'bigint' || (typeof permissions === 'string' && /^\d+$/.test(permissions))) {
    return new PermissionsBitField(permissions).has(P.Administrator);
  }
  return false;
}

// نعتمد صلاحيات التفاعل الحالي قبل أي نسخة مخزنة للعضو. اسم الرتبة وحده لا يكفي.
function canManageBot(interaction, config) {
  const { guildId, user, member } = interaction;
  if (!guildId || guildId !== config.GUILD_ID || !user?.id || user.bot || member?.user?.bot) return false;
  if (member?.id && member.id !== user.id) return false;
  return user.id === config.OWNER_ID || hasAdministrator(interaction.memberPermissions ?? member?.permissions);
}

function canManageRoom(member, ownerId) {
  return Boolean(member && !member.user?.bot &&
    ((ownerId && member.id === ownerId) || hasAdministrator(member.permissions)));
}

async function confirmOperator(message, ownerId) {
  const member = await message.guild.members.fetch({ user: message.author.id, force: true });
  return member?.id === message.author.id && canManageRoom(member, ownerId);
}

module.exports = { adminCommand, commandText, canManageRoom, confirmOperator, canManageBot, adminOnly };
