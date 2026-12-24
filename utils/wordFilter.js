// نزيل التشكيل والتطويل ومسافات الوصل غير المرئية قبل المقارنة
function clean(text) {
  return text.normalize('NFKC').toLowerCase()
    .replace(/[\p{M}\p{Cf}\u0640]/gu, '')
    .replace(/[أإآٱ]/gu, 'ا').replace(/ک/gu, 'ك').replace(/ی/gu, 'ي');
}

function collapse(text) {
  return text.replace(/([\p{L}\p{N}])\1+/gu, '$1');
}

function wordKey(input) {
  const word = clean(input.trim());
  if (!/^[\p{L}\p{N}]{1,64}$/u.test(word)) return null;
  return collapse(word);
}

// نعرض اسم الكلمة من القائمة فقط دون نسخ أي جزء من رسالة العضو.
function displayWord(value, key) {
  if (typeof value !== 'string') return key;
  const label = value.trim().replace(/\p{Cf}/gu, '');
  return /^[\p{L}\p{M}\p{N}]{1,64}$/u.test(label) && wordKey(label) === key ? label : key;
}

// لا نعدّ فواصل السبويلر داخل كود أو بعد شرطة هروب إخفاءً فعليًا
function spoilerMask(text) {
  const mask = new Uint8Array(text.length);
  let start = -1;
  let code = 0;
  for (const match of text.matchAll(/\\.|\x60+|\|\||\n/g)) {
    const token = match[0];
    if (token === '\n') {
      start = -1;
      if (code < 3) code = 0;
    } else if (token[0] === '\x60') {
      if (!code) code = token.length;
      else if (token.length === code) code = 0;
    } else if (!code && token === '||') {
      if (start < 0) start = match.index + 2;
      else {
        mask.fill(1, start, match.index);
        start = -1;
      }
    }
  }
  return mask;
}

// نجهّز صور الكلمات وبداياتها مرة عند تغيير القائمة لتقليل العمل لكل رسالة
function compile(words) {
  const forms = new Map(words);
  const prefixes = new Set();
  for (const [word, label] of words) {
    if (!/^\p{Script=Arabic}/u.test(word)) continue;
    for (const first of ['', 'و', 'ف']) {
      for (const second of ['', 'ال', 'بال', 'كال', 'لل', 'ب', 'ل']) {
        const form = collapse(first + second + word);
        if (!forms.has(form)) forms.set(form, label);
      }
    }
  }
  for (const form of forms.keys()) {
    for (let i = 1; i < form.length; i++) prefixes.add(form.slice(0, i));
  }
  return { forms, prefixes };
}

function collectMatches(text, dictionary, rules, matches) {
  const { forms, prefixes } = dictionary;
  const hidden = rules.allowSpoilers ? spoilerMask(text) : null;
  const tokens = Array.from(text.matchAll(/[\p{L}\p{N}]+/gu), match => ({
    key: collapse(match[0]), single: Array.from(match[0]).length === 1,
    start: match.index, end: match.index + match[0].length
  }));
  for (let i = 0; i < tokens.length; i++) {
    if (matches[i]) continue;
    let key = '';
    let dotted = true;
    let concealed = true;
    for (let j = i; j < tokens.length && j - i < 68; j++) {
      const part = tokens[j];
      if (j !== i) {
        const gap = text.slice(tokens[j - 1].end, part.start);
        if (!/^[.*_~|\x60\\]+$/u.test(gap)) break;
        if (gap !== '.') dotted = false;
      }
      // لا يكفي وضع نقطة واحدة في منتصف الكلمة
      if (!part.single) dotted = false;
      if (!hidden?.[part.start]) concealed = false;
      key += key.endsWith(part.key[0]) ? part.key.slice(1) : part.key;
      const allowed = concealed || (rules.allowDotted && dotted && j > i);
      // نحتفظ بأطول تطابق يبدأ من الموضع نفسه، مثل Hack**s.
      if (!allowed && forms.has(key)) matches[i] = forms.get(key);
      if (!prefixes.has(key)) break;
    }
  }
}

