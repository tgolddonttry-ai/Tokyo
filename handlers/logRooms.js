const { ChannelType, OverwriteType, PermissionFlagsBits: P } = require('discord.js');
const { rooms } = require('../config/logs');
const { logStore } = require('../utils/logStore');
const { TicketError } = require('../utils/ticketPermissions');

const busy = new Set();
const read = [P.ViewChannel, P.ReadMessageHistory];
const post = [...read, P.SendMessages, P.EmbedLinks];
const manage = [P.ViewChannel, P.ManageChannels, P.ManageRoles];
const setupReason = 'Tokyo Ghoul | إعداد رومات اللوقات';

// لا نورّث أذونات الكاتيجوري، فقد يكون معروضًا لكل الأعضاء.
function overwrites(config, viewerId) {
  const result = [
    { id: config.GUILD_ID, type: OverwriteType.Role, deny: [P.ViewChannel, P.SendMessages] },
    { id: config.CLIENT_ID, type: OverwriteType.Member, allow: post }
  ];
  if (config.OWNER_ID !== config.CLIENT_ID) {
    result.push({ id: config.OWNER_ID, type: OverwriteType.Member, allow: read });
  }
  if (viewerId) result.push({ id: viewerId, type: OverwriteType.Role, allow: read });
  return result;
}

// نوقف الإرسال في الروم الذي أصبح عامًا أو انتقل من التصنيف المختار.
function roomProblem(channel, settings, config) {
  if (channel?.type !== ChannelType.GuildText || channel.guildId !== config.GUILD_ID ||
      channel.parentId !== settings.category_id) return 'الروم مفقود أو منقول';
  const guild = channel.guild;
  const permissions = channel.permissionOverwrites.cache;
  const everyone = permissions.get(guild.id);
  if (!everyone?.deny.has(P.ViewChannel, false) || channel.permissionsFor(guild.roles.everyone)?.has(P.ViewChannel)) {
    return 'امنع @everyone من عرض الروم';
  }
  const allowed = new Set([config.CLIENT_ID, config.OWNER_ID, guild.ownerId, settings.viewer_id]);
  for (const rule of permissions.values()) {
    if (!rule.allow.has(P.ViewChannel, false) || allowed.has(rule.id)) continue;
    if (guild.roles.cache.get(rule.id)?.permissions.has(P.Administrator)) continue;
    return 'توجد صلاحية عرض إضافية';
  }
  if (!channel.permissionsFor(guild.members.me)?.has(post)) return 'راجع أذونات إرسال البوت';
  return null;
}

function checkViewer(guild, viewerId) {
  if (!viewerId) return;
  const role = guild.roles.cache.get(viewerId);
  if (!role || role.id === guild.id || role.managed) {
    throw new TicketError('اختر رتبة مراجعة خاصة بالإدارة العليا. لا يمكن استخدام رتبة الجميع أو رتبة بوت.');
  }
}

function verifyDestination(channel, settings, config, db) {
  const issue = roomProblem(channel, settings, config);
  if (issue) throw new TicketError('تعذر استخدام <#' + channel.id + '> — ' + issue + '. صحّح الأذونات أو غيّر اسم الروم الموجود.');
  if (settings.viewer_id && !channel.permissionsFor(channel.guild.roles.cache.get(settings.viewer_id))?.has(read)) {
    throw new TicketError('امنح رتبة المراجعة عرض <#' + channel.id + '> وقراءة سجله، ثم أعد الإعداد.');
  }
  if (db.prepare('SELECT 1 FROM ticket_panels WHERE channel_id=? OR log_id=?').get(channel.id, channel.id) ||
      db.prepare('SELECT 1 FROM tickets WHERE channel_id=?').get(channel.id)) {
    throw new TicketError('الروم <#' + channel.id + '> مرتبط بالتذاكر. استخدم تصنيفًا مستقلًا أو غيّر اسمه.');
  }
}

