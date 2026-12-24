const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, OverwriteType,
  PermissionFlagsBits: P, PermissionOverwrites
} = require('discord.js');

const { confirmOperator } = require('./adminCommand');
const { logError } = require('./errors');
const allowedMentions = { parse: [], repliedUser: false };

function sendState(overwrite) {
  if (overwrite?.allow.has(P.SendMessages, false)) return true;
  if (overwrite?.deny.has(P.SendMessages, false)) return false;
  return null;
}

function lockedOverwrites(channel, me, ownerId) {
  const { guild } = channel;
  const current = channel.permissionOverwrites.cache;
  const next = new Map(current);
  const changes = [];

  function setSend(id, type, value) {
    const original = current.get(id);
    const before = sendState(original);
    if (before === value) return;
    changes.push({ id, type, before, locked: value, added: !original });
    const bits = PermissionOverwrites.resolveOverwriteOptions({ SendMessages: value }, original);
    next.set(id, { id, type, ...bits });
  }

  // حتى يستطيع المالك فتح الروم مجددًا، نحافظ على الكتابة إذا كانت متاحة له أصلًا.
  const owner = ownerId && guild.members.cache?.get(ownerId);
  const keepOwner = owner && !owner.permissions.has(P.Administrator) &&
    channel.permissionsFor(owner)?.has([P.ViewChannel, P.SendMessages]);
  const everyone = current.get(guild.id);
  if (!everyone?.deny.has(P.SendMessages, false) || everyone.allow.has(P.SendMessages, false)) {
    setSend(guild.id, OverwriteType.Role, false);
  }
  // السماح الصريح يتجاوز منع الجميع، فنزيل إذن الإرسال وحده ليرث العضو المنع.
  for (const { id, type, allow } of current.values()) {
    if (id === guild.id || id === me.id || id === guild.ownerId || !allow.has(P.SendMessages, false)) continue;
    if (keepOwner && id === ownerId) continue;
    const target = type === OverwriteType.Role ? guild.roles.cache.get(id) : guild.members.cache.get(id);
    if (!target?.permissions.has(P.Administrator)) setSend(id, type, null);
  }
  if (!changes.length) return null;
  if (keepOwner) setSend(ownerId, OverwriteType.Member, true);
  // إذا كان البوت يرث الإرسال من رتبة، نحافظ عليه للبوت وحده.
  if (!me.permissions.has(P.Administrator)) setSend(me.id, OverwriteType.Member, true);
  return { overwrites: Array.from(next.values()), changes };
}

function restoredOverwrites(channel, saved) {
  const next = new Map(channel.permissionOverwrites.cache);
  let changed = false;
  for (const { id, type, before, locked, added } of saved) {
    const current = next.get(id);
    // نترك ما غيّرته الإدارة يدويًا ونستعيد إذن الكتابة وحده.
    if (!current || current.type !== type || sendState(current) !== locked) continue;
    const bits = PermissionOverwrites.resolveOverwriteOptions({ SendMessages: before }, current);
    if (added && !bits.allow.bitfield && !bits.deny.bitfield) next.delete(id);
    else next.set(id, { id, type, ...bits });
    changed = true;
  }
  return changed ? Array.from(next.values()) : null;
}

function saveLock(db, channel, changes) {
  if (!changes.length) {
    db.prepare('DELETE FROM channel_locks WHERE guild_id = ? AND channel_id = ?')
      .run(channel.guild.id, channel.id);
    return;
  }
  db.prepare(`INSERT INTO channel_locks (guild_id, channel_id, changes) VALUES (?, ?, ?)
    ON CONFLICT(guild_id, channel_id) DO UPDATE SET changes = excluded.changes`)
    .run(channel.guild.id, channel.id, JSON.stringify(changes));
}

function reply(message, content, components) {
  const payload = { content, allowedMentions };
  if (components) payload.components = components;
  const me = message.guild.members.me;
  if (me && !message.channel.permissionsFor(me)?.has(P.ReadMessageHistory)) {
    return message.channel.send(payload);
  }
  return message.reply({ ...payload, failIfNotExists: false });
}

