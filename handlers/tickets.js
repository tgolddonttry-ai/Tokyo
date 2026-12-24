const {
  ActionRowBuilder, StringSelectMenuBuilder, ChannelType, MessageFlags, PermissionFlagsBits: P, RESTJSONErrorCodes
} = require('discord.js');
const { canManageBot, adminOnly } = require('../utils/adminCommand');
const { types, ids } = require('../config/tickets');
const { byUser, byChannel, reserve, finish, markAnswered } = require('../utils/ticketStore');
const { TicketError, staffIds, checkRole, checkCategory, checkLog, isStaff, botCan, ticketPermissions } = require('../utils/ticketPermissions');
const { inCategoryQueue, temporaryCategory, removeIfEmpty } = require('./ticketCategories');
const { controlView, logView } = require('../utils/ticketViews');
const { saveTranscript } = require('../utils/transcript');
const { logError } = require('../utils/errors');
const { openingCard, openingHint, claimedCard } = require('../utils/ticketCard');
const quickReplies = require('../config/quickReplies');

const busy = new Set();

function checkSend(channel) {
  if (!botCan(channel, [P.ViewChannel, P.SendMessages])) {
    throw new TicketError('راجع صلاحيات البوت لعرض التذكرة وإرسال الرسائل فيها ثم أعد المحاولة.');
  }
}

function channelName(kind, ticketId) {
  const label = types.find(type => type.value === kind)?.label || 'تذكرة';
  const name = label.normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '');
  return name + '-' + String(ticketId).padStart(4, '0');
}

async function fetchExisting(guild, db, ticket) {
  if (!ticket.channel_id) {
    // استرداد القناة إذا انقطع الاتصال بعد إنشائها وقبل حفظ معرّفها
    const channels = await guild.channels.fetch();
    const found = channels.find(channel => channel?.type === ChannelType.GuildText &&
      channel.parentId === ticket.category_id && channel.topic === ticket.marker);
    if (found) return found;
    finish(db, ticket, null);
    return null;
  }
  try {
    return await guild.channels.fetch(ticket.channel_id, { force: true });
  } catch (error) {
    // لا نعامل خطأ الشبكة أو الصلاحيات كحذف للقناة
    if (error.code !== RESTJSONErrorCodes.UnknownChannel) throw error;
    finish(db, ticket, null);
    return null;
  }
}

async function openTicket(interaction, { db, config }) {
  const { guild, user } = interaction;
  const panel = db.prepare('SELECT * FROM ticket_panels WHERE guild_id = ? AND channel_id = ? AND message_id = ?')
    .get(guild.id, interaction.channelId, interaction.message.id);
  const kind = interaction.customId === ids.open ? 'support' : interaction.values[0];
  if (!panel || !types.some(type => type.value === kind)) {
    throw new TicketError('هذه اللوحة أو الفئة غير متاحة. تواصل مع المالك.');
  }

  let ticket = byUser(db, guild.id, user.id);
  let channel = ticket && await fetchExisting(guild, db, ticket);
  if (channel && ticket.control_id) {
    return interaction.editReply('لديك تذكرة مفتوحة بالفعل <#' + channel.id + '>.');
  }
  if (!channel) {
    await inCategoryQueue(guild, async () => {
      for (const id of staffIds(panel)) checkRole(guild, guild.roles.cache.get(id));
      let category;
      ticket = null;
      try {
        category = await temporaryCategory(guild, panel, { db, config });
        const permissions = checkCategory(category, guild);
        ticket = reserve(db, panel, user.id, kind, category.id);
        channel = await guild.channels.create({
          name: channelName(kind, ticket.id),
          type: ChannelType.GuildText,
          parent: category.id,
          topic: ticket.marker,
          permissionOverwrites: ticketPermissions(ticket, config, permissions),
          reason: 'فتح تذكرة رقم ' + ticket.id
        });
      } catch (error) {
        const denied = [RESTJSONErrorCodes.MissingAccess, RESTJSONErrorCodes.MissingPermissions].includes(error.code);
        // عند انقطاع الشبكة قد تكون القناة أُنشئت فعلًا. نستعيدها بعلامتها في المحاولة التالية.
        const rejected = denied || error.status === 400 || error.code === RESTJSONErrorCodes.UnknownChannel;
        if (ticket && rejected) finish(db, ticket, null);
        if (category && (!ticket || rejected)) await removeIfEmpty(guild, db, category.id);
        if (denied) throw new TicketError('رفض ديسكورد إنشاء التذكرة. راجع صلاحيات البوت لإدارة التصنيفات والرومات.');
        throw error;
      }
    });
  }
  if (!ticket.channel_id) {
    db.prepare('UPDATE tickets SET channel_id = ? WHERE id = ?').run(channel.id, ticket.id);
    ticket.channel_id = channel.id;
  }
  checkSend(channel);
  const canMention = botCan(channel, [P.MentionEveryone]);
  const roles = staffIds(ticket).filter(id => {
    const staff = guild.roles.cache.get(id);
    checkRole(guild, staff);
    return staff.mentionable || canMention;
  });

  // نسمح بمنشن الرتب المختارة وصاحب التذكرة فقط
  const card = controlView(ticket);
  card.content = '💜 أهلًا <@' + user.id + '>، تفضّل، كيف نقدر نخدمك؟';
  if (roles.length) card.content += '\n' + roles.map(id => '<@&' + id + '>').join(' ');
  card.allowedMentions = { parse: [], roles, users: [user.id] };
  const type = types.find(option => option.value === ticket.kind) || types[0];
  const number = String(ticket.id).padStart(4, '0');
  const description = type.label + ' #' + number + ' • ' + openingHint;
  const displayName = interaction.member.displayName || user.username;
  const avatarURL = interaction.member.displayAvatarURL?.({ extension: 'png', forceStatic: true, size: 256 });
  if (botCan(channel, [P.AttachFiles])) {
    try {
      const image = await openingCard({ number, label: type.label, emoji: type.emoji, displayName, avatarURL, createdAt: ticket.created_at });
      card.files = [{ attachment: image, name: 'ticket-' + number + '.png', description }];
    } catch (error) {
      logError('رسم بطاقة التذكرة', error);
    }
  }
  if (!card.files) card.content += '\n' + description;
  card.nonce = 'nxc-ticket-' + ticket.id;
  card.enforceNonce = true;
  const message = await channel.send(card);
  db.prepare('UPDATE tickets SET control_id = ? WHERE id = ?').run(message.id, ticket.id);
  await interaction.editReply('تم فتح تذكرتك <#' + channel.id + '>.');
}

