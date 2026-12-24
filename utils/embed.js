const { EmbedBuilder } = require('discord.js');

function createEmbed(config) {
  const embed = new EmbedBuilder()
    .setColor(config.COLOR)
    .setAuthor({ name: config.NAME, url: config.INVITE });
  // الصور اختيارية حتى يتم ضبط روابطها
  if (config.LOGO_URL) embed.setThumbnail(config.LOGO_URL);
  if (config.BANNER_URL) embed.setImage(config.BANNER_URL);
  return embed;
}

module.exports = { createEmbed };
