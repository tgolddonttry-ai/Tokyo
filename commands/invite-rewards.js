const { ChannelType, MessageFlags, PermissionFlagsBits: P, SlashCommandBuilder } = require('discord.js');
const { rewardPanel } = require('../handlers/inviteRewards');

const data = new SlashCommandBuilder()
  .setName('invite-rewards')
  .setDescription('انشر لوحة دعوات الأصدقاء ومتابعة التقدّم نحو الهدية')
  .addChannelOption(option => option.setName('channel').setDescription('اختر قناة نصية للوحة الدعوات')
    .addChannelTypes(ChannelType.GuildText).setRequired(true));

async function execute(interaction, { config, db, rewards }) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const { guild, options } = interaction;
  const channel = await guild.channels.fetch(options.getChannel('channel', true).id);
  if (channel?.guildId !== config.GUILD_ID || channel.type !== ChannelType.GuildText ||
      !channel.permissionsFor(guild.members.me)?.has([P.ViewChannel, P.SendMessages, P.EmbedLinks, P.CreateInstantInvite])) {
    return interaction.editReply('اختر قناة نصية يستطيع البوت عرضها وإرسال الرسائل والبطاقات وإنشاء الدعوات فيها.');
  }

  await rewards.ensureReady(guild);
  const panel = await channel.send(rewardPanel(config));
  try {
    db.prepare('INSERT INTO reward_panels(guild_id, channel_id, message_id) VALUES (?, ?, ?)')
      .run(guild.id, channel.id, panel.id);
  } catch (error) {
    await panel.delete();
    throw error;
  }
  return interaction.editReply('نُشرت [لوحة مكافآت الدعوات](' + panel.url + ').');
}

module.exports = { data, execute };
