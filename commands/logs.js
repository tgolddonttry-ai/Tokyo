const { AuditLogEvent, ChannelType, MessageFlags, PermissionFlagsBits: P, SlashCommandBuilder } = require('discord.js');
const { describeAudit } = require('../utils/auditEntries');
const { rooms } = require('../config/logs');
const { logStore } = require('../utils/logStore');
const { createEmbed } = require('../utils/embed');
const { logCard } = require('../utils/logCard');
const { configureLogs, pauseLogs, roomProblem } = require('../handlers/logRooms');
const { canManageBot, adminOnly } = require('../utils/adminCommand');

const data = new SlashCommandBuilder()
  .setName('logs').setDescription('إعداد لوقات الإدارة ومراجعة روماتها وصلاحياتها')
  .addSubcommand(option => option.setName('setup').setDescription('إنشاء رومات اللوقات الخاصة أو استكمال الناقص واستئناف النشر')
    .addChannelOption(input => input.setName('category').setDescription('اختر كاتيجوري اللوقات الموجودة')
      .addChannelTypes(ChannelType.GuildCategory).setRequired(true))
    .addRoleOption(input => input.setName('staff').setDescription('رتبة إضافية للإدارة العليا يمكنها قراءة اللوقات')))
  .addSubcommand(option => option.setName('status').setDescription('عرض روابط الرومات وآخر إرسال وأي مشكلة بالصلاحيات'))
  .addSubcommand(option => option.setName('preview').setDescription('معاينة بطاقة خاصة بك قبل النشر دون إجراء أي تغيير'))
  .addSubcommand(option => option.setName('pause').setDescription('إيقاف تسجيل الأحداث الجديدة مع إبقاء الأرشيف والرومات'));

function dashboard(context, guild, result) {
  const { config, db } = context;
  const store = logStore(db, guild.id);
  const settings = store.settings();
  const card = createEmbed(config).setTitle('📚 دليل لوقات الإدارة');
  if (!settings) return card.setDescription('اختر كاتيجوري اللوقات في `/logs setup` لإنشاء الرومات الخاصة.');
  const lines = [];
  if (result) lines.push('✅ تم الإعداد • الجديد **' + result.created + '** • الموجود **' + result.reused + '**');
  lines.push(settings.enabled ? '🟢 التسجيل مفعّل' : '⏸️ التسجيل متوقف • استخدم `/logs setup` للاستئناف');
  lines.push('التصنيف <#' + settings.category_id + '>');
  lines.push('المراجعة لمالك البوت وأصحاب Administrator' +
    (settings.viewer_id ? ' ورتبة <@&' + settings.viewer_id + '>' : ''));
  if (!guild.members.me?.permissions.has(P.ViewAuditLog)) lines.push('⚠️ ينقص البوت View Audit Log. لن تصله إجراءات الإدارة.');
  if (settings.viewer_id && !guild.roles.cache.has(settings.viewer_id)) lines.push('⚠️ رتبة المراجعة محذوفة.');
  card.setDescription(lines.join('\n'));
  for (const [kind, info] of Object.entries(rooms)) {
    const row = store.get(settings.category_id, kind);
    const ch = guild.channels.cache.get(row?.channel_id);
    const issue = roomProblem(ch, settings, config);
    const last = row?.last_sent ? 'آخر إرسال <t:' + Math.floor(row.last_sent / 1000) + ':R>' : 'بانتظار أول حدث';
    const detail = issue || (row?.problem ? 'آخر مشكلة • ' + row.problem : last);
    card.addFields({
      name: info.label,
      value: (issue || row?.problem ? '⚠️ ' : '• ') + (ch ? '<#' + ch.id + '>  ·  ' : '') + detail
    });
  }
  return card.setFooter({ text: 'لإعادة إنشاء روم محذوف، أعد /logs setup لنفس التصنيف.' });
}

async function execute(interaction, context) {
  const { config } = context;
  if (!canManageBot(interaction, config)) return interaction.reply({ content: adminOnly, flags: MessageFlags.Ephemeral });
  const { guild, options } = interaction;
  const action = options.getSubcommand();
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const allowedMentions = { parse: [] };
  if (action === 'preview') {
    const role = interaction.member?.roles?.highest;
    const entry = {
      action: AuditLogEvent.MemberRoleUpdate, executorId: config.CLIENT_ID,
      targetId: interaction.user.id, target: interaction.user, createdTimestamp: Date.now(),
      reason: 'معاينة خاصة فقط. لم يتم تعديل أي رتبة.',
      changes: [{ key: '$add', new: role && role.id !== guild.id ? [role] : [] }]
    };
    const descriptor = describeAudit(entry, guild);
    descriptor.title = 'معاينة • ' + descriptor.title;
    const sample = logCard(config, guild, entry, descriptor);
    return interaction.editReply({ embeds: sample.embeds, allowedMentions });
  }
  let result;
  if (action === 'setup') {
    result = await configureLogs(context, guild, options.getChannel('category', true).id, options.getRole('staff')?.id);
  } else if (action === 'pause') {
    pauseLogs(context);
  }
  return interaction.editReply({ embeds: [dashboard(context, guild, result)], allowedMentions });
}

module.exports = { data, execute };
