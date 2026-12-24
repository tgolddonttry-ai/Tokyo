const { ChannelType, SlashCommandBuilder, MessageFlags, PermissionFlagsBits: P } = require('discord.js');
const { panelView } = require('../handlers/suggestions');

const data = new SlashCommandBuilder()
  .setName('suggestions')
  .setDescription('انشر لوحة تتيح للأعضاء تقديم اقتراحات والتصويت عليها')
  .addChannelOption(option => option.setName('channel').setDescription('اختر قناة نصية لتظهر فيها اللوحة وكل الاقتراحات')
    .addChannelTypes(ChannelType.GuildText).setRequired(true));

async function execute(interaction, { config, db }) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const channel = await interaction.guild.channels.fetch(interaction.options.getChannel('channel', true).id);
  if (channel?.guildId !== config.GUILD_ID || channel.type !== ChannelType.GuildText ||
      !channel.permissionsFor(interaction.guild.members.me)?.has([P.ViewChannel, P.SendMessages, P.EmbedLinks])) {
    return interaction.editReply('اختر رومًا نصيًا يستطيع البوت عرضَه وإرسال الرسائل والبطاقات فيه.');
  }

  const panel = await channel.send(panelView(config));
  try {
    db.prepare('INSERT INTO suggestion_panels(guild_id, channel_id, message_id) VALUES (?, ?, ?)')
      .run(config.GUILD_ID, channel.id, panel.id);
  } catch (error) {
    await panel.delete();
    throw error;
  }
  return interaction.editReply('نُشرت [لوحة الاقتراحات](' + panel.url + '). سيظهر كل اقتراح في الروم نفسه.');
}

module.exports = { data, execute };
