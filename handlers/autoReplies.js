const { MessageFlags, MessageReferenceType, PermissionFlagsBits: P, RESTJSONErrorCodes } = require('discord.js');

const allowedMentions = { parse: [], repliedUser: false };
const { adminCommand } = require('../utils/adminCommand');

function setupAutoReplies(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS auto_replies (
    guild_id TEXT NOT NULL,
    match_key TEXT NOT NULL,
    word TEXT NOT NULL,
    reply TEXT NOT NULL,
    PRIMARY KEY (guild_id, match_key)
  )`);
}

// نطابق الرسالة كاملة ونحتفظ بالتهجئة الأصلية للعرض في القائمة.
function replyKey(text) {
  return text.normalize('NFC').toLowerCase()
    .replace(/[\p{M}&&\p{Script_Extensions=Arabic}]|\u0640/gv, '')
    .trim().replace(/\s+/gu, ' ');
}

function reserved(key) {
  return key.startsWith('/') || Boolean(adminCommand(key)) || key === 'قفل' || key === 'فتح';
}

function wordOption(option) {
  return option.setName('word').setDescription('اكتب العبارة التي يجب أن تطابق الرسالة كاملة، مثل «السلام عليكم»')
    .setMinLength(1).setMaxLength(100).setRequired(true);
}

function feedback(interaction, content) {
  return interaction.reply({ content, flags: MessageFlags.Ephemeral, allowedMentions });
}

async function autoReply(message, { config, db }) {
  if (message.guildId !== config.GUILD_ID || !message.guild || !message.author || message.author.bot ||
      message.system || message.webhookId || message.partial || message.editedTimestamp != null ||
      message.messageSnapshots?.size || message.reference?.type === MessageReferenceType.Forward ||
      !message.content) return false;

  const key = replyKey(message.content);
  if (!key || reserved(key)) return false;
  const row = db.prepare('SELECT reply FROM auto_replies WHERE guild_id = ? AND match_key = ?')
    .get(message.guildId, key);
  if (!row) return false;

  const { channel } = message;
  const me = message.guild.members.me;
  const permissions = me && channel?.permissionsFor(me);
  if (!permissions?.has([P.ViewChannel, P.ReadMessageHistory])) return false;
  if (channel.isThread()) {
    if (!channel.sendable || !permissions.has(P.SendMessagesInThreads)) return false;
  } else if (!permissions.has(P.SendMessages)) return false;

  try {
    await message.reply({ content: row.reply, allowedMentions, failIfNotExists: true });
    return true;
  } catch (error) {
    // قد تُحذف الرسالة أو تتغيّر صلاحيات القناة أثناء الإرسال.
    if ([RESTJSONErrorCodes.UnknownMessage, RESTJSONErrorCodes.MissingAccess,
      RESTJSONErrorCodes.MissingPermissions].includes(error.code)) return false;
    throw error;
  }
}

module.exports = { setupAutoReplies, autoReply, replyKey, reserved, wordOption, feedback };
