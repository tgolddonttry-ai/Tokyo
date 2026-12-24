const { MessageFlags } = require('discord.js');
const { canManageBot, adminOnly } = require('../utils/adminCommand');
const { logError } = require('../utils/errors');
const { ids } = require('../config/tickets');
const { handleDirectMessage, preference } = require('../handlers/directMessages');
const { handleDrawButton } = require('../handlers/giveaways');
const { handleRewardButton } = require('../handlers/inviteRewards');
const { copyLogIds } = require('./auditLogs');
const { handleSuggestion } = require('../handlers/suggestions');
const { handleTicket } = require('../handlers/tickets');
const { TicketError } = require('../utils/ticketPermissions');

async function privateReply(interaction, content) {
  const payload = { content, flags: MessageFlags.Ephemeral };
  if (interaction.replied) return interaction.followUp(payload);
  if (interaction.deferred) {
    if (interaction.ephemeral) return interaction.editReply({ content });
    await interaction.deleteReply();
    return interaction.followUp(payload);
  }
  return interaction.reply(payload);
}

async function handleInteraction(interaction, context) {
  const { config, commands } = context;
  if (interaction.applicationId !== config.CLIENT_ID) return;
  if (interaction.guildId && interaction.guildId !== config.GUILD_ID) return;

  try {
    const adminMessage = interaction.customId?.startsWith('nexus:dm:');
    if (adminMessage && interaction.isButton() &&
        (!interaction.guildId || /^nexus:dm:(approve|mute):/.test(interaction.customId))) {
      return await preference(interaction, context);
    }
    if (interaction.guildId !== config.GUILD_ID) return;
    if (interaction.isChatInputCommand() || adminMessage) {
      // نعيد التحقق عند إرسال النموذج أو الضغط على أزرار الإرسال أيضًا.
      if (!canManageBot(interaction, config)) return privateReply(interaction, adminOnly);
      if (adminMessage) return await handleDirectMessage(interaction, context);
      const command = commands.get(interaction.commandName);
      if (!command) return privateReply(interaction, 'هذا الأمر غير متاح حاليًا.');
      return await command.execute(interaction, context);
    }

    if (interaction.customId === 'nexus:log:ids' && interaction.isButton()) {
      return await copyLogIds(interaction, context);
    }
    if (interaction.customId?.startsWith('nexus:reward:') && interaction.isButton()) {
      return await handleRewardButton(interaction, context);
    }
    if (interaction.customId?.startsWith('nexus:draw:') && interaction.isButton()) {
      return await handleDrawButton(interaction, context);
    }
    if (interaction.customId?.startsWith('nexus:idea:')) {
      return await handleSuggestion(interaction, context);
    }

    // تُتاح بعض أزرار التذكرة لصاحبها وفريق الدعم أيضًا
    if ((interaction.isStringSelectMenu() && [ids.menu, ids.sendReply].includes(interaction.customId)) ||
        (interaction.isButton() && [ids.open, ids.claim, ids.close, ids.quickReply].includes(interaction.customId))) {
      await handleTicket(interaction, context);
    }
  } catch (error) {
    if (error instanceof TicketError) return privateReply(interaction, error.message);
    logError('تعذر تنفيذ ' + (interaction.commandName || interaction.customId), error);
    if (interaction.customId?.startsWith('nexus:dm:compose:')) {
      return privateReply(interaction, 'تعذّر تأكيد نتيجة الإرسال. لا تكرّر الطلب قبل التحقق من النتيجة.');
    }
    const problem = interaction.customId === ids.close
      ? 'تعذر إتمام الإغلاق. راجع صلاحيات البوت وروم اللوج ثم حاول مجددًا.'
      : 'تعذر تنفيذ الطلب. حاول مجددًا أو تواصل مع مالك البوت.';
    return privateReply(interaction, problem);
  }
}

module.exports = { handleInteraction };
