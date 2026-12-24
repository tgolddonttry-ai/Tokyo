const test = require('node:test');
const assert = require('node:assert/strict');
const { ChannelType, ButtonStyle, MessageFlags, PermissionsBitField, PermissionFlagsBits: P } = require('discord.js');
const command = require('../commands/invite-rewards');
const { handleInteraction } = require('../events/interactionCreate');
const { openDatabase } = require('../utils/database');
const { TicketError } = require('../utils/ticketPermissions');
const { reserve, finish } = require('../utils/ticketStore');

const config = {
  GUILD_ID: '100000000000000001', CLIENT_ID: '100000000000000002', OWNER_ID: '100000000000000003',
  NAME: 'Tokyo Ghoul', COLOR: 0x8236ce, INVITE: 'https://discord.gg/example', LOGO_URL: 'https://example.org/logo.png'
};
const guest = '100000000000000004';

function fixture(t) {
  const db = openDatabase(':memory:');
  t.after(() => db.close());
  const messages = [];
  const channel = {
    id: '100000000000000005', guildId: config.GUILD_ID, type: ChannelType.GuildText,
    permissionsFor: () => new PermissionsBitField([P.ViewChannel, P.SendMessages, P.EmbedLinks, P.CreateInstantInvite]),
    async send(payload) {
      const message = {
        id: String(messages.length + 1), payload, channelId: this.id, guildId: this.guildId,
        author: { id: config.CLIENT_ID }, url: 'https://discord.com/channels/1/2/3',
        async delete() { this.deleted = true; }
      };
      messages.push(message);
      return message;
    }
  };
  const guild = { id: config.GUILD_ID, members: { me: {} }, channels: { fetch: async () => channel } };
  const state = { qualified: 0, pending: 0, nextAt: null };
  const rewards = {
    ensureReady: t.mock.fn(async () => {}),
    link: t.mock.fn(async () => 'https://discord.gg/personal'),
    progress: t.mock.fn(async () => state)
  };
  const context = { db, config, rewards, commands: new Map([['invite-rewards', command]]) };
  async function run(action, changes) {
    let reply;
    const interaction = {
      applicationId: config.CLIENT_ID, guild, guildId: guild.id, channel, channelId: channel.id,
      member: {}, user: { id: action ? guest : config.OWNER_ID }, message: messages[0],
      isChatInputCommand: () => !action, commandName: action ? undefined : 'invite-rewards',
      customId: action && 'nexus:reward:' + action, isButton: () => Boolean(action),
      options: { getChannel: () => channel },
      async deferReply({ flags }) {
        assert.equal(flags, MessageFlags.Ephemeral);
        this.deferred = this.ephemeral = true;
      },
      async editReply(result) {
        assert.ok(this.deferred && this.ephemeral);
        reply = typeof result === 'string' ? { content: result } : result;
      },
      async reply(payload) {
        assert.equal(payload.flags, MessageFlags.Ephemeral);
        assert.ok(!action);
        reply = payload;
      },
      ...changes
    };
    await handleInteraction(interaction, context);
    return reply;
  }
  return { db, channel, guild, messages, state, rewards, run, context };
}

test('لوحة الدعوات للإدارة فقط وتحتاج صلاحيات إنشاء الدعوات وتتبعها قبل النشر', async t => {
  const f = fixture(t);
  const [option] = command.data.toJSON().options;
  assert.equal(option.name, 'channel');
  assert.equal(option.required, true);
  assert.deepEqual(option.channel_types, [ChannelType.GuildText]);
  assert.match((await f.run(null, { user: { id: guest } })).content, /لمالك البوت/);
  assert.equal(f.messages.length, 0);
  assert.match((await f.run()).content, /discord.com/);
  assert.deepEqual(f.rewards.ensureReady.mock.calls[0].arguments, [f.guild]);
  const { payload } = f.messages[0];
  const embed = payload.embeds[0].toJSON();
  assert.equal(embed.thumbnail.url, config.LOGO_URL);
  assert.match(embed.description, /5 أصدقاء/);
  assert.match(embed.fields[0].value, /10 ساعات متواصلة/);
  assert.deepEqual(payload.allowedMentions.parse, []);
  assert.deepEqual(payload.components[0].toJSON().components.map(b => b.custom_id),
    ['nexus:reward:link', 'nexus:reward:check', 'nexus:reward:gift']);
  f.rewards.ensureReady = async () => { throw new TicketError('راجع صلاحيات التتبع'); };
  assert.match((await f.run()).content, /التتبع/);
  f.channel.permissionsFor = () => new PermissionsBitField([P.ViewChannel, P.SendMessages, P.EmbedLinks]);
  assert.match((await f.run()).content, /إنشاء الدعوات/);
  assert.equal(f.messages.length, 1);
});

