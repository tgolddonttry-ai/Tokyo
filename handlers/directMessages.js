const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, TextDisplayBuilder, userMention
} = require('discord.js');

const prefix = 'nexus:dm:';
const bulkDisabled = 'الإرسال الجماعي عبر الخاص متوقف. استخدم /say لنشر إعلان في روم السيرفر.';
const needsConsent = 'لا توجد موافقة سارية من العضو. يمكنك نشر لوحة الموافقة عبر /dm في روم السيرفر.';

function button(action, label, style, guildId) {
  return new ButtonBuilder().setCustomId(prefix + action + ':' + guildId).setLabel(label).setStyle(style);
}

function consentPanel(guildId) {
  return {
    content: '**رسائل إدارة السيرفر الخاصة**\n' +
      'الموافقة اختيارية وتسمح للإدارة بمحاولة إرسال رسالة خاصة واحدة إليك عبر البوت. ' +
      'يمكنك إلغاء الموافقة هنا قبل الإرسال. لن يتكرر الإرسال تلقائيًا إذا تعذّر التسليم.',
    components: [new ActionRowBuilder().addComponents(
      button('approve', 'أوافق على رسالة واحدة', ButtonStyle.Primary, guildId),
      button('mute', 'إلغاء الموافقة', ButtonStyle.Secondary, guildId)
    )],
    allowedMentions: { parse: [] }
  };
}

async function preference(interaction, { db, config }) {
  if (interaction.message?.author?.id !== config.CLIENT_ID || interaction.user.bot) return;
  const guildId = config.GUILD_ID;
  const userId = interaction.user.id;
  const approve = interaction.customId === prefix + 'approve:' + guildId && interaction.guildId === guildId;
  const mute = interaction.customId === prefix + 'mute:' + guildId;
  if (!approve && !mute) {
    // زر الاستئناف القديم في الخاص لا يمنح موافقة فردية.
    return interaction.reply({ content: 'هذا الزر قديم. استخدم لوحة الموافقة داخل السيرفر.', flags: MessageFlags.Ephemeral });
  }
  if (approve) {
    // لا تلغي الموافقة الفردية انسحاب العضو السابق من الرسائل الجماعية.
    db.prepare('INSERT OR IGNORE INTO dm_opt_in (guild_id, user_id) VALUES (?, ?)').run(guildId, userId);
  } else {
    db.transaction(() => {
      db.prepare('DELETE FROM dm_opt_in WHERE guild_id = ? AND user_id = ?').run(guildId, userId);
      db.prepare('INSERT OR IGNORE INTO dm_opt_out (guild_id, user_id) VALUES (?, ?)').run(guildId, userId);
    })();
  }
  return interaction.reply({
    content: approve ? 'وافقت على محاولة واحدة فقط. يمكنك إلغاء الموافقة من اللوحة قبل الإرسال.' : 'أوقفت الرسائل الخاصة من إدارة السيرفر.',
    flags: MessageFlags.Ephemeral
  });
}

function pauseNotice(until) {
  return 'أوقف البوت محاولات الخاص حتى <t:' + Math.ceil(until / 1000) + ':F> على الأقل بسبب قيود Discord. ' +
    'إذا ظهرت حالة Quarantined في بوابة المطورين، فقد يمنع Discord مراسلة أشخاص جدد. ' +
    'انتظر رفع القيد أو اطلب مراجعة من دعم Discord. لن يعيد البوت المحاولة تلقائيًا.';
}

function unavailableReason({ db, config, sendingDm }, target) {
  const pause = db.prepare('SELECT until_ms FROM dm_cooldown WHERE application_id = ?').get(config.CLIENT_ID);
  if (pause?.until_ms > Date.now()) return pauseNotice(pause.until_ms);
  if (sendingDm) return 'توجد محاولة إرسال قيد التنفيذ. لم تُرسل هذه الرسالة.';
  const approved = db.prepare('SELECT 1 FROM dm_opt_in WHERE guild_id = ? AND user_id = ?').get(config.GUILD_ID, target);
  if (!approved) return needsConsent;
}

