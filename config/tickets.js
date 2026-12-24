// المفتاح ثابت كي تظل الأزرار القديمة صالحة بعد إعادة التشغيل
const types = [
  { value: 'support', emoji: '🛠️', label: 'دعم فني', description: 'مشكلة أو استفسار عام' },
  { value: 'complaint', emoji: '🚨', label: 'شكوى / بلاغ', description: 'بلاغ عن عضو أو مخالفة' },
  { value: 'partner', emoji: '🤝', label: 'شراكة', description: 'طلب شراكة أو تعاون' },
  { value: 'staff', emoji: '🛡️', label: 'تقديم على الإدارة', description: 'تريد تنضم لفريق الإدارة؟' },
  { value: 'report', emoji: '🚨', label: 'بلاغ عن عضو', description: 'عضو خالف القوانين' },
  { value: 'appeal', emoji: '⚖️', label: 'استئناف عقوبة', description: 'تعترض على ميوت أو تحذير' },
  { value: 'ad', emoji: '📢', label: 'طلب إعلان', description: 'تريد تعلن بالسيرفر' },
  { value: 'admin', emoji: '🧾', label: 'شكوى على إداري', description: 'تصرف غلط من الإدارة' },
  { value: 'streamers', emoji: '🎫', label: 'ستريمرز' }
];

const ids = {
  menu: 'nexus:ticket:menu',
  open: 'nexus:ticket:open',
  claim: 'nexus:ticket:claim',
  quickReply: 'nexus:ticket:quickReply',
  sendReply: 'nexus:ticket:sendReply',
  close: 'nexus:ticket:close'
};

// المدة من فتح التذكرة ثم بين كل تذكيرين للدعم
const reminderMs = 20 * 60 * 1000;
const waitingText = [
  '💜 **وصلتنا رسالتك، شكرًا لتواصلك معنا!**',
  '⏳ انتظر حضور فريق الدعم الفني، وأرسل تفاصيل مشكلتك أو استفسارك هنا إلى أن يحضروا.',
  '🔕 نرجو عدم المنشن، بننبّه الفريق تلقائيًا.'
].join('\n');

const categoryName = '🎫・تذاكر الدعم';

module.exports = { types, ids, reminderMs, waitingText, categoryName };
