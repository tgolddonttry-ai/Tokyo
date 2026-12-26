const { Events, PermissionFlagsBits: P, RESTJSONErrorCodes } = require('discord.js');
const { logError } = require('../utils/errors');
const { byChannel } = require('../utils/ticketStore');
const { hasImage } = require('../utils/images');
const { createSpamGuard } = require('../utils/spamGuard');
const { protectionStore } = require('../utils/protectionStore');
const { checkContent, reasons } = require('../utils/moderationReasons');
const { createAdminMessages } = require('../handlers/adminMessages');
const { autoReply } = require('../handlers/autoReplies');
const { handleTicketMessage } = require('../handlers/ticketFollowup');

const { handleBlacklist } = require('../handlers/blacklist');
const { handleStaffCommand } = require('../handlers/staffCommands');
const { createWordGrace, silent } = require('../handlers/wordGrace');

const guards = new WeakMap();

function guardFor(context) {
  if (!guards.has(context)) {
    const grace = createWordGrace(context, latest => {
      const result = checkContent(parts(latest), context.filter);
      if (!result.word) return;
      // مهلة الكلمة مستقلة عن استثناءات الصور والروابط.
      result.link = result.image = false;
      return removeMessage(latest, context, result);
    });
    guards.set(context, { spam: createSpamGuard(), notices: new Set(), grace });
  }
  return guards.get(context);
}

async function privileged(message, config) {
  const userId = message.author.id;
  if (userId === config.OWNER_ID || userId === message.guild.ownerId) return true;
  let member = message.member;
  if (!member) {
    try {
      member = await message.guild.members.fetch(userId);
    } catch (error) {
      if (error.code === RESTJSONErrorCodes.UnknownMember) return false;
      throw error;
    }
  }
  return member.permissions.has(P.Administrator) ||
    Boolean(config.ADMIN_ROLE_IDS?.some(id => member.roles.cache.has(id)));
}

function inTicket(message, db) {
  // الاعتماد على المعرّف المسجّل يمنع انتحال التذاكر باسم الروم أو التصنيف.
  const roomId = message.channel.isThread() ? message.channel.parentId : message.channelId || message.channel.id;
  return Boolean(roomId && db && byChannel(db, message.guildId, roomId));
}

function parts(message) {
  return [message, ...(message.messageSnapshots?.values() || [])];
}

async function warn(message, content, guard, delay) {
  const userId = message.author.id;
  const channelId = message.channelId || message.channel.id;
  const key = channelId && channelId + ':' + userId + ':' + content;
  // عند تكرار المخالفة يبقى التحذير المطابق ظاهرًا بدل إغراق الروم بالتنبيهات.
  if (key && guard.notices.has(key)) return;
  if (key) guard.notices.add(key);
  const release = () => guard.notices.delete(key);
  let warning;
  try {
    warning = await message.channel.send({ content, allowedMentions: silent });
  } catch (error) {
    release();
    throw error;
  }
  const timer = setTimeout(async () => {
    release();
    try {
      await warning.delete();
    } catch (error) {
      if (error.code !== RESTJSONErrorCodes.UnknownMessage) logError('حذف التحذير المؤقت', error);
    }
  }, delay);
  timer.unref();
}

async function moderateMessage(message, context, isNew = true) {
  const { config, filter, db } = context;
  if (message.guildId !== config.GUILD_ID || message.author?.bot || message.webhookId) return false;
  const permissions = message.channel?.permissionsFor(message.guild.members.me);
  if (!permissions?.has([P.ViewChannel, P.ManageMessages])) return false;
  if (message.partial) {
    if (!permissions.has(P.ReadMessageHistory)) return false;
    message = await message.fetch();
  }
  if (!message.author || message.author.bot || message.webhookId || message.system || message.deletable === false) return false;

  const guard = guardFor(context);
  const store = protectionStore(db);
  const result = checkContent(parts(message), filter);
  const spam = guard.spam(message, { ...store?.settings(message.guildId), isNew });
  if (result.image || result.link || spam.length) {
    if (inTicket(message, db) || await privileged(message, config)) {
      result.image = result.link = false;
    } else {
      for (const type of spam) result[type] = true;
    }
  }
  const immediate = result.link || result.image || result.repeat || result.mentions;
  if (!result.word || immediate) guard.grace.cancel(message.id);
  if (!result.word && !immediate) return false;
  const canSend = message.channel.isThread() ? message.channel.sendable : permissions.has(P.SendMessages);
  // لا تمنح الكلمة مهلة لروابط أو صور أو سبام يخالف قاعدة أخرى.
  if (!immediate) {
    await guard.grace.warn(message, result, canSend);
    return true;
  }
  const lines = reasons(result, true);
  if (await removeMessage(message, context, result) && canSend) {
    const content = '⚠️ ' + lines.join('\n');
    await warn(message, content, guard, config.PROTECTION?.warningMs ?? 12000);
  }
  return true;
}

async function removeMessage(message, context, result) {
  try {
    await message.delete();
  } catch (error) {
    if (error.code === RESTJSONErrorCodes.UnknownMessage) return false;
    throw error;
  }
  const store = protectionStore(context.db);
  if (store && message.id) {
    try {
      return store.record(message, result);
    } catch (error) {
      logError('حفظ إحصائيات الحماية', error);
    }
  }
  return true;
}

function registerModeration(client, context, isActive = () => true) {
  const adminMessage = createAdminMessages(context);
  const { grace } = guardFor(context);
  grace.resume(client, isActive);
  const deleted = message => grace.cancel(message.id);
  const bulkDeleted = messages => {
    for (const id of messages.keys()) grace.cancel(id);
  };
  client.on(Events.MessageDelete, deleted);
  client.on(Events.MessageBulkDelete, bulkDeleted);
  const inspect = async (message, isNew) => {
    try {
      if (!isActive()) return;
      const blocked = await moderateMessage(message, context, isNew);
      // التعديل لا يشغّل أمرًا ولا يُعدّ جوابًا على طلب المسح.
      if (!isNew || blocked || !isActive()) return;
      if (await adminMessage(message)) return;
      if (await handleBlacklist(message, context)) return;
      if (await handleStaffCommand(message, context)) return;
      if (await handleTicketMessage(message, context)) return;
      await autoReply(message, context);
    } catch (error) {
      if (error.code !== RESTJSONErrorCodes.UnknownMessage) logError('فحص الرسالة', error);
    }
  };
  const created = message => inspect(message, true);
  const edited = (old, current) => {
    // نلتقط الصورة الجديدة عند ثبات النص، ونتجاهل تحديث التثبيت وحده.
    if (!old.partial && !current.partial && old.content === current.content) {
      const newImage = parts(current).some(hasImage) &&
        (!parts(old).some(hasImage) || old.editedTimestamp !== current.editedTimestamp);
      const newForward = (current.messageSnapshots?.size ?? 0) > (old.messageSnapshots?.size ?? 0);
      if (!newImage && !newForward) return;
    }
    return inspect(current, false);
  };
  client.on(Events.MessageCreate, created);
  client.on(Events.MessageUpdate, edited);
  return () => {
    client.off(Events.MessageCreate, created);
    client.off(Events.MessageUpdate, edited);
    client.off(Events.MessageDelete, deleted);
    client.off(Events.MessageBulkDelete, bulkDeleted);
    grace.stop();
  };
}

module.exports = { moderateMessage, registerModeration };
