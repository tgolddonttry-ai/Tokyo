const test = require('node:test');
const assert = require('node:assert/strict');
const { AuditLogEvent, Embed } = require('discord.js');
const { describeAudit } = require('../utils/auditEntries');
const { logCard, idsReply } = require('../utils/logCard');

const config = {
  NAME: 'Tokyo Ghoul', INVITE: 'https://example.org/', LOGO_URL: 'https://example.org/logo.png',
  BANNER_URL: 'https://example.org/banner.png', COLOR: 0x8833ff
};
const executorId = '110000000000000001';
const targetId = '110000000000000002';
const avatar = 'https://example.org/target.png';
const guild = { members: { cache: new Map([[targetId, { displayAvatarURL: () => avatar }]]) } };
const entry = {
  action: AuditLogEvent.MemberRoleUpdate, executorId, targetId, createdTimestamp: 1700000000123,
  id: '110000000000000003', reason: 'ترقية مستحقة', changes: [
    { key: '$add', new: [{ id: '110000000000000004', name: 'مشرف' }] },
    { key: '$remove', new: [{ id: '110000000000000005', name: 'مساعد' }] }
  ]
};

test('تظهر هوية المنفذ والعضو والرتب وصورة العضو ومعرفات مستقلة للنسخ', () => {
  const card = logCard(config, guild, entry, describeAudit(entry, guild));
  const embed = new Embed(card.embeds[0].toJSON());
  assert.equal(embed.thumbnail.url, avatar);
  assert.equal(embed.image.url, config.BANNER_URL);
  assert.equal(embed.author.iconURL, config.LOGO_URL);
  assert.match(embed.description, /<t:1700000000:F>/);
  assert.equal(embed.fields[0].value, '<@' + executorId + '> · `' + executorId + '`');
  assert.ok(embed.fields[1].value.includes('<@' + targetId + '>'));
  assert.equal(embed.fields.at(-1).value, entry.reason);
  assert.deepEqual(card.allowedMentions, { parse: [] });
  const [button] = card.components[0].toJSON().components;
  assert.equal(button.custom_id, 'nexus:log:ids');
  assert.equal(button.label, 'نسخ المعرّفات');
  const reply = idsReply({ embeds: [embed] });
  for (const id of [executorId, targetId, entry.id, ...entry.changes.map(c => c.new[0].id)]) {
    assert.ok(reply.includes('```\n' + id + '\n```'));
  }
  assert.doesNotMatch(reply, /<[@#]/);
});

test('بطاقة الانضمام لا توحي بوجود منفّذ ولا تستخرج أرقامًا من أسماء أو أسباب حرة', () => {
  const card = logCard(config, guild, { createdTimestamp: 1700000000123 }, {
    kind: 'members', title: 'عضو جديد',
    fields: [
      { name: 'العضو', value: '<@88> · `88`' },
      { name: 'اسم الرتبة', value: '<@99> · `99`' },
      { name: 'البوت', value: '<@22> · `33`' }
    ]
  });
  const data = card.embeds[0].toJSON();
  assert.equal(data.footer, undefined);
  assert.equal(data.thumbnail.url, config.LOGO_URL);
  assert.equal(data.fields.length, 3);
  assert.match(idsReply(card), /88/);
  assert.doesNotMatch(idsReply(card), /99|22|33/);
  assert.match(idsReply({}), /لم يتوفر/);
});

test('يحافظ نسخ معرّف صوتي محتمل على تنبيه عدم اليقين ويشمل الروم المحذوف', () => {
  const card = logCard(config, guild, { ...entry, executorId: null }, {
    kind: 'voice', title: 'نقل', fields: [
      { name: 'العضو المحتمل • غير مؤكّد', value: '<@90> · `90`' },
      { name: 'الروم', value: 'المعرّف `91`' }
    ]
  });
  assert.match(card.embeds[0].toJSON().fields[0].value, /لم يحدّد/);
  assert.match(idsReply(card), /غير مؤكّد[\s\S]+90[\s\S]+91/);
});

test('يحجب السبب الحساس ويمنع المنشن المزيف في الأسباب', () => {
  for (const reason of ['https://example.org/hidden', 'token=private', 'privateValue', 'discord.gg/invite']) {
    const card = logCard({ ...config, DISCORD_TOKEN: 'privateValue' }, guild, { ...entry, reason }, describeAudit(entry));
    assert.match(card.embeds[0].toJSON().fields.at(-1).value, /حُجب/);
  }
  const card = logCard(config, guild, { ...entry, reason: '<@999> · `999` @everyone' }, describeAudit(entry));
  assert.doesNotMatch(card.embeds[0].toJSON().fields.at(-1).value, /@/);
  assert.doesNotMatch(idsReply(card), /999/);
});

test('تظل البطاقة ورسالة النسخ ضمن حدود Discord حتى عند كثرة الأرقام', () => {
  const fields = Array.from({ length: 50 }, (_, i) => ({
    name: '➕ الرتب الممنوحة',
    value: Array.from({ length: 100 }, (_, j) => {
      const id = i * 100 + j + 500;
      return '<@&' + id + '> · `' + id + '`';
    }).join('\n')
  }));
  const card = logCard(config, guild, entry, { kind: 'memberRoles', title: 'رتب', fields });
  assert.ok(card.embeds[0].length <= 6000);
  const data = card.embeds[0].toJSON();
  assert.ok(data.fields.length <= 25);
  assert.ok(data.fields.every(f => f.value.length <= 1024));
  assert.ok(idsReply(card).length <= 2000);
  assert.ok(idsReply(card).endsWith('```'));
});

test('يحفظ النسخ وصف الطرفين في نقل الملكية إذا كان المالك السابق هو المنفذ', () => {
  const transfer = {
    ...entry, action: AuditLogEvent.GuildUpdate,
    changes: [{ key: 'owner_id', old: executorId, new: targetId }]
  };
  const card = logCard(config, guild, transfer, describeAudit(transfer, guild));
  const ids = idsReply(card);
  assert.match(ids, /المنفّذ · المالك السابق/);
  assert.match(ids, /المالك الجديد/);
  assert.equal(ids.split(executorId).length, 2);
  assert.ok(ids.includes(targetId));
});
