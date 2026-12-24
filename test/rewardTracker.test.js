const { test } = require('node:test');
const { EventEmitter } = require('node:events');
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { Events, RESTJSONErrorCodes } = require('discord.js');
const { openDatabase } = require('../utils/database');
const { createRewardTracker } = require('../handlers/rewardTracker');

const tenHours = 36000000;
const empty = { qualified: 0, pending: 0, nextAt: null };

function setup(t, persistent = false) {
  const dir = persistent && mkdtempSync(join(tmpdir(), 'nexus-reward-'));
  const file = dir ? join(dir, 'test.db') : ':memory:';
  const members = new Map();
  const codes = new Map();
  let serial = 0;
  const client = new EventEmitter();
  const config = { GUILD_ID: 'guild' };
  const permissions = { has: () => true };
  const channel = { id: 'public', guildId: config.GUILD_ID, permissionsFor: () => permissions };
  const guild = {
    id: config.GUILD_ID, available: true, vanityURLCode: 'vanity', vanityUses: 20,
    async fetchVanityData() { return { uses: this.vanityUses }; },
    members: {
      me: { permissions },
      async fetch({ user, force, cache }) {
        assert.ok(force && !cache);
        if (!members.has(user)) throw Object.assign(new Error('Unknown member'), { code: RESTJSONErrorCodes.UnknownMember });
        return members.get(user);
      }
    },
    invites: {
      async fetch() {
        return new Map(Array.from(codes, ([code, uses]) => [code, { code, uses }]));
      },
      async create(id, options) {
        assert.equal(id, channel.id);
        assert.equal(options.unique, true);
        assert.equal(options.maxAge, 0);
        assert.equal(options.maxUses, 0);
        const code = 'invite' + (++serial);
        codes.set(code, 0);
        return { code };
      }
    }
  };
  client.guilds = { cache: new Map([[guild.id, guild]]) };
  const f = {
    client, config, guild, channel, members, codes, now: 1700000000000,
    start() {
      this.db = openDatabase(file);
      this.rewards = createRewardTracker({ client, config, db: this.db }, {
        clock: () => f.now, wait: async () => f.onWait?.(), batchMs: 60000
      });
      this.rewards.start();
    },
    stop() {
      this.rewards.stop();
      this.db.close();
    },
    link(host = 'host') { return this.rewards.link(guild, channel, host); },
    progress(host = 'host') { return this.rewards.progress(guild, host); },
    add(id, code = 'invite1', bot = false) {
      const member = { id, guild, user: { id, bot }, joinedTimestamp: f.now, pending: false };
      if (code === 'vanity') guild.vanityUses++;
      else if (code) codes.set(code, codes.get(code) + 1);
      members.set(id, member);
      client.emit(Events.GuildMemberAdd, member);
      return member;
    },
    leave(id) {
      const member = members.get(id);
      members.delete(id);
      client.emit(Events.GuildMemberRemove, member);
    }
  };
  f.start();
  t.after(() => {
    f.stop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  });
  return f;
}

test('رابط واحد لكل عضو حتى عند الضغط المتزامن، ويتجدد بعد إلغائه', async t => {
  const f = setup(t);
  const [one, two, other] = await Promise.all([f.link(), f.link(), f.link('other')]);
  assert.equal(one, 'https://discord.gg/invite1');
  assert.equal(two, one);
  assert.notEqual(other, one);
  f.codes.delete('invite1');
  f.client.emit(Events.InviteDelete, { guild: f.guild, code: 'invite1' });
  assert.notEqual(await f.link(), one);
  assert.equal(await f.link('other'), other);
});

