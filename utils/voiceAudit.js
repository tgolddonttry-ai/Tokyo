const { AuditLogEvent } = require('discord.js');

function reference(id, type) {
  return '<' + type + id + '> · `' + id + '`';
}

function describe(job) {
  const { move, to, count, target, hit } = job;
  const match = !job.ambiguous && hit?.uses === 1 && count === 1 ? hit : null;
  const fields = [];
  if (target) {
    fields.push({ name: 'العضو', value: reference(target, '@') });
  } else if (match) {
    fields.push({ name: 'العضو المحتمل • غير مؤكّد', value: reference(match.member, '@') });
  } else {
    fields.push({ name: 'الأعضاء', value: 'لم يحدّد سجل Discord هوية الأعضاء المتأثرين.' });
  }
  if (match) {
    fields.push({ name: 'الروم السابق المحتمل', value: reference(match.from, '#'), inline: true });
  }
  if (move) {
    fields.push({ name: 'الروم الوجهة', value: to ? reference(to, '#') : 'غير محدد في السجل', inline: true });
  }
  fields.push({ name: 'العدد في سجل Discord', value: count ? String(count) : 'غير محدد', inline: true });
  if (match) {
    fields.push({ name: 'دقّة المطابقة', value: 'البيانات المحتملة مبنية على توقيت تغيّر الروم الصوتي. لا تعتمد عليها وحدها لاتخاذ إجراء.' });
  }

  const result = {
    kind: 'voice', fields,
    title: move ? '🔀 سحب بين الرومات الصوتية' : '🔌 فصل إداري من الروم الصوتي',
    color: move ? 0x5865f2 : 0xf28b43
  };
  if (target) result.memberId = target;
  return result;
}

// تغيّر القناة وحده قد يكون طوعيًا. لا ننشر شيئًا إلا عند ورود إجراء في سجل التدقيق.
function createVoiceAudit({ emit, windowMs = 3500, clock = Date.now }) {
  const recent = new Set();
  const pending = new Set();
  let stopped = false;
  let uncertainUntil = -Infinity;

  function clear(items) {
    for (const item of items) clearTimeout(item.timer);
    items.clear();
  }

  // عند الازدحام نعرض المعلومات المؤكدة فقط، حتى لا تبدو المطابقة فريدة بسبب فقدان حدث.
  function overload(now) {
    uncertainUntil = now + 2 * windowMs;
    for (const job of pending) job.ambiguous = true;
    clear(recent);
  }

  function consider(job, state) {
    if (job.guildId !== state.guildId || job.to !== state.to ||
        Math.abs(job.time - state.time) > windowMs ||
        (job.target && job.target !== state.member)) return;

    // لا نوزع الدفعات أو عمليات السحب المتزامنة على الأعضاء بالتخمين.
    state.uses++;
    if (job.hit || (!job.target && job.entry.executorId === state.member)) job.ambiguous = true;
    job.hit = state;
  }

  function onState(before, after) {
    if (stopped || !before?.channelId || !after?.id || before.channelId === after.channelId ||
        !after.guild?.id || before.guild?.id !== after.guild.id || before.id !== after.id) return;
    const now = clock();
    if (now < uncertainUntil) return;
    if (recent.size >= 256) return overload(now);
    const state = {
      guildId: after.guild.id, member: after.id, from: before.channelId,
      to: after.channelId, time: now, uses: 0
    };
    for (const job of pending) consider(job, state);
    recent.add(state);
    state.timer = setTimeout(() => recent.delete(state), windowMs);
    state.timer.unref?.();
  }

  function onAudit(entry, guild) {
    const move = entry?.action === AuditLogEvent.MemberMove;
    if (stopped || !guild?.id || (!move && entry?.action !== AuditLogEvent.MemberDisconnect)) return;
    const now = clock();
    const target = entry.targetId ?? entry.target?.id;
    const count = entry.extra?.count;
    const job = {
      guildId: guild.id, entry, move, target, time: now,
      to: move ? entry.extra?.channel?.id : null,
      count: Number.isSafeInteger(count) && count > 0 ? count : null
    };

    // الفصل بلا معرّف عضو أو وجهة لا يمكن تمييزه عن مغادرة طوعية متزامنة.
    if ((move && !job.to) || (!move && !target) ||
        (Number.isFinite(entry.createdTimestamp) && Math.abs(entry.createdTimestamp - now) > windowMs)) {
      return emit(entry, describe(job));
    }
    if (pending.size >= 128) overload(now);
    if (now < uncertainUntil) return emit(entry, describe(job));

    // قد يصل سجل التدقيق قبل تغيّر حالة الصوت أو بعده.
    for (const state of recent) consider(job, state);
    pending.add(job);
    job.timer = setTimeout(() => {
      pending.delete(job);
      if (!stopped) emit(entry, describe(job));
    }, windowMs);
    job.timer.unref?.();
  }

  function stop() {
    stopped = true;
    clear(pending);
    clear(recent);
  }

  return { onState, onAudit, stop };
}

module.exports = { createVoiceAudit };
