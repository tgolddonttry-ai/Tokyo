const { canManageBot, adminOnly } = require('../utils/adminCommand');
const { closeFromBatch } = require('./tickets');
const { TicketError } = require('../utils/ticketPermissions');
const { logError } = require('../utils/errors');

async function closeSnapshot(guild, operator, snapshot, context) {
  if (!canManageBot(operator, context.config) || guild.id !== context.config.GUILD_ID) {
    throw new TicketError(adminOnly);
  }
  const result = { closed: 0, missing: 0, skipped: 0, failed: [] };
  // تنفيذ متتابع حتى لا تُرفع سجلات كثيرة في نفس اللحظة.
  for (const item of snapshot) {
    if (!context.db.open || context.client?.isReady?.() === false) {
      result.skipped++;
      continue;
    }
    try {
      const outcome = await closeFromBatch(guild, operator, item, context);
      result[outcome]++;
    } catch (error) {
      result.failed.push(item.id);
      logError('تعذّر إغلاق التذكرة #' + item.id, error);
    }
  }
  return result;
}

module.exports = { closeSnapshot };
