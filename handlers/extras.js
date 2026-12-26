// ميزات منقولة من tokyo-bot (ملفات ESM داخل extras/).
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { Events } = require('discord.js');
const { logError } = require('../utils/errors');

async function startExtras({ client, config }) {
  process.env.DATA_DIR ||= path.dirname(config.DB_PATH);
  const file = path.join(__dirname, '..', 'extras', 'cogs', 'private_voice.js');
  const voice = await import(pathToFileURL(file).href);
  client.on(Events.InteractionCreate, interaction => {
    if (interaction.guildId && interaction.guildId !== config.GUILD_ID) return;
    if (interaction.isMessageComponent() || interaction.isModalSubmit()) client.emit('componentInteraction', interaction);
  });
  voice.setup(client);
}

module.exports = { startExtras: context => startExtras(context).catch(error => logError('الرومات الخاصة', error)) };
