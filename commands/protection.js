const { SlashCommandBuilder, MessageFlags, PermissionFlagsBits: P } = require('discord.js');
const { createEmbed } = require('../utils/embed');
const { protectionStore } = require('../utils/protectionStore');
const { checkContent, reasons } = require('../utils/moderationReasons');
const { MENTION_LIMIT, REPEAT_LIMIT, REPEAT_MS } = require('../utils/spamGuard');

const data = new SlashCommandBuilder()
  .setName('protection')
  .setDescription('اضبط الحماية وافحص الرسائل وراجع أسباب الحذف وصلاحيات البوت')
  .addSubcommand(sub => sub.setName('status').setDescription('اعرض عدد الرسائل المحذوفة وأسباب الحذف خلال آخر 24 ساعة وآخر 7 أيام')
    .addUserOption(o => o.setName('member').setDescription('اختر عضوًا لعرض إحصاءاته فقط أو اترك الحقل فارغًا لعرض إحصاءات السيرفر')))
  .addSubcommand(sub => sub.setName('settings').setDescription('اضبط منع التكرار والمنشن الجماعي أو اترك الحقول فارغة لعرض الإعدادات')
    .addBooleanOption(o => o.setName('duplicates').setDescription(
      `فعّل أو عطّل الحذف من الرسالة المطابقة رقم ${REPEAT_LIMIT} خلال ${REPEAT_MS / 1000} ثانية في القناة نفسها`))
    .addBooleanOption(o => o.setName('mentions').setDescription(
      `فعّل أو عطّل حذف الرسالة التي تذكر ${MENTION_LIMIT} أعضاء أو رتب مختلفة أو أكثر`)))
  .addSubcommand(sub => sub.setName('check').setDescription('اختبر فلتر الكلمات والروابط دون نشر الرسالة، كما لو كتبها عضو خارج التذاكر')
    .addStringOption(o => o.setName('text').setDescription('اكتب النص الذي تريد فحصه، حتى 2000 حرف').setRequired(true)
      .setMinLength(1).setMaxLength(2000)))
  .addSubcommand(sub => sub.setName('audit').setDescription('اعرض القنوات التي تنقص البوت فيها صلاحيات الحماية دون تغيير أي صلاحية'));

function switches(settings) {
  const state = on => on ? '🟢 مفعّل' : '⚪ متوقف';
  return [
    '**التكرار**  ' + state(settings.duplicates) + ' · من الرسالة المطابقة رقم ' +
      REPEAT_LIMIT + ' خلال ' + REPEAT_MS / 1000 + ' ثانية في الروم نفسه.',
    '**المنشن الجماعي**  ' + state(settings.mentions) + ' · من ' + MENTION_LIMIT + ' أعضاء أو رتب مختلفة في رسالة واحدة.',
    'الصور والروابط مسموحة للأعضاء داخل التذاكر المفتوحة. فلتر الكلمات يعمل في كل الرومات. مهلة التصحيح 15 ثانية للكلمات وحدها.'
  ].join('\n');
}

function summary(row) {
  return [
    '**' + row.count + '** رسالة محذوفة من **' + row.members + '** حساب',
    'كلمات ' + row.word + '  ·  روابط ' + row.link + '  ·  صور ' + row.image,
    'تكرار ' + row.repeated + '  ·  منشن جماعي ' + row.mentions
  ].join('\n');
}

// نعرض للمسؤول الرومات الناقصة فقط ولا نعدّل أذوناتها.
function audit(guild) {
  const issues = [];
  let checked = 0;
  for (const channel of guild.channels.cache.values()) {
    if (!channel.isTextBased() || channel.archived) continue;
    checked++;
    const perms = channel.permissionsFor(guild.members.me);
    const needed = ['ViewChannel', 'ManageMessages', 'ReadMessageHistory',
      channel.isThread() ? 'SendMessagesInThreads' : 'SendMessages'];
    const missing = needed.filter(name => !perms?.has(P[name]));
    if (missing.length) issues.push('<#' + channel.id + '> — ' + missing.join('، '));
  }
  const result = ['فُحصت ' + checked + ' قناة نصية ومحادثة نشطة في ذاكرة البوت.'];
  if (!checked) result.push('لم تتوفر قنوات للفحص.');
  else if (!issues.length) result.push('✅ تتوفر أذونات الحذف وقراءة السجل والتنبيه في القنوات المفحوصة.');
  else result.push('⚠️ أذونات ناقصة في ' + issues.length + ' قناة.', ...issues.slice(0, 15));
  if (issues.length > 15) result.push('تظهر أول 15 قناة فقط.');
  return result.join('\n');
}

async function execute(interaction, { db, config, filter }) {
  const { guildId, options } = interaction;
  const store = protectionStore(db);
  const embed = createEmbed(config).setTimestamp();
  switch (options.getSubcommand()) {
    case 'status': {
      const member = options.getUser('member');
      const { day, week } = store.stats(guildId, member?.id);
      embed.setTitle('🛡️ حصيلة الحماية').setDescription(member ? 'سجل <@' + member.id + '>' : 'جميع أعضاء السيرفر')
        .addFields({ name: 'آخر 24 ساعة', value: summary(day) }, { name: 'آخر 7 أيام', value: summary(week) })
        .setFooter({ text: 'قد تجمع الرسالة أكثر من سبب. لا تُحفظ نصوص المخالفات.' });
      if (week.last) embed.addFields({ name: 'آخر حذف', value: '<t:' + Math.floor(week.last / 1000) + ':R>' });
      break;
    }
    case 'settings': {
      const duplicates = options.getBoolean('duplicates');
      const mentions = options.getBoolean('mentions');
      const changed = duplicates != null || mentions != null;
      const selected = changed ? store.configure(guildId, { duplicates, mentions }) : store.settings(guildId);
      embed.setTitle(changed ? '✅ حُفظت إعدادات الحماية' : '🛡️ إعدادات الحماية')
        .setDescription(switches(selected)).setFooter({ text: 'تُستثنى الإدارة والتذاكر من منع التكرار والمنشن الجماعي.' });
      break;
    }
    case 'check': {
      const result = checkContent([{ content: options.getString('text', true) }], filter);
      const lines = reasons(result);
      embed.setTitle('🔎 فحص الكلمات والروابط')
        .setDescription(lines.length ? lines.join('\n') : '✅ لا توجد كلمة مكشوفة أو رابط محظور في هذا النص.')
        .setFooter({ text: 'محاكاة لعضو عادي خارج التذاكر. لم تُنشر الرسالة.' });
      break;
    }
    case 'audit':
      embed.setTitle('🔐 فحص صلاحيات الحماية').setDescription(audit(interaction.guild));
      break;
  }
  // يتحقق موجّه الأوامر من صلاحية الإدارة أولًا. لا تظهر النتائج لبقية الأعضاء.
  return interaction.reply({ flags: MessageFlags.Ephemeral, embeds: [embed], allowedMentions: { parse: [] } });
}

module.exports = { data, execute };
