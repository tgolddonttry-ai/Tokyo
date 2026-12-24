const { ActionRowBuilder, ButtonBuilder, ButtonStyle, escapeMarkdown } = require('discord.js');
const { createEmbed } = require('./embed');
const { containsLink } = require('./links');

const validId = id => /^\d{1,20}$/.test(String(id ?? ''));
const executorLabel = 'المنفّذ';
const reasonLabel = 'السبب المسجّل';
const auditLabel = 'معرّف السجل';

// نحافظ على حدود ديسكورد دون قطع رمز تعبيري من المنتصف.
function clip(text, size) {
  if (text.length <= size) return text;
  return text.slice(0, size - 1).replace(/[\uD800-\uDBFF]$/, '') + '…';
}

// السبب نص حر يكتبه المسؤول، فلا نعرض فيه روابط أو منشن أو بيانات دخول.
function safeReason(reason, config) {
  const text = String(reason || '').replace(/[\p{Cc}\p{Cf}]/gu, ' ').trim();
  if (!text) return '';
  if (containsLink(text) || /[a-z]+:\/\/|[\w-]{22,}|\b(?:token|password|secret)\b|توكن|كلمة المرور/i.test(text)
    || (config.DISCORD_TOKEN && text.includes(config.DISCORD_TOKEN))) {
    return 'حُجب السبب لاحتوائه على رابط أو بيانات حساسة.';
  }
  return clip(escapeMarkdown(text.replace(/[<>@]/g, ' ')).trim(), 512);
}

function logCard(config, guild, entry, descriptor) {
  const executor = entry.executorId ?? entry.executor?.id;
  const stamp = Number.isFinite(entry.createdTimestamp) ? entry.createdTimestamp : Date.now();
  const embed = createEmbed(config)
    .setTitle(clip(descriptor.title, 256))
    .setDescription('<t:' + Math.floor(stamp / 1000) + ':F>  •  <t:' + Math.floor(stamp / 1000) + ':R>');
  if (descriptor.color != null) embed.setColor(descriptor.color);

  // نستخدم الصور المتاحة محليًا حتى لا نطلب بيانات المستخدمين عند كل حدث.
  const cached = id => validId(id) ? guild.members?.cache?.get(id) ?? guild.client?.users?.cache?.get(id) : null;
  const target = cached(descriptor.memberId) ?? (descriptor.memberId && descriptor.memberId === entry.target?.id ? entry.target : null);
  const avatar = target?.displayAvatarURL?.({ size: 128 }) ??
    (entry.executor ?? cached(executor))?.displayAvatarURL?.({ size: 128 });
  if (avatar) {
    if (config.LOGO_URL) embed.setAuthor({ name: config.NAME, url: config.INVITE, iconURL: config.LOGO_URL });
    embed.setThumbnail(avatar);
  }

  const fields = [];
  if (descriptor.kind !== 'members') {
    fields.push({ name: executorLabel, value: validId(executor) ? '<@' + executor + '> · `' + executor + '`' :
      'لم يحدّد Discord المنفّذ.' });
    if (validId(entry.id)) embed.setFooter({ text: auditLabel + ' • ' + entry.id });
  }
  fields.push(...descriptor.fields);
  const reason = safeReason(entry.reason, config);
  if (reason) fields.push({ name: reasonLabel, value: reason });

  // نتقيّد بالسقف الإجمالي للبطاقة إضافة إلى حد كل حقل.
  for (const field of fields.slice(0, 25)) {
    const name = clip(field.name, 256);
    const limit = Math.min(1024, 6000 - embed.length - name.length);
    if (limit < 1) break;
    embed.addFields({ name, value: clip(field.value, limit), inline: Boolean(field.inline) });
  }

  const copy = new ButtonBuilder().setCustomId('nexus:log:ids').setEmoji('📋')
    .setLabel('نسخ المعرّفات').setStyle(ButtonStyle.Secondary);
  return { embeds: [embed], components: [new ActionRowBuilder().addComponents(copy)], allowedMentions: { parse: [] } };
}

// نقرأ الحقول التي ينشئها البوت فقط. لا نستخرج أي أرقام من السبب أو أسماء الرومات.
const userFields = new Set([executorLabel, 'العضو', 'العضو المحتمل • غير مؤكّد', 'البوت', 'صاحب الرسائل',
  'المالك السابق', 'المالك الجديد']);
const channelFields = new Set(['الروم', 'التصنيف', 'الروم السابق المحتمل', 'الروم الوجهة']);
const roleFields = new Set(['الرتبة', '➕ الرتب الممنوحة', '➖ الرتب المسحوبة']);

function idsReply(message) {
  const card = message.embeds?.[0];
  const data = card?.data ?? card;
  const ids = new Map();
  for (const { name, value } of data?.fields ?? []) {
    const type = userFields.has(name) ? '@' : channelFields.has(name) ? '#' : roleFields.has(name) ? '@&' : null;
    if (!type) continue;
    for (const line of value.split('\n')) {
      const ref = line.match(/^<(@&|@|#)(\d{1,20})> · `\2`(?: · |$)/);
      const removed = line.match(/^المعرّف `(\d{1,20})`$/);
      const id = ref?.[1] === type ? ref[2] : removed?.[1];
      if (!id) continue;
      if (!ids.has(id)) ids.set(id, new Set());
      ids.get(id).add(name);
    }
  }
  const auditId = data?.footer?.text?.match(/^معرّف السجل • (\d{1,20})$/)?.[1];
  if (auditId) ids.set(auditId, new Set([auditLabel]));
  if (!ids.size) return 'لم يتوفر معرّف قابل للنسخ في هذا السجل.';
  let reply = 'اضغط مطوّلًا على الرقم المطلوب لنسخه.';
  for (const [id, labels] of ids) {
    const block = '\n**' + Array.from(labels).join(' · ') + '**\n```\n' + id + '\n```';
    if (reply.length + block.length > 2000) break;
    reply += block;
  }
  return reply;
}

module.exports = { logCard, idsReply };
