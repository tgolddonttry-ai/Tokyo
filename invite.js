const { id } = require('./config');
const { PermissionFlagsBits } = require('discord.js');

function inviteUrl(env = process.env) {
  const missing = ['CLIENT_ID', 'GUILD_ID'].filter(key => typeof env[key] !== 'string' || !env[key].trim());
  if (missing.length) throw new Error('أكمل القيم التالية في .env — ' + missing.join('، '));

  // نثبّت الاختيار على سيرفر Tokyo Ghoul دون تضمين التوكن في الرابط
  const url = new URL('https://discord.com/oauth2/authorize');
  url.search = new URLSearchParams({
    client_id: id(env, 'CLIENT_ID'),
    guild_id: id(env, 'GUILD_ID'),
    disable_guild_select: 'true',
    integration_type: '0',
    permissions: PermissionFlagsBits.Administrator.toString(),
    scope: 'bot applications.commands'
  }).toString();
  return url.href;
}

if (require.main === module) {
  try {
    console.log(inviteUrl());
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

module.exports = { inviteUrl };
