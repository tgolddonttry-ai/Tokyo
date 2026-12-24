const {
  ActionRowBuilder, ComponentType, MessageFlags, SlashCommandBuilder, StringSelectMenuBuilder
} = require('discord.js');
const { canManageBot, adminOnly } = require('../utils/adminCommand');
const { createEmbed } = require('../utils/embed');
const { logError } = require('../utils/errors');

const data = new SlashCommandBuilder().setName('help')
  .setDescription('اختر قسمًا لعرض أوامر الإدارة وأمثلة على تعبئة الحقول');

const sections = [
  {
    value: 'tickets', label: 'التذاكر والدعم', emoji: '🎫',
    description: 'نشر لوحة التذاكر ومتابعة الانتظار وإغلاق التذاكر',
    fields: [
      { name: 'نشر اللوحة', value: 'استخدم `/ticket-setup` في قناة الدعم. اختر رتبة الفريق في `staff` ' +
        'وقناة خاصة مختلفة مثل `#سجلات-الدعم` في `log`.' },
      { name: 'متابعة الانتظار', value: 'افتح `/tickets` وفعّل `waiting` لعرض التذاكر التي تنتظر أول رد فقط.' },
      { name: 'إغلاق جميع التذاكر', value: 'راجع العدد في `/ticket-close-all` قبل التأكيد. ' +
        'يحفظ البوت سجل كل تذكرة ثم يحذف قناتها.' }
    ]
  },
  {
    value: 'protection', label: 'الحماية والكلمات', emoji: '🛡️',
    description: 'تعديل قائمة المنع وفحص النصوص ومراجعة الحذف',
    fields: [
      { name: 'قائمة المنع', value: 'أضف كلمة واحدة في `word` عبر `/filter-add` أو احذفها عبر `/filter-remove`.\n' +
        'إذا كانت الكلمة الممنوعة هي المخالفة الوحيدة، فللعضو 15 ثانية لتعديل رسالته قبل حذفها.' },
      { name: 'فحص نص دون نشره', value: 'في `/protection check` اكتب رسالة تجريبية في `text`. ' +
        'يفحص البوت الكلمات والروابط كما لو كتبها عضو خارج التذاكر.' },
      { name: 'إعدادات الحماية', value: 'افتح `/protection settings` دون خيارات لعرض الإعدادات. ' +
        'غيّر `duplicates` للتكرار أو `mentions` للمنشن الجماعي.' },
      { name: 'مراجعة الحذف والصلاحيات', value: 'استخدم `/protection status` لمعرفة أسباب الحذف ' +
        'و`/protection audit` لمعرفة صلاحيات البوت الناقصة.' }
    ]
  },
  {
    value: 'messages', label: 'الرسائل والردود', emoji: '💬',
    description: 'النشر باسم البوت والرسائل الخاصة والرد التلقائي',
    fields: [
      { name: 'نشر إعلان', value: 'في `/say` اختر `#الإعلانات` في `channel` واكتب «تبدأ الفعالية الساعة 8» في `text`. ' +
        'اختر «بطاقة منسّقة» في `format` لتنسيق الإعلان.' },
      { name: 'رسالة خاصة بموافقة العضو', value: 'في `/dm` اختر «نشر لوحة الموافقة في هذا الروم» من `target`.\n' +
        'بعد موافقة العضو، افتح الأمر مجددًا واختر «مراسلة عضو وافق» وحدّده في `member`.\n' +
        'كل موافقة تسمح بمحاولة واحدة فقط، ولا يوجد إرسال جماعي.' },
      { name: 'رد تلقائي', value: 'في `/autoreply-add` اكتب «السلام عليكم» في `word` و«وعليكم السلام» في `reply`. ' +
        'يجب أن تطابق العبارة الرسالة كاملة.\nراجع الردود عبر `/autoreply-list` واحذف ردًا بعبارته عبر `/autoreply-remove`.' }
    ]
  },
  {
    value: 'events', label: 'الدعوات والسحوبات والاقتراحات', emoji: '🎁',
    description: 'مكافآت الدعوات وإدارة السحوبات وفتح التصويت',
    fields: [
      { name: 'مكافأة الدعوات', value: 'انشر لوحة `/invite-rewards` باختيار الروم في `channel`. يحتاج العضو 5 مدعوّين يبقون 10 ساعات متواصلة لكل منهم. تظهر النتيجة للعضو فقط.' },
      { name: 'سحب لمدة ساعة', value: 'في `/giveaway start` اكتب «اشتراك شهر» في `prize` و`60` في `minutes`. ' +
        'اترك `winners` فارغًا لفائز واحد.' },
      { name: 'إنهاء سحب أو إلغاؤه', value: 'خذ رقم السحب من `/giveaway list` وضعه في `id`. ' +
        'استخدم `/giveaway end` لاختيار الفائزين الآن أو `/giveaway cancel` للإلغاء دون فائزين.' },
      { name: 'فتح باب الاقتراحات', value: 'في `/suggestions` اختر قناة مثل `#الاقتراحات` في `channel`. ' +
        'تظهر فيها بطاقات التصويت، وينتهي التصويت عند قبول الاقتراح أو رفضه.' }
    ]
  },
  {
    value: 'logs', label: 'لوقات الإدارة', emoji: '📚',
    description: 'إنشاء رومات خاصة ومراجعة السجل ونسخ المعرّفات',
    fields: [
      { name: 'إعداد اللوقات', value: 'اختر كاتيجوري اللوقات في `/logs setup`، وأضف رتبة مراجعة في `staff` حسب الحاجة. يُنشئ البوت الرومات الناقصة ويتذكرها حتى لو غيّرت أسماءها.' },
      { name: 'المراجعة', value: 'استخدم `/logs preview` للمعاينة و`/logs status` لرؤية الروابط وأخطاء الصلاحيات. اضغط «نسخ المعرّفات» أسفل اللوق لعرض الأرقام لك وحدك.' },
      { name: 'إيقاف مؤقت', value: 'يوقف `/logs pause` تسجيل الأحداث الجديدة ويحفظ الأرشيف. أعد الإعداد للاستئناف.' }
    ]
  },
  {
    value: 'channels', label: 'إدارة القنوات', emoji: '🔒',
    description: 'أوامر نصية لقفل الكتابة وفتحها ومسح الرسائل',
    fields: [
      { name: 'قفل الكتابة وفتحها', value: 'أرسل `!قفل` وحده في القناة المطلوبة، ثم أرسل `!فتح` لاستعادة إعدادات الكتابة السابقة.' },
      { name: 'مسح رسائل سابقة', value: 'أرسل `!مسح` ثم اكتب عددًا من 1 إلى 100 خلال 30 ثانية أو اكتب «إلغاء». ' +
        'يتجاوز البوت الرسائل المثبّتة وما مضى عليه 14 يومًا أو أكثر.' }
    ]
  }
];

