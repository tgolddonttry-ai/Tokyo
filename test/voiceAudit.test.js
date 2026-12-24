const test = require('node:test');
const assert = require('node:assert/strict');
const { AuditLogEvent, GuildAuditLogsEntry, VoiceState } = require('discord.js');
const { createVoiceAudit } = require('../utils/voiceAudit');

const guild = {
  id: '108000000000000001',
  client: { options: { partials: [] }, users: { cache: new Map() } },
  channels: { cache: new Map() }
};
const moderator = '108000000000000002';
const user = '108000000000000003';
const other = '108000000000000004';
const source = '108000000000000005';
const destination = '108000000000000006';
const anotherRoom = '108000000000000007';
const start = 1700000000000;
const wait = 3500;

function fixture(t) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: start });
  const published = [];
  const tracker = createVoiceAudit({
    emit: (entry, view) => published.push({ entry, view, text: view.fields.map(f => f.name + ' ' + f.value).join('\n') })
  });
  t.after(tracker.stop);
  let seq = 0n;
  function audit({ to = destination, target = null, count = '1', time = Date.now() } = {}) {
    const entry = new GuildAuditLogsEntry(guild, {
      id: String((BigInt(time - 1420070400000) << 22n) + seq++),
      action_type: to ? AuditLogEvent.MemberMove : AuditLogEvent.MemberDisconnect,
      target_id: target, user_id: moderator,
      options: { channel_id: to, count }
    });
    tracker.onAudit(entry, guild);
    return entry;
  }
  function move(id = user, from = source, to = destination, server = guild) {
    const state = channel_id => new VoiceState(server, { user_id: id, channel_id });
    tracker.onState(state(from), state(to));
  }
  return { published, tracker, audit, move, tick: (ms = wait) => t.mock.timers.tick(ms) };
}

test('لا ننشر سجلًا عند الانتقال الطوعي أو الفصل دون إجراء إداري', t => {
  const { published, move, tick, tracker } = fixture(t);
  move();
  move(user, destination, null);
  tracker.onAudit({ action: AuditLogEvent.MemberBanAdd }, guild);
  tick();
  assert.deepEqual(published, []);
});

for (const earlier of [true, false]) {
  test('مطابقة سحب واحد مع الوجهة فقط عند ورود الحالة ' + (earlier ? 'أولًا' : 'لاحقًا'), t => {
    const { published, move, tick, audit } = fixture(t);
    if (earlier) move();
    tick(500);
    const entry = audit();
    move(other, source, anotherRoom);
    move(other, null, destination);
    move(other, destination, destination);
    move(other, source, destination, { ...guild, id: 'different' });
    if (!earlier) move();
    assert.equal(published.length, 0);
    tick();
    assert.equal(published.length, 1);
    const { text, view, entry: actual } = published[0];
    assert.equal(actual, entry);
    assert.equal(view.kind, 'voice');
    assert.equal(view.memberId, undefined);
    assert.match(text, /العضو المحتمل/);
    assert.ok(text.includes('<@' + user + '> · `' + user + '`'));
    assert.ok(text.includes('<#' + source + '> · `' + source + '`'));
    assert.ok(text.includes('<#' + destination + '> · `' + destination + '`'));
    assert.ok(!text.includes(other));
  });
}

test('سحبان متزامنان أو سحب دفعة أو مرشّحان لنفس الوجهة لا يكشفون أي اسم غير مؤكد', t => {
  const { published, move, tick, audit } = fixture(t);
  audit();
  move();
  audit();
  tick();
  move();
  audit({ count: '2' });
  tick();
  move();
  audit();
  move(other);
  tick();
  assert.equal(published.length, 4);
  assert.ok(published[2].view.fields.some(f => f.value === '2'));
  for (const { text } of published) {
    assert.ok(!text.includes(user) && !text.includes(other) && !text.includes(source));
    assert.ok(text.includes(destination));
  }
});

test('الفصل بلا هوية لا يُنسب لشخص غادر، والمعرّف المؤكد يظهر مع المنشن', t => {
  const { published, move, tick, audit } = fixture(t);
  move(user, source, null);
  audit({ to: null });
  tick();
  assert.ok(!published[0].text.includes(user));
  audit({ to: null, target: user });
  move(other, anotherRoom, null);
  move(user, source, null);
  tick();
  const { view, text } = published[1];
  assert.equal(view.memberId, user);
  assert.ok(text.includes('<@' + user + '> · `' + user + '`'));
  assert.ok(text.includes(source));
  assert.ok(!text.includes(other));
});

test('يتجاهل الحالات القديمة وسجلات التدقيق المتأخرة وحركة منفّذ السحب نفسه', t => {
  const { published, move, tick, audit } = fixture(t);
  move();
  tick(wait + 1);
  audit();
  tick();
  move();
  audit({ time: start });
  tick();
  move(moderator);
  audit();
  tick();
  assert.equal(published.length, 3);
  for (const { text } of published) assert.ok(!text.includes(source));
});

test('عند ضغط الأحداث تظهر البيانات المؤكدة فقط ويتوقف الإرسال بعد إيقاف المتابعة', t => {
  const { published, tracker, move, tick, audit } = fixture(t);
  audit();
  move();
  for (let n = 0; n < 256; n++) move(other, source, anotherRoom);
  tick();
  assert.equal(published.length, 1);
  assert.ok(!published[0].text.includes(user));
  tick(wait * 2);
  audit();
  tracker.stop();
  move();
  audit();
  tick();
  assert.equal(published.length, 1);
});
