const test = require('node:test');
const assert = require('node:assert/strict');
const { pattern } = require('../handlers/blacklist');
const { pickEmojis } = require('../handlers/autoReact');

test('أوامر البلاك ليست بكل طرق الكتابة', () => {
  for (const text of ['بلاك لست', 'بلاك ليست', '!بلاك', 'black list', 'blacklist', 'فك بلاك ليست', 'unblacklist']) {
    assert.ok(pattern.test(text + ' <@123456789012345678>'), text);
  }
  assert.ok(!pattern.test('بلاك لست <@123456789012345678> كلام زيادة'));
});

test('الأوتو رياكشن لا يتعدى 20 ويقدّم المطلوب', () => {
  const list = Array.from({ length: 30 }, (_, i) => ({ name: 'e' + i }));
  const picked = pickEmojis(list, ['e29']);
  assert.equal(picked.length, 20);
  assert.equal(picked[0].name, 'e29');
});
