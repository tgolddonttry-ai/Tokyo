const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ModalBuilder, LabelBuilder, TextInputBuilder,
  TextInputStyle, MessageFlags, PermissionFlagsBits: P, escapeMarkdown
} = require('discord.js');
const { canManageBot, adminOnly } = require('../utils/adminCommand');
const { createEmbed } = require('../utils/embed');
const { checkContent } = require('../utils/moderationReasons');

const prefix = 'nexus:idea:';
const cooldown = 5 * 60 * 1000;
const submitting = new Set();
const updates = new Map();
const noMentions = { parse: [] };

function setupSuggestions(db) {
  // نص الاقتراح يبقى في بطاقة ديسكورد وحدها.
  db.exec(`
    CREATE TABLE IF NOT EXISTS suggestion_panels (
      guild_id TEXT NOT NULL,
      channel_id TEXT NOT NULL,
      message_id TEXT PRIMARY KEY
    );
    CREATE TABLE IF NOT EXISTS suggestions (
      guild_id TEXT NOT NULL,
      channel_id TEXT NOT NULL,
      message_id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      state TEXT NOT NULL DEFAULT 'open' CHECK(state IN ('open', 'accept', 'reject'))
    );
    CREATE INDEX IF NOT EXISTS suggestion_history ON suggestions(guild_id, user_id, created_at);
    CREATE TABLE IF NOT EXISTS suggestion_votes (
      guild_id TEXT NOT NULL,
      message_id TEXT NOT NULL REFERENCES suggestions(message_id) ON DELETE CASCADE,
      user_id TEXT NOT NULL,
      vote TEXT NOT NULL CHECK(vote IN ('yes', 'no')),
      PRIMARY KEY(guild_id, message_id, user_id)
    );
  `);
}

function button(action, label, style, disabled = false) {
  return new ButtonBuilder().setCustomId(prefix + action).setStyle(style).setLabel(label).setDisabled(disabled);
}

function panelView(config) {
  const card = createEmbed(config)
    .setTitle('💡 شاركنا فكرتك')
    .setDescription('وش نقدر نضيف أو نطوّر في **Tokyo Ghoul**؟\nاكتب فكرتك ووضّح كيف بتفيد الأعضاء.')
    .addFields(
      { name: 'النشر', value: 'يظهر اسمك واقتراحك هنا. تقدر تنشر اقتراحًا كل 5 دقائق.' },
      { name: 'التصويت', value: 'اختر «أؤيد» أو «لا أؤيد». اضغط اختيارك مرة ثانية لسحب صوتك. ينتهي التصويت بقرار الإدارة.' }
    );
  return {
    embeds: [card], allowedMentions: noMentions,
    components: [new ActionRowBuilder().addComponents(button('open', 'إرسال اقتراح', ButtonStyle.Primary))]
  };
}

function controls(state, yes, no) {
  const closed = state !== 'open';
  const row = new ActionRowBuilder().addComponents(
    button('yes', 'أؤيد · ' + yes, ButtonStyle.Primary, closed),
    button('no', 'لا أؤيد · ' + no, ButtonStyle.Secondary, closed)
  );
  if (state !== 'reject') row.addComponents(button('accept', closed ? 'تم القبول' : 'قبول', ButtonStyle.Success, closed));
  if (state !== 'accept') row.addComponents(button('reject', closed ? 'تم الرفض' : 'رفض', ButtonStyle.Danger, closed));
  return [row];
}

function tell(interaction, content) {
  return interaction.reply({ content, flags: MessageFlags.Ephemeral, allowedMentions: noMentions });
}

function showForm(interaction, formId) {
  const field = new TextInputBuilder().setCustomId('idea').setStyle(TextInputStyle.Paragraph)
    .setRequired(true).setMinLength(5).setMaxLength(800).setPlaceholder('أقترح لقاءً أسبوعيًا للترحيب بالأعضاء الجدد.');
  const modal = new ModalBuilder().setCustomId(formId).setTitle('اقتراح جديد')
    .addLabelComponents(new LabelBuilder().setLabel('ما فكرتك؟')
      .setDescription('يظهر اسمك واقتراحك في هذا الروم. تجنّب الروابط والمنشن.').setTextInputComponent(field));
  return interaction.showModal(modal);
}

