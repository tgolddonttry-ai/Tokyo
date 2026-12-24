const { ChannelType, MessageFlags, PermissionFlagsBits: P, SlashCommandBuilder } = require('discord.js');
const { createEmbed } = require('../utils/embed');

const channels = [
  ChannelType.GuildText, ChannelType.GuildAnnouncement,
  ChannelType.PublicThread, ChannelType.PrivateThread, ChannelType.AnnouncementThread
];

const data = new SlashCommandBuilder()
  .setName('say')
  .setDescription('انشر رسالة باسم البوت في قناة تختارها دون تنبيهات المنشن')
  .addChannelOption(option => option.setName('channel').setDescription('اختر قناة نصية أو قناة إعلانات أو محادثة فرعية للنشر')
    .addChannelTypes(channels).setRequired(true))
  .addStringOption(option => option.setName('text').setDescription('اكتب الرسالة في حدود 2000 حرف للنص العادي أو 4096 حرفًا للبطاقة')
    .setMinLength(1).setMaxLength(4096).setRequired(true))
  .addStringOption(option => option.setName('format').setDescription('اختر شكل الرسالة أو اتركه فارغًا لإرسال نص عادي')
    .addChoices({ name: 'نص عادي', value: 'plain' }, { name: 'بطاقة منسّقة', value: 'embed' }));

async function execute(interaction, { config }) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const { options, guild } = interaction;
  const text = options.getString('text', true);
  const embed = options.getString('format') === 'embed';
  const limit = embed ? 4096 : 2000;
  if (!text.trim() || text.length > limit) {
    return interaction.editReply('اكتب نصًا غير فارغ بحد أقصى ' + limit + ' حرفًا لهذا التنسيق.');
  }

  const selected = options.getChannel('channel', true);
  // نطلب القناة من السيرفر المحدد حتى لو لم تكن في الذاكرة المؤقتة
  const channel = await guild.channels.fetch(selected.id);
  if (channel?.guildId !== config.GUILD_ID || !channels.includes(channel.type) || !channel.isSendable()) {
    return interaction.editReply('اختر قناة نصية أو قناة إعلانات أو محادثة فرعية في هذا السيرفر.');
  }

  const permissions = channel.permissionsFor(guild.members.me);
  const thread = channel.isThread();
  const required = [P.ViewChannel, thread ? P.SendMessagesInThreads : P.SendMessages];
  if (embed) required.push(P.EmbedLinks);
  if (!permissions?.has(required) || (thread && !channel.sendable)) {
    return interaction.editReply('تعذر النشر. راجع صلاحيات البوت في القناة وإمكانية إرسال التنسيق المطلوب.');
  }

  // لا نرسل تنبيهات منشن عند نشر النص
  const payload = { allowedMentions: { parse: [], repliedUser: false } };
  if (embed) payload.embeds = [createEmbed(config).setDescription(text)];
  else payload.content = text;
  const sent = await channel.send(payload);
  await interaction.editReply('تم النشر. [عرض الرسالة](' + sent.url + ')');
}

module.exports = { data, execute };
