const { test } = require('node:test');
const assert = require('node:assert/strict');
const { ChannelType, PermissionFlagsBits: P, PermissionsBitField, MessageFlags, GatewayIntentBits } = require('discord.js');
const { createClient } = require('../utils/client');
const command = require('../commands/logs');
const { handleInteraction } = require('../events/interactionCreate');
const { openDatabase } = require('../utils/database');
const { rooms } = require('../config/logs');
const { configureLogs } = require('../handlers/logRooms');
const { logStore } = require('../utils/logStore');

const config = {
  GUILD_ID: '110000000000000001', CLIENT_ID: '110000000000000002', OWNER_ID: '110000000000000003',
  INVITE: 'https://example.org', COLOR: 0x872ffe, NAME: 'Tokyo Ghoul'
};
const cat = '110000000000000004';
const staff = '110000000000000005';
const admin = '110000000000000006';
const flags = list => new PermissionsBitField(list);
const all = flags(P.Administrator);

function setup(t) {
  const db = openDatabase(':memory:');
  t.after(() => db.close());
  const ctx = { config, db, commands: new Map([['logs', command]]) };
  const everyone = { id: config.GUILD_ID, permissions: flags(P.ViewChannel) };
  const role = { id: staff, name: 'مشرف', permissions: flags([]) };
  const guild = {
    id: config.GUILD_ID, members: { me: { id: config.CLIENT_ID, permissions: all } },
    roles: { everyone, cache: new Map([[staff, role], [everyone.id, everyone]]) }
  };
  const category = { id: cat, guildId: guild.id, type: ChannelType.GuildCategory, permissionsFor: () => all };
  const cache = new Map([[cat, category]]);
  const requests = [];
  guild.channels = {
    cache, fetch: async () => new Map(cache),
    async create(input) {
      requests.push(input);
      const rules = new Map(input.permissionOverwrites.map(data => [
        data.id, { id: data.id, allow: flags(data.allow || []), deny: flags(data.deny || []) }
      ]));
      const channel = {
        id: String(110000000000001000n + BigInt(requests.length)), guild, guildId: guild.id,
        name: input.name, type: input.type, parentId: input.parent,
        permissionOverwrites: { cache: rules },
        permissionsFor: subject => subject.id === config.CLIENT_ID ? all : rules.get(subject.id)?.allow || flags([])
      };
      cache.set(channel.id, channel);
      return channel;
    }
  };
  async function slash(name, viewer, perm = all) {
    let response;
    const it = {
      applicationId: config.CLIENT_ID, guild, guildId: guild.id, memberPermissions: perm,
      user: { id: admin }, member: { id: admin, roles: { highest: role } },
      commandName: 'logs', isChatInputCommand: () => true,
      options: { getSubcommand: () => name, getChannel: () => category, getRole: () => viewer && { id: viewer } },
      async deferReply(data) {
        assert.equal(data.flags, MessageFlags.Ephemeral);
        this.deferred = this.ephemeral = true;
      },
      async reply(data) { assert.equal(data.flags, MessageFlags.Ephemeral); response = data; },
      async editReply(data) {
        assert.ok(this.ephemeral);
        if (data.embeds) assert.deepEqual(data.allowedMentions.parse, []);
        response = data;
      }
    };
    await handleInteraction(it, ctx);
    return response.embeds?.[0]?.toJSON() || response.content;
  }
  return { db, guild, cache, store: logStore(db, guild.id), ctx, requests, slash };
}

test('أمر اللوقات مسجّل ويطلب كاتيجوري فقط، وصلاحيات البوابة جاهزة', async () => {
  const data = command.data.toJSON();
  const options = data.options.find(sub => sub.name === 'setup').options;
  assert.equal(options[0].required, true);
  assert.deepEqual(options[0].channel_types, [ChannelType.GuildCategory]);
  assert.ok(!options[1].required);
  const client = createClient();
  assert.ok(client.options.intents.has([GatewayIntentBits.GuildModeration, GatewayIntentBits.GuildVoiceStates]));
  await client.destroy();
});

test('الإعداد للإدارة فقط والمعاينة لا تنشئ رومًا أو تعدّل العضو', async t => {
  const f = setup(t);
  assert.match(await f.slash('setup', null, flags(P.ManageChannels)), /Administrator/);
  assert.match((await f.slash('status')).description, /setup/);
  const sample = await f.slash('preview');
  assert.match(sample.title, /معاينة/);
  assert.ok(sample.fields[1].value.includes('<@' + admin + '>'));
  assert.ok(sample.fields[2].value.includes('<@&' + staff + '>'));
  assert.equal(f.requests.length, 0);
  assert.equal(f.store.settings(), undefined);
});

