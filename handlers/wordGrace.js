const { PermissionFlagsBits: P, RESTJSONErrorCodes: Codes } = require('discord.js');
const { protectionStore } = require('../utils/protectionStore');
const { reasons } = require('../utils/moderationReasons');
const { logError } = require('../utils/errors');

const GRACE_MS = 15000;
const silent = { parse: [], repliedUser: false };

// لا نعتمد على نسخة الرسالة التي كانت موجودة وقت التحذير.
function createWordGrace(context, verify) {
  const { db, config } = context;
  const guild = config.GUILD_ID;
  const store = protectionStore(db)?.deadlines;
  const pending = new Map();
  let active = () => true;
  let client;

  function current(entry) {
    return pending.get(entry.id) === entry;
  }

  async function clearWarning(entry) {
    try {
      if (entry.warning) await entry.warning.delete();
      else if (entry.warningId && entry.channel) {
        // لا نحذف بالمعرّف المخزّن قبل التأكد أن التحذير يخص البوت.
        const notice = await entry.channel.messages.fetch({ message: entry.warningId, force: true, cache: false });
        if (notice.author.id === client?.user?.id && notice.reference?.messageId === entry.id) {
          await notice.delete();
        }
      }
    } catch (error) {
      if (error.code !== Codes.UnknownMessage) logError('تنظيف تحذير الكلمة', error);
    }
  }

  function cancel(id) {
    const entry = pending.get(id);
    if (!entry) return;
    pending.delete(id);
    clearTimeout(entry.timer);
    if (db?.open && store && entry.room) {
      try { store.remove(guild, id); } catch (error) { logError('إنهاء مهلة التعديل', error); }
    }
    void clearWarning(entry);
  }

  function schedule(entry, delay) {
    entry.timer = setTimeout(() => void expire(entry), Math.max(0, delay));
    entry.timer.unref();
  }

  async function expire(entry) {
    if (!current(entry)) return;
    if (!active()) {
      schedule(entry, 5000);
      return;
    }
    try {
      const channel = entry.channel ?? await client.channels.fetch(entry.room);
      if (!current(entry)) return;
      entry.channel = channel;
      if (channel?.messages?.fetch && (!channel.guildId || channel.guildId === guild)) {
        const latest = await channel.messages.fetch({ message: entry.id, force: true, cache: false });
        if (!current(entry)) return;
        if (!active()) {
          schedule(entry, 5000);
          return;
        }
        if (latest?.id === entry.id && latest.guildId === guild && !latest.partial &&
            !latest.author?.bot && !latest.webhookId && !latest.system && latest.deletable !== false &&
            channel.permissionsFor(latest.guild.members.me)?.has([P.ViewChannel, P.ManageMessages])) {
          await verify(latest);
        }
      }
    } catch (error) {
      if (!current(entry)) return;
      const gone = [Codes.UnknownMessage, Codes.UnknownChannel].includes(error.code);
      if (!gone) {
        logError('إعادة فحص الكلمة بعد المهلة', error);
        // نعيد فحص الرسالة بعد تعثّر الشبكة فقط، دون حذف نسخة قديمة.
        if (![Codes.MissingAccess, Codes.MissingPermissions].includes(error.code) && entry.retries < 3) {
          schedule(entry, 2000 * 2 ** entry.retries++);
          return;
        }
      }
    }
    if (current(entry)) cancel(entry.id);
  }

  async function warn(message, result, canSend) {
    const id = message.id;
    if (!id || pending.has(id)) return;
    const room = message.channelId || message.channel.id;
    const entry = { id, room, channel: message.channel, retries: 0 };
    pending.set(id, entry);
    try {
      if (canSend) {
        entry.warning = await message.channel.send({
          content: '⚠️ ' + reasons(result)[0] + '\nعندك 15 ثانية لتعديل رسالتك قبل حذفها.',
          reply: { messageReference: id, failIfNotExists: true },
          allowedMentions: silent
        });
      }
    } catch (error) {
      if (error.code === Codes.UnknownMessage) {
        if (current(entry)) cancel(id);
        return;
      }
      logError('إرسال تنبيه التعديل', error);
    }
    // ربما صحّح العضو رسالته أثناء إرسال التنبيه.
    if (!current(entry)) return clearWarning(entry);
    const due = Date.now() + GRACE_MS;
    if (store && db.open && room) {
      try { store.put(guild, room, id, entry.warning?.id || null, due); }
      catch (error) { logError('حفظ مهلة التعديل', error); }
    }
    schedule(entry, GRACE_MS);
  }

  function resume(bot, isActive) {
    active = isActive;
    client = bot;
    for (const row of store?.list(guild) || []) {
      if (pending.has(row.message_id)) continue;
      const entry = {
        id: row.message_id, room: row.channel_id, warningId: row.warning_id, retries: 0,
        channel: bot.channels?.cache.get(row.channel_id)
      };
      pending.set(entry.id, entry);
      schedule(entry, row.due_at - Date.now());
    }
  }

  function stop() {
    // تبقى المهل في القاعدة عند توقف الخدمة.
    for (const entry of pending.values()) clearTimeout(entry.timer);
    pending.clear();
  }

  return { warn, cancel, resume, stop };
}

module.exports = { createWordGrace, silent };
