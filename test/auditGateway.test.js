const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { setImmediate: flush } = require('node:timers/promises');
const {
  Events, GuildAuditLogsEntry, AuditLogEvent: A, MessageFlags, ChannelType, OverwriteType,
  PermissionsBitField, PermissionFlagsBits: P
} = require('discord.js');
const { openDatabase } = require('../utils/database');
const { logStore } = require('../utils/logStore');
const { registerAuditLogs, copyLogIds } = require('../events/auditLogs');
const { setupReason } = require('../handlers/logRooms');

const config = {
  GUILD_ID: '108000000000000001', OWNER_ID: '108000000000000002', CLIENT_ID: '108000000000000003',
  NAME: 'Tokyo Ghoul', INVITE: 'https://discord.gg/example', COLOR: 0x8236ce
};
const category = '108000000000000004', role = '108000000000000005';
const staff = '108000000000000006', target = '108000000000000007';
const reader = '108000000000000008';
const perms = (...values) => new PermissionsBitField(values);
const read = [P.ViewChannel, P.ReadMessageHistory];

function fixture(t) {
  const db = openDatabase(':memory:');
  const client = new EventEmitter();
  client.options = { partials: [] };
  client.users = { cache: new Map() };
  const everyone = { id: config.GUILD_ID, permissions: perms() };
  const me = { id: config.CLIENT_ID, permissions: perms(P.Administrator) };
  const guild = {
    client, id: config.GUILD_ID, ownerId: config.OWNER_ID, name: config.NAME, available: true,
    roles: { everyone, cache: new Map([[everyone.id, everyone]]) },
    members: { me, cache: new Map([[me.id, me]]) }, channels: { cache: new Map() }
  };
  client.guilds = { cache: new Map([[guild.id, guild]]) };
  const member = {
    id: target, guild, joinedTimestamp: Date.now() - 5000, user: { id: target, createdTimestamp: 1700000000000 },
    displayAvatarURL: () => 'https://example.org/member.png'
  };
  guild.members.cache.set(member.id, member);
  const store = logStore(db, guild.id);
  store.enable(category, null);
  const rooms = {};
  let nextChannel = 108000000000000010n;
  for (const kind of ['memberRoles', 'voice', 'members', 'channelCreate', 'channelDelete']) {
    const id = String(nextChannel++);
    const rules = new Map([
      [guild.id, { id: guild.id, type: OverwriteType.Role, deny: perms(P.ViewChannel), allow: perms() }],
      [me.id, { id: me.id, type: OverwriteType.Member, deny: perms(), allow: perms(...read, P.SendMessages, P.EmbedLinks) }]
    ]);
    const room = {
      id, guild, guildId: guild.id, type: ChannelType.GuildText, parentId: category,
      permissionOverwrites: { cache: rules }, sent: [],
      permissionsFor(subject) {
        if (subject === everyone) return rules.get(guild.id).deny.has(P.ViewChannel) ? perms() : perms(...read);
        return subject.permissions;
      },
      async send(payload) { this.sent.push(payload); }
    };
    rooms[kind] = room;
    guild.channels.cache.set(id, room);
    store.save(category, kind, id);
  }
  const context = { client, db, config };
  let active = true;
  const stop = registerAuditLogs(context, () => active);
  t.after(() => { stop(); db.close(); });
  let seq = 0n;
  function audit(action = A.MemberRoleUpdate, overrides = {}, server = guild) {
    const entry = new GuildAuditLogsEntry(guild, {
      id: String((BigInt(Date.now() - 1420070400000) << 22n) + seq++),
      action_type: action, user_id: staff, target_id: target,
      changes: action === A.MemberRoleUpdate ? [{ key: '$add', new_value: [{ id: role, name: 'عضو' }] }] : [],
      ...overrides
    });
    client.emit(Events.GuildAuditLogEntryCreate, entry, server);
    return entry;
  }
  return { rooms, client, guild, member, audit, store, stop, context, active: value => { active = value; } };
}

test('ترسل أحداث Discord إلى روماتها مرة واحدة مع منع الإشعارات وضمان تفرد كل سجل', async t => {
  const { audit, guild, client, rooms, member, store } = fixture(t);
  const entry = audit();
  client.emit(Events.GuildAuditLogEntryCreate, entry, guild);
  audit(A.ChannelCreate, { user_id: config.CLIENT_ID, reason: setupReason });
  audit(A.ChannelCreate);
  audit(A.ChannelDelete);
  audit(A.MemberDisconnect, { target_id: null, options: { count: '2' } });
  client.emit(Events.GuildMemberAdd, member);
  client.emit(Events.GuildMemberRemove, member);
  await flush();

  for (const [kind, room] of Object.entries(rooms)) {
    assert.equal(room.sent.length, kind === 'members' ? 2 : 1);
    assert.ok(store.find(room.id).last_sent);
    for (const payload of room.sent) {
      assert.deepEqual(payload.allowedMentions, { parse: [] });
      assert.equal(payload.components[0].toJSON().components[0].custom_id, 'nexus:log:ids');
      if (kind === 'members') assert.equal(payload.nonce, undefined);
      else assert.equal(payload.enforceNonce, true);
    }
  }
  const [message] = rooms.memberRoles.sent;
  assert.equal(message.nonce, entry.id);
  const card = message.embeds[0].toJSON();
  assert.equal(card.thumbnail.url, member.displayAvatarURL());
  const body = card.fields.map(f => f.value).join('\n');
  assert.ok(body.includes('<@' + staff + '>'));
  assert.ok(body.includes('<@' + target + '>'));
  assert.ok(body.includes('<@&' + role + '>'));
  assert.match(rooms.voice.sent[0].embeds[0].toJSON().title, /فصل/);
  assert.match(rooms.members.sent[0].embeds[0].toJSON().title, /انضمام/);
  assert.match(rooms.members.sent[1].embeds[0].toJSON().title, /مغادرة/);
});

