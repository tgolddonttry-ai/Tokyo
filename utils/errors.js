const { writeSync } = require('node:fs');

function logError(context, error) {
  // لا نطبع كائن الطلب أو التوكن في السجل
  const message = error instanceof Error ? error.message : 'خطأ غير معروف';
  const token = process.env.DISCORD_TOKEN?.trim();
  const safeMessage = token ? message.replaceAll(token, '[محجوب]') : message;
  writeSync(2, '[' + new Date().toISOString() + '] ' + context + ' — ' + safeMessage + '\n');
}

module.exports = { logError };