test('ينشئ عشر وجهات خاصة، ويحتفظ بالمعرّفات بعد تغيير الاسم ويعوّض الروم المفقود', async t => {
  const f = setup(t);
  const report = await f.slash('setup', staff);
  assert.equal(report.fields.length, 10);
  assert.equal(f.requests.length, 10);
  assert.equal(f.store.settings().viewer_id, staff);
  for (const [kind, info] of Object.entries(rooms)) {
    const channel = f.cache.get(f.store.get(cat, kind).channel_id);
    assert.equal(channel.name, info.name);
    assert.equal(channel.type, ChannelType.GuildText);
    assert.equal(channel.parentId, cat);
    const rules = channel.permissionOverwrites.cache;
    assert.ok(rules.get(f.guild.id).deny.has(P.ViewChannel));
    assert.ok(rules.get(staff).allow.has([P.ViewChannel, P.ReadMessageHistory]));
    assert.ok(!rules.get(staff).allow.has(P.SendMessages));
    assert.ok(rules.get(config.CLIENT_ID).allow.has([P.SendMessages, P.EmbedLinks]));
    assert.ok(rules.get(config.OWNER_ID).allow.has(P.ViewChannel));
  }
  const voiceId = f.store.get(cat, 'voice').channel_id;
  f.cache.get(voiceId).name = 'حركة-الصوت';
  f.cache.delete(f.store.get(cat, 'roles').channel_id);
  assert.match((await f.slash('status')).fields.find(field => field.name === rooms.roles.label).value, /مفقود/);
  await f.slash('setup');
  assert.equal(f.store.get(cat, 'voice').channel_id, voiceId);
  assert.equal(f.store.settings().viewer_id, staff);
  assert.equal(f.requests.length, 11);
  assert.match((await f.slash('pause')).description, /متوقف/);
  assert.equal(f.store.settings().enabled, 0);
  await f.slash('setup');
  assert.equal(f.store.settings().enabled, 1);
  assert.equal(f.requests.length, 11);
});

test('التجهيز المتزامن لا يكرّر الرومات ولا يعتمد رتبة الجميع أو كاتيجوري ممتلئة', async t => {
  const f = setup(t);
  const run = () => configureLogs(f.ctx, f.guild, cat);
  assert.match(await f.slash('setup', f.guild.id), /رتبة/);
  f.guild.members.me.permissions = flags(P.ManageChannels);
  await assert.rejects(run(), /View Audit Log/);
  f.guild.members.me.permissions = all;
  for (let i = 0; i < 41; i++) f.cache.set(i, { parentId: cat, name: 'room-' + i });
  await assert.rejects(run(), /50/);
  assert.equal(f.requests.length, 0);
  f.cache.delete(40);
  const first = run();
  await assert.rejects(run(), /يجري تجهيز/);
  assert.equal((await first).created, 10);
  assert.equal(f.requests.length, 10);
});

test('يرفض استخدام روم عام بنفس الاسم ولا يغيّر أذوناته أو ينشئ رومات أخرى', async t => {
  const f = setup(t);
  const open = await f.guild.channels.create({
    name: rooms.server.name, parent: cat, type: ChannelType.GuildText, permissionOverwrites: []
  });
  assert.match(await f.slash('setup'), /@everyone/);
  assert.equal(f.requests.length, 1);
  assert.equal(open.permissionOverwrites.cache.size, 0);
  assert.equal(f.store.settings(), undefined);
});

test('يستكمل الإعداد بعد خطأ من Discord دون فقدان الرومات السابقة', async t => {
  const f = setup(t);
  const create = f.guild.channels.create;
  f.guild.channels.create = input => {
    if (f.requests.length === 4) throw new Error('failure');
    return create(input);
  };
  assert.match(await f.slash('setup'), /لإكمال/);
  assert.equal(f.store.settings(), undefined);
  assert.equal(f.requests.length, 4);
  f.guild.channels.create = create;
  const result = await configureLogs(f.ctx, f.guild, cat);
  assert.deepEqual(result, { created: 6, reused: 4 });
  assert.equal(f.requests.length, 10);
});
