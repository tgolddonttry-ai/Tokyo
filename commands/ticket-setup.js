const { SlashCommandBuilder, ChannelType, MessageFlags, PermissionFlagsBits: P } = require('discord.js');
const { panelView } = require('../utils/ticketViews');
const { checkLog, checkRole, checkTicketAccess, botCan, TicketError } = require('../utils/ticketPermissions');

const extraOptions = ['staff-2', 'staff-3', 'staff-4', 'staff-5'];

const data = new SlashCommandBuilder()
  .setName('ticket-setup')
  .setDescription('انشر لوحة فتح التذاكر في القناة الحالية وحدّد فريق الدعم وقناة السجلات')
  .addRoleOption(option => option.setName('staff').setDescription('اختر رتبة فريق الدعم الذي يستلم التذاكر ويغلقها').setRequired(true))
  .addChannelOption(option => option.setName('log').setDescription('اختر قناة نصية خاصة لحفظ المحادثات، مختلفة عن قناة اللوحة')
    .addChannelTypes(ChannelType.GuildText).setRequired(true))
  .addBooleanOption(option => option.setName('quick-button').setDescription('فعّل هذا الخيار لإضافة زر أسفل القائمة يفتح تذكرة دعم فني مباشرةً'));

for (const name of extraOptions) {
  data.addRoleOption(option => option.setName(name)
    .setDescription('اختر رتبة دعم إضافية يمكن لأعضائها استلام التذاكر وإغلاقها'));
}

async function execute(interaction, { config, db }) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const { guild, channel, options } = interaction;
  const role = options.getRole('staff', true);
  const log = options.getChannel('log', true);
  if (channel?.type !== ChannelType.GuildText || channel.id === log.id ||
      !botCan(channel, [P.ViewChannel, P.SendMessages, P.AttachFiles, P.EmbedLinks])) {
    throw new TicketError('اختر رومًا نصيًا للوحة غير روم اللوج واسمح للبوت بإرسال الرسائل والصور فيه.');
  }
  checkTicketAccess(guild);
  checkRole(guild, role);
  const roles = new Set([role.id]);
  for (const name of extraOptions) {
    const extra = options.getRole(name);
    if (!extra) continue;
    checkRole(guild, extra);
    roles.add(extra.id);
  }
  const roleIds = Array.from(roles);
  checkLog(log, roleIds, config);
  const message = await channel.send(panelView(config, options.getBoolean('quick-button') ?? false));
  try {
    // قيمة فارغة للتوافق مع قواعد البيانات القديمة التي تشترط وجود الحقل.
    db.prepare(`INSERT INTO ticket_panels (guild_id, message_id, channel_id, category_id, role_id, log_id, extra_roles)
      VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run(guild.id, message.id, channel.id, '', role.id, log.id, JSON.stringify(roleIds.slice(1)));
  } catch (error) {
    // لا نترك لوحة معطلة إذا تعذّر حفظ إعداداتها
    await message.delete();
    throw error;
  }
  await interaction.editReply('تم نشر لوحة التذاكر في <#' + channel.id + '>. سينشئ البوت تصنيفًا مؤقتًا عند فتح أول تذكرة وينبّه رتب الدعم.');
}

module.exports = { data, execute };
