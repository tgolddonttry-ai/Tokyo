const { AttachmentBuilder, Events } = require('discord.js');
const settings = require('../config/server');
const rules = require('../config/invites');
const { welcomeCard } = require('../utils/welcomeCard');
const { logError } = require('../utils/errors');

function startWelcome({ client, config, rewards }, isActive) {
  async function welcome(member) {
    if (!isActive() || member.guild.id !== config.GUILD_ID || member.user.bot) return;
    const number = member.guild.memberCount;
    const inviterId = await rewards.whoInvited(member);
    const channel = member.guild.channels.cache.get(settings.WELCOME_CHANNEL_ID);
    if (!channel) return;

    let inviterName = null;
    if (inviterId === 'vanity') inviterName = 'رابط السيرفر';
    else if (inviterId) {
      const inviter = await member.guild.members.fetch(inviterId).catch(() => null);
      inviterName = inviter?.displayName ?? null;
    }
    const by = inviterId && inviterId !== 'vanity' ? `<@${inviterId}>` : inviterName || 'غير معروف';
    const fake = Date.now() - member.user.createdTimestamp < rules.FAKE_ACCOUNT_DAYS * 86400000;
    const payload = {
      content: `👋 أهلاً <@${member.id}> • العضو رقم **${number}** • دعاه ${by}` + (fake ? ' • 🚩 حساب جديد' : ''),
      allowedMentions: { users: [member.id] }
    };
    try {
      const image = await welcomeCard({
        avatarURL: member.displayAvatarURL({ extension: 'png', size: 256 }),
        name: member.displayName, number, inviter: inviterName
      });
      payload.files = [new AttachmentBuilder(image, { name: 'welcome.png' })];
    } catch (error) {
      logError('كرت الترحيب', error); // نرحّب بالنص حتى لو الصورة فشلت
    }
    await channel.send(payload);
  }
  const listener = member => welcome(member).catch(error => logError('الترحيب', error));
  client.on(Events.GuildMemberAdd, listener);
  return () => client.off(Events.GuildMemberAdd, listener);
}

module.exports = { startWelcome };