async function submit(interaction, { db, config, filter }) {
  const { user, guildId, channel, guild } = interaction;
  const text = interaction.fields.getTextInputValue('idea').replace(/\p{Bidi_Control}/gu, '').trim();
  if (text.length > 800 || text.replace(/[\p{Default_Ignorable_Code_Point}\s]/gu, '').length < 5 ||
      !/[\p{L}\p{N}]/u.test(text)) return tell(interaction, 'اكتب فكرة واضحة من 5 إلى 800 حرف.');
  if (/@(?:everyone|here)|<(?:@[!&]?|#)\d+>/iu.test(text.normalize('NFKC').replace(/\p{Cf}/gu, ''))) {
    return tell(interaction, 'احذف المنشن من اقتراحك ثم حاول من جديد.');
  }
  const result = checkContent([{ content: text }], filter);
  if (result.link || result.image) return tell(interaction, 'احذف الروابط والصور قبل نشر الاقتراح.');
  if (result.word) return tell(interaction, 'لم يُنشر الاقتراح لوجود كلمة بدون تشفير «' + result.words[0] + '».');
  if (!channel.permissionsFor(guild.members.me)?.has([P.ViewChannel, P.SendMessages, P.EmbedLinks])) {
    return tell(interaction, 'البوت لا يستطيع نشر البطاقات في هذا الروم الآن.');
  }

  const key = guildId + ':' + user.id;
  if (submitting.has(key)) return tell(interaction, 'يجري نشر اقتراحك السابق.');
  const latest = db.prepare('SELECT MAX(created_at) AS last FROM suggestions WHERE guild_id = ? AND user_id = ?')
    .get(guildId, user.id);
  const next = latest.last + cooldown;
  if (next > Date.now()) return tell(interaction, 'تقدر تضيف اقتراحًا جديدًا <t:' + Math.ceil(next / 1000) + ':R>.');

  submitting.add(key);
  try {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const card = createEmbed(config).setTitle('💡 اقتراح من المجتمع')
      .setDescription(escapeMarkdown(text, { spoiler: false, heading: true, maskedLink: true }))
      .addFields({ name: 'صاحب الاقتراح', value: '<@' + user.id + '>' }).setTimestamp();
    const message = await channel.send({ embeds: [card], components: controls('open', 0, 0), allowedMentions: noMentions });
    try {
      db.prepare(`INSERT INTO suggestions(guild_id, channel_id, message_id, user_id, created_at)
        VALUES (?, ?, ?, ?, ?)`).run(guildId, channel.id, message.id, user.id, Date.now());
    } catch (error) {
      await message.delete();
      throw error;
    }
    return await interaction.editReply('نُشر [اقتراحك](' + message.url + ') وبدأ التصويت.');
  } finally {
    submitting.delete(key);
  }
}

async function changeCard(interaction, db, action) {
  const { guildId, channelId, message, user } = interaction;
  const key = [guildId, message.id];
  const idea = db.prepare('SELECT state FROM suggestions WHERE guild_id = ? AND message_id = ? AND channel_id = ?')
    .get(...key, channelId);
  if (!idea) return 'هذا الاقتراح غير متاح.';
  if (idea.state !== 'open') return 'انتهى التصويت على هذا الاقتراح.';

  const deciding = action === 'accept' || action === 'reject';
  const counts = db.prepare(`SELECT total(vote = 'yes') AS yes, total(vote = 'no') AS no
    FROM suggestion_votes WHERE guild_id = ? AND message_id = ?`).get(...key);
  const previous = db.prepare('SELECT vote FROM suggestion_votes WHERE guild_id = ? AND message_id = ? AND user_id = ?')
    .get(...key, user.id)?.vote;
  const remove = action === previous;
  if (!deciding) {
    if (previous) counts[previous]--;
    if (!remove) counts[action]++;
  }

  // إذا تعذّر تعديل البطاقة تبقى الأصوات والنتيجة كما كانت.
  const row = controls(deciding ? action : 'open', counts.yes, counts.no);
  await message.edit({ components: row, allowedMentions: noMentions });
  if (deciding) {
    db.prepare('UPDATE suggestions SET state = ? WHERE guild_id = ? AND message_id = ?').run(action, ...key);
    return action === 'accept' ? 'قُبل الاقتراح وأُغلق التصويت.' : 'رُفض الاقتراح وأُغلق التصويت.';
  }
  if (remove) {
    db.prepare('DELETE FROM suggestion_votes WHERE guild_id = ? AND message_id = ? AND user_id = ?').run(...key, user.id);
    return 'سُحب صوتك.';
  }
  db.prepare(`INSERT INTO suggestion_votes(guild_id, message_id, user_id, vote) VALUES (?, ?, ?, ?)
    ON CONFLICT(guild_id, message_id, user_id) DO UPDATE SET vote = excluded.vote`).run(...key, user.id, action);
  return previous ? 'تم تغيير صوتك.' : 'تم تسجيل صوتك.';
}

async function handleSuggestion(interaction, context) {
  const { config, db } = context;
  const { message, guildId, channelId, customId, user } = interaction;
  if (interaction.applicationId !== config.CLIENT_ID || guildId !== config.GUILD_ID || !interaction.guild ||
      !interaction.member || user.bot || interaction.channel?.id !== channelId ||
      message?.author?.id !== config.CLIENT_ID || message.channelId !== channelId || message.guildId !== guildId) return;

  const formId = prefix + 'submit:' + message.id + ':' + user.id;
  const buttonClick = interaction.isButton();
  if ((buttonClick && customId === prefix + 'open') || (interaction.isModalSubmit() && customId === formId)) {
    const panel = db.prepare('SELECT 1 FROM suggestion_panels WHERE guild_id = ? AND channel_id = ? AND message_id = ?')
      .get(guildId, channelId, message.id);
    if (!panel) return tell(interaction, 'هذه اللوحة غير متاحة.');
    return buttonClick ? showForm(interaction, formId) : submit(interaction, context);
  }
  if (!buttonClick || !customId.startsWith(prefix)) return;
  const action = customId.slice(prefix.length);
  if (!['accept', 'reject', 'yes', 'no'].includes(action)) return;
  if ((action === 'accept' || action === 'reject') && !canManageBot(interaction, config)) {
    return tell(interaction, adminOnly);
  }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  // نحدّث البطاقة بالترتيب كي لا يطغى تصويت متزامن على قرار أو صوت آخر.
  const previous = updates.get(message.id) || Promise.resolve();
  const next = previous.catch(() => {}).then(() => changeCard(interaction, db, action));
  updates.set(message.id, next);
  try {
    await interaction.editReply(await next);
  } finally {
    if (updates.get(message.id) === next) updates.delete(message.id);
  }
}

module.exports = { setupSuggestions, panelView, handleSuggestion };
