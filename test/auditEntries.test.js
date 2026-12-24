const test = require('node:test');
const assert = require('node:assert/strict');
const { AuditLogEvent: A, ChannelType, EmbedBuilder, GuildAuditLogsEntry } = require('discord.js');
const { describeAudit } = require('../utils/auditEntries');

const subject = '101010101010101010';
const executor = '202020202020202020';
const room = '303030303030303030';
const rank = '404040404040404040';
const server = '505050505050505050';
const guild = {
  id: server, name: 'Tokyo Ghoul', channels: { cache: new Map() }, roles: { cache: new Map() },
  members: { cache: new Map() },
  client: { options: { partials: [] }, users: { cache: new Map() }, guilds: { cache: new Map() } }
};

// نمرِّر الحزم إلى discord.js نفسه للتحقق من صيغة changes وextra بعد تحويل البيانات.
function fromDiscord(action_type, target_id, changes = [], options = {}) {
  const entry = new GuildAuditLogsEntry(guild, {
    id: '606060606060606060', action_type, target_id, user_id: executor, changes, options
  });
  const result = describeAudit(entry, guild);
  if (result) {
    const { title, color, fields } = result;
    assert.ok(fields.length > 0 && fields.length <= 15);
    assert.ok(new EmbedBuilder().setTitle(title).setColor(color).addFields(fields).length < 4000);
    assert.ok(!JSON.stringify(result).includes(executor));
  }
  return result;
}
const body = result => result.fields.map(field => field.value).join('\n');
const expectUser = (result, id = subject) => {
  assert.ok(body(result).includes('<@' + id + '>'));
  assert.ok(body(result).includes('\x60' + id + '\x60'));
  assert.equal(result.memberId, id);
};

test('رتب العضو تظهر المنح والسحب معًا حتى عند غياب العضو من ذاكرة Discord', () => {
  const add = { key: '$add', new_value: [{ id: rank, name: 'المشرفون' }] };
  const remove = { key: '$remove', new_value: [{ id: '818181818181818181', name: 'الأعضاء' }] };
  const result = fromDiscord(A.MemberRoleUpdate, subject, [add, remove]);
  assert.equal(result.kind, 'memberRoles');
  expectUser(result);
  assert.match(body(result), /<@&404040404040404040>/);
  assert.match(body(result), /الأعضاء/);
  assert.match(fromDiscord(A.MemberRoleUpdate, subject, [remove]).title, /سحب/);
  assert.match(fromDiscord(A.MemberRoleUpdate, subject, [add]).title, /منح/);
});

test('الروم الصوتي الجديد يحتفظ بمنشنه وتصنيفه والروم المحذوف يحتفظ باسمه ونوعه ومعرّفه', () => {
  const created = fromDiscord(A.ChannelCreate, room, [
    { key: 'name', new_value: 'دردشة' }, { key: 'type', new_value: ChannelType.GuildVoice },
    { key: 'parent_id', new_value: '777' }
  ]);
  assert.equal(created.kind, 'channelCreate');
  assert.match(body(created), /صوتي/);
  assert.ok(body(created).includes('<#' + room + '>'));
  assert.ok(body(created).includes('<#777>'));
  const deleted = fromDiscord(A.ChannelDelete, room, [
    { key: 'name', old_value: 'الروم-القديم' }, { key: 'type', old_value: ChannelType.GuildText }
  ]);
  assert.equal(deleted.kind, 'channelDelete');
  assert.match(body(deleted), /الروم-القديم/);
  assert.match(body(deleted), /نصي/);
  assert.ok(body(deleted).includes(room));
  assert.equal(deleted.memberId, undefined);
});

test('تعديلات الروم والأذونات تميّز بين عضو ورتبة وتفصل السماح عن المنع', () => {
  const updated = fromDiscord(A.ChannelUpdate, room, [{ key: 'name', old_value: 'نقاش', new_value: 'ترحيب' }]);
  assert.match(body(updated), /نقاش.*ترحيب/);
  const edits = [{ key: 'allow', new_value: '1024' }, { key: 'deny', old_value: '2048', new_value: '0' }];
  const role = fromDiscord(A.ChannelOverwriteUpdate, room, edits, { id: rank, type: '0' });
  assert.equal(role.kind, 'channelUpdate');
  assert.match(body(role), /<@&404040404040404040>/);
  assert.match(body(role), /＋ عرض الروم/);
  assert.match(body(role), /− إرسال الرسائل/);
  assert.equal(role.memberId, undefined);
  const member = fromDiscord(A.ChannelOverwriteDelete, room, edits, { id: subject, type: '1' });
  expectUser(member);
  guild.members.cache.set(subject, { id: subject, user: { id: subject } });
  try {
    expectUser(fromDiscord(A.ChannelOverwriteCreate, room, edits, { id: subject, type: '1' }));
  } finally {
    guild.members.cache.clear();
  }
});

