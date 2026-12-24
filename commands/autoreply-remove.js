const { SlashCommandBuilder } = require('discord.js');
const { replyKey, wordOption, feedback } = require('../handlers/autoReplies');

const data = new SlashCommandBuilder().setName('autoreply-remove')
  .setDescription('احذف ردًا تلقائيًا بكتابة عبارته كما تظهر في قائمة الردود')
  .addStringOption(wordOption);

async function execute(interaction, { db }) {
  const key = replyKey(interaction.options.getString('word', true));
  const { changes } = db.prepare('DELETE FROM auto_replies WHERE guild_id = ? AND match_key = ?')
    .run(interaction.guildId, key);
  return feedback(interaction, changes ? 'حُذف الرد التلقائي.' : 'لا يوجد رد تلقائي لهذه العبارة.');
}

module.exports = { data, execute };
