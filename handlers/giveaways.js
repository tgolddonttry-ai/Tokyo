const { randomInt } = require('node:crypto');
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, RESTJSONErrorCodes } = require('discord.js');
const { createEmbed } = require('../utils/embed');
const { enterOrLeave, settle, missingPost } = require('../utils/giveawayStore');
const { logError } = require('../utils/errors');

const joinId = 'nexus:draw:join';
const leaveId = 'nexus:draw:leave';

function drawView(config, draw) {
  const open = draw.state === 'open';
  const cancelled = draw.state === 'cancelled';
  const embed = createEmbed(config)
    .setTitle(open ? '🎁 سحب على جائزة' : cancelled ? 'أُلغي السحب' : '🏆 نتيجة السحب')
    .setDescription('**' + draw.prize + '**')
    .addFields(
      { name: 'المشاركون', value: String(draw.entry_count), inline: true },
      { name: 'عدد الجوائز', value: String(draw.slots), inline: true }
    );
  const components = [];
  if (open) {
    const end = Math.floor(draw.ends_at / 1000);
    embed.addFields({ name: 'موعد السحب', value: '<t:' + end + ':F>  •  <t:' + end + ':R>' })
      .setFooter({ text: 'مشاركة واحدة لكل عضو. تظهر النتيجة هنا عند انتهاء المدة.' });
    components.push(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(joinId).setStyle(ButtonStyle.Success).setEmoji('🎉').setLabel('مشاركة'),
      new ButtonBuilder().setCustomId(leaveId).setStyle(ButtonStyle.Secondary).setLabel('انسحاب')
    ));
  } else if (!cancelled) {
    const winners = JSON.parse(draw.winners);
    embed.addFields({ name: winners.length === 1 ? 'الفائز' : 'الفائزون',
      value: winners.length ? winners.map(id => '<@' + id + '>').join('  •  ') : 'انتهت المدة دون مشاركين مؤهلين.' });
    embed.setTimestamp(draw.settled_at);
  }
  return { embeds: [embed], components, allowedMentions: { parse: [] } };
}

async function handleDrawButton(interaction, { config, db }) {
  if (interaction.guildId !== config.GUILD_ID || ![joinId, leaveId].includes(interaction.customId) ||
      interaction.message?.author?.id !== config.CLIENT_ID || interaction.user.bot ||
      interaction.message.guildId !== interaction.guildId || interaction.message.channelId !== interaction.channelId) return;
  const join = interaction.customId === joinId;
  const result = enterOrLeave(db, interaction.guildId, interaction.channelId, interaction.message.id, interaction.user.id, join);
  let content = 'انتهت المشاركة في هذا السحب.';
  if (result) {
    const text = join ? ['سُجّلت مشاركتك، بالتوفيق! 🎉', 'أنت مشارك بالفعل.'] :
      ['انسحبت من السحب.', 'لست مشاركًا في هذا السحب.'];
    content = text[result.changed ? 0 : 1] + ' عدد المشاركين الآن ' + result.count + '.';
  }
  await interaction.reply({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
}

// نختار عشوائيًا بلا تكرار، ونتحقق من بقاء كل مرشح في السيرفر قبل اعتماده.
async function choose(guild, users, slots, active) {
  const winners = [];
  while (users.length && winners.length < slots && active()) {
    const i = randomInt(users.length);
    const user = users[i].user_id;
    users[i] = users[users.length - 1];
    users.pop();
    try {
      const member = await guild.members.fetch({ user, force: true });
      if (member?.id === user && !member.user.bot) winners.push(user);
    } catch (error) {
      if (error.code !== RESTJSONErrorCodes.UnknownMember) throw error;
    }
  }
  return winners;
}

async function updateDraw(guild, { db, config }, row, now, active) {
  let draw = row;
  if (draw.state === 'open' && draw.ends_at <= now) {
    const users = db.prepare('SELECT user_id FROM giveaway_entries WHERE guild_id = ? AND draw_id = ?')
      .all(guild.id, draw.id);
    const winners = await choose(guild, users, draw.slots, active);
    if (!active()) return;
    draw = settle(db, guild.id, draw.id, 'closed', winners, now);
    if (!draw) return;
  }
  const channel = await guild.channels.fetch(draw.channel_id);
  if (!active()) return;
  if (!channel || channel.guildId !== guild.id) return missingPost(db, draw, now);
  // نحدّث الإعلان الأصلي حتى لا نرسل رسائل متكررة عند انقطاع الشبكة.
  await channel.messages.edit(draw.message_id, drawView(config, draw));
  if (!active()) return;
  db.prepare('UPDATE giveaways SET shown = ?, retry_at = 0 WHERE guild_id = ? AND id = ? AND revision = ?')
    .run(draw.revision, guild.id, draw.id, draw.revision);
}

async function processDraws(context, now = Date.now(), ready = () => true) {
  const { client, config, db } = context;
  const guild = client.guilds.cache.get(config.GUILD_ID);
  const active = () => db.open && ready() && guild && guild.available !== false;
  if (!active()) return;
  db.prepare('DELETE FROM giveaways WHERE guild_id = ? AND settled_at < ? AND revision = shown')
    .run(guild.id, now - 30 * 86400000);
  const rows = db.prepare(`SELECT * FROM giveaways WHERE guild_id = ? AND retry_at <= ?
    AND ((state = 'open' AND ends_at <= ?) OR revision != shown) ORDER BY ends_at`).all(guild.id, now, now);
  for (const row of rows) {
    if (!active()) return;
    try {
      await updateDraw(guild, context, row, now, active);
    } catch (error) {
      if (!active()) return;
      if ([RESTJSONErrorCodes.UnknownMessage, RESTJSONErrorCodes.UnknownChannel].includes(error.code)) {
        missingPost(db, row, now);
      } else {
        db.prepare('UPDATE giveaways SET retry_at = ? WHERE guild_id = ? AND id = ?')
          .run(now + 60000, guild.id, row.id);
        logError('تحديث السحب #' + row.id, error);
      }
    }
  }
}

function startGiveaways(context, isActive) {
  let stopped = false;
  let busy = false;
  const ready = () => !stopped && isActive() && context.client.isReady();
  async function tick() {
    if (busy || !ready()) return;
    busy = true;
    try {
      await processDraws(context, Date.now(), ready);
    } catch (error) {
      logError('مراجعة السحوبات', error);
    } finally {
      busy = false;
    }
  }
  const timer = setInterval(tick, 15000);
  timer.unref();
  queueMicrotask(tick);
  return () => {
    stopped = true;
    clearInterval(timer);
  };
}

module.exports = { drawView, handleDrawButton, processDraws, startGiveaways };
