const { AttachmentBuilder, Events } = require('discord.js');
const path = require('node:path');
const settings = require('../config/server');
const { logError } = require('../utils/errors');

const LIMIT = 20; // حد ديسكورد للرياكشنات المختلفة على رسالة واحدة
const DIVIDER = path.join(__dirname, '..', 'assets', 'auto-line.png');

function pickEmojis(list, first = []) {
  const rank = e => { const i = first.indexOf(e.name); return i < 0 ? first.length : i; };
  return list.filter(e => e.available !== false && !e.roles?.cache?.size)
    .sort((a, b) => rank(a) - rank(b)).slice(0, LIMIT);
}

function startAutoReact({ client, config }, isActive) {
  let cache;
  let loadedAt = 0;
  let tail = Promise.resolve();

  async function react(message) {
    if (!cache || Date.now() - loadedAt > 5 * 60000) {
      cache = pickEmojis(Array.from((await message.guild.emojis.fetch()).values()), settings.AUTO_REACT_FIRST);
      loadedAt = Date.now();
    }
    for (const emoji of cache) {
      try {
        await message.react(emoji);
      } catch (error) {
        if (error.code === 10014) { cache = undefined; continue; } // إيموجي اتمسح
        if (error.code === 10008 || error.code === 30010) return; // الرسالة اتمسحت أو وصلت للحد
        throw error;
      }
      if (!cache) return;
    }
  }

  // الخط التلقائي: صورة الفاصل الزخرفي بعد كل رسالة.
  async function sendLine(channel) {
    try {
      await channel.send({ files: [new AttachmentBuilder(DIVIDER, { name: 'auto-line.png' })] });
    } catch (error) {
      logError('الخط التلقائي', error);
    }
  }

  const listener = message => {
    // نهمل رسائل البوت نفسه والويب هوك عشان الخط ميتعملهوش رياكشن.
    if (!isActive() || message.guildId !== config.GUILD_ID || message.system ||
        message.author?.bot || message.webhookId ||
        message.channelId !== settings.AUTO_REACT_CHANNEL_ID) return;
    tail = tail.then(async () => {
      await react(message);
      await sendLine(message.channel);
    }).catch(error => logError('الأوتو رياكشن', error));
  };
  client.on(Events.MessageCreate, listener);
  return () => client.off(Events.MessageCreate, listener);
}

module.exports = { startAutoReact, pickEmojis };
