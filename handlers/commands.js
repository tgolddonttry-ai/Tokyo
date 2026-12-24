const { readdirSync } = require('node:fs');
const path = require('node:path');
const { SlashCommandBuilder } = require('discord.js');

// نفس الفحص عند التشغيل والتسجيل
function loadCommands(directory = path.join(__dirname, '..', 'commands')) {
  const commands = new Map();
  for (const file of readdirSync(directory).sort()) {
    if (!file.endsWith('.js')) continue;
    const command = require(path.join(directory, file));
    if (!(command?.data instanceof SlashCommandBuilder) || typeof command.execute !== 'function') {
      throw new Error('تعريف الأمر غير مكتمل في ' + file);
    }
    const { name } = command.data.toJSON();
    if (commands.has(name)) throw new Error('اسم أمر مكرر /' + name);
    commands.set(name, command);
  }
  return commands;
}

module.exports = { loadCommands };
