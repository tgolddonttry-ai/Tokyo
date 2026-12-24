const { readdirSync } = require('node:fs');
const path = require('node:path');

for (const file of readdirSync(__dirname).sort()) {
  if (file.endsWith('.test.js')) require(path.join(__dirname, file));
}
