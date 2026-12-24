const { AuditLogEvent: A, AuditLogOptionsType, ChannelType, PermissionFlagsBits } = require('discord.js');
const { containsLink } = require('./links');

const green = 0x2ecc90, red = 0xed515a, blue = 0x579df5, amber = 0xe9a139;
const channelTypes = {
  [ChannelType.GuildText]: 'نصي', [ChannelType.GuildVoice]: 'صوتي', [ChannelType.GuildCategory]: 'تصنيف',
  [ChannelType.GuildAnnouncement]: 'إعلانات', [ChannelType.GuildStageVoice]: 'منصّة صوتية',
  [ChannelType.GuildForum]: 'منتدى', [ChannelType.GuildMedia]: 'وسائط'
};

const field = (name, value, inline = false) => ({ name, value, inline });
function card(kind, title, color, fields, memberId) {
  const result = { kind, title, color, fields };
  if (snowflake(memberId)) result.memberId = String(memberId);
  return result;
}
const snowflake = id => /^\d{1,20}$/.test(String(id ?? ''));
const code = value => '`' + value + '`';
const mention = (id, prefix) => snowflake(id) ? '<' + prefix + id + '> · ' + code(id) : 'غير متاح';
const user = id => mention(id, '@');
const role = id => mention(id, '@&');
const channel = id => mention(id, '#');
const count = value => Number.isSafeInteger(value) && value >= 0 ? String(value) : 'غير متاح';

// لا نعرض الروابط أو الإشارات المزيّفة داخل أسماء الرتب والرومات.
function label(text) {
  if (typeof text !== 'string' || !text.trim()) return 'غير محدد';
  const clean = text.replace(/[\p{Cc}\p{Cf}]/gu, ' ').trim();
  if (containsLink(clean) || /[a-z]+:\/\/|[\w-]{22,}\.[\w-]{5,}\.[\w-]{15,}/i.test(clean)) return 'اسم محجوب';
  return code(Array.from(clean.replace(/[\x60<>@]/g, ' ')).slice(0, 100).join(''));
}

function lines(list, limit = 920) {
  let result = '';
  for (const [i, item] of list.entries()) {
    if (result.length + item.length + 1 > limit) return result + '\nو' + (list.length - i) + ' أخرى';
    result += (i ? '\n' : '') + item;
  }
  return result;
}

function memberRoles(changes, id) {
  const fields = [field('العضو', user(id))];
  let added = false;
  for (const [key, title] of [['$add', '➕ الرتب الممنوحة'], ['$remove', '➖ الرتب المسحوبة']]) {
    // ترسل Discord الرتب المسحوبة عادةً في new أيضًا.
    const roles = changes.filter(c => c.key === key).flatMap(c => c.new ?? c.old ?? []).filter(r => snowflake(r?.id));
    if (!roles.length) continue;
    if (key === '$add') added = true;
    fields.push(field(title, lines(roles.map(r => role(r.id) + (r.name ? ' · ' + label(r.name) : '')))));
  }
  if (fields.length === 2) {
    return card('memberRoles', added ? '➕ منح رتبة لعضو' : '➖ سحب رتبة من عضو', added ? green : red, fields, id);
  }
  return card('memberRoles', '🏷️ تغيير رتب عضو', amber, fields, id);
}

const permissionNames = {
  Administrator: 'مسؤول كامل (Administrator)', ManageGuild: 'إدارة السيرفر', ManageChannels: 'إدارة الرومات',
  ManageRoles: 'إدارة الرتب', ViewAuditLog: 'عرض سجل التدقيق', ViewChannel: 'عرض الروم',
  SendMessages: 'إرسال الرسائل', ManageMessages: 'إدارة الرسائل', MentionEveryone: 'منشن الجميع',
  ManageWebhooks: 'إدارة الويب هوك', KickMembers: 'طرد الأعضاء', BanMembers: 'حظر الأعضاء',
  ModerateMembers: 'تقييد الأعضاء', Connect: 'الاتصال', Speak: 'التحدث', MoveMembers: 'سحب الأعضاء',
  MuteMembers: 'كتم الأعضاء', DeafenMembers: 'تعطيل سماع الأعضاء', ReadMessageHistory: 'قراءة سجل الرسائل'
};

function permissionChanges(change) {
  if (!change) return [];
  const before = change.old ?? '0', after = change.new ?? '0';
  if (![before, after].every(value => /^\d{1,24}$/.test(String(value)))) return [];
  const oldBits = BigInt(before), newBits = BigInt(after);
  // نقارن البتات نفسها حتى لا يبدو منح Administrator كأنه منح جميع الأذونات يدويًا.
  const names = new Map();
  for (const [name, flag] of Object.entries(PermissionFlagsBits)) names.set(flag, permissionNames[name] || name);
  const result = [];
  for (const [flag, name] of names) {
    if ((oldBits ^ newBits) & flag) result.push((newBits & flag ? '＋ ' : '− ') + name);
  }
  return result;
}

