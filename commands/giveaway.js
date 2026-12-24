const { ChannelType, MessageFlags, PermissionFlagsBits: P, SlashCommandBuilder, escapeMarkdown } = require('discord.js');
const { canManageBot, adminOnly } = require('../utils/adminCommand');
const { createEmbed } = require('../utils/embed');
const { drawView } = require('../handlers/giveaways');
const { saveDraw, endEarly } = require('../utils/giveawayStore');

const channels = [ChannelType.GuildText, ChannelType.GuildAnnouncement];
const drawOption = input => input.setName('id').setDescription('اكتب رقم السحب الظاهر في /giveaway list دون علامة #')
  .setRequired(true).setMinValue(1);
const data = new SlashCommandBuilder()
  .setName('giveaway').setDescription('ابدأ سحبًا على جائزة وتابع عدد المشاركين ونتيجة السحب')
  .addSubcommand(sub => sub.setName('start').setDescription('انشر سحبًا جديدًا مع زر للمشاركة وآخر للانسحاب')
    .addStringOption(o => o.setName('prize').setDescription('اكتب اسم الجائزة، مثل «اشتراك شهر»')
      .setRequired(true).setMinLength(1).setMaxLength(120))
    .addIntegerOption(o => o.setName('minutes').setDescription('مدة المشاركة بالدقائق، من 1 إلى 43200. اكتب 60 لساعة واحدة')
      .setRequired(true).setMinValue(1).setMaxValue(43200))
    .addIntegerOption(o => o.setName('winners').setDescription('حدّد عدد الفائزين من 1 إلى 10 أو اترك الحقل فارغًا لفائز واحد')
      .setMinValue(1).setMaxValue(10))
    .addChannelOption(o => o.setName('channel').setDescription('اختر قناة السحب أو اتركها فارغة للنشر هنا').addChannelTypes(channels)))
  .addSubcommand(sub => sub.setName('list').setDescription('اعرض أرقام السحوبات ومواعيدها ونتائج آخر 30 يومًا')
    .addIntegerOption(o => o.setName('page').setDescription('رقم الصفحة، بدءًا من 1، وفي كل صفحة حتى 6 سحوبات').setMinValue(1)))
  .addSubcommand(sub => sub.setName('end').setDescription('أوقف المشاركة الآن ليختار البوت الفائزين').addIntegerOption(drawOption))
  .addSubcommand(sub => sub.setName('cancel').setDescription('ألغِ السحب قبل انتهاء مدته دون اختيار فائزين').addIntegerOption(drawOption));

async function start(interaction, { db, config }) {
  const { options, guild } = interaction;
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const channel = await guild.channels.fetch(options.getChannel('channel')?.id || interaction.channelId);
  if (channel?.guildId !== guild.id || !channels.includes(channel.type) ||
      !channel.permissionsFor(guild.members.me)?.has([P.ViewChannel, P.SendMessages, P.EmbedLinks, P.ReadMessageHistory])) {
    return interaction.editReply('اختر رومًا نصيًا يستطيع البوت عرضَه وإرسال البطاقات فيه وقراءة سجلّه.');
  }
  const prize = options.getString('prize', true).replace(/[\p{Bidi_Control}\r\n]/gu, '').trim();
  if (!prize.replace(/\p{Default_Ignorable_Code_Point}/gu, '').trim() || prize.length > 120) {
    return interaction.editReply('اكتب اسم الجائزة بوضوح في 120 حرفًا أو أقل.');
  }
  const draw = {
    guild_id: guild.id, channel_id: channel.id, state: 'open', prize: escapeMarkdown(prize),
    slots: options.getInteger('winners') ?? 1, entry_count: 0,
    ends_at: Date.now() + options.getInteger('minutes', true) * 60000
  };
  const sent = await channel.send({ ...drawView(config, draw), nonce: interaction.id, enforceNonce: true });
  let id;
  try {
    id = saveDraw(db, { ...draw, message_id: sent.id });
  } catch (error) {
    // لا نترك زرّ مشاركة فعّالًا إذا تعذّر حفظ السحب.
    if (!db.prepare('SELECT 1 FROM giveaways WHERE message_id = ?').get(sent.id)) {
      await sent.edit({ content: 'تعذر فتح السحب.', embeds: [], components: [] });
    }
    throw error;
  }
  return interaction.editReply('بدأ [السحب رقم ' + id + '](' + sent.url + '). ستظهر النتيجة في نفس البطاقة.');
}

function entry(draw) {
  const title = 'السحب #' + draw.id;
  const url = 'https://discord.com/channels/' + draw.guild_id + '/' + draw.channel_id + '/' + draw.message_id;
  const winners = JSON.parse(draw.winners);
  let status;
  if (draw.state === 'open') status = draw.ends_at > Date.now() ? 'ينتهي <t:' + Math.floor(draw.ends_at / 1000) + ':R>' : 'جارٍ اختيار الفائزين';
  if (draw.state === 'missing') status = 'حُذفت البطاقة أو القناة';
  if (draw.state === 'cancelled') status = 'ملغى';
  if (draw.state === 'closed') status = winners.length ? winners.map(id => '<@' + id + '>').join(' ') : 'انتهى دون فائزين';
  return { name: title + '  •  ' + draw.prize, value: '[عرض السحب](' + url + ')  ·  المشاركون ' + draw.entry_count + '\n' + status };
}

async function execute(interaction, context) {
  const { db, config } = context;
  const { options, guildId } = interaction;
  const action = options.getSubcommand();
  const tell = content => interaction.reply({ content, flags: MessageFlags.Ephemeral });
  if (!canManageBot(interaction, config)) return tell(adminOnly);
  if (action === 'start') return start(interaction, context);
  if (action === 'list') {
    const { total } = db.prepare('SELECT count(*) AS total FROM giveaways WHERE guild_id = ?').get(guildId);
    if (!total) return tell('لا توجد سحوبات حاليًا. استخدم /giveaway start لطرح جائزة.');
    const page = options.getInteger('page') ?? 1;
    const perPage = 6;
    const pages = Math.ceil(total / perPage);
    if (page > pages) return tell('اختر صفحة من 1 إلى ' + pages + '.');
    const rows = db.prepare(`SELECT * FROM giveaways WHERE guild_id = ?
      ORDER BY state = 'open' DESC, id DESC LIMIT ? OFFSET ?`).all(guildId, perPage, (page - 1) * perPage);
    const embed = createEmbed(config).setTitle('🎁 السحوبات والنتائج').addFields(rows.map(entry))
      .setFooter({ text: 'صفحة ' + page + ' من ' + pages + '  •  تظهر السحوبات النشطة أولًا' });
    return interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
  }
  if (action !== 'cancel' && action !== 'end') return;
  const id = options.getInteger('id', true);
  const cancel = action === 'cancel';
  if (!endEarly(db, guildId, id, cancel)) return tell('لا يوجد سحب نشط بهذا الرقم. راجع /giveaway list.');
  return tell(cancel ? 'أُلغي السحب #' + id + ' دون اختيار فائزين.' :
    'انتهت المشاركة في السحب #' + id + '. ستظهر النتيجة على البطاقة بعد التحقق من الأعضاء.');
}

module.exports = { data, execute };