async function claimTicket(interaction, ticket, { db, config }) {
  if (!isStaff(interaction, ticket, config)) throw new TicketError('الاستلام مخصّص لفريق الدعم.');
  if (ticket.claimed_by) throw new TicketError('استلم التذكرة <@' + ticket.claimed_by + '> مسبقًا.');
  checkSend(interaction.channel);
  const result = db.prepare('UPDATE tickets SET claimed_by = ? WHERE id = ? AND claimed_by IS NULL AND closed_at IS NULL')
    .run(interaction.user.id, ticket.id);
  if (!result.changes) throw new TicketError('هذه التذكرة لم تعد متاحة للاستلام.');
  ticket.claimed_by = interaction.user.id;
  try {
    await interaction.message.edit(controlView(ticket));
  } catch (error) {
    db.prepare('UPDATE tickets SET claimed_by = NULL WHERE id = ?').run(ticket.id);
    throw error;
  }
  const displayName = interaction.member.displayName || interaction.user.username;
  const notice = 'استلم التذكرة <@' + ticket.claimed_by + '> وراح يساعدك.';
  let sent = false;
  if (botCan(interaction.channel, [P.AttachFiles])) {
    try {
      const image = await claimedCard({ displayName, createdAt: Date.now() });
      await interaction.channel.send({ files: [{ attachment: image, name: 'claimed.png', description: 'استلم التذكرة ' + displayName }] });
      sent = true;
    } catch (error) {
      logError('بطاقة استلام التذكرة', error);
    }
  }
  if (!sent) await interaction.channel.send({ content: notice, allowedMentions: { parse: [] } });
  await interaction.editReply('تم استلام التذكرة باسمك.');
}

async function quickReply(interaction, ticket, { config, db }) {
  if (!isStaff(interaction, ticket, config)) throw new TicketError('الردود الجاهزة لفريق الدعم فقط.');
  checkSend(interaction.channel);
  if (interaction.customId === ids.quickReply) {
    const menu = new StringSelectMenuBuilder().setCustomId(ids.sendReply)
      .setPlaceholder('اختر ردًا لإرساله')
      .addOptions(quickReplies.map(item => ({ label: item.label, value: item.value, description: item.text.slice(0, 100) })));
    return interaction.editReply({ content: 'اختر الرد الذي تريد نشره في هذه التذكرة.', components: [new ActionRowBuilder().addComponents(menu)] });
  }
  const item = quickReplies.find(option => option.value === interaction.values[0]);
  if (!item) throw new TicketError('هذا الرد غير متاح حاليًا.');
  await interaction.channel.send({ content: item.text, allowedMentions: { parse: [] } });
  if (interaction.user.id !== ticket.user_id) markAnswered(db, ticket);
  return interaction.editReply('تم إرسال الرد داخل التذكرة.');
}

async function latestMessage(channel) {
  const page = await channel.messages.fetch({ limit: 1, cache: false });
  return page.keys().next().value;
}