function difference(changes, keys) {
  const details = [];
  for (const { key, old, new: next } of changes) {
    if (!Object.hasOwn(keys, key)) continue;
    const [name, format] = keys[key];
    if (!format) details.push(name);
    else details.push('**' + name + '**\nقبل ' + (old == null ? '—' : format(old)) +
      '  ·  بعد ' + (next == null ? '—' : format(next)));
  }
  return details.length ? [field('التغييرات', lines(details))] : [];
}

const yesNo = value => value ? 'مفعّل' : 'معطّل';
const channelType = value => channelTypes[value] || 'غير معروف';
const channelKeys = {
  name: ['الاسم', label], parent_id: ['التصنيف', channel], type: ['نوع الروم', channelType],
  position: ['الترتيب', count], nsfw: ['تقييد العمر', yesNo], user_limit: ['حد الأعضاء', count],
  rate_limit_per_user: ['مهلة الإرسال بالثواني', count], bitrate: ['معدل البث', count],
  topic: ['تغيير وصف الروم'], permission_overwrites: ['تغيير أذونات الروم']
};

function describeChannel(entry, guild, id, changes) {
  const { action, extra } = entry;
  const deleted = action === A.ChannelDelete;
  const created = action === A.ChannelCreate;
  const target = entry.target ?? guild?.channels?.cache?.get(id);
  const state = key => changes.find(change => change.key === key)?.[deleted ? 'old' : 'new'];
  const name = state('name') ?? target?.name;
  const type = state('type') ?? target?.type;
  const fields = [field('الروم', deleted ? 'المعرّف ' + (snowflake(id) ? code(id) : 'غير متاح') : channel(id))];
  if (name) fields.push(field('الاسم', label(name), true));
  if (type != null) fields.push(field('النوع', channelType(type), true));
  if (created || deleted) {
    const parent = state('parent_id') ?? target?.parentId;
    if (parent) fields.push(field('التصنيف', channel(parent)));
    return deleted ? card('channelDelete', '🗑️ حذف روم', red, fields) : card('channelCreate', '🆕 إنشاء روم', green, fields);
  }
  const overwrite = {
    [A.ChannelOverwriteCreate]: 'إضافة أذونات خاصة', [A.ChannelOverwriteUpdate]: 'تعديل أذونات خاصة',
    [A.ChannelOverwriteDelete]: 'إزالة الأذونات الخاصة'
  }[action];
  let memberId;
  if (overwrite) {
    const subject = extra?.id;
    const isRole = String(extra?.type) === AuditLogOptionsType.Role || guild?.roles?.cache?.has(subject);
    const isMember = String(extra?.type) === AuditLogOptionsType.Member || Boolean(extra?.user);
    if (isRole) fields.push(field('الرتبة', role(subject)));
    else if (isMember) {
      memberId = subject;
      fields.push(field('العضو', user(subject)));
    }
    else if (snowflake(subject)) fields.push(field('معرّف صاحب الإذن', code(subject)));
    for (const [key, title] of [['allow', 'السماح'], ['deny', 'المنع']]) {
      const edits = permissionChanges(changes.find(c => c.key === key));
      if (edits.length) fields.push(field(title, lines(edits)));
    }
  } else {
    fields.push(...difference(changes, channelKeys));
  }
  return card('channelUpdate', overwrite ? '🔐 ' + overwrite + ' للروم' : '✏️ تعديل روم', amber, fields, memberId);
}

function describeRole(entry, id, changes) {
  const removed = entry.action === A.RoleDelete;
  const name = changes.find(c => c.key === 'name')?.[removed ? 'old' : 'new'] ?? entry.target?.name;
  const fields = [field('الرتبة', removed && snowflake(id) ? 'المعرّف ' + code(id) : role(id))];
  if (name) fields.push(field('اسم الرتبة', label(name)));
  if (removed) return card('roles', '🗑️ حذف رتبة', red, fields);
  const permissions = permissionChanges(changes.find(c => c.key === 'permissions'));
  if (permissions.length) fields.push(field('الصلاحيات', lines(permissions)));
  if (entry.action === A.RoleCreate) return card('roles', '🏷️ إنشاء رتبة', green, fields);
  fields.push(...difference(changes, {
    name: ['الاسم', label], hoist: ['عرض منفصل', yesNo], mentionable: ['إتاحة المنشن', yesNo],
    position: ['الترتيب', count], color: ['اللون', n => '#' + Number(n).toString(16).padStart(6, '0')],
    colors: ['تغيير ألوان الرتبة'], icon_hash: ['تغيير أيقونة الرتبة']
  }));
  return card('roles', '✏️ تعديل رتبة', amber, fields);
}

