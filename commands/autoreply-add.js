const { SlashCommandBuilder } = require('discord.js');
const { replyKey, reserved, wordOption, feedback } = require('../handlers/autoReplies');

const data = new SlashCommandBuilder().setName('autoreply-add')
  .setDescription('أضف ردًا تلقائيًا أو عدّل الرد بكتابة العبارة نفسها')
  .addStringOption(wordOption)
  .addStringOption(option => option.setName('reply').setDescription('اكتب رد البوت، مثل «أهلًا بك في السيرفر!»')
    .setMinLength(1).setMaxLength(2000).setRequired(true));

async function execute(interaction, { db }) {
  const { guildId, options } = interaction;
  const word = options.getString('word', true).trim().replace(/\s+/gu, ' ');
  const reply = options.getString('reply', true).trim();
  const key = replyKey(word);
  if (!/[^\s\p{Cf}\p{M}]/u.test(key) || word.length > 100) {
    return feedback(interaction, 'اكتب كلمة أو عبارة واضحة لا تتجاوز 100 حرف.');
  }
  if (reserved(key)) return feedback(interaction, 'اختر عبارة أخرى. هذه الصيغة مخصّصة للأوامر.');
  if (!/[^\s\p{Cf}\p{M}]/u.test(reply) || reply.length > 2000) {
    return feedback(interaction, 'اكتب ردًا غير فارغ بحد أقصى 2000 حرف.');
  }

  const existing = db.prepare('SELECT 1 FROM auto_replies WHERE guild_id = ? AND match_key = ?')
    .get(guildId, key);
  db.prepare(`INSERT INTO auto_replies (guild_id, match_key, word, reply) VALUES (?, ?, ?, ?)
    ON CONFLICT(guild_id, match_key) DO UPDATE SET word = excluded.word, reply = excluded.reply`)
    .run(guildId, key, word, reply);
  return feedback(interaction, existing ? 'حُدّث الرد التلقائي.' : 'أُضيف الرد التلقائي.');
}

module.exports = { data, execute };
