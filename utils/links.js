const { isIP } = require('node:net');
const { LinkifyIt } = require('linkify-it');
const tlds = require('tlds');

// نفحص النطاقات المعروفة كي لا تُحذف الكلمات المفصولة بنقاط.
const linkify = new LinkifyIt({ tlds, fuzzyLink: true, fuzzyEmail: false, fuzzyIP: false });

function containsLink(text) {
  if (!text) return false;

  // نزيل المحارف الخفية ونفصل علامات تنسيق ديسكورد عن الرابط.
  const clean = text.normalize('NFKC')
    .replace(/\p{Default_Ignorable_Code_Point}/gu, '')
    .replace(/。/gu, '.')
    .replace(/\\([.:/])/g, '$1')
    .replace(/[|`*_~]+/g, ' ');

  // قد يلتصق الرابط بنص عربي، أو ينتهي بنطاق محلي.
  if (/(?:https?|ftp|discord):\/\/[\p{L}\p{N}\[]|\bwww\.[\p{L}\p{N}]/iu.test(clean)) return true;

  // نتجاهل المنفذ عند فحص اسم النطاق المجرد.
  if (linkify.test(clean.replace(/:(?=\d{1,5}\b)/g, '/'))) return true;

  // وجود مسار أو منفذ يميّز عنوان الشبكة المجرد عن رقم إصدار مثل 1.2.3.4.
  const addresses = /(?<![\p{L}\p{N}.])(?:(\d{1,3}(?:\.\d{1,3}){3})|\[([a-f\d:.]+)\])(?=:\d{1,5}\b|[/?#])/giu;
  for (const match of clean.matchAll(addresses)) {
    if (isIP(match[1] || match[2])) return true;
  }
  return false;
}

module.exports = { containsLink };