test('لا تبقى لوحة معطلة عند فشل حفظها', async t => {
  const f = fixture(t);
  f.db.exec('DROP TABLE reward_panels');
  await assert.rejects(command.execute({
    guild: f.guild, options: { getChannel: () => f.channel }, deferReply: async () => {}
  }, f.context), /reward_panels/);
  assert.equal(f.messages[0].deleted, true);
});

test('رابط العضو خاص ولا يصدر إلا من لوحة البوت المسجلة', async t => {
  const f = fixture(t);
  await f.run();
  const [panel] = f.messages;
  for (const message of [{ ...panel, author: { id: guest } }, { ...panel, guildId: guest }, { ...panel, channelId: guest }]) {
    assert.equal(await f.run('link', { message }), undefined);
  }
  assert.equal(await f.run('link', { user: { id: guest, bot: true } }), undefined);
  assert.match((await f.run('link', { message: { ...panel, id: '99' } })).content, /غير متاحة/);
  assert.equal(f.rewards.link.mock.callCount(), 0);
  assert.match((await f.run('link')).content, /discord.gg\/personal/);
  assert.deepEqual(f.rewards.link.mock.calls[0].arguments, [f.guild, f.channel, guest]);
  assert.equal(f.messages.length, 1);
  assert.doesNotMatch(JSON.stringify(panel.payload), /personal/);
});

test('التحقق وطلب الهدية يفرّقان بين نقص الدعوات وانتظار اكتمال المدة', async t => {
  const f = fixture(t);
  await f.run();
  assert.match((await f.run('check')).content, /0\/5/);
  assert.deepEqual(f.rewards.progress.mock.calls[0].arguments, [f.guild, guest]);
  Object.assign(f.state, { qualified: 2, pending: 2, nextAt: 2000000000500 });
  const short = await f.run('gift');
  assert.match(short.content, /لم ينضم/);
  assert.equal(short.components, undefined);
  f.state.pending = 3;
  const check = await f.run('check');
  assert.match(check.content, /2\/5/);
  assert.match(check.content, /\*\*3\*\*/);
  assert.match(check.content, /<t:2000000001:R>/);
  const waiting = await f.run('gift');
  assert.match(waiting.content, /10 ساعات متواصلة/);
  assert.equal(waiting.components, undefined);
  assert.equal(f.messages.length, 1);
});

test('اكتمال الدعوات يوجّه العضو إلى تذكرته المفتوحة أو أحدث لوحة تذاكر في سيرفره', async t => {
  const f = fixture(t);
  await f.run();
  f.state.qualified = 5;
  const completed = await f.run('check');
  assert.match(completed.content, /5\/5/);
  assert.doesNotMatch(completed.content, /بانتظار/);
  assert.match((await f.run('gift')).content, /افتح تذكرة/);
  const addPanel = f.db.prepare(`INSERT INTO ticket_panels (guild_id, message_id, channel_id, category_id, role_id, log_id)
    VALUES (?, ?, ?, '', 'role', 'log')`);
  addPanel.run(f.guild.id, '10', '20');
  addPanel.run(f.guild.id, '11', '21');
  addPanel.run('other', '12', '22');
  async function giftUrl() {
    const reply = await f.run('gift');
    const [button] = reply.components[0].toJSON().components;
    assert.equal(button.style, ButtonStyle.Link);
    return button.url;
  }
  const base = 'https://discord.com/channels/' + f.guild.id;
  assert.equal(await giftUrl(), base + '/21/11');
  const panel = f.db.prepare('SELECT * FROM ticket_panels WHERE message_id = ?').get('10');
  const ticket = reserve(f.db, panel, guest, 'support');
  f.db.prepare('UPDATE tickets SET channel_id = ? WHERE id = ?').run('30', ticket.id);
  assert.equal(await giftUrl(), base + '/30');
  finish(f.db, ticket, guest);
  assert.equal(await giftUrl(), base + '/21/11');
  assert.equal(f.messages.length, 1);
});
