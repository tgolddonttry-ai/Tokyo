const { Events, PermissionFlagsBits: P, RESTJSONErrorCodes } = require('discord.js');
const { setTimeout: delay } = require('node:timers/promises');
const { rewardStore, DURATION, GOAL } = require('../utils/rewardStore');
const { matchBatch } = require('../utils/inviteMatch');
const rules = require('../config/invites');
const { TicketError } = require('../utils/ticketPermissions');
const { logError } = require('../utils/errors');

// نقرأ عدادات كل الدعوات، بما فيها رابط السيرفر المخصّص، حتى لا ننسب زيادته إلى عضو.
async function counters(guild) {
  const invites = await guild.invites.fetch({ cache: false });
  const result = new Map();
  result.owners = new Map();
  for (const invite of invites.values()) {
    result.set(invite.code, invite.uses);
    const creator = invite.inviterId ?? invite.inviter?.id;
    // دعوات البوت نفسه تُنسب لصاحبها من جدول الروابط فقط.
    if (creator && creator !== guild.client?.user?.id) result.owners.set(invite.code, creator);
  }
  if (guild.vanityURLCode) {
    const vanity = await guild.fetchVanityData();
    result.set('@vanity', vanity.uses);
  }
  return result;
}

function createRewardTracker({ client, db, config }, { wait = delay, clock = Date.now, batchMs = 1100 } = {}) {
  const guildId = config.GUILD_ID;
  const store = rewardStore(db, guildId);
  const pending = new Map();
  const checks = new Map();
  let baseline = null;
  let generation = 0;
  let stopped = false;
  let timer;
  let retry;
  let tail = Promise.resolve();
  const listeners = [];
  const current = guild => !stopped && guild?.id === guildId;
  const enqueue = work => {
    const next = tail.then(work);
    tail = next.catch(() => {});
    return next;
  };

  function settle(entries, inviter) {
    for (const m of entries) m.resolve?.(inviter);
  }

  function reset() {
    generation++;
    settle(pending.values(), null);
    baseline = null;
    pending.clear();
    clearTimeout(timer);
    clearTimeout(retry);
    timer = retry = undefined;
  }

  function logFailure(error) {
    // لا نحفظ رابط العضو أو أسماء المدعوين في السجل.
    logError('تتبع الدعوات', new Error('تعذر تحديث عدادات الدعوات (' + (Number(error.code) || 'Discord') + ')'));
  }

  async function seed(guild) {
    if (!current(guild) || !guild.members.me?.permissions.has(P.ManageGuild)) {
      throw new TicketError('يحتاج البوت إلى صلاحية إدارة السيرفر لقراءة عدّادات الدعوات.');
    }
    if (baseline) return;
    const epoch = generation;
    const initial = await counters(guild);
    if (!current(guild) || epoch !== generation) throw new TicketError('يتجدد الاتصال، حاول بعد قليل.');
    baseline = initial;
  }

  function ensureReady(guild) {
    return enqueue(() => seed(guild));
  }

  function startSync(guild) {
    if (!current(guild) || !guild.available) return;
    ensureReady(guild).catch(error => {
      if (!current(guild) || baseline) return;
      logFailure(error);
      clearTimeout(retry);
      retry = setTimeout(() => startSync(guild), 30000);
      retry.unref();
    });
  }

  async function link(guild, channel, userId) {
    return enqueue(async () => {
      await seed(guild);
      if (channel.guildId !== guildId || !channel.permissionsFor(guild.members.me)?.has(P.CreateInstantInvite)) {
        throw new TicketError('لا أستطيع إنشاء دعوة في هذا الروم. اطلب من الإدارة تفعيل صلاحية إنشاء الدعوات.');
      }
      const epoch = generation;
      const saved = store.link(userId);
      if (saved) {
        // لا نغيّر العداد المرجعي أثناء التحقق من صلاحية الرابط.
        const active = await guild.invites.fetch({ cache: false });
        if (!current(guild) || generation !== epoch) throw new TicketError('حاول مرة أخرى بعد عودة الاتصال.');
        if (active.has(saved)) return 'https://discord.gg/' + saved;
        baseline.delete(saved);
        store.revoke(saved);
      }
      const created = await guild.invites.create(channel.id, {
        unique: true, temporary: false, maxAge: 0, maxUses: 0, reason: 'Tokyo Ghoul – رابط دعوة شخصي'
      });
      if (!current(guild) || generation !== epoch || !created.code) {
        throw new TicketError('لم يكتمل إنشاء رابطك، حاول مجددًا.');
      }
      store.save(userId, created.code);
      baseline.set(created.code, 0);
      return 'https://discord.gg/' + created.code;
    });
  }

  async function flush(guild) {
    if (!current(guild) || !pending.size || !baseline) return;
    const epoch = generation;
    try {
      for (let attempt = 0; attempt < 3; attempt++) {
        const after = await counters(guild);
        if (!current(guild) || epoch !== generation) return;
        const batch = Array.from(pending.values());
        const match = matchBatch(baseline, after, batch);
        if (match.retry && attempt < 2) {
          await wait(1100 * (attempt + 1));
          if (!current(guild) || epoch !== generation) return;
          continue;
        }
        // إذا اختلف أكثر من رابط فلا يمكن معرفة صاحب كل دعوة على وجه اليقين.
        baseline = after;
        pending.clear();
        let inviter = null;
        if (match.code === '@vanity') inviter = 'vanity';
        else if (match.code) inviter = store.record(match.code, batch, after.owners.get(match.code));
        settle(batch, inviter);
        return;
      }
    } catch (error) {
      if (current(guild) && generation === epoch) {
        reset();
        startSync(guild);
      }
      throw error;
    }
  }

  function joined(member) {
    if (!current(member.guild) || member.user?.bot) return;
    const { id, joinedTimestamp } = member;
    if (Number.isSafeInteger(joinedTimestamp)) store.markLeft(id, joinedTimestamp - 1);
    if (!baseline) return;
    const key = id + ':' + joinedTimestamp;
    if (!pending.has(key)) {
      const created = member.user?.createdTimestamp;
      const fake = Boolean(created) && clock() - created < rules.FAKE_ACCOUNT_DAYS * 86400000;
      const entry = { id, joinedTimestamp, bot: false, fake };
      entry.invitedBy = new Promise(resolve => { entry.resolve = resolve; });
      pending.set(key, entry);
    }
    if (!timer) {
      timer = setTimeout(() => {
        timer = undefined;
        enqueue(() => flush(member.guild)).catch(logFailure);
      }, batchMs);
      timer.unref();
    }
  }

  // يُستخدم في كرت الترحيب. null لو مقدرناش نعرف بيقين.
  function whoInvited(member) {
    const entry = pending.get(member.id + ':' + member.joinedTimestamp);
    if (!entry) return Promise.resolve(null);
    return Promise.race([entry.invitedBy, delay(15000, null, { ref: false })]);
  }

  function left(member) {
    if (!current(member.guild)) return;
    const until = member.joinedTimestamp ?? Number.MAX_SAFE_INTEGER;
    store.markLeft(member.id, until);
    for (const m of pending.values()) {
      if (m.id === member.id && m.joinedTimestamp <= until) m.left = true;
    }
  }

  // بعد إعادة التشغيل لا نعتمد على الذاكرة وحدها. نفحص العضوية وتاريخ آخر دخول.
  async function check(guild, inviter) {
    if (!current(guild)) throw new TicketError('هذه اللوحة تخص سيرفر Tokyo Ghoul.');
    if (pending.size) await enqueue(() => flush(guild));
    const rows = store.list(inviter);
    let qualified = 0;
    let waiting = 0;
    let nextAt = null;
    const now = clock();
    const valid = new Map();
    const pendingSet = new Set();
    for (const row of rows) {
      let member;
      try {
        member = await guild.members.fetch({ user: row.member_id, force: true, cache: false });
      } catch (error) {
        if (error.code !== RESTJSONErrorCodes.UnknownMember) {
          throw new TicketError('تعذّر تأكيد العضوية من Discord، حاول بعد قليل. لم نفقد تقدّمك.');
        }
      }
      if (!current(guild)) throw new TicketError('توقّف الاتصال مؤقتًا، حاول بعد قليل.');
      if (!member || member.user?.bot || member.joinedTimestamp !== row.joined_at) {
        store.markLeft(row.member_id, row.joined_at);
        continue;
      }
      if (member.pending) {
        pendingSet.add(row.member_id);
        continue;
      }
      const at = row.joined_at + DURATION;
      valid.set(row.member_id, row.joined_at);
      if (at <= now && (rules.COUNT_FAKE_TOWARD_GOAL || !row.fake)) qualified++;
      if (qualified >= GOAL) break;
    }
    // قد يغادر مدعو أثناء فحص البقية.
    qualified = 0;
    let fake = 0;
    for (const row of store.list(inviter)) {
      if (valid.get(row.member_id) !== row.joined_at) continue;
      if (row.fake) fake++;
      if (row.fake && !rules.COUNT_FAKE_TOWARD_GOAL) continue;
      const at = row.joined_at + DURATION;
      if (at <= now) qualified++;
      else {
        waiting++;
        nextAt ??= at;
      }
    }
    // إحصائيات كاملة لكل من دعاهم (حتى اللي دخلوا وخرجوا).
    const entries = rows.map(row => {
      const present = valid.get(row.member_id) === row.joined_at || pendingSet.has(row.member_id);
      const at = row.joined_at + DURATION;
      return {
        memberId: row.member_id,
        joinedAt: row.joined_at,
        fake: Boolean(row.fake),
        left: !present,
        qualified: valid.get(row.member_id) === row.joined_at && at <= now,
        waiting: valid.get(row.member_id) === row.joined_at && at > now,
        pending: pendingSet.has(row.member_id)
      };
    });
    return { qualified, pending: waiting, nextAt, ...(fake && { fake }), entries };
  }

  function progress(guild, userId) {
    if (!current(guild)) throw new TicketError('السيرفر غير متاح.');
    if (!checks.has(userId)) {
      const result = check(guild, userId).finally(() => checks.delete(userId));
      checks.set(userId, result);
    }
    return checks.get(userId);
  }

  function on(event, handler) {
    const safe = (...args) => {
      if (stopped) return;
      try { handler(...args); } catch (error) { logFailure(error); }
    };
    listeners.push([event, safe]);
    client.on(event, safe);
  }

  function start() {
    on(Events.GuildMemberAdd, joined);
    on(Events.GuildMemberRemove, left);
    on(Events.InviteCreate, invite => {
      if (current(invite.guild) && baseline && !baseline.has(invite.code)) baseline.set(invite.code, 0);
    });
    on(Events.InviteDelete, invite => {
      if (!current(invite.guild)) return;
      if (!pending.size) baseline?.delete(invite.code);
      store.revoke(invite.code);
    });
    on(Events.GuildUnavailable, guild => { if (current(guild)) reset(); });
    on(Events.GuildDelete, guild => { if (current(guild)) reset(); });
    on(Events.GuildAvailable, startSync);
    on(Events.GuildCreate, startSync);
    on(Events.ShardDisconnect, () => reset());
    on(Events.ShardReconnecting, () => reset());
    const refresh = () => startSync(client.guilds.cache.get(guildId));
    on(Events.ShardResume, refresh);
    on(Events.ShardReady, refresh);
    refresh();
  }

  function stop() {
    stopped = true;
    reset();
    for (const [event, handler] of listeners) client.off(event, handler);
  }

  return { start, stop, ensureReady, link, progress, whoInvited };
}

module.exports = { createRewardTracker };
