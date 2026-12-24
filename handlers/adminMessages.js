const {
  ChannelType, MessageReferenceType, PermissionFlagsBits: P, RESTJSONErrorCodes
} = require('discord.js');
const { lockChannel, unlockChannel } = require('../utils/lockChannel');
const { adminCommand, commandText, canManageRoom, confirmOperator } = require('../utils/adminCommand');
const { levelOf } = require('../utils/staffLevels');
const { logError } = require('../utils/errors');

const twoWeeks = 14 * 24 * 60 * 60 * 1000;
const allowedMentions = { parse: [], repliedUser: false };

function reply(message, content) {
  const me = message.guild.members.me;
  if (me && !message.channel.permissionsFor(me)?.has(P.ReadMessageHistory)) {
    return message.channel.send({ content, allowedMentions });
  }
  return message.reply({ content, allowedMentions, failIfNotExists: false });
}

function canClear(message) {
  const me = message.guild.members.me;
  return me && message.channel.permissionsFor(me)?.has([
    P.ViewChannel, P.ReadMessageHistory, P.ManageMessages, P.SendMessages
  ]);
}

async function cleanUp(message) {
  if (message.pinned || message.deletable === false) return;
  try {
    await message.delete();
  } catch (error) {
    if (error.code !== RESTJSONErrorCodes.UnknownMessage) logError('تنظيف رسائل أمر المسح', error);
  }
}

async function finish(prompt, content) {
  await prompt.edit({ content, allowedMentions });
  setTimeout(() => void cleanUp(prompt), 7000).unref();
}

async function clearMessages(request, answer, count, ownerId, allowed) {
  const { command, prompt } = request;
  const { channel } = answer;
  let removed = 0;
  try {
    // نراجع صلاحيات الطرفين بعد اختيار العدد، ونستثني ما وصل بعد الأمر.
    if (!await allowed(answer, ownerId) || !canClear(answer)) {
      return finish(prompt, 'أُلغي المسح بسبب تغيّر الصلاحيات.');
    }
    const history = await channel.messages.fetch({ before: command.id, limit: count, cache: false });
    const cutoff = Date.now() - twoWeeks;
    const targets = Array.from(history.values()).filter(item =>
      !item.pinned && item.bulkDeletable && item.createdTimestamp > cutoff
    );
    if (targets.length === 1) {
      await targets[0].delete();
      removed = 1;
    } else if (targets.length > 1) {
      removed = (await channel.bulkDelete(targets, true)).size;
    }
  } catch (error) {
    logError('مسح الرسائل', error);
    return finish(prompt, 'تعذّر إتمام المسح. راجع صلاحيات البوت وسجل القناة.');
  }
  const skipped = removed < count ? ' أستثني المثبّتة والقديمة وما لا يمكن حذفه.' : '';
  await finish(prompt, 'حذفت ' + removed + ' من أصل ' + count + ' رسالة.' + skipped);
  await Promise.all([cleanUp(command), cleanUp(answer)]);
}

