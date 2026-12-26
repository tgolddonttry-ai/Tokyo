const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, channelLink, messageLink
} = require('discord.js');
const { createEmbed } = require('../utils/embed');
const { GOAL, HOURS } = require('../utils/rewardStore');
const rules = require('../config/invites');
const { byUser } = require('../utils/ticketStore');

const prefix = 'nexus:reward:';
const noMentions = { parse: [] };

function rewardPanel(config) {
  const fill = text => text.replaceAll('{goal}', GOAL).replaceAll('{server}', config.NAME)
    .replaceAll('{days}', rules.FAKE_ACCOUNT_DAYS);
  const card = createEmbed(config)
    .setTitle(fill(rules.TITLE))
    .setDescription(fill(rules.DESCRIPTION))
    .addFields(rules.RULES.map(rule => ({ name: fill(rule.name), value: fill(rule.value) })))
    .setFooter({ text: 'رابطك وتقدّمك يظهران لك وحدك.' });
  const buttons = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(prefix + 'link').setStyle(ButtonStyle.Primary).setEmoji('🔗').setLabel('رابط دعوتي'),
    new ButtonBuilder().setCustomId(prefix + 'check').setStyle(ButtonStyle.Secondary).setEmoji('📊').setLabel('تحقّق من تقدّمي'),
    new ButtonBuilder().setCustomId(prefix + 'gift').setStyle(ButtonStyle.Success).setEmoji('🎁').setLabel('استلم هديتك')
  );
  return { embeds: [card], components: [buttons], allowedMentions: noMentions };
}

function ticketReply(db, guildId, userId) {
  const ticket = byUser(db, guildId, userId);
  const button = new ButtonBuilder().setStyle(ButtonStyle.Link).setEmoji('🎫');
  let content = `🎉 **مبروك! اكتملت دعواتك ${GOAL}/${GOAL}.**\n`;
  if (ticket?.channel_id) {
    content += 'اطلب هدية الدعوات من فريق الدعم في تذكرتك المفتوحة.';
    button.setLabel('تذكرتي').setURL(channelLink(ticket.channel_id, guildId));
  } else {
    const panel = db.prepare('SELECT channel_id, message_id FROM ticket_panels WHERE guild_id = ? ORDER BY rowid DESC LIMIT 1')
      .get(guildId);
    if (!panel) {
      return { content: content + 'افتح تذكرة دعم فني لطلب هدية الدعوات. إذا لم تجد لوحة التذاكر، تواصل مع الإدارة.' };
    }
    content += 'افتح تذكرة «دعم فني» واطلب هدية الدعوات.';
    button.setLabel('لوحة التذاكر').setURL(messageLink(panel.channel_id, panel.message_id, guildId));
  }
  return { content, components: [new ActionRowBuilder().addComponents(button)] };
}

function progressText({ qualified, pending, nextAt, fake }) {
  const lines = [`✅ الدعوات المكتملة **${Math.min(qualified, GOAL)}/${GOAL}**`];
  if (fake) lines.push(`🚩 منها حسابات وهمية (جديدة): **${fake}**`);
  if (qualified >= GOAL) {
    lines.push('اكتمل العدد! اضغط «استلم هديتك» لمعرفة الخطوة التالية.');
    return lines.join('\n');
  }
  if (HOURS) lines.push(`⏳ بانتظار اكتمال المدة **${pending}**`);
  if (qualified + pending < GOAL) {
    lines.push(`لم ينضمّ ${GOAL} أصدقاء عبر رابطك بعد. شاركه مع من يرغب في الانضمام.`);
  } else if (HOURS) {
    lines.push(`انضمّ عدد كافٍ. انتظر حتى يُكمل ${GOAL} منهم **${HOURS} ساعات متواصلة** في السيرفر.`);
  }
  if (pending && nextAt) lines.push(`تكتمل مدة أقرب دعوة <t:${Math.ceil(nextAt / 1000)}:R> إذا بقي صاحبها في السيرفر.`);
  return lines.join('\n');
}

async function handleRewardButton(interaction, { config, db, rewards }) {
  const { applicationId, guild, guildId, channel, channelId, message, member, user, customId } = interaction;
  if (!interaction.isButton() || !customId.startsWith(prefix) || applicationId !== config.CLIENT_ID ||
      guildId !== config.GUILD_ID || guild?.id !== guildId || channel?.id !== channelId ||
      !member || !user?.id || user.bot || message?.author?.id !== config.CLIENT_ID ||
      message.guildId !== guildId || message.channelId !== channelId) return;
  const action = customId.slice(prefix.length);
  if (!['link', 'check', 'gift'].includes(action)) return;

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const panel = db.prepare('SELECT 1 FROM reward_panels WHERE guild_id = ? AND channel_id = ? AND message_id = ?')
    .get(guildId, channelId, message.id);
  if (!panel) return interaction.editReply('هذه اللوحة غير متاحة.');

  if (action === 'link') {
    const url = await rewards.link(guild, channel, user.id);
    return interaction.editReply({
      content: `🔗 **رابط دعوتك الشخصي**\n<${url}>\nشاركه فقط مع من يرغب في الانضمام.`, allowedMentions: noMentions
    });
  }
  const progress = await rewards.progress(guild, user.id);
  if (action === 'gift' && progress.qualified >= GOAL) {
    return interaction.editReply({ ...ticketReply(db, guildId, user.id), allowedMentions: noMentions });
  }
  return interaction.editReply({ content: progressText(progress), allowedMentions: noMentions });
}

module.exports = { rewardPanel, handleRewardButton };
