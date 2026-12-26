const { EmbedBuilder, MessageFlags, SlashCommandBuilder } = require('discord.js');
const { levelOf } = require('../utils/staffLevels');

const data = new SlashCommandBuilder()
  .setName('invite-check')
  .setDescription('لوحة إحصائيات كاملة لدعوات أي عضو')
  .addUserOption(option => option.setName('user')
    .setDescription('العضو اللي عايز تشوف إحصائيات دعواته')
    .setRequired(true));

async function execute(interaction, { config, db, rewards }) {
  // متاح من رتبة السبورت (مستوى 1) وما فوق: سبورت، مودريتور، أدمن، كو أونر، أونر.
  if (levelOf(interaction.member, db, config) < 1) {
    return interaction.reply({ content: '🔒 هذا الأمر متاح لفريق الدعم (سبورت) وما فوق فقط.', flags: MessageFlags.Ephemeral });
  }
  const target = interaction.options.getUser('user', true);
  const progress = await rewards.progress(interaction.guild, target.id);
  const entries = progress.entries || [];
  const present = entries.filter(e => !e.left);
  const left = entries.filter(e => e.left);
  const fakes = present.filter(e => e.fake);
  const pending = present.filter(e => e.pending);

  const embed = new EmbedBuilder()
    .setColor(0xd0121b)
    .setTitle(`📊 إحصائيات دعوات ${target.username}`)
    .setThumbnail(target.displayAvatarURL({ extension: 'png', size: 128 }))
    .addFields(
      { name: '🎯 إجمالي المدعوّين', value: `**${entries.length}**`, inline: true },
      { name: '🟢 حاضرين', value: `**${present.length}**`, inline: true },
      { name: '🚩 حسابات جديدة (fake)', value: `**${fakes.length}**`, inline: true },
      { name: '🟡 في انتظار الموافقة', value: `**${pending.length}**`, inline: true },
      { name: '❌ دخلوا وخرجوا', value: `**${left.length}**`, inline: true },
      ...(progress.nextAt ? [{ name: '⏰ أقرب اكتمال', value: `<t:${Math.ceil(progress.nextAt / 1000)}:R>`, inline: true }] : [])
    );

  const list = entries.slice(0, 40).map((entry, i) => {
    const mark = entry.left ? '❌' : entry.pending ? '🟡' : entry.fake ? '🚩' : entry.qualified ? '✅' : '🟢';
    return `${i + 1}. ${mark} <@${entry.memberId}> — <t:${Math.floor(entry.joinedAt / 1000)}:d>`;
  });
  if (entries.length > 40) list.push(`... +${entries.length - 40} عضو آخر`);
  if (!entries.length) list.push('ما جابش أي دعوات لسه.');
  embed.setDescription(list.join('\n'));

  return interaction.reply({
    embeds: [embed],
    flags: MessageFlags.Ephemeral,
    allowedMentions: { parse: [] }
  });
}

module.exports = { data, execute };