function describeMember(id, changes) {
  const fields = [field('العضو', user(id))];
  for (const change of changes) {
    if (change.key === 'communication_disabled_until') {
      const end = Date.parse(change.new);
      fields.push(field('التقييد المؤقت', Number.isFinite(end) ?
        'حتى <t:' + Math.floor(end / 1000) + ':F>' : 'رفع التقييد'));
    }
    if (change.key === 'mute') fields.push(field('كتم الميكروفون بالسيرفر', yesNo(change.new)));
    if (change.key === 'deaf') fields.push(field('تعطيل السماع بالسيرفر', yesNo(change.new)));
  }
  if (fields.length === 1) return null;
  return card('moderation', '🛡️ تعديل قيود عضو', amber, fields, id);
}

const serverKeys = {
  name: ['الاسم', label], verification_level: ['مستوى التحقق', count],
  mfa_level: ['التحقق الثنائي للإدارة', yesNo], default_message_notifications: ['إعدادات الإشعارات', count],
  explicit_content_filter: ['فلتر المحتوى', count], system_channel_id: ['روم النظام', channel],
  afk_channel_id: ['روم الخمول', channel], rules_channel_id: ['روم القوانين', channel],
  vanity_url_code: ['تغيير رابط الدعوة المخصّص'], description: ['تغيير الوصف'], icon_hash: ['تغيير الصورة'],
  banner_hash: ['تغيير البانر'], features: ['تغيير ميزات السيرفر']
};

// يضيف مُرسل البطاقة المنفّذ والوقت والسبب. نستخدم معرّف الهدف حتى بعد خروجه من الكاش.
function describeAudit(entry, guild) {
  const { action, changes = [], extra } = entry;
  const id = entry.targetId ?? entry.target?.id;
  const member = field('العضو', user(id));
  switch (action) {
    case A.MemberRoleUpdate:
      return memberRoles(changes, id);
    case A.ChannelCreate:
    case A.ChannelDelete:
    case A.ChannelUpdate:
    case A.ChannelPositionUpdate:
    case A.ChannelOverwriteCreate:
    case A.ChannelOverwriteUpdate:
    case A.ChannelOverwriteDelete:
      return describeChannel(entry, guild, id, changes);
    case A.RoleCreate:
    case A.RoleDelete:
    case A.RoleUpdate:
    case A.RolePositionUpdate:
      return describeRole(entry, id, changes);
    case A.MemberUpdate:
      return describeMember(id, changes);
    case A.MemberKick:
      return card('moderation', '👢 طرد عضو', red, [member], id);
    case A.MemberBanAdd:
      return card('moderation', '⛔ حظر عضو', red, [member], id);
    case A.MemberBanRemove:
      return card('moderation', '✅ رفع الحظر', green, [member], id);
    case A.MemberPrune:
      return card('moderation', '🧹 إزالة أعضاء غير نشطين', red, [
        field('الأعضاء المُزالون', count(extra?.removed), true), field('أيام الخمول', count(extra?.days), true)
      ]);
    case A.BotAdd:
      return card('server', '🤖 إضافة بوت', blue, [field('البوت', user(id))], id);
    case A.GuildUpdate: {
      const owner = changes.find(change => change.key === 'owner_id');
      const fields = [field('السيرفر', label(guild?.name) + (snowflake(id) ? ' · ' + code(id) : ''))];
      if (owner) fields.push(field('المالك السابق', user(owner.old)), field('المالك الجديد', user(owner.new)));
      fields.push(...difference(changes, serverKeys));
      return card('server', owner ? '👑 نقل ملكية السيرفر' : '⚙️ تعديل إعدادات السيرفر', amber, fields, owner?.new);
    }
    case A.MessageDelete:
      return card('messages', '🗑️ حذف رسائل عضو', red, [
        field('صاحب الرسائل', user(id)), field('الروم', channel(extra?.channel?.id)), field('العدد المسجّل', count(extra?.count))
      ], id);
    case A.MessageBulkDelete:
      // الهدف هنا هو الروم نفسه، ولا يرسل Discord نص الرسائل في سجل التدقيق.
      return card('messages', '🧹 حذف جماعي للرسائل', red, [
        field('الروم', channel(id)), field('العدد المسجّل', count(extra?.count))
      ]);
    default:
      return null;
  }
}

module.exports = { describeAudit };
