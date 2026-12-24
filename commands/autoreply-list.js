const { SlashCommandBuilder } = require('discord.js');
const { feedback } = require('../handlers/autoReplies');

const data = new SlashCommandBuilder().setName('autoreply-list')
  .setDescription('اعرض العبارات المسجّلة مع بداية كل رد تلقائي')
  .addIntegerOption(option => option.setName('page').setDescription('رقم الصفحة، بدءًا من 1، وفي كل صفحة حتى 10 ردود').setMinValue(1));

const pageSize = 10;

// نعرض مقتطفات قصيرة في كتلة نصية لتفادي تنسيق الروابط والمنشن وتجاوز حد الرسالة.
function preview(reply) {
  const line = reply.replace(/\s+/gu, ' ');
  return line.length <= 70 ? line : line.slice(0, 69).replace(/[\ud800-\udbff]$/u, '') + '…';
}

async function execute(interaction, { db }) {
  const { guildId, options } = interaction;
  const { count } = db.prepare('SELECT COUNT(*) AS count FROM auto_replies WHERE guild_id = ?').get(guildId);
  if (!count) return feedback(interaction, 'لا توجد ردود تلقائية بعد. أضف أول رد عبر /autoreply-add.');
  const page = options.getInteger('page') ?? 1;
  const pages = Math.ceil(count / pageSize);
  if (page < 1 || page > pages) return feedback(interaction, 'اختر صفحة من 1 إلى ' + pages + '.');

  const offset = (page - 1) * pageSize;
  const rows = db.prepare(`SELECT word, reply FROM auto_replies WHERE guild_id = ?
    ORDER BY match_key LIMIT ? OFFSET ?`).all(guildId, pageSize, offset);
  const lines = rows.map(({ word, reply }, index) => (offset + index + 1) + '. ' + word + ' ← ' + preview(reply));
  const header = 'الردود التلقائية (' + count + ') • صفحة ' + page + ' من ' + pages;
  return feedback(interaction, header + '\n```\n' + lines.join('\n').replaceAll('`', 'ˋ') + '\n```');
}

module.exports = { data, execute };