test('فشل إرسال بطاقة يظهر في قاعدة البيانات من دون تفاصيل خاصة ولا يوقف بقية الرومات أو الإرسالات التالية', async t => {
  const { audit, rooms, store } = fixture(t);
  const room = rooms.memberRoles;
  const send = room.send;
  room.send = async () => { throw Object.assign(new Error('private-data'), { code: 50013 }); };
  audit();
  audit(A.ChannelCreate);
  await flush();
  const problem = store.find(room.id).problem;
  assert.match(problem, /50013/);
  assert.doesNotMatch(problem, /private-data/);
  assert.equal(rooms.channelCreate.sent.length, 1);
  room.send = send;
  const next = audit();
  await flush();
  assert.deepEqual(room.sent.map(s => s.nonce), [next.id]);
  assert.equal(store.find(room.id).problem, null);
});

test('يفحص الخصوصية وقت إرسال كل بطاقة ويمنع الإرسال عند إتاحة الروم للجميع أو لرتبة إضافية أو نقله', async t => {
  const { rooms, guild, audit, store } = fixture(t);
  const room = rooms.memberRoles;
  const rules = room.permissionOverwrites.cache;
  audit();
  rules.get(guild.id).deny = perms();
  await flush();
  assert.match(store.find(room.id).problem, /everyone/);
  rules.get(guild.id).deny = perms(P.ViewChannel);
  rules.set(role, { id: role, type: OverwriteType.Role, allow: perms(...read), deny: perms() });
  audit();
  await flush();
  assert.ok(store.find(room.id).problem);
  rules.delete(role);
  room.parentId = null;
  audit();
  await flush();
  assert.equal(room.sent.length, 0);
  room.parentId = category;
  audit();
  await flush();
  assert.equal(room.sent.length, 1);
});

test('لا يعالج أحداث سيرفر آخر أو انقطاع الاتصال أو التعليق ويزيل مستمعيه عند الإيقاف', async t => {
  const { guild, client, audit, rooms, stop, store, member, active } = fixture(t);
  const foreign = { ...guild, id: '108000000000000099' };
  audit(A.MemberRoleUpdate, {}, foreign);
  client.emit(Events.GuildMemberAdd, { ...member, guild: foreign });
  active(false);
  audit();
  active(true);
  guild.available = false;
  audit();
  guild.available = true;
  await flush();
  assert.equal(rooms.memberRoles.sent.length, 0);
  assert.equal(rooms.members.sent.length, 0);
  audit();
  store.pause();
  await flush();
  client.emit(Events.GuildMemberRemove, member);
  audit();
  store.enable(category, null);
  assert.equal(rooms.memberRoles.sent.length, 0);
  audit();
  await flush();
  assert.equal(rooms.memberRoles.sent.length, 1);
  audit();
  stop();
  assert.deepEqual(client.eventNames(), []);
  await flush();
  assert.equal(rooms.memberRoles.sent.length, 1);
  assert.equal(rooms.members.sent.length, 0);
});

test('نسخ المعرّفات يقتصر على الإدارة ورتبة المراجعة مع صلاحيات الروم ويجيب سرًا', async t => {
  const { guild, rooms, audit, store, context } = fixture(t);
  const room = rooms.memberRoles;
  const entry = audit();
  await flush();
  const message = { guildId: guild.id, channelId: room.id, author: { id: config.CLIENT_ID }, ...room.sent[0] };
  async function copy(permissions, viewer = false, changes = {}) {
    const member = { id: staff, permissions, roles: { cache: new Map(viewer ? [[reader, { id: reader }]] : []) } };
    return copyLogIds({
      guild, guildId: guild.id, channelId: room.id, member, user: { id: staff }, message,
      reply: async payload => {
        assert.equal(payload.flags, MessageFlags.Ephemeral);
        assert.deepEqual(payload.allowedMentions, { parse: [] });
        return payload.content;
      }, ...changes
    }, context);
  }
  const admin = perms(P.Administrator);
  const result = await copy(admin);
  for (const id of [entry.id, target, staff, role]) assert.ok(result.includes('\n' + id + '\n'));
  assert.ok(!(await copy(perms(...read))).includes(target));
  store.enable(category, reader);
  assert.equal(await copy(perms(...read), true), result);
  assert.ok(!(await copy(perms(P.ViewChannel), true)).includes(target));
  assert.equal(await copy(admin, false, { message: { ...message, author: { id: staff } } }), undefined);
  room.permissionOverwrites.cache.get(guild.id).deny = perms();
  assert.ok(!(await copy(admin)).includes(target));
});

test('لا يُنشر السحب في تصنيف اختير بعد وصول الحدث الصوتي', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { rooms, store, audit, guild } = fixture(t);
  audit(A.MemberMove, { target_id: null, options: { count: '1', channel_id: target } });
  const next = '108000000000000080';
  const output = { ...rooms.voice, id: '108000000000000081', parentId: next, sent: [] };
  guild.channels.cache.set(output.id, output);
  store.save(next, 'voice', output.id);
  store.enable(next, null);
  t.mock.timers.tick(4000);
  await flush();
  assert.equal(output.sent.length, 0);
  assert.equal(rooms.voice.sent.length, 0);
  audit(A.MemberMove, { target_id: null, options: { count: '1', channel_id: target } });
  t.mock.timers.tick(4000);
  await flush();
  assert.equal(output.sent.length, 1);
});
