const { AuditLogEvent, Events, MessageFlags, PermissionFlagsBits: P } = require('discord.js');
const { canManageBot } = require('../utils/adminCommand');
const { describeAudit } = require('../utils/auditEntries');
const { createVoiceAudit } = require('../utils/voiceAudit');
const { logStore } = require('../utils/logStore');
const { logCard, idsReply } = require('../utils/logCard');
const { logError } = require('../utils/errors');
const { roomProblem, setupReason } = require('../handlers/logRooms');

function membership(member, joined) {
  const when = member.joinedTimestamp;
  const fields = [{ name: 'العضو', value: '<@' + member.id + '> · `' + member.id + '`' }];
  if (member.user?.createdTimestamp) {
    fields.push({ name: 'إنشاء الحساب', value: '<t:' + Math.floor(member.user.createdTimestamp / 1000) + ':F>' });
  }
  if (!joined && when) fields.push({ name: 'آخر انضمام', value: '<t:' + Math.floor(when / 1000) + ':F>' });
  return {
    kind: 'members', memberId: member.id, fields, color: joined ? 0x35b878 : 0xf08b43,
    title: joined ? '👋 انضمام عضو' : '🚪 مغادرة عضو'
  };
}

function registerAuditLogs({ client, config, db }, isActive) {
  const store = logStore(db, config.GUILD_ID);
  const listeners = [];
  const seen = new Set();
  const tails = new Map();
  let stopped = false;
  function current(guild) {
    return !stopped && db.open && isActive() && guild?.id === config.GUILD_ID && guild.available;
  }
  function enabled(guild) {
    return current(guild) && store.settings()?.enabled;
  }
  function recordProblem(id, message) {
    if (stopped || !db.open) return;
    const saved = store.find(id);
    if (saved && saved.problem !== message) {
      store.failed(id, message);
      logError('اللوقات • ' + saved.kind, new Error(message));
    }
  }
  // ترتيب مستقل لكل روم. نعيد التحقق من الخصوصية وقت الإرسال حتى لو تغيّرت الصلاحيات.
  function publish(guild, entry, descriptor, copy = false) {
    if (!descriptor || !current(guild)) return;
    const settings = store.settings();
    if (!settings?.enabled) return;
    // منح/سحب الرتب يظهر كمان في روم «إدارة الرتب».
    if (descriptor.kind === 'memberRoles') publish(guild, entry, { ...descriptor, kind: 'roles' }, true);
    const row = store.get(settings.category_id, descriptor.kind);
    if (!row) return;
    const id = row.channel_id;
    const previous = tails.get(id) || Promise.resolve();
    const task = previous.then(async () => {
      if (!enabled(guild)) return;
      const active = store.settings();
      if (active.category_id !== settings.category_id ||
          store.get(active.category_id, descriptor.kind)?.channel_id !== id) return;
      const channel = guild.channels.cache.get(id);
      const problem = roomProblem(channel, active, config);
      if (problem) return recordProblem(id, problem);
      const payload = logCard(config, guild, entry, descriptor);
      // يحدّ معرّف السجل من تكرار البطاقة عند إعادة الاتصال.
      if (entry.id && !copy) Object.assign(payload, { nonce: entry.id, enforceNonce: true });
      await channel.send(payload);
      if (!stopped && db.open) store.sent(id);
    }).catch(error => recordProblem(id, 'تعذّر إرسال البطاقة (' + (Number(error.code) || 'Discord') + ')'))
      .finally(() => { if (tails.get(id) === task) tails.delete(id); });
    tails.set(id, task);
  }

  // لا ننقل حدثًا صوتيًا قيد المطابقة إلى تصنيف جديد أثناء تغيير الإعداد.
  const voiceCategory = new WeakMap();
  const voice = createVoiceAudit({
    emit(entry, descriptor) {
      const guild = client.guilds.cache.get(config.GUILD_ID);
      if (current(guild) && voiceCategory.get(entry) === store.settings()?.category_id) {
        publish(guild, entry, descriptor);
      }
    }
  });

  function on(event, handler) {
    const listener = (...args) => {
      try { handler(...args); } catch {
        logError('اللوقات', new Error('تعذّرت معالجة الحدث ' + event));
      }
    };
    client.on(event, listener);
    listeners.push([event, listener]);
  }

  on(Events.GuildAuditLogEntryCreate, (entry, guild) => {
    if (!enabled(guild) || !entry?.id || seen.has(entry.id)) return;
    if (entry.executorId === config.CLIENT_ID && entry.reason === setupReason) return;
    seen.add(entry.id);
    if (seen.size > 4096) seen.delete(seen.values().next().value);
    if ([AuditLogEvent.MemberMove, AuditLogEvent.MemberDisconnect].includes(entry.action)) {
      voiceCategory.set(entry, store.settings().category_id);
      return voice.onAudit(entry, guild);
    }
    publish(guild, entry, describeAudit(entry, guild));
  });
  on(Events.VoiceStateUpdate, (before, after) => {
    if (before.channelId !== after.channelId && enabled(after.guild)) voice.onState(before, after);
  });
  for (const [event, joined] of [[Events.GuildMemberAdd, true], [Events.GuildMemberRemove, false]]) {
    on(event, member => {
      if (!enabled(member.guild)) return;
      const entry = { createdTimestamp: (joined && member.joinedTimestamp) || Date.now(), target: member };
      publish(member.guild, entry, membership(member, joined));
    });
  }
  return () => {
    stopped = true;
    voice.stop();
    for (const [event, listener] of listeners) client.off(event, listener);
    seen.clear();
  };
}

// هذا الزر يعرض الأرقام الموجودة في نفس البطاقة فقط ولا ينفّذ أوامر إدارية.
async function copyLogIds(interaction, { config, db }) {
  const { message, guild, guildId, channelId, member } = interaction;
  if (guildId !== config.GUILD_ID || guild?.id !== guildId || message?.guildId !== guildId ||
      message.channelId !== channelId || message.author?.id !== config.CLIENT_ID || interaction.user?.bot) return;
  const store = logStore(db, guildId);
  const settings = store.settings();
  const saved = store.find(channelId);
  const channel = guild.channels.cache.get(channelId);
  const viewer = settings?.viewer_id && member?.roles?.cache?.has(settings.viewer_id);
  const allowed = saved && saved.category_id === settings?.category_id && (canManageBot(interaction, config) || viewer) &&
    !roomProblem(channel, settings, config) && channel.permissionsFor(member)?.has([P.ViewChannel, P.ReadMessageHistory]);
  return interaction.reply({
    flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] },
    content: allowed ? idsReply(message) : 'هذه البطاقة غير متاحة لك أو لم تعد مرتبطة بروم لوقات خاص.'
  });
}

module.exports = { registerAuditLogs, copyLogIds };
