const { MessageFlags, SlashCommandBuilder } = require('discord.js');
const { GOAL } = require('../utils/rewardStore');
const { canManageBot, adminOnly } = require('../utils/adminCommand');

const data = new SlashCommandBuilder()
  .setName('invite-check')
  .setDescription('عرض عدد دعوات أي عضو في السيرفر')
  .addUserOption(option => option.setName('user')
    .setDescription('العضو اللي عايز تشوف دعواته')
    .setRequired(true));

async function execute(interaction, { config, rewards }) {
  if (!canManageBot(interaction, config)) {
    return interaction.reply({ content: adminOnly, flags: MessageFlags.Ephemeral });
  }
  const target = interaction.options.getUser('user', true);
  const progress = await rewards.progress(interaction.guild, target.id);
  const lines = [
    `📊 **دعوات <@${target.id}>**`,
    `✅ المكتملة: **${Math.min(progress.qualified, GOAL)}/${GOAL}**`,
    ...(progress.pending ? [`⏳ بانتظار اكتمال المدة: **${progress.pending}**`] : []),
    ...(progress.fake ? [`🚩 حسابات وهمية: **${progress.fake}**`] : []),
    ...(progress.nextAt ? [`⏰ أقرب اكتمال: <t:${Math.ceil(progress.nextAt / 1000)}:R>`] : [])
  ];
  if (!progress.qualified && !progress.pending && !progress.fake) {
    lines.push('ما جابش أي دعوات لسه.');
  }
  return interaction.reply({
    content: lines.join('\n'),
    flags: MessageFlags.Ephemeral,
    allowedMentions: { parse: [] }
  });
}

module.exports = { data, execute };
