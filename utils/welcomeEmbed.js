const { EmbedBuilder } = require('discord.js');

function welcomeEmbed({ member, inviterName, inviterId, fake }) {
  const by = inviterId && inviterId !== 'vanity' ? `<@${inviterId}>` : (inviterName ? `**${inviterName}**` : 'غير معروف');
  const lines = [
    `# <@${member.id}>`,
    '',
    '❝ أهلًا بيك في **𝐓𝐨𝐤𝐲𝐨 ♯** — مبسوطين بانضمامك معانا 🖤',
    'استمتع بوقتك مع عائلة **𝐓𝐨𝐤𝐲𝐨 𝗖𝗢𝗠𝗠𝗨𝗡𝗜𝗧𝗬** وحافظ على قوانين السيرفر ❞',
    '',
    `📥 دعاك: ${by}`
  ];
  if (fake) lines.push('🚩 حساب جديد — عمره أقل من يومين');
  return new EmbedBuilder()
    .setColor(0xd0121b)
    .setImage('attachment://welcome-card.png')
    .setTitle('👋 𝐀𝐡𝐥𝐚𝐧 𝐰𝐚 𝐬𝐚𝐡𝐥𝐚𝐧')
    .setDescription(lines.join('\n'))
    .setFooter({ text: '𝐓𝐨𝐤𝐲𝐨 𝗖𝗢𝗠𝗠𝗨𝗡𝗜𝗧𝗬 • 𝐖𝐞𝐥𝐜𝐨𝐦𝐞 ♯' })
    .setTimestamp();
}

module.exports = { welcomeEmbed };