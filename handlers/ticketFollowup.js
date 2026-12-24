const { ChannelType, PermissionFlagsBits: P, RESTJSONErrorCodes } = require('discord.js');
const { reminderMs, waitingText } = require('../config/tickets');
const quickReplies = require('../config/quickReplies');
const { byChannel, pendingTickets, markAnswered, finish } = require('../utils/ticketStore');
const { staffIds, isStaff, botCan } = require('../utils/ticketPermissions');
const { isTicketBusy } = require('./tickets');
const { logError } = require('../utils/errors');

function human(message) {
  return message.author && !message.author.bot && !message.webhookId && !message.system && !message.partial;
}

async function supportMessage(message, ticket, config) {
  if (!human(message) || message.author.id === ticket.user_id) return false;
  const guild = message.guild;
  if (message.author.id === config.OWNER_ID || message.author.id === guild.ownerId) return true;
  let member = message.member;
  if (!member && guild.members.fetch) {
    try {
      member = await guild.members.fetch(message.author.id);
    } catch (error) {
      if (error.code !== RESTJSONErrorCodes.UnknownMember) throw error;
    }
  }
  return isStaff({ guildId: guild.id, user: message.author, member }, ticket, config);
}

async function handleTicketMessage(message, { db, config }) {
  if (!human(message) || message.guildId !== config.GUILD_ID || !message.guild ||
      message.channel?.type !== ChannelType.GuildText || !message.channel.id) return false;
  const ticket = byChannel(db, message.guildId, message.channel.id);
  if (!ticket || ticket.staff_replied_at !== null) return false;
  if (message.author.id !== ticket.user_id) {
    if (await supportMessage(message, ticket, config) && db.open) {
      markAnswered(db, ticket, message.createdTimestamp);
    }
    return false;
  }
  if (ticket.waiting_sent_at !== null ||
      !botCan(message.channel, [P.ViewChannel, P.ReadMessageHistory, P.SendMessages])) return false;

  // نحجز الرد قبل الإرسال كي لا تتكرر رسالة الانتظار عند وصول رسالتين معًا.
  const time = Date.now();
  const result = db.prepare(`UPDATE tickets SET waiting_sent_at = ?
    WHERE id = ? AND waiting_sent_at IS NULL AND staff_replied_at IS NULL AND closed_at IS NULL`)
    .run(time, ticket.id);
  if (!result.changes) return false;
  try {
    await message.reply({
      content: waitingText, allowedMentions: { parse: [], repliedUser: false },
      failIfNotExists: true, nonce: 'nxc-wait-' + ticket.id, enforceNonce: true
    });
    return true;
  } catch (error) {
    if (db.open) db.prepare('UPDATE tickets SET waiting_sent_at = NULL WHERE id = ? AND waiting_sent_at = ?')
      .run(ticket.id, time);
    throw error;
  }
}

// نفحص ما بعد آخر تنبيه فقط حتى لا نطلب حضور الدعم لو رد أثناء انقطاع البوت.
async function findResponse(channel, ticket, config) {
  const boundary = BigInt(ticket.last_reminder_id || ticket.control_id);
  let before;
  for (;;) {
    const page = await channel.messages.fetch({ limit: 100, before, cache: false });
    let oldest;
    for (const message of page.values()) {
      const id = BigInt(message.id);
      if (oldest === undefined || id < oldest) oldest = id;
      if (id <= boundary || message.webhookId) continue;
      const quick = message.author?.id === config.CLIENT_ID && quickReplies.some(item => item.text === message.content);
      if (quick || await supportMessage(message, ticket, config)) return message;
    }
    if (page.size < 100 || oldest <= boundary) return null;
    if (before && oldest >= BigInt(before)) throw new Error('تعذّرت متابعة سجل التذكرة.');
    before = oldest.toString();
  }
}