function guide(config, section) {
  const card = createEmbed(config).setFooter({ text: 'القائمة متاحة 3 دقائق. افتحها مجددًا عبر /help' });
  if (section) return card.setTitle(section.emoji + ' ' + section.label).addFields(section.fields);
  return card.setTitle('دليل أوامر الإدارة')
    .setDescription('اختر قسمًا من القائمة لعرض الأوامر وأمثلة على استخدامها.\n' +
      'لتجربة أمر، اكتب `/` في القناة واختر اسمه من قائمة ديسكورد. جرّب `/protection status` لعرض إحصاءات الحذف.');
}

async function execute(interaction, { config }) {
  if (!canManageBot(interaction, config)) {
    return interaction.reply({ content: adminOnly, flags: MessageFlags.Ephemeral });
  }
  const customId = 'nexus:help:section';
  const menu = new StringSelectMenuBuilder().setCustomId(customId).setPlaceholder('اختر قسمًا من الدليل')
    .addOptions(sections.map(({ label, value, emoji, description }) => ({ label, value, emoji, description })));
  const response = await interaction.reply({
    flags: MessageFlags.Ephemeral, withResponse: true, allowedMentions: { parse: [] },
    embeds: [guide(config)], components: [new ActionRowBuilder().addComponents(menu)]
  });
  const message = response?.resource?.message ?? await interaction.fetchReply();
  const collector = message.createMessageComponentCollector({
    componentType: ComponentType.StringSelect, time: 180000,
    filter: click => click.customId === customId && click.message.id === message.id &&
      click.user.id === interaction.user.id && canManageBot(click, config) &&
      sections.some(section => section.value === click.values[0])
  });
  // نحدّث البطاقة وحدها حتى لا نعيد القائمة بعد انتهاء المهلة.
  collector.on('collect', async click => {
    const section = sections.find(item => item.value === click.values[0]);
    try {
      await click.update({ embeds: [guide(config, section)], allowedMentions: { parse: [] } });
    } catch (error) {
      logError('تحديث دليل الأوامر', error);
    }
  });
  collector.on('end', async () => {
    try {
      await interaction.editReply({ components: [] });
    } catch (error) {
      logError('إخفاء قائمة الدليل', error);
    }
  });
}

module.exports = { data, execute };
