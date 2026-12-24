// تعديلات الأوامر تُحفظ في SQLite وتسبق القائمة الافتراضية
module.exports = {
  words: ['Hack', 'Hacks', 'Spoofer', 'Spoofers', 'هاك', 'هاكات', 'سبوفر', 'سبوفرات'],
  // نقبل الصفر بين الحروف أو بدل حرف o مثل Ha0ck و Sp00fer
  allowZero: true,
  allowSpoilers: true,
  allowDotted: true,
  warningMs: 12000
};
