const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ComponentType, MessageFlags, SlashCommandBuilder
} = require('discord.js');
const { canManageBot, adminOnly } = require('../utils/adminCommand');
const { closeSnapshot } = require('../handlers/ticketBatch');

const data = new SlashCommandBuilder()
  .setName('ticket-close-all')
  .setDescription('أغلق كل التذاكر المفتوحة بعد تأكيدك، مع حفظ سجل كل تذكرة قبل حذف قناتها');
const running = new Set();

function report(result) {
  const rows = ['**انتهت متابعة التذاكر**', '✅ حُفظ سجلّها وأُغلقت  •  ' + result.closed];
  if (result.missing) rows.push('قنوات محذوفة مسبقًا  •  ' + result.missing);
  if (result.skipped) rows.push('تجاوزتها بسبب تغيّر حالتها أو وجود طلب قيد التنفيذ  •  ' + result.skipped);
  if (result.failed.length) {
    const ids = result.failed.slice(0, 30).map(id => '#' + String(id).padStart(4, '0'));
    rows.push('⚠️ تعذّر الإغلاق  •  ' + result.failed.length, ids.join('، '),
      'راجع خصوصية اللوج وصلاحيات البوت وأي رسائل جديدة قبل إعادة المحاولة.');
  }
  return rows.join('\n');
}

async function execute(interaction, context) {
  const { db, config } = context;
  const { guild, user } = interaction;
  const info = content => interaction.reply({ content, flags: MessageFlags.Ephemeral });
  if (!canManageBot(interaction, config) || guild?.id !== config.GUILD_ID) return info(adminOnly);
  if (running.has(guild.id)) return info('يوجد طلب إغلاق جماعي قيد التنفيذ أو التأكيد.');
  // نثبّت القائمة قبل التأكيد، فلا تدخل فيها أي تذكرة جديدة.
  const snapshot = db.prepare(`SELECT id, channel_id FROM tickets WHERE guild_id = ? AND closed_at IS NULL
    ORDER BY channel_id = ?, id`).all(guild.id, interaction.channelId);
  if (!snapshot.length) return info('لا توجد تذاكر مفتوحة.');
  running.add(guild.id);
  try {
    const confirm = 'nexus:batch:confirm:' + interaction.id;
    const cancel = 'nexus:batch:cancel:' + interaction.id;
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(confirm).setStyle(ButtonStyle.Danger).setLabel('تأكيد الإغلاق').setEmoji('🔒'),
      new ButtonBuilder().setCustomId(cancel).setStyle(ButtonStyle.Secondary).setLabel('إلغاء')
    );
    await interaction.reply({
      flags: MessageFlags.Ephemeral,
      content: '**إغلاق جميع التذاكر المفتوحة (' + snapshot.length + ')**\n' +
        'سأحفظ سجل كل تذكرة في اللوج الخاص ثم أحذف رومها. إذا تعذّر حفظ السجل سيبقى الروم مفتوحًا.\n' +
        'التذاكر التي تُفتح بعد هذه الرسالة لن تتأثر. أمامك 60 ثانية للتأكيد.',
      components: [row]
    });
    const prompt = await interaction.fetchReply();
    const click = await prompt.awaitMessageComponent({
      componentType: ComponentType.Button, time: 60000,
      filter: item => item.user.id === user.id && item.guildId === guild.id &&
        item.message.id === prompt.id && [confirm, cancel].includes(item.customId)
    }).catch(() => null);
    if (!click) return await interaction.editReply({ content: 'انتهت المهلة دون إغلاق أي تذكرة.', components: [] });
    if (!canManageBot(click, config)) return await click.update({ content: adminOnly, components: [] });
    if (click.customId !== confirm) return await click.update({ content: 'أُلغِي الإغلاق الجماعي.', components: [] });
    await click.update({ content: '⏳ جارٍ حفظ السجلات وإغلاق التذاكر، واحدة تلو الأخرى.', components: [] });
    const result = await closeSnapshot(guild, click, snapshot, context);
    await interaction.editReply({ content: report(result), components: [] });
  } finally {
    running.delete(guild.id);
  }
}

module.exports = { data, execute };
