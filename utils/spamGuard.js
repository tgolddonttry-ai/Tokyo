const { createHash } = require('node:crypto');

const REPEAT_LIMIT = 4;
const REPEAT_MS = 12000;
const MENTION_LIMIT = 6;
const MAX_MESSAGES = 4096;

function excessiveMentions(message) {
  // نعدّ المنشن المكتوب الذي أكّده ديسكورد فقط، حتى لا نضيف صاحب الرد تلقائيًا.
  const ids = new Set();
  for (const match of (message.content || '').matchAll(/<@([!&]?)(\d{1,20})>/g)) {
    const mentions = match[1] === '&' ? message.mentions?.roles : message.mentions?.users;
    if (mentions?.has(match[2])) ids.add(match[2]);
    if (ids.size >= MENTION_LIMIT) return true;
  }
  return false;
}

function createSpamGuard() {
  const recent = new Map();
  const counts = new Map();

  function repeated(message, now) {
    const channel = message.channelId || message.channel?.id;
    if (!message.guildId || !channel || !message.author?.id || !message.id || message.editedTimestamp != null) {
      return false;
    }
    const text = (message.content || '').normalize('NFKC').toLowerCase()
      .replace(/[\p{Default_Ignorable_Code_Point}\p{Cf}]/gu, '').trim().replace(/\s+/gu, ' ');
    if (!text) return false;
    const seen = recent.get(message.id);
    if (seen && now - seen.time < REPEAT_MS) return false;

    // ترتيب الإدراج يسمح بإخراج أقدم الرسائل بلا مؤقت لكل عضو.
    for (const [id, entry] of recent) {
      if (now - entry.time < REPEAT_MS && recent.size < MAX_MESSAGES) break;
      recent.delete(id);
      const remaining = counts.get(entry.key) - 1;
      if (remaining) counts.set(entry.key, remaining);
      else counts.delete(entry.key);
    }
    // نخزّن بصمة النص فقط ونفصل عدّادات الأعضاء والرومات والسيرفرات.
    const digest = createHash('sha256').update(text).digest('base64url');
    const key = [message.guildId, channel, message.author.id, digest].join(':');
    const count = (counts.get(key) || 0) + 1;
    recent.set(message.id, { time: now, key });
    counts.set(key, count);
    return count >= REPEAT_LIMIT;
  }

  return function inspect(message, { isNew = true, duplicates = true, mentions = true } = {}, now = Date.now()) {
    const reasons = [];
    if (isNew && duplicates && repeated(message, now)) reasons.push('repeat');
    if (mentions && excessiveMentions(message)) reasons.push('mentions');
    return reasons;
  };
}

module.exports = { createSpamGuard, REPEAT_LIMIT, REPEAT_MS, MENTION_LIMIT };