function createAdminMessages({ config, db }, timeoutMs = 30000) {
  // أدمن (مستوى 3) فأعلى يستخدم قفل وفتح ومسح دون صلاحيات ديسكورد.
  const allowed = async (message, ownerId) => {
    if (await confirmOperator(message, ownerId)) return true;
    const member = await message.guild.members.fetch({ user: message.author.id, force: true });
    return levelOf(member, db, config) >= 3;
  };

  // طلب واحد لكل قناة، والعدد يقبله البوت من صاحب الطلب فقط.
  const requests = new Map();

  async function begin(message, key) {
    const request = { command: message };
    requests.set(key, request);
    try {
      request.prompt = await reply(message,
        'كم رسالة تريد مسحها قبل أمرك؟ أرسل عددًا من 1 إلى 100 خلال ' +
        Math.ceil(timeoutMs / 1000) + ' ثانية أو اكتب «إلغاء». سأترك المثبّتة وما عمره 14 يومًا أو أكثر.');
      request.expires = Date.now() + timeoutMs;
      request.timer = setTimeout(() => {
        requests.delete(key);
        finish(request.prompt, 'انتهى وقت الاختيار. لم تُحذف أي رسالة.')
          .catch(error => logError('انتهاء طلب المسح', error));
      }, timeoutMs);
      request.timer.unref();
    } catch (error) {
      requests.delete(key);
      throw error;
    }
  }

  return async function adminMessage(message) {
    if (message.guildId !== config.GUILD_ID || !message.guild || !message.author || message.author.bot ||
        message.system || message.webhookId || message.partial || message.messageSnapshots?.size ||
        message.reference?.type === MessageReferenceType.Forward ||
        ![ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(message.channel?.type)) return;
    if (message.attachments?.size) return;
    const key = message.channel.id;
    const command = adminCommand(message.content);
    const request = requests.get(key);
    if (command) {
      // لا يعتمد التنفيذ على وجود العضو في ذاكرة البوت. نتحقق من Discord قبل أي تعديل.
      const prefixed = commandText(message.content) !== 'مسح';
      const known = canManageRoom(message.member, config.OWNER_ID) ||
        (message.member ? levelOf(message.member, db, config) >= 3 : false);
      if (!prefixed && message.member && !known) return;
      if (command !== 'مسح' || !known) {
        let granted;
        try {
          granted = await allowed(message, config.OWNER_ID);
        } catch (error) {
          logError('مراجعة صلاحية أمر الإدارة', error);
          await reply(message, 'تعذّر التحقق من صلاحياتك في Discord. أعد المحاولة بعد قليل.');
          return true;
        }
        if (!granted) {
          if (prefixed) await reply(message, '🔒 هذا الأمر متاح لمالك البوت ولمن لديه صلاحية Administrator في السيرفر.');
          return true;
        }
      }
      // ربما بدأ طلب آخر في الروم أثناء التحقق من الصلاحية.
      if (requests.has(key)) return reply(message, 'يوجد طلب إدارة قيد التنفيذ في هذه القناة.');
      if (command === 'مسح') {
        if (!canClear(message)) return reply(message, 'أحتاج صلاحيات قراءة سجل الرسائل وإدارتها وإرسال الردود.');
        await begin(message, key);
        return true;
      }
      requests.set(key, { busy: true });
      try {
        if (command === 'فتح') await unlockChannel(message, db, config.OWNER_ID);
        else await lockChannel(message, db, config.OWNER_ID);
        return true;
      } finally {
        requests.delete(key);
      }
    }
    if (!request) return;
    const text = commandText(message.content);
    if (!request.prompt || request.busy || request.command.author.id !== message.author.id ||
        Date.now() >= request.expires || !text ||
        (message.reference?.messageId && message.reference.messageId !== request.prompt.id)) return;

    const cancel = text === 'إلغاء' || text === 'الغاء';
    const digits = text.replace(/[٠-٩۰-۹]/gu, digit => String(digit.codePointAt(0) - (digit >= '۰' ? 0x06f0 : 0x0660)));
    if (!cancel && !/^[+-]?[\d.٫]+$/u.test(digits)) return;
    if (!cancel && !/^(?:[1-9]\d?|100)$/u.test(digits)) {
      return request.prompt.edit({ content: 'العدد غير صالح. أرسل عددًا صحيحًا من 1 إلى 100 أو اكتب «إلغاء».', allowedMentions });
    }
    // نحجز الطلب قبل أول انتظار حتى لا يؤدّي إرسال الرقم مرتين إلى مسحين.
    request.busy = true;
    clearTimeout(request.timer);
    try {
      if (cancel) await finish(request.prompt, 'أُلغي المسح. لم تُحذف أي رسالة.');
      else await clearMessages(request, message, Number(digits), config.OWNER_ID, allowed);
      return true;
    } finally {
      requests.delete(key);
    }
  };
}

module.exports = { createAdminMessages };
