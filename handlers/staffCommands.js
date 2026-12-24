const { PermissionFlagsBits: P } = require('discord.js');
const { levelOf, levels } = require('../utils/staffLevels');
const { commandText } = require('../utils/adminCommand');
const { logError } = require('../utils/errors');

// أقل مستوى لكل أمر (الأصلية + المخصصة)
const needed = {
  'ميوت': 2, 'اخرص': 2,
  'فك': 2,
  'سحب': 3, 'تعال': 3,
  'فصل': 3,
  'طرد': 3,
  'سجن': 3,
  'رتبة': 4,
  'باند': 4, 'تف': 4,
  'فكباند': 4
};

const dangerous = [P.Administrator, P.ManageGuild, P.ManageRoles, P.ManageChannels, P.BanMembers, P.KickMembers,
  P.ModerateMembers, P.ManageMessages, P.MoveMembers, P.MuteMembers, P.DeafenMembers, P.ManageWebhooks, P.MentionEveryone];

const pattern = /^!?\s*(ميوت|اخرص|فكباند|فك|سحب|تعال|فصل|طرد|باند|تف|سجن|رتبة)\s+(?:<@!?(\d{17,20})>|(\d{17,20}))\s*(.*)$/su;
const unit = { 'د': 60e3, m: 60e3, 'س': 3600e3, h: 3600e3, 'ي': 86400e3, d: 86400e3 };

async function handleStaffCommand(message, { config, db }) {
  if (message.guildId !== config.GUILD_ID || message.author.bot || message.webhookId) return false;
  const match = pattern.exec(commandText(message.content));
  if (!match) return false;
  const [, name, mentioned, raw, rest] = match;
  const targetId = mentioned || raw;
  const say = async content => {
    await message.reply({ content, allowedMentions: { parse: [], repliedUser: false }, failIfNotExists: false });
    return true;
  };
  try {
    const { guild } = message;
    const actor = await guild.members.fetch({ user: message.author.id, force: true });
    const level = levelOf(actor, db, config);
    if (!level) return false;
    if (level < needed[name]) return say('🔒 رتبتك لا تسمح بهذا الأمر.');
    const reason = 'بواسطة ' + actor.user.tag + ' (' + actor.id + ')';

    if (name === 'فكباند') {
      await guild.bans.remove(targetId, reason);
      return say('✅ تم فك الباند.');
    }

    const target = await guild.members.fetch({ user: targetId, force: true }).catch(() => null);
    if (!target) return say('العضو غير موجود في السيرفر.');
    const boss = [config.OWNER_ID, guild.ownerId].includes(actor.id);

    // لا أحد ينفذ على نفسه أو على من يساويه أو أعلى منه (الرتب تحت مستواه فقط).
    if (name !== 'رتبة' && !boss && (target.id === actor.id || levelOf(target, db, config) >= level ||
        target.roles.highest.position >= actor.roles.highest.position)) {
      return say('🔒 لا يمكنك تنفيذ الأمر على هذا العضو.');
    }

    if (name === 'ميوت' || name === 'اخرص') {
      const time = /^(\d{1,4})\s*([دسيmhd])(?:\s+|$)/u.exec(rest);
      const ms = time ? Number(time[1]) * unit[time[2]] : 10 * 60e3;
      if (ms <= 0 || ms > 28 * 86400e3) return say('المدة من دقيقة إلى 28 يوم.');
      await target.timeout(ms, reason);
      return say('🔇 تم الميوت لمدة ' + Math.round(ms / 60e3) + ' دقيقة.');
    }

    if (name === 'فك') {
      await target.timeout(null, reason);
      return say('🔊 تم فك الميوت.');
    }

    if (name === 'سحب' || name === 'تعال') {
      const room = actor.voice.channel;
      if (!room) return say('ادخل روم صوتي الأول.');
      if (!target.voice.channel) return say('العضو مش في روم صوتي.');
      if (!room.permissionsFor(actor).has(P.Connect)) return say('🔒 ليس لديك دخول لهذا الروم.');
      await target.voice.setChannel(room, reason);
      return say('✅ تم السحب.');
    }

    if (name === 'فصل') {
      if (!target.voice.channel) return say('العضو مش في روم صوتي.');
      await target.voice.disconnect(reason);
      return say('✅ تم الفصل.');
    }

    if (name === 'طرد') {
      await target.kick(reason);
      return say('✅ تم الطرد.');
    }

    if (name === 'باند' || name === 'تف') {
      await target.ban({ reason });
      return say('⛔ تم الباند.');
    }

    if (name === 'سجن') {
      const jailRoleId = config.JAIL_ROLE_ID || process.env.JAIL_ROLE_ID;
      const jailRole = jailRoleId ? guild.roles.cache.get(jailRoleId) : null;
      if (!jailRole) return say('⚠️ ضيف متغير JAIL_ROLE_ID في إعدادات Railway الأول (ID رتبة السجن).');
      await target.roles.add(jailRole, reason);
      if (target.voice.channel) await target.voice.disconnect(reason).catch(() => {});
      return say('🔒 تم سجن العضو.');
    }

    const role = guild.roles.cache.get(/<@&(\d{17,20})>/.exec(rest)?.[1]);
    if (!role || role.id === guild.id || role.managed) return say('اكتب: !رتبة @العضو @الرتبة');
    if (!boss && (role.position >= actor.roles.highest.position || (levels(db, guild.id).get(role.id) || 0) >= level ||
        target.roles.highest.position >= actor.roles.highest.position || dangerous.some(flag => role.permissions.has(flag)))) {
      return say('🔒 لا يمكنك إدارة هذه الرتبة لهذا العضو.');
    }
    const has = target.roles.cache.has(role.id);
    await target.roles[has ? 'remove' : 'add'](role, reason);
    return say(has ? '✅ تم سحب الرتبة.' : '✅ تم إعطاء الرتبة.');
  } catch (error) {
    logError('أمر إداري ' + name, error);
    return say('تعذّر التنفيذ. تأكد إن رتبة البوت أعلى من العضو والرتبة.');
  }
}

module.exports = { handleStaffCommand };