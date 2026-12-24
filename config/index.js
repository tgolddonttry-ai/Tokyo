const path = require('node:path');
const { existsSync } = require('node:fs');

const envFile = path.join(__dirname, '..', '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);
require('./network');

// معرّفات Tokyo Ghoul فقط. يبقى التوكن في متغيّرات Railway الخاصة.
process.env.CLIENT_ID ??= '1452409978458734804';
process.env.GUILD_ID ??= '1384500194770685962';
process.env.OWNER_ID ??= '1068180339018702889';

function required(env, key) {
  const value = env[key]?.trim();
  if (!value) throw new Error('قيمة مطلوبة في .env باسم ' + key);
  return value;
}

function id(env, key) {
  const value = required(env, key);
  // نحتفظ بالمعرّفات كنصوص حتى لا تفقد دقتها
  if (!/^[1-9]\d{16,19}$/.test(value) || BigInt(value) > 18446744073709551615n) {
    throw new Error('معرّف Discord غير صالح في ' + key);
  }
  return value;
}

function imageUrl(env, key) {
  const value = env[key]?.trim();
  if (!value) return null;
  const url = URL.parse(value);
  if (!url || url.protocol !== 'https:' || url.username || url.password || value.length > 2048) {
    throw new Error('رابط HTTPS غير صالح في ' + key);
  }
  return url.href;
}

function readConfig(env = process.env) {
  const token = required(env, 'DISCORD_TOKEN');
  const guildId = id(env, 'GUILD_ID');
  const roles = (env.ADMIN_ROLE_IDS || '').split(/[,،]/).map(value => value.trim()).filter(Boolean);
  for (const value of roles) {
    id({ ADMIN_ROLE_IDS: value }, 'ADMIN_ROLE_IDS');
    if (value === guildId) throw new Error('لا يمكن استثناء @everyone في ADMIN_ROLE_IDS.');
  }
  return Object.freeze({
    DISCORD_TOKEN: token,
    CLIENT_ID: id(env, 'CLIENT_ID'),
    GUILD_ID: guildId,
    ADMIN_ROLE_IDS: Object.freeze(Array.from(new Set(roles))),
    PROTECTION: require('./protection'),
    OWNER_ID: id(env, 'OWNER_ID'),
    LOGO_URL: imageUrl(env, 'LOGO_URL'),
    BANNER_URL: imageUrl(env, 'BANNER_URL'),
    NAME: 'Tokyo Ghoul',
    INVITE: 'https://discord.gg/nxc1',
    ABOUT_ME: 'بوت النظام الخاص بسيرفر tokyo ghoul',
    COLOR: 0x8236ce,
    DB_PATH: path.join(__dirname, '..', 'data', 'nexus.sqlite')
  });
}

module.exports = { readConfig, id };