async function configureLogs({ config, db }, guild, categoryId, viewerId) {
  if (guild.id !== config.GUILD_ID) throw new TicketError('السيرفر غير متاح.');
  if (busy.has(guild.id)) throw new TicketError('يجري تجهيز اللوقات. انتظر انتهاء الطلب الحالي.');
  busy.add(guild.id);
  try {
    const store = logStore(db, guild.id);
    const previous = store.settings();
    const same = previous?.category_id === categoryId;
    const viewer = viewerId || (same ? previous.viewer_id : null);
    checkViewer(guild, viewer);
    const channels = await guild.channels.fetch();
    const category = channels.get(categoryId);
    const me = guild.members.me;
    if (category?.type !== ChannelType.GuildCategory || category.guildId !== guild.id ||
        db.prepare('SELECT 1 FROM ticket_categories WHERE category_id=?').get(categoryId)) {
      throw new TicketError('اختر تصنيفًا ثابتًا للّوقات داخل السيرفر.');
    }
    if (!me?.permissions.has([P.ViewAuditLog, ...manage, ...post]) || !category.permissionsFor(me)?.has(manage)) {
      throw new TicketError('يحتاج البوت إلى View Audit Log وإدارة الرومات والأذونات وعرض الروم وقراءة السجل وإرسال الرسائل والبطاقات.');
    }

    const settings = { category_id: categoryId, viewer_id: viewer };
    const children = Array.from(channels.values()).filter(ch => ch?.parentId === categoryId);
    const plan = [];
    const used = new Set();
    // نفحص كل التعارضات قبل إنشاء أول روم ولا نغيّر صلاحيات أي روم قائم.
    for (const [kind, info] of Object.entries(rooms)) {
      const mapping = store.get(categoryId, kind);
      const known = channels.get(mapping?.channel_id);
      let channel = known?.parentId === categoryId ? known : null;
      if (!channel) {
        const matches = children.filter(child => child.name === info.name);
        if (matches.length > 1) throw new TicketError('يوجد أكثر من روم باسم ' + info.name + '. ميّز بينها قبل الإعداد.');
        channel = matches[0];
      }
      if (channel) {
        const existing = store.find(channel.id);
        if (used.has(channel.id) || (existing && (existing.kind !== kind || existing.category_id !== categoryId))) {
          throw new TicketError('الروم <#' + channel.id + '> مربوط بلوق آخر. غيّر اسمه ثم أعد المحاولة.');
        }
        verifyDestination(channel, settings, config, db);
        used.add(channel.id);
      }
      plan.push({ kind, info, channel });
    }
    const needed = plan.length - used.size;
    if (children.length + needed > 50 || channels.size + needed > 500) {
      throw new TicketError('المساحة غير كافية. نحتاج ' + needed + ' رومات جديدة. حدّ التصنيف 50 رومًا وحدّ السيرفر 500.');
    }
    for (const { kind, info, channel } of plan) {
      let destination = channel;
      if (!destination) {
        try {
          destination = await guild.channels.create({
            name: info.name, parent: categoryId, type: ChannelType.GuildText,
            topic: info.label + ' • Tokyo Ghoul', reason: setupReason,
            permissionOverwrites: overwrites(config, viewer)
          });
        } catch {
          throw new TicketError('تعذر إنشاء ' + info.name + '. راجع الأذونات ثم أعد /logs setup لإكمال الرومات الناقصة.');
        }
        verifyDestination(destination, settings, config, db);
      }
      // نحفظ كل خطوة لاستكمال الإعداد بعد انقطاع الاتصال دون تكرار الرومات.
      store.save(categoryId, kind, destination.id);
    }
    store.enable(categoryId, viewer);
    return { created: needed, reused: used.size };
  } finally {
    busy.delete(guild.id);
  }
}

function pauseLogs({ db, config }) {
  if (busy.has(config.GUILD_ID)) throw new TicketError('انتظر انتهاء الإعداد قبل إيقاف اللوقات.');
  const store = logStore(db, config.GUILD_ID);
  if (!store.settings()) throw new TicketError('لم تُضبط اللوقات بعد.');
  store.pause();
}

module.exports = { configureLogs, pauseLogs, roomProblem, setupReason };