test('أحداث الرتب تعرض الصلاحيات المتغيرة فقط واسم الرتبة المحذوفة', () => {
  const result = fromDiscord(A.RoleUpdate, rank, [{ key: 'permissions', old_value: '1024', new_value: '1032' }]);
  assert.equal(result.kind, 'roles');
  assert.match(body(result), /Administrator/);
  assert.doesNotMatch(body(result), /عرض الروم/);
  assert.match(body(fromDiscord(A.RoleDelete, rank, [{ key: 'name', old_value: 'الدعم' }])), /الدعم/);
  assert.equal(fromDiscord(A.RoleCreate, rank).kind, 'roles');
});

test('العقوبات والقيود تعرض الشخص الصحيح ولا تنسب تعديل لقب أو نقل صوتي للإشراف', () => {
  for (const action of [A.MemberKick, A.MemberBanAdd, A.MemberBanRemove]) {
    const result = fromDiscord(action, subject);
    assert.equal(result.kind, 'moderation');
    expectUser(result);
  }
  const prune = fromDiscord(A.MemberPrune, null, [], { delete_member_days: '7', members_removed: '12' });
  assert.match(body(prune), /12\n7/);
  const timeout = { key: 'communication_disabled_until', new_value: '2026-01-01T00:00:00.000Z' };
  const result = fromDiscord(A.MemberUpdate, subject, [timeout, { key: 'mute', new_value: true }, { key: 'deaf', new_value: false }]);
  expectUser(result);
  assert.match(body(result), /<t:1767225600:F>/);
  assert.match(body(result), /مفعّل\nمعطّل/);
  assert.match(body(fromDiscord(A.MemberUpdate, subject, [{ ...timeout, new_value: null }])), /رفع التقييد/);
  assert.equal(fromDiscord(A.MemberUpdate, subject, [{ key: 'nick', new_value: 'خاص' }]), null);
  assert.equal(fromDiscord(A.MemberMove, null, [], { channel_id: room, count: '1' }), null);
  assert.equal(fromDiscord(A.MemberDisconnect, null, [], { count: '1' }), null);
});

test('الحذف الجماعي هدفه الروم وحده والحذف الفردي يعرّف صاحب الرسالة، من دون النص', () => {
  const changes = [{ key: 'content', old_value: 'نص سري' }];
  const single = fromDiscord(A.MessageDelete, subject, changes, { channel_id: room, count: '2' });
  const bulk = fromDiscord(A.MessageBulkDelete, room, changes, { count: '27' });
  for (const result of [single, bulk]) {
    assert.equal(result.kind, 'messages');
    assert.ok(body(result).includes('<#' + room + '>'));
    assert.doesNotMatch(body(result), /سري/);
  }
  expectUser(single);
  assert.equal(bulk.memberId, undefined);
  assert.doesNotMatch(body(bulk), /<@/);
  assert.match(body(bulk), /27/);
});

test('تظهر إضافة البوت ونقل الملكية من دون نسخ وصف السيرفر أو روابط الدعوات', () => {
  const bot = fromDiscord(A.BotAdd, subject);
  assert.equal(bot.kind, 'server');
  expectUser(bot);
  const result = fromDiscord(A.GuildUpdate, server, [
    { key: 'owner_id', old_value: '888', new_value: subject },
    { key: 'vanity_url_code', new_value: 'hidden' }, { key: 'description', old_value: 'خاص' }
  ]);
  expectUser(result);
  assert.match(body(result), /<@888>/);
  assert.doesNotMatch(body(result), /hidden|خاص/);
});

test('أسماء الرتب الطويلة لا تتجاوز حدود البطاقة ولا تحقن روابط أو إشارات', () => {
  const roles = Array.from({ length: 200 }, (_, i) => ({ id: String(i + 1), name: '⭐'.repeat(100) }));
  roles[0].name = 'https://example.com/hidden';
  roles[1].name = '<@1234> @everyone';
  const result = fromDiscord(A.MemberRoleUpdate, subject, [{ key: '$add', new_value: roles }]);
  assert.doesNotMatch(body(result), /hidden|@everyone|<@1234>/);
  assert.match(body(result), /أخرى/);
});