function failureNotice(error, { db, config }) {
  const code = Number(error.code);
  const restricted = code === 40003 || code === 40004 ||
    /quarantin|anti[- ]?spam|flagged for spam|restricted from sending (?:DMs|direct messages)/i.test(error.rawError?.message || error.message);
  if (restricted || error.status === 429 || code === 40062 || error.name?.startsWith('RateLimitError')) {
    // مهلة محلية محافظة لا تعني أن Discord رفع القيد، ولا تجدول إعادة محاولة.
    const retryMs = error.retryAfter ?? Number(error.rawError?.retry_after) * 1000;
    const delay = Math.max(restricted ? 86_400_000 : 60_000, Number.isFinite(retryMs) ? retryMs : 0);
    const until = Date.now() + Math.ceil(delay);
    db.prepare('INSERT OR REPLACE INTO dm_cooldown (application_id, until_ms) VALUES (?, ?)').run(config.CLIENT_ID, until);
    return pauseNotice(until);
  }
  if (code === 50007 || code === 50278) {
    return 'رفض Discord تسليم الرسالة. قد تمنعها إعدادات الخصوصية أو قيود البوت أو مغادرة السيرفر. ' +
      'لن يكرر البوت المحاولة. إذا كانت حالة البوت Quarantined، فرفع القيد بيد Discord وحده.';
  }
  return 'تعذّر تأكيد تسليم الرسالة. لن يعيد البوت المحاولة تلقائيًا.';
}

// نحدّد المستلم وحده لمنع أي تنبيهات إضافية من النص.
function recipientMessage(id, text, guildId) {
  const content = userMention(id) + '\n' + text;
  const allowedMentions = { parse: [], users: [id] };
  const components = [new ActionRowBuilder().addComponents(
    button('mute', 'إلغاء أي موافقة سارية', ButtonStyle.Secondary, guildId)
  )];
  if (content.length <= 2000) return { content, allowedMentions, components };
  components.unshift(new TextDisplayBuilder().setContent(content));
  return { flags: MessageFlags.IsComponentsV2, components, allowedMentions };
}

async function handleDirectMessage(interaction, context) {
  if (interaction.isButton()) {
    // أزرار التأكيد والإلغاء والإيقاف القديمة لا تبدأ أي إرسال.
    return interaction.update({ content: bulkDisabled, components: [] });
  }
  if (!interaction.isModalSubmit()) return;
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  if (interaction.customId === prefix + 'compose:all') return interaction.editReply(bulkDisabled);
  const target = /^nexus:dm:compose:([1-9]\d{16,19})$/.exec(interaction.customId)?.[1];
  if (!target) return interaction.editReply('معرّف العضو غير صالح.');
  const text = interaction.fields.getTextInputValue('content').trim();
  if (!text || text.length > 2000) return interaction.editReply('اكتب رسالة من حرف واحد إلى 2000 حرف.');
  const reason = unavailableReason(context, target);
  if (reason) return interaction.editReply(reason);

  let recipient;
  try {
    recipient = await interaction.guild.members.fetch({ user: target, force: true });
  } catch {
    return interaction.editReply('تعذر العثور على العضو في السيرفر.');
  }
  if (recipient?.id !== target || recipient.user.bot) return interaction.editReply('اختر عضوًا من السيرفر غير البوتات.');

  // يمكن أن يسحب العضو موافقته أثناء جلب بياناته. نستهلك الموافقة قبل الإرسال حتى عند الفشل.
  const blocked = unavailableReason(context, target);
  if (blocked) return interaction.editReply(blocked);
  const { db, config } = context;
  const consumed = db.prepare('DELETE FROM dm_opt_in WHERE guild_id = ? AND user_id = ?').run(config.GUILD_ID, target);
  if (!consumed.changes) return interaction.editReply(needsConsent);

  context.sendingDm = true;
  try {
    await recipient.send({ ...recipientMessage(target, text, config.GUILD_ID), nonce: interaction.id, enforceNonce: true });
  } catch (error) {
    return interaction.editReply(failureNotice(error, context));
  } finally {
    context.sendingDm = false;
  }
  return interaction.editReply('تم إرسال الرسالة إلى <@' + target + '>.');
}

module.exports = { consentPanel, unavailableReason, bulkDisabled, handleDirectMessage, preference };
