const { EmbedBuilder } = require('discord.js');

function welcomeEmbed({ member, number, inviterName, inviterId, fake }) {
  const by = inviterId && inviterId !== 'vanity' ? `<@${inviterId}>` : inviterName || 'غير معروف';
  return new EmbedBuilder()
    .setColor(0xd0121b)
    .setThumbnail(member.displayAvatarURL({ extension: 'png', size: 256 }))
    .setImage('attachment://welcome-banner.png')
    .setTitle('👋 𝐀𝐡𝐥𝐚𝐧 𝐰𝐚 𝐬𝐚𝐡𝐥𝐚𝐧')
    .setDescription(
      `# <@${member.id}>\n\n` +
      `❝ أهلًا بيك في **𝐓𝐨𝐤𝐲𝐨 ♯** — مبسوطين بانضمامك معانا 🖤\n` +
      `استمتع بوقتك مع عائلة **𝐓𝐨𝐤𝐲𝐨 𝗖𝗢𝗠𝗠𝗨𝗡𝗜𝗧𝗬** وحافظ على قوانين السيرفر ❞`
    )
    .addFields(
      { name: '👤 اسمك', value: `**${member.displayName}**`, inline: true },
      { name: '🔢 رقم العضو', value: `**#${number}**`, inline: true },
      { name: '📥 دعاك', value: by, inline: true },
      ...(fake ? [{ name: '🚩 تنبيه', value: 'حساب جديد — عمره أقل من يومين', inline: true }] : [])
    )
    .setFooter({ text: '𝐓𝐨𝐤𝐲𝐨 𝗖𝗢𝗠𝗠𝗨𝗡𝗜𝗧𝗬 • 𝐖𝐞𝐥𝐜𝐨𝐦𝐞 ♯' })
    .setTimestamp();
}

module.exports = { welcomeEmbed };
