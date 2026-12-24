const { containsLink } = require('./links');
const { hasImage } = require('./images');
const { MENTION_LIMIT, REPEAT_LIMIT, REPEAT_MS } = require('./spamGuard');

function* visibleText(part, forwarded) {
  yield part.content;
  if (part.poll) {
    yield part.poll.question?.text;
    for (const answer of part.poll.answers.values()) yield answer.text;
  }
  // قد يعيد العضو توجيه بطاقة فيها رابط دون أن يكتب أي نص.
  if (forwarded) {
    for (const item of part.embeds || []) {
      const embed = item.data || item;
      if (embed.type !== 'rich') continue;
      yield embed.url;
      yield embed.author?.url;
      yield embed.title;
      yield embed.description;
      for (const field of embed.fields || []) {
        yield field.name;
        yield field.value;
      }
    }
  }
}

// ندمج أسباب الحذف في تنبيه واحد، حتى عند إعادة توجيه أكثر من رسالة.
function checkContent(parts, filter) {
  const words = new Set();
  let image = false;
  let link = false;
  for (const [index, part] of parts.entries()) {
    for (const text of visibleText(part, index > 0)) {
      if (!text) continue;
      for (const word of filter.findAll(text)) words.add(word);
      link ||= containsLink(text);
    }
    image ||= hasImage(part);
  }
  return { word: words.size > 0, words: Array.from(words), image, link, repeat: false, mentions: false };
}

function listWords(words) {
  // نترك مساحة بباقي الرسالة لأسباب الحذف الأخرى وحد ديسكورد البالغ 2000 محرف.
  const shown = [];
  let size = 0;
  for (const word of words) {
    size += word.length + 7;
    if (size > 1300) break;
    shown.push('«' + word + '»');
  }
  const remaining = words.length - shown.length;
  return shown.join('، ') + (remaining ? ' و' + remaining + ' أخرى' : '');
}

function reasons(result, deleted = false) {
  const lines = [];
  if (result.word) {
    const label = result.words.length === 1 ? 'كلمة' : 'الكلمات';
    const prefix = deleted ? 'حُذفت رسالتك لأنك أرسلت ' : 'أرسلت ';
    lines.push(prefix + label + ' ' + listWords(result.words) + ' بدون تشفير.');
  }
  if (result.image || result.link) {
    const media = result.image && result.link ? 'الصور والروابط' : result.image ? 'الصور' : 'الروابط';
    lines.push('🎫 ' + media + ' ممنوعة هنا. أرسلها داخل تذكرة دعم فقط.');
  }
  if (result.repeat) lines.push('🔁 تكرّرت نفس الرسالة ' + REPEAT_LIMIT + ' مرات أو أكثر خلال ' +
    REPEAT_MS / 1000 + ' ثانية. انتظر قليلًا قبل الإرسال.');
  if (result.mentions) lines.push('🔔 تجنّب المنشن الجماعي. اكتفِ بأقل من ' + MENTION_LIMIT + ' أعضاء أو رتب في الرسالة.');
  if (deleted && !result.word && lines.length) lines.unshift('حُذفت رسالتك.');
  return lines;
}

module.exports = { checkContent, reasons };
