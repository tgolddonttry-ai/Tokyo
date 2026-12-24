const { MessageFlags, SlashCommandBuilder } = require('discord.js');
const { names, table, levels } = require('../utils/staffLevels');

const data = new SlashCommandBuilder().setName('staff').setDescription('ربط رتب الإدارة بمستويات أوامر البوت')
  .addSubcommand(s => s.setName('set').setDescription('تحديد مستوى رتبة (0 لإلغائها)')
    .addRoleOption(o => o.setName('role').setDescription('الرتبة').setRequired(true))
    .addIntegerOption(o => o.setName('level').setDescription('المستوى').setRequired(true)
      .addChoices({ name: 'إلغاء', value: 0 }, ...Object.entries(names).map(([v, name]) => ({ name, value: Number(v) })))))
  .addSubcommand(s => s.setName('list').setDescription('عرض الرتب المربوطة'));

async function execute(interaction, { config, db }) {
  const reply = content => interaction.reply({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
  if (![config.OWNER_ID, interaction.guild.ownerId].includes(interaction.user.id)) return reply('هذا الأمر للأونر فقط.');
  const guildId = interaction.guildId;
  if (interaction.options.getSubcommand() === 'set') {
    const role = interaction.options.getRole('role', true);
    const level = interaction.options.getInteger('level', true);
    if (role.id === guildId || role.managed) return reply('اختر رتبة عادية.');
    table(db).prepare('DELETE FROM staff_roles WHERE guild_id = ? AND role_id = ?').run(guildId, role.id);
    if (level) db.prepare('INSERT INTO staff_roles VALUES (?, ?, ?)').run(guildId, role.id, level);
    return reply('✅ تم حفظ <@&' + role.id + '>: ' + (names[level] || 'بدون صلاحيات'));
  }
  const lines = [...levels(db, guildId)].sort((a, b) => b[1] - a[1]).map(([id, l]) => '<@&' + id + '> — ' + names[l]);
  return reply(lines.join('\n') || 'لا توجد رتب مربوطة.');
}

module.exports = { data, execute };
