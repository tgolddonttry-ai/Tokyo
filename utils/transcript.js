const path = require('node:path');
const fs = require('node:fs/promises');
const { randomUUID } = require('node:crypto');

const MAX_BYTES = 8 * 1024 * 1024;

function escapeHtml(value) {
  return String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

function timestamp(value) {
  const iso = new Date(value).toISOString();
  return '<time dir="ltr" datetime="' + iso + '">' + iso.slice(0, 19).replace('T', ' ') + ' UTC</time>';
}

function renderFile(file) {
  const name = '<bdi>' + escapeHtml(file.name || 'مرفق') + '</bdi>';
  const url = URL.parse(file.url);
  // لا نفتح روابط عشوائية أو نحمّل الصور تلقائيًا
  const allowed = url && url.protocol === 'https:' && !url.username && !url.password && !url.port &&
    ['cdn.discordapp.com', 'media.discordapp.net'].includes(url.hostname);
  if (!allowed) return '<p>مرفق — ' + name + '</p>';
  return '<p>مرفق — <a rel="noreferrer noopener" href="' + escapeHtml(url.href) + '">' + name + '</a></p>';
}

function renderEmbed(embed) {
  const parts = [embed.author?.name, embed.title, embed.description];
  for (const field of embed.fields || []) parts.push(field.name, field.value);
  parts.push(embed.footer?.text);
  const text = parts.filter(Boolean).map(escapeHtml).join('\n');
  return '<blockquote dir="auto">' + (text || 'بطاقة مضمّنة') + '</blockquote>';
}

function renderMessage(message) {
  const name = message.author?.tag || message.author?.username || 'مستخدم غير معروف';
  const lines = [];
  if (message.reference?.messageId) lines.push('<small>رد على الرسالة ' + escapeHtml(message.reference.messageId) + '</small>');
  if (message.content) lines.push('<p dir="auto">' + escapeHtml(message.content) + '</p>');
  for (const file of message.attachments?.values() || []) lines.push(renderFile(file));
  for (const embed of message.embeds || []) lines.push(renderEmbed(embed));
  for (const sticker of message.stickers?.values() || []) lines.push('<p>ملصق — ' + escapeHtml(sticker.name) + '</p>');
  if (!lines.length) lines.push('<p>رسالة بلا نص</p>');
  const edited = message.editedTimestamp ? ' · عُدّلت ' + timestamp(message.editedTimestamp) : '';
  return `<article>
    <header><strong><bdi>${escapeHtml(name)}</bdi></strong> <small>${escapeHtml(message.author?.id)}</small>
    <span>${timestamp(message.createdTimestamp)}${edited}</span></header>
    ${lines.join('\n')}
    <small>معرّف الرسالة ${escapeHtml(message.id)}</small>
  </article>\n`;
}

function header(channel, ticket, config) {
  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(config.NAME)} | سجل التذكرة ${escapeHtml(ticket.channel_id)}</title>
<style>
*{box-sizing:border-box}
body{margin:auto;padding:28px 16px;max-width:900px;background:#100d19;color:#f5f1ff;font:16px/1.7 Tahoma,Arial,sans-serif;overflow-wrap:anywhere}
section,article{padding:18px 22px;border-radius:14px;margin-bottom:12px;background:#1c192b;border:1px solid #322b4b}
section{background:linear-gradient(120deg,#201734,#372064);border-top:4px solid #ad82ff}
h1,p{margin:8px 0}
header{display:flex;flex-wrap:wrap;gap:4px 12px;align-items:baseline}
span{margin-inline-start:auto;font-size:13px}
small,span,aside{color:#c7c0db}
p,blockquote{white-space:pre-wrap}
blockquote{background:#141120;margin:8px 0;padding:12px;border-right:3px solid #ad82ff}
a,strong{color:#d3b1ff}
aside{font-size:14px}
</style>
</head>
<body>
<section>
<strong dir="ltr">${escapeHtml(config.NAME)}</strong>
<h1>سجل التذكرة <bdi>${escapeHtml(channel.name)}</bdi></h1>
<div>السيرفر ${escapeHtml(ticket.guild_id)} · القناة ${escapeHtml(ticket.channel_id)}</div>
<div>صاحب التذكرة ${escapeHtml(ticket.user_id)} · وقت الفتح ${timestamp(ticket.created_at)}</div>
<div>استلمها ${escapeHtml(ticket.claimed_by || 'لم تُستلم')} · أغلقها ${escapeHtml(ticket.closed_by)}</div>
<aside>سجل خاص بالدعم. تظهر الرسائل من الأقدم إلى الأحدث. قد تنتهي صلاحية روابط المرفقات.</aside>
</section>
<main>\n`;
}

async function saveTranscript(channel, ticket, config) {
  if (!/^\d+$/.test(ticket.channel_id) || channel.id !== ticket.channel_id) {
    throw new Error('معرّف قناة التذكرة غير مطابق.');
  }
  const directory = path.resolve(path.dirname(config.DB_PATH), 'transcripts', ticket.channel_id);
  await fs.mkdir(directory, { recursive: true, mode: 0o700 });
  const start = header(channel, ticket, config);
  const end = '</main></body></html>\n';
  const budget = MAX_BYTES - Buffer.byteLength(start + end);
  const temporary = [];
  let rows = [];
  let bytes = 0;
  let before;
  let messageCount = 0;

  // نحتفظ بجزء واحد في الذاكرة، ونرتب رسائله من الأقدم إلى الأحدث
  async function flush() {
    const filename = path.join(directory, randomUUID() + '.tmp');
    temporary.push(filename);
    await fs.writeFile(filename, start + rows.reverse().join('') + end, { mode: 0o600 });
    rows = [];
    bytes = 0;
  }

  try {
    while (true) {
      const batch = await channel.messages.fetch({ limit: 100, before, cache: false });
      if (!batch.size) break;
      const messages = Array.from(batch.values()).sort((a, b) => Number(BigInt(b.id) - BigInt(a.id)));
      for (const message of messages) {
        if (before && BigInt(message.id) >= BigInt(before)) throw new Error('تكرر جزء من سجل الرسائل.');
        const row = renderMessage(message);
        const size = Buffer.byteLength(row);
        if (size > budget) throw new Error('حجم رسالة واحدة يتجاوز حد ملف السجل.');
        if (bytes + size > budget) await flush();
        rows.push(row);
        bytes += size;
        before = message.id;
        messageCount++;
      }
    }
    if (!messageCount) rows.push('<p>لا توجد رسائل في القناة.</p>');
    await flush();

    // لا نعتمد الملفات النهائية إلا بعد اكتمال قراءة السجل
    const files = [];
    for (const filename of temporary.reverse()) {
      const part = String(files.length + 1).padStart(3, '0');
      const name = 'ticket-' + ticket.channel_id + '-' + part + '.html';
      const attachment = path.join(directory, name);
      await fs.rename(filename, attachment);
      files.push({ attachment, name });
    }
    return { files, messageCount };
  } finally {
    for (const filename of temporary) await fs.rm(filename, { force: true });
  }
}

module.exports = { saveTranscript };