async function archiveAndClose(guild, channel, ticket, closerId, { db, config }) {
  if (channel?.type !== ChannelType.GuildText || channel.guild.id !== config.GUILD_ID ||
      channel.id !== ticket.channel_id || ticket.guild_id !== guild.id) {
    throw new TicketError('تعذّر التحقق من روم التذكرة.');
  }
  if (!botCan(channel, [P.ViewChannel, P.ReadMessageHistory, P.ManageChannels])) {
    throw new TicketError('تعذر الإغلاق. راجع صلاحية قراءة سجل الرسائل وإدارة القناة.');
  }
  if (ticket.log_id === channel.id) throw new TicketError('يجب أن تكون قناة اللوج منفصلة عن التذكرة.');
  ticket.closed_by = closerId;
  const latest = await latestMessage(channel);
  if (!latest) throw new TicketError('تعذرت قراءة رسائل التذكرة، لذلك لم تُحذف القناة.');
  const { files, messageCount } = await saveTranscript(channel, ticket, config);
  if (!messageCount || !files.length) throw new TicketError('السجل فارغ، لذلك لم تُحذف القناة.');

  // نتحقق من خصوصية روم اللوج عند كل إغلاق حتى لو تغيرت إعداداته
  const log = await guild.channels.fetch(ticket.log_id, { force: true });
  checkLog(log, staffIds(ticket), config);
  for (const [index, file] of files.entries()) {
    await log.send({
      embeds: [logView(config, ticket, messageCount, index + 1, files.length)],
      files: [file],
      allowedMentions: { parse: [] }
    });
  }
  await inCategoryQueue(guild, async () => {
    if (latest !== await latestMessage(channel)) {
      throw new TicketError('وصلت رسالة أثناء الحفظ. بقيت القناة مفتوحة، أعد الإغلاق لحفظ آخر الرسائل.');
    }
    // لا نحذف القناة إلا بعد نجاح الحفظ وإرسال جميع الأجزاء.
    await channel.delete('حُفظ سجل التذكرة #' + ticket.id + ' بطلب ' + ticket.closed_by);
    finish(db, ticket, ticket.closed_by);
    await removeIfEmpty(guild, db, ticket.temporary_category_id);
  });
}

async function closeTicket(interaction, ticket, { db, config }) {
  if (interaction.user.id !== ticket.user_id && !isStaff(interaction, ticket, config)) {
    throw new TicketError('الإغلاق متاح لصاحب التذكرة وفريق الدعم فقط.');
  }
  const { guild, channel } = interaction;
  await archiveAndClose(guild, channel, ticket, interaction.user.id, { db, config });
  await interaction.editReply('تم حفظ المحادثة وإغلاق التذكرة.').catch(error => {
    // قد تختفي رسالة التفاعل مع القناة المحذوفة.
    if (error.code !== RESTJSONErrorCodes.UnknownMessage) logError('رد الإغلاق', error);
  });
}

// يستخدم الإغلاق الجماعي نفس قفل التذكرة وخطوات الأرشفة التي يستخدمها زر الإغلاق.
async function closeFromBatch(guild, operator, item, context) {
  const { db, config } = context;
  if (guild.id !== config.GUILD_ID || !canManageBot(operator, config)) throw new TicketError(adminOnly);
  if (!item.channel_id) return 'skipped';
  const ticket = byChannel(db, guild.id, item.channel_id);
  if (!ticket || ticket.id !== item.id || !ticket.control_id || isTicketBusy(ticket)) return 'skipped';
  const key = guild.id + '/' + ticket.user_id;
  busy.add(key);
  try {
    let channel;
    try {
      channel = await guild.channels.fetch(ticket.channel_id, { force: true });
    } catch (error) {
      // حذف روم اللوج أو رفض قراءته لا يُعدّ حذفًا للتذكرة.
      if (error.code !== RESTJSONErrorCodes.UnknownChannel) throw error;
      finish(db, ticket, null);
      await inCategoryQueue(guild, () => removeIfEmpty(guild, db, ticket.temporary_category_id));
      return 'missing';
    }
    if (!channel || channel.topic !== ticket.marker) throw new TicketError('تغيّرت علامة روم التذكرة.');
    await archiveAndClose(guild, channel, ticket, operator.user.id, context);
    return 'closed';
  } finally {
    busy.delete(key);
  }
}

async function handleTicket(interaction, context) {
  if (!interaction.guild || interaction.message?.author?.id !== context.config.CLIENT_ID) return;
  const opening = interaction.customId === ids.open || interaction.customId === ids.menu;
  const ticket = opening ? null : byChannel(context.db, interaction.guildId, interaction.channelId);
  if (!opening && (!ticket || (interaction.customId !== ids.sendReply && interaction.message.id !== ticket.control_id))) {
    throw new TicketError('هذه التذكرة لم تعد متاحة.');
  }
  const key = interaction.guildId + '/' + (opening ? interaction.user.id : ticket.user_id);
  if (busy.has(key)) throw new TicketError('يجري تنفيذ طلب لهذه التذكرة. انتظر قليلًا.');
  busy.add(key);
  try {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    if (opening) return await openTicket(interaction, context);
    if ([ids.quickReply, ids.sendReply].includes(interaction.customId)) return await quickReply(interaction, ticket, context);
    if (interaction.customId === ids.claim) return await claimTicket(interaction, ticket, context);
    if (interaction.customId === ids.close) return await closeTicket(interaction, ticket, context);
  } finally {
    busy.delete(key);
  }
}

function isTicketBusy(ticket) {
  return busy.has(ticket.guild_id + '/' + ticket.user_id);
}

module.exports = { handleTicket, channelName, isTicketBusy, closeFromBatch };
