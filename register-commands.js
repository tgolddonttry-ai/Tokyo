const { REST, Routes } = require('discord.js');
const { readConfig } = require('./config');
const { loadCommands } = require('./handlers/commands');
const { logError } = require('./utils/errors');

async function registerCommands(commands, config, rest, stillActive = () => true) {
  const route = Routes.applicationGuildCommands(config.CLIENT_ID, config.GUILD_ID);
  const bodies = Array.from(commands.values(), command => command.data.toJSON());
  // نحدّث كل أمر باسمه ونترك باقي الأوامر كما هي
  for (const body of bodies) {
    if (!stillActive()) return;
    await rest.post(route, { body });
    console.log('تم تسجيل /' + body.name);
  }
}

async function main() {
  const commands = loadCommands();
  if (!commands.size) {
    console.log('مجلد الأوامر فارغ. لم تتغير أوامر السيرفر.');
    return;
  }
  const config = readConfig();
  const rest = new REST({ version: '10' }).setToken(config.DISCORD_TOKEN);
  await registerCommands(commands, config, rest);
}

if (require.main === module) {
  main().catch(error => {
    logError('تعذر تسجيل الأوامر', error);
    process.exitCode = 1;
  });
}

module.exports = { registerCommands };