test('يُحتسب كل صديق مرة واحدة بعد عشر ساعات كاملة من دخوله', async t => {
  const f = setup(t);
  await f.link();
  const first = f.now;
  for (const id of ['a','b','c','d']) f.add(id);
  f.now += 1000;
  const last = f.add('e');
  f.client.emit(Events.GuildMemberAdd, last);
  assert.deepEqual(await f.progress('other'), empty);
  f.now = first + tenHours - 1;
  assert.deepEqual(await f.progress(), { qualified: 0, pending: 5, nextAt: first + tenHours });
  f.now++;
  assert.deepEqual(await f.progress(), { qualified: 4, pending: 1, nextAt: f.now + 1000 });
  f.now += 1000;
  assert.deepEqual(await f.progress(), { qualified: 5, pending: 0, nextAt: null });
  f.leave('b');
  assert.equal((await f.progress()).qualified, 4);
  f.add('b');
  assert.deepEqual(await f.progress(), { qualified: 4, pending: 1, nextAt: f.now + tenHours });
});

test('تظل الدعوات بعد إغلاق القاعدة ويُستبعد الخارج أو العائد أثناء الانقطاع', async t => {
  const f = setup(t, true);
  const link = await f.link();
  f.add('stays');
  f.add('returns');
  f.add('leaves');
  assert.equal((await f.progress()).pending, 3);
  f.stop();
  f.now += tenHours;
  f.members.delete('leaves');
  f.members.get('returns').joinedTimestamp = f.now;
  f.add('offline');
  f.start();
  assert.equal(await f.link(), link);
  assert.deepEqual(await f.progress(), { qualified: 1, pending: 0, nextAt: null });
  f.add('new');
  assert.equal((await f.progress()).pending, 1);
});

test('لا تُحتسب البوتات أو الدعوة الذاتية أو المغادرة قبل قراءة العدادات', async t => {
  const f = setup(t);
  await f.link();
  f.add('bot', null, true);
  f.add('host');
  f.add('gone');
  f.leave('gone');
  f.add('human').pending = true;
  assert.deepEqual(await f.progress(), empty);
  f.members.get('human').pending = false;
  assert.equal((await f.progress()).pending, 1);
});

test('لا ننسب زيادات عدة روابط أو رابط السيرفر المخصص بالحدس', async t => {
  const f = setup(t);
  await f.link();
  await f.link('other');
  f.add('a');
  f.add('b', 'invite2');
  assert.deepEqual(await f.progress(), empty);
  assert.deepEqual(await f.progress('other'), empty);
  f.add('c', 'vanity');
  f.add('d');
  assert.deepEqual(await f.progress(), empty);
  f.add('e', 'invite2');
  assert.equal((await f.progress('other')).pending, 1);
});

test('نتعامل مع تأخر العدادات ونحتفظ بالبيانات عند فشل تأكيد العضوية', async t => {
  const f = setup(t);
  await f.link();
  f.add('a', null);
  f.onWait = () => f.codes.set('invite1', 1);
  assert.equal((await f.progress()).pending, 1);
  const fetch = f.guild.members.fetch;
  f.guild.members.fetch = async () => { throw new Error('timeout'); };
  await assert.rejects(f.progress(), /تأكيد العضوية/);
  f.guild.members.fetch = fetch;
  assert.equal((await f.progress()).pending, 1);
});

test('تُلغى دعوة العضو إن غادر خلال فحص بقية الأعضاء', async t => {
  const f = setup(t);
  await f.link();
  f.add('a');
  f.now++;
  f.add('b');
  f.now += tenHours;
  const fetch = f.guild.members.fetch;
  f.guild.members.fetch = async options => {
    if (options.user === 'b') f.leave('a');
    return fetch(options);
  };
  assert.equal((await f.progress()).qualified, 1);
});

test('يُعاد ضبط العدادات عند عودة الاتصال ولا تختلط أحداث السيرفرات', async t => {
  const f = setup(t);
  await f.link();
  f.client.emit(Events.ShardReconnecting);
  f.add('unknown');
  f.codes.set('invite1', 3);
  f.client.emit(Events.ShardResume);
  await f.rewards.ensureReady(f.guild);
  f.client.emit(Events.GuildMemberAdd, { guild: { id: 'other' }, id: 'other', joinedTimestamp: f.now });
  f.add('after');
  assert.equal((await f.progress()).pending, 1);
  await assert.rejects(f.rewards.link({ id: 'other' }, f.channel, 'host'));
  f.channel.permissionsFor = () => ({ has: () => false });
  await assert.rejects(f.link(), /صلاحية إنشاء الدعوات/);
});
