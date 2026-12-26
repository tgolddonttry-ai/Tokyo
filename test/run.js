const { readdirSync } = require('node:fs');
const path = require('node:path');

// الاختبارات تفحص منطق مدة الانتظار، فنثبّتها هنا بغض النظر عن إعدادك.
require('../config/invites').MIN_HOURS = 10;

for (const file of readdirSync(__dirname).sort()) {
  if (file.endsWith('.test.js')) require(path.join(__dirname, file));
}
