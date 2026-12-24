const { ChannelType, Events, RESTJSONErrorCodes } = require('discord.js');
const { categoryName } = require('../config/tickets');
const { staffIds, ticketPermissions, checkTicketAccess } = require('../utils/ticketPermissions');
const { byChannel, finish } = require('../utils/ticketStore');
const { logError } = require('../utils/errors');

const queues = new Map();

// نرتّب إنشاء الرومات وحذفها في كل سيرفر حتى لا يُحذف تصنيف أثناء فتح تذكرة.
async function inCategoryQueue(guild, action) {
  const previous = queues.get(guild.id) || Promise.resolve();
  const work = previous.then(action, action);
  queues.set(guild.id, work);
  try {
    return await work;
  } finally {
    if (queues.get(guild.id) === work) queues.delete(guild.id);
  }
}

function forget(db, guildId, id) {
  db.prepare('DELETE FROM ticket_categories WHERE guild_id = ? AND category_id = ?').run(guildId, id);
}

function matches(category, row) {
  return category?.type === ChannelType.GuildCategory && category.guild.id === row.guild_id &&
    category.id === row.category_id && category.name === row.name;
}

async function temporaryCategory(guild, panel, { db, config }) {
  const permissions = checkTicketAccess(guild);
  const staffKey = staffIds(panel).sort().join(',');
  const rows = db.prepare('SELECT * FROM ticket_categories WHERE guild_id = ? AND staff_key = ?')
    .all(guild.id, staffKey);
  if (rows.length) {
    const channels = await guild.channels.fetch();
    for (const row of rows) {
      const category = channels.get(row.category_id);
      if (!matches(category, row)) {
        // إذا غيّرت الإدارة اسم التصنيف نتركه تحت إدارتها.
        forget(db, guild.id, row.category_id);
        continue;
      }
      const children = Array.from(channels.values()).filter(c => c?.parentId === category.id);
      // حد Discord هو خمسون رومًا في التصنيف.
      if (children.length < 50) return category;
    }
  }

  const category = await guild.channels.create({
    name: categoryName,
    type: ChannelType.GuildCategory,
    permissionOverwrites: ticketPermissions(panel, config, permissions, true),
    reason: 'إنشاء تصنيف مؤقت لتذاكر الدعم'
  });
  db.prepare('INSERT INTO ticket_categories (category_id, guild_id, staff_key, name) VALUES (?, ?, ?, ?)')
    .run(category.id, guild.id, staffKey, category.name);
  return category;
}

// لا نلمس تصنيفًا قديمًا أو من إنشاء الإدارة حتى لو كان اسمه مطابقًا.
async function removeIfEmpty(guild, db, id) {
  if (!id || !db.open) return;
  const row = db.prepare('SELECT * FROM ticket_categories WHERE guild_id = ? AND category_id = ?')
    .get(guild.id, id);
  if (!row) return;
  try {
    const channels = await guild.channels.fetch();
    if (!db.open) return;
    const category = channels.get(id);
    if (!matches(category, row)) return forget(db, guild.id, id);
    for (const channel of channels.values()) {
      if (!channel || channel.parentId === id) return;
    }
    await category.delete('انتهت التذاكر وأصبح التصنيف المؤقت فارغًا');
    if (db.open) forget(db, guild.id, id);
  } catch (error) {
    // تعثّر تنظيف التصنيف لا يُفشل إغلاق تذكرة حُفظ سجلها.
    if (error.code === RESTJSONErrorCodes.UnknownChannel && db.open) forget(db, guild.id, id);
    else logError('تنظيف تصنيف التذاكر', error);
  }
}

function startCategoryCleanup(context, isActive) {
  const { client, db, config } = context;
  let scanning = false;
  const ready = () => db.open && isActive() && client.isReady();
  const report = error => logError('متابعة تصنيفات التذاكر', error);
  function onDelete(channel) {
    if (!ready() || channel.guild?.id !== config.GUILD_ID) return;
    const guild = channel.guild;
    // حدث الحذف قد يصل قبل اكتمال طلب الإغلاق. اقرأ التذكرة بعد انتهاء الطلب.
    return inCategoryQueue(guild, async () => {
      if (!ready()) return;
      if (channel.type === ChannelType.GuildCategory) return forget(db, guild.id, channel.id);
      const ticket = byChannel(db, guild.id, channel.id);
      if (ticket?.temporary_category_id) finish(db, ticket, null);
      await removeIfEmpty(guild, db, ticket?.temporary_category_id || channel.parentId);
    }).catch(report);
  }
  async function sweep() {
    if (scanning || !ready()) return;
    const guild = client.guilds.cache.get(config.GUILD_ID);
    if (!guild?.available) return;
    scanning = true;
    try {
      await inCategoryQueue(guild, async () => {
        if (!ready()) return;
        const rows = db.prepare('SELECT category_id FROM ticket_categories WHERE guild_id = ?').all(guild.id);
        for (const row of rows) {
          if (!ready()) break;
          await removeIfEmpty(guild, db, row.category_id);
        }
      });
    } catch (error) {
      report(error);
    } finally {
      scanning = false;
    }
  }
  client.on(Events.ChannelDelete, onDelete);
  // نتدارك الانقطاع أثناء الإغلاق والحذف اليدوي عند غياب البوت.
  queueMicrotask(sweep);
  const timer = setInterval(sweep, 5 * 60 * 1000);
  timer.unref();
  return () => {
    clearInterval(timer);
    client.off(Events.ChannelDelete, onDelete);
  };
}

module.exports = { inCategoryQueue, temporaryCategory, removeIfEmpty, startCategoryCleanup };
