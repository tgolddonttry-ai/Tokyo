const { AuditLogEvent, Events } = require('discord.js');
const settings = require('../config/server');
const { logError } = require('../utils/errors');

function pullStore(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS voice_pulls (
    guild_id TEXT NOT NULL, actor_id TEXT NOT NULL, target_id TEXT NOT NULL,
    count INTEGER NOT NULL DEFAULT 0, first_at INTEGER NOT NULL, last_at INTEGER NOT NULL,
    PRIMARY KEY(guild_id, actor_id, target_id))`);
  return {
    get: (g, a, t) => db.prepare('SELECT * FROM voice_pulls WHERE guild_id=? AND actor_id=? AND target_id=?').get(g, a, t),
    save: (g, a, t, count, now) => db.prepare(
      `INSERT INTO voice_pulls(guild_id, actor_id, target_id, count, first_at, last_at) VALUES (?,?,?,?,?,?)
       ON CONFLICT(guild_id, actor_id, target_id) DO UPDATE SET count=excluded.count, last_at=excluded.last_at`
    ).run(g, a, t, count, now, now),
    removeActor: (g, a) => db.prepare('DELETE FROM voice_pulls WHERE guild_id=? AND actor_id=?').run(g, a)
  };
}

function findRole(guild, name) {
  const wanted = String(name || '').trim().toLowerCase();
  if (!wanted) return null;
  return guild.roles.cache.find(r => r.name.toLowerCase() === wanted) ?? null;
}

function createVoiceGuard({ client, config, db }) {
  const store = pullStore(db);
  let isActive = () => false;
  let tail = Promise.resolve();
  const enqueue = work => {
    const next = tail.then(work);
    tail = next.catch(() => {});
    return next;
  };

  // تسجيل عملية سحب/فصل لنفس العضو. لما العداد يعدّي الحد → عقاب المتسبب.
  function recordPull(guildId, actorId, targetId) {
    if (!guildId || !actorId || !targetId || actorId === targetId) return;
    enqueue(async () => {
      const now = Date.now();
      const row = store.get(guildId, actorId, targetId);
      let count = 1;
      if (row) {
        const window = settings.VOICE_PULL_WINDOW_MS || 0;
        count = window && now - row.last_at > window ? 1 : row.count + 1;
      }
      store.save(guildId, actorId, targetId, count, now);
      if (count > settings.VOICE_PULL_LIMIT) {
        store.removeActor(guildId, actorId); // نبدأ العداد من جديد بعد العقاب
        await punish(guildId, actorId, targetId, count);
      }
    }).catch(error => logError('حماية سحب الفويس', error));
  }

  async function punish(guildId, actorId, targetId, count) {
    const guild = client.guilds.cache.get(guildId);
    if (!guild) return;
    const actor = await guild.members.fetch(actorId).catch(() => null);
    if (!actor) return;

    // سحب كل الرتب إلا newbie (+ رتب فوق البوت أو مدارة لا نقدر نلمسها).
    const newbie = findRole(guild, settings.NEWBIE_ROLE_NAME);
    if (!newbie) {
      logError('حماية سحب الفويس', new Error('رتبة النيوبي غير موجودة: ' + settings.NEWBIE_ROLE_NAME));
      return report(guild, actor, targetId, count, null);
    }
    const botHighest = guild.members.me?.roles.highest?.position ?? 0;
    const keep = new Set([newbie.id]);
    for (const role of actor.roles.cache.values()) {
      if (role.id === guild.id || role.managed || role.position >= botHighest) keep.add(role.id);
    }
    await actor.roles.set([...keep], 'حماية سحب الفويس — سحب كل الرتب').catch(error => {
      logError('حماية سحب الفويس • سحب الرتب', error);
    });

    await report(guild, actor, targetId, count, newbie);
  }

  async function report(guild, actor, targetId, count, newbie) {
    const channel = settings.VOICE_GUARD_LOG_CHANNEL_ID
      ? guild.channels.cache.get(settings.VOICE_GUARD_LOG_CHANNEL_ID)
      : null;
    if (!channel?.isTextBased?.()) return;
    const target = await guild.members.fetch(targetId).catch(() => null);
    const lines = [
      '🛡️ **عقاب سحب الفويس**',
      `👤 المتسبب: <@${actor.id}> (\`${actor.id}\`)`,
      `🎯 اتسحب منه: ${target ? `<@${target.id}>` : '`' + targetId + '`'}`,
      `🔢 مرات السحب: **${count}**`,
      newbie
        ? `🔻 اتسحبت كل رتبه وما فاضلش غير: <@&${newbie.id}>`
        : '⚠️ لم أجد رتبة النيوبي — لم أسحب الرتب',
      `🕒 <t:${Math.floor(Date.now() / 1000)}:F>`
    ];
    await channel.send({ content: lines.join('\n'), allowedMentions: { parse: [] } }).catch(() => {});
  }

  // نلتقط السحب اليدوي (من واجهة ديسكورد) عن طريق اللوقات.
  function start(active) {
    isActive = active;
    const onAudit = (entry, guild) => {
      if (!isActive() || !guild || guild.id !== config.GUILD_ID) return;
      if (entry.action !== AuditLogEvent.MemberMove && entry.action !== AuditLogEvent.MemberDisconnect) return;
      const executor = entry.executorId;
      const targetId = entry.target?.id;
      if (!executor || !targetId || executor === client.user?.id) return;
      recordPull(guild.id, executor, targetId);
    };
    client.on(Events.GuildAuditLogEntryCreate, onAudit);
    return () => client.off(Events.GuildAuditLogEntryCreate, onAudit);
  }

  return { recordPull, start };
}

module.exports = { createVoiceGuard };