function findAll(input, dictionary, rules) {
  if (!input || !dictionary.forms.size) return [];
  // لا نسمح بإنشاء سبويلر وهمي عند حذف المحارف المخفية أو توحيد عرض الخط
  const text = clean(input.replace(/｜|\|[\p{M}\p{Cf}\u0640]+\|/gu, '*'));
  // تبقى مواقع الكلمات بالترتيب نفسه عند حذف الأصفار المتصلة بالحروف.
  const matches = [];
  collectMatches(text, dictionary, rules, matches);
  if (/[0٠۰]/u.test(text)) {
    // إضافة صفر قبل الكلمة أو بعدها لا تخفي أي جزء منها
    const unpadded = text.replace(/(?<![\p{L}\p{N}])[0٠۰]+(?=\p{L})|(?<=\p{L})[0٠۰]+(?![\p{L}\p{N}])/gu, '');
    if (unpadded !== text) collectMatches(unpadded, dictionary, rules, matches);
    if (rules.allowZero === false) {
      // عند تعطيل الاستثناء، نفحص الصفر كفاصل أو كبديل لحرف o
      for (const replacement of ['', 'o']) {
        const variant = unpadded.replace(/(?<=\p{L})[0٠۰]+(?=\p{L})/gu, replacement);
        if (variant !== unpadded) collectMatches(variant, dictionary, rules, matches);
      }
    }
  }
  return Array.from(new Set(matches.filter(Boolean)));
}

function createWordFilter(db, guildId, rules) {
  db.exec(`CREATE TABLE IF NOT EXISTS filter_changes (
    guild_id TEXT NOT NULL,
    word TEXT NOT NULL,
    blocked INTEGER NOT NULL CHECK(blocked IN (0, 1)),
    display_word TEXT,
    PRIMARY KEY (guild_id, word)
  )`);
  // نضيف التهجئة الأصلية دون تغيير مفاتيح الكلمات أو فقد تعديلات المالك السابقة.
  if (!db.pragma('table_info(filter_changes)').some(column => column.name === 'display_word')) {
    db.exec('ALTER TABLE filter_changes ADD COLUMN display_word TEXT');
  }
  const defaults = new Map();
  for (const value of rules.words) {
    const key = wordKey(value);
    if (!key) throw new Error('كلمة غير صالحة في config/protection.js');
    defaults.set(key, displayWord(value, key));
  }
  const words = new Map(defaults);
  for (const row of db.prepare('SELECT word, blocked, display_word FROM filter_changes WHERE guild_id = ?').all(guildId)) {
    if (wordKey(row.word) !== row.word) continue;
    if (row.blocked) words.set(row.word, defaults.get(row.word) || displayWord(row.display_word, row.word));
    else words.delete(row.word);
  }
  let dictionary = compile(words);
  const upsert = db.prepare(`INSERT INTO filter_changes(guild_id, word, blocked, display_word) VALUES (?, ?, ?, ?)
    ON CONFLICT(guild_id, word) DO UPDATE SET blocked = excluded.blocked, display_word = excluded.display_word`);

  function change(input, blocked) {
    const key = wordKey(input);
    if (!key) return 'invalid';
    if (words.has(key) === blocked) return 'unchanged';
    const label = defaults.get(key) || displayWord(input, key);
    upsert.run(guildId, key, Number(blocked), blocked ? label : null);
    if (blocked) words.set(key, label);
    else words.delete(key);
    dictionary = compile(words);
    return 'updated';
  }

  return {
    matches: text => findAll(text, dictionary, rules).length > 0,
    findAll: text => findAll(text, dictionary, rules),
    add: word => change(word, true),
    remove: word => change(word, false)
  };
}

module.exports = { createWordFilter };
