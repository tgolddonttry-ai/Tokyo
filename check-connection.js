const { ChannelType, Events, GatewayCloseCodes, PermissionFlagsBits, RESTJSONErrorCodes } = require('discord.js');
const { readConfig } = require('./config');
const { createClient } = require('./utils/client');
const { canManageRoom } = require('./utils/adminCommand');

class CheckError extends Error {}
class MembershipLost extends CheckError {
  constructor() {
    super('تغيّرت عضوية البوت في السيرفر. تحقق من سجل التدقيق في Discord.');
  }
}

function checkedConfig(env) {
  const keys = ['DISCORD_TOKEN', 'CLIENT_ID', 'GUILD_ID', 'OWNER_ID'];
  const missing = keys.filter(key => !env[key]?.trim());
  if (missing.length) throw new CheckError('أكمل القيم التالية في .env — ' + missing.join('، '));
  try {
    return readConfig(env);
  } catch (error) {
    // رسائل التحقق من الإعدادات تذكر اسم المتغير فقط
    throw new CheckError(error.message);
  }
}

// لا نعرض بيانات الطلب أو نص الأخطاء الصادرة من الشبكة
function diagnostic(error) {
  if (error instanceof CheckError) return error.message;
  if ([GatewayCloseCodes.DisallowedIntents, GatewayCloseCodes.InvalidIntents].includes(error?.code)
    || /invalid intents|disallowed intents/i.test(error?.message)) {
    return 'راجع Server Members Intent وMessage Content Intent في صفحة Bot في Discord Developer Portal.';
  }
  if (error?.status === 401 || error?.code === 'TokenInvalid'
    || error?.code === GatewayCloseCodes.AuthenticationFailed || error?.message === 'Authentication failed') {
    return 'رفض Discord توكن البوت. راجع DISCORD_TOKEN.';
  }
  if (error?.code === RESTJSONErrorCodes.UnknownMember) return 'تحقق من وجود حساب OWNER_ID في السيرفر.';
  return 'تعذّر التحقق من الاتصال بديسكورد. راجع الشبكة وصلاحيات البوت.';
}

// أذونات القنوات قد تختلف عن الأذونات العامة. لا نغيّر رتب البوت هنا
const features = [
  'ManageGuild', 'CreateInstantInvite', 'ViewAuditLog',
  'ViewChannel', 'SendMessages', 'ReadMessageHistory', 'EmbedLinks', 'AttachFiles',
  'ManageMessages', 'ManageChannels', 'ManageRoles', 'AddReactions', 'MentionEveryone', 'SendMessagesInThreads'
];

function permissionSummary(bot, guild) {
  if (bot.permissions.has(PermissionFlagsBits.Administrator)) return 'لدى البوت صلاحية Administrator.';
  const missing = features.filter(name => !bot.permissions.has(PermissionFlagsBits[name]));
  const details = missing.length
    ? 'الصلاحيات الغائبة على مستوى السيرفر هي ' + missing.join('، ')
    : 'تتوفر الصلاحيات الأساسية على مستوى السيرفر.';
  let summary = 'يعمل البوت دون Administrator. ' + details + ' وقد تختلف الصلاحيات حسب القناة.';
  if (guild.channels?.cache) {
    const channels = Array.from(guild.channels.cache.values());
    const text = channels.filter(channel => [ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(channel.type));
    const categories = channels.filter(channel => channel.type === ChannelType.GuildCategory);
    const count = (list, flags) => list.filter(channel => channel.permissionsFor(bot)?.has(flags)).length;
    const p = PermissionFlagsBits;
    const visible = count(text, [p.ViewChannel]);
    const post = count(text, [p.ViewChannel, p.SendMessages]);
    const moderate = count(text, [p.ViewChannel, p.ManageMessages]);
    const tickets = count(categories, [p.ViewChannel, p.ManageChannels, p.ManageRoles]);
    summary += '\nالقنوات النصية المرئية ' + visible + '، القابلة للإرسال ' + post +
      '، القابلة لإدارة الرسائل ' + moderate + '، التصنيفات القابلة لإدارة القنوات والأذونات ' + tickets;
  }
  return summary;
}

async function verifyGuild(client, config) {
  if (client.application.id !== config.CLIENT_ID) {
    throw new CheckError('التوكن لا ينتمي إلى التطبيق المحدد في CLIENT_ID.');
  }
  const guild = client.guilds.cache.get(config.GUILD_ID);
  if (!guild?.available) throw new CheckError('تأكد من GUILD_ID ودعوة البوت إلى السيرفر وتوفره.');
  const checkCurrent = () => {
    if (!guild.available || client.guilds.cache.get(config.GUILD_ID) !== guild) throw new MembershipLost();
  };
  let bot;
  try {
    bot = await guild.members.fetchMe({ force: true });
  } catch (error) {
    if (error.code === RESTJSONErrorCodes.UnknownMember) throw new MembershipLost();
    throw error;
  }
  checkCurrent();
  const owner = await guild.members.fetch({ user: config.OWNER_ID, force: true });
  checkCurrent();
  if (owner.id !== config.OWNER_ID || owner.user.bot) {
    throw new CheckError('ضع معرّف حسابك الشخصي في OWNER_ID.');
  }
  const summary = permissionSummary(bot, guild);
  if (!canManageRoom(owner, config.OWNER_ID)) throw new CheckError('فشل التحقق من حساب المالك لأوامر الرومات.');
  if (!owner.permissions) return summary;
  return summary + (owner.permissions.has(PermissionFlagsBits.Administrator)
    ? '\nيملك حساب المالك صلاحية Administrator لأوامر الرومات.'
    : '\nيملك حساب OWNER_ID تحكم البوت في الرومات دون رتبة Administrator.');
}

// جلسة فحص مؤقتة لا تسجّل أوامر ولا تنشر رسائل
async function checkConnection(client, config, timeoutMs = 29000) {
  let timer;
  try {
    return await new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(new CheckError('انتهت مهلة الاتصال بديسكورد.')), timeoutMs);
      client.on(Events.Error, reject);
      client.on(Events.ShardError, reject);
      client.once(Events.ShardDisconnect, reject);
      client.once(Events.ClientReady, () => verifyGuild(client, config).then(resolve, reject));
      client.login(config.DISCORD_TOKEN).catch(reject);
    });
  } finally {
    clearTimeout(timer);
    await client.destroy();
  }
}

if (require.main === module) {
  // مهلة أخيرة إذا تعطّل إغلاق الاتصال
  setTimeout(() => {
    console.error('تجاوز فحص الاتصال مهلة 30 ثانية.');
    process.exit(1);
  }, 30000).unref();

  async function main() {
    const config = checkedConfig(process.env);
    const summary = await checkConnection(createClient(), config);
    console.log('نجح الاتصال بديسكورد والتحقق من التطبيق والسيرفر وعضوية المالك. أُغلقت جلسة الفحص.');
    console.log(summary);
  }

  main().catch(error => {
    console.error(diagnostic(error));
    process.exitCode = 1;
  });
}

module.exports = { checkedConfig, checkConnection, diagnostic, verifyGuild, MembershipLost };