async function inspectTicket(context, guild, ticket, now, active) {
  const { db, config } = context;
  if (isTicketBusy(ticket)) return;
  const channel = await guild.channels.fetch(ticket.channel_id);
  if (!channel || channel.guild.id !== guild.id || channel.id !== ticket.channel_id ||
      channel.type !== ChannelType.GuildText || !botCan(channel, [P.ViewChannel, P.ReadMessageHistory])) return;
  const response = await findResponse(channel, ticket, config);
  if (!db.open || !active()) return;
  if (response) {
    markAnswered(db, ticket, response.createdTimestamp);
    return;
  }
  if (ticket.next_reminder_at > now || isTicketBusy(ticket) || !botCan(channel, [P.SendMessages])) return;
  const canMention = botCan(channel, [P.MentionEveryone]);
  const roles = staffIds(ticket).filter(id => {
    const role = guild.roles.cache.get(id);
    return role && id !== guild.id && !role.managed && (role.mentionable || canMention);
  });
  if (!roles.length) return;

  // إعادة فحص التذكرة بعد انتظار Discord والحجز في خطوة واحدة.
  const next = now + reminderMs;
  const claimed = db.prepare(`UPDATE tickets SET next_reminder_at = ?
    WHERE id = ? AND closed_at IS NULL AND staff_replied_at IS NULL AND next_reminder_at = ?`)
    .run(next, ticket.id, ticket.next_reminder_at);
  if (!claimed.changes) return;
  const number = String(ticket.id).padStart(4, '0');
  try {
    const sent = await channel.send({
      content: '🔔 **تذكير لفريق الدعم الفني**  •  تذكرة #' + number + '\n' +
        roles.map(id => '<@&' + id + '>').join(' ') +
        '\nصاحب التذكرة ما زال بانتظار الرد. نرجو حضور أحدكم لمساعدته، يعطيكم العافية 💜',
      allowedMentions: { parse: [], roles },
      nonce: 'nxc-r-' + ticket.id.toString(36) + '-' + ticket.next_reminder_at.toString(36),
      enforceNonce: true
    });
    if (db.open) db.prepare('UPDATE tickets SET last_reminder_id = ? WHERE id = ? AND next_reminder_at = ?')
      .run(sent.id, ticket.id, next);
  } catch (error) {
    if (db.open) db.prepare('UPDATE tickets SET next_reminder_at = ? WHERE id = ? AND next_reminder_at = ?')
      .run(ticket.next_reminder_at, ticket.id, next);
    throw error;
  }
}

async function checkReminders(context, now = Date.now(), active = () => true, reconcile = false) {
  const { client, config, db } = context;
  const guild = client.guilds.cache.get(config.GUILD_ID);
  if (!active() || !guild || guild.available === false || !db.open) return;
  for (const ticket of pendingTickets(db, guild.id, reconcile ? Number.MAX_SAFE_INTEGER : now)) {
    if (!db.open || !active()) return;
    try {
      await inspectTicket(context, guild, ticket, now, active);
    } catch (error) {
      if (!db.open) return;
      if (error.code === RESTJSONErrorCodes.UnknownChannel) finish(db, ticket, null);
      else logError('متابعة التذكرة #' + ticket.id, error);
    }
  }
}

function startReminders(context, isActive) {
  let running = false;
  let stopped = false;
  let reconcile = true;
  const active = () => !stopped && isActive() && context.client.isReady();
  async function tick() {
    if (running || !active()) return;
    running = true;
    try {
      await checkReminders(context, Date.now(), active, reconcile);
      reconcile = false;
    } catch (error) {
      logError('تنبيهات التذاكر', error);
    } finally {
      running = false;
    }
  }
  // مؤقت واحد للسيرفر، لا ننشئ مؤقتًا دائمًا لكل تذكرة.
  const timer = setInterval(tick, 10000);
  timer.unref();
  queueMicrotask(tick);
  return () => {
    stopped = true;
    clearInterval(timer);
  };
}

module.exports = { handleTicketMessage, checkReminders, startReminders };