// لا نستطيع تمييز قفل النسخة القديمة عن قناة للقراءة فقط دون قرار الإداري.
async function confirmReset(message, ownerId) {
  const id = 'nexus:channel:reset:' + message.id;
  const button = new ButtonBuilder().setCustomId(id).setStyle(ButtonStyle.Secondary)
    .setLabel('إعادة إذن الكتابة للوضع الافتراضي');
  const prompt = await reply(message,
    'لا توجد أذونات محفوظة لهذا القفل. يمكنك خلال 30 ثانية إزالة منع الكتابة عن @everyone في هذه القناة فقط. لن أغيّر الرؤية أو أستعيد استثناءات قديمة.',
    [new ActionRowBuilder().addComponents(button)]);
  const click = await prompt.awaitMessageComponent({
    time: 30000,
    filter: item => item.customId === id && item.user.id === message.author.id &&
      item.guildId === message.guildId && item.channelId === message.channelId
  }).catch(() => null);
  if (!click) {
    await prompt.edit({ content: 'انتهت المهلة دون تغيير الأذونات.', components: [] });
    return false;
  }
  await click.update({ content: 'تم استلام طلب إعادة إذن الكتابة.', components: [] });
  if (await confirmOperator(message, ownerId)) return true;
  await reply(message, 'أُلغي الطلب لتغيّر صلاحياتك.');
  return false;
}

async function changeLock(message, db, opening, ownerId) {
  const action = opening ? 'فتح' : 'قفل';
  let canReact;
  try {
    let channel = await message.channel.fetch(true);
    const me = channel.guild.members.me;
    const permissions = me && channel.permissionsFor(me);
    if (!permissions?.has([P.ViewChannel, P.SendMessages])) {
      return reply(message, 'أحتاج صلاحية عرض الروم وإرسال الرسائل فيه.');
    }
    // علامة النجاح اختيارية ولا تمنع إدارة الروم عند غياب صلاحية التفاعل.
    canReact = permissions.has([P.ReadMessageHistory, P.AddReactions]);
    const row = db.prepare('SELECT changes FROM channel_locks WHERE guild_id = ? AND channel_id = ?')
      .get(channel.guild.id, channel.id);
    const saved = row ? JSON.parse(row.changes) : [];
    if (opening && !saved.length) {
      const id = channel.guild.id;
      if (sendState(channel.permissionOverwrites.cache.get(id)) !== false) {
        return reply(message, 'لا يوجد قفل محفوظ أو منع عام للكتابة في هذه القناة.');
      }
      if (!await confirmReset(message, ownerId)) return;
      channel = await message.channel.fetch(true);
      saved.push({ id, type: OverwriteType.Role, locked: false, before: null, added: false });
    }
    const plan = opening ? null : lockedOverwrites(channel, me, ownerId);
    const overwrites = opening ? restoredOverwrites(channel, saved) : plan?.overwrites;
    if (overwrites) {
      if (!channel.permissionsFor(channel.guild.members.me)?.has([P.ManageChannels, P.ManageRoles, P.SendMessages])) {
        return reply(message, 'لتعديل القناة يحتاج البوت إلى إدارة القنوات والأذونات وإرسال الرسائل.');
      }
      if (!opening) {
        // نحفظ التغييرات قبل الطلب حتى لا تضيع إذا أُعيد التشغيل وقت القفل.
        const combined = new Map(saved.map(item => [item.id, item]));
        for (const item of plan.changes) combined.set(item.id, item);
        saveLock(db, channel, Array.from(combined.values()));
      }
      try {
        await channel.permissionOverwrites.set(overwrites, action + ' القناة بطلب من ' + message.author.id);
      } catch (error) {
        if (!opening) saveLock(db, channel, saved);
        throw error;
      }
    }
    if (opening) {
      if (row) saveLock(db, channel, []);
      if (!overwrites) return reply(message, 'تغيّرت أذونات القناة منذ القفل، فتركتها كما هي.');
    }
  } catch (error) {
    logError('تعذّر ' + action + ' الروم', error);
    return reply(message, 'تعذّر ' + action + ' القناة. راجع صلاحيات البوت وحاول مجددًا.');
  }
  if (!canReact) return reply(message, opening ? '✅ تم فتح الروم.' : '✅ تم قفل الروم.');
  try {
    await message.react('✅');
  } catch {
    return reply(message, (opening ? 'تم فتح القناة' : 'القناة مقفلة') + '، لكن تعذّرت إضافة التفاعل.');
  }
}

function lockChannel(message, db, ownerId) {
  return changeLock(message, db, false, ownerId);
}

function unlockChannel(message, db, ownerId) {
  return changeLock(message, db, true, ownerId);
}

module.exports = { lockChannel, unlockChannel };
