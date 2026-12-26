const { Events } = require('discord.js');
const { createClient } = require('./utils/client');
const { checkedConfig, diagnostic } = require('./check-connection');
const { bindActivation } = require('./handlers/activation');
const { registerModeration } = require('./events/messageModeration');
const { startCategoryCleanup } = require('./handlers/ticketCategories');
const { startGiveaways } = require('./handlers/giveaways');
const { startReminders } = require('./handlers/ticketFollowup');
const { createWordFilter } = require('./utils/wordFilter');
const { loadCommands } = require('./handlers/commands');
const { handleInteraction } = require('./events/interactionCreate');
const { openDatabase } = require('./utils/database');
const { logError } = require('./utils/errors');
const { applyPendingAvatar } = require('./utils/avatar');
const { watchConnection } = require('./utils/connectionWatchdog');
const { writeStatus } = require('./utils/serviceStatus');
const { createRewardTracker } = require('./handlers/rewardTracker');
const { startWelcome } = require('./handlers/welcome');
const { startBlacklist } = require('./handlers/blacklist');
const { startAutoReact } = require('./handlers/autoReact');
const { startExtras } = require('./handlers/extras');
const { createVoiceGuard } = require('./handlers/voiceGuard');
const { registerAuditLogs } = require('./events/auditLogs');

async function start() {
  const config = checkedConfig(process.env);
  if (process.env.RAILWAY_SERVICE_ID) {
    require('./utils/railwayStorage').prepareRailwayStorage(config, process.env);
  }
  const commands = loadCommands();
  const client = createClient();
  const db = openDatabase(config.DB_PATH);
  const filter = createWordFilter(db, config.GUILD_ID, config.PROTECTION);
  const context = { client, config, commands, db, filter };
  context.rewards = createRewardTracker(context);
  context.voiceGuard = createVoiceGuard(context);

  // إغلاق الاتصال والقاعدة عند إيقاف الخدمة
  let stopping = false;
  let isActive = () => false;
  // نؤكد نجاح النشر بعد اتصال البوابة وتفعيل أوامر السيرفر فقط.
  const health = process.env.RAILWAY_SERVICE_ID
    ? require('./utils/railwayHealth').listenForHealth(
      () => !stopping && client.isReady() && isActive(),
      Number(process.env.PORT || 3000)
    )
    : null;
  let stopModeration;
  let stopLogs;
  let stopReminders;
  let stopGiveaways;
  let stopCategoryCleanup;
  let stopWelcome;
  let stopBlacklist;
  let stopAutoReact;
  let stopVoiceGuard;
  const stopWatching = watchConnection(client, () => {
    console.error('تعذّر استرجاع اتصال Discord خلال دقيقتين. ستعيد الخدمة تشغيل البوت.');
    void stop(1);
  }, 120000, 15000, sample => {
    writeStatus(config.DB_PATH, sample, isActive());
  });
  async function stop(code) {
    if (stopping) return;
    stopping = true;
    health?.close();
    stopWatching();
    stopModeration?.();
    stopLogs?.();
    stopReminders?.();
    stopGiveaways?.();
    stopCategoryCleanup?.();
    stopWelcome?.();
    stopBlacklist?.();
    stopAutoReact?.();
    stopVoiceGuard?.();
    context.rewards.stop();
    stopActivation();
    writeStatus(config.DB_PATH, { ready: false, heartbeatAge: null }, false);
    const timeout = setTimeout(() => process.exit(1), 5000);
    timeout.unref();
    try {
      await client.destroy();
    } catch (error) {
      logError('خطأ عند قطع الاتصال', error);
      code = 1;
    } finally {
      db.close();
      process.exitCode = code;
    }
  }

  process.once('SIGINT', () => void stop(0));
  process.once('SIGTERM', () => void stop(0));

  const stopActivation = bindActivation(context, {
    register: process.argv.includes('--register'),
    onActive(checkActive) {
      isActive = checkActive;
      context.rewards.start();
      stopWelcome = startWelcome(context, isActive);
      stopBlacklist = startBlacklist(context, isActive);
      stopAutoReact = startAutoReact(context, isActive);
      stopVoiceGuard = context.voiceGuard.start(isActive);
      void startExtras(context);
      stopLogs = registerAuditLogs(context, isActive);
      stopModeration = registerModeration(client, context, isActive);
      stopCategoryCleanup = startCategoryCleanup(context, isActive);
      stopReminders = startReminders(context, isActive);
      stopGiveaways = startGiveaways(context, isActive);
      console.log('تفعّلت تصنيفات التذاكر المؤقتة وتسمية القنوات حسب النوع والرقم.');
      console.log('تفعّلت متابعة التذاكر وتنبيهات فريق الدعم.');
      console.log('تفعّلت أوامر الرومات !قفل و!فتح و!مسح ومسح.');
      applyPendingAvatar(client, config).catch(error => logError('تحديث صورة البوت', error));
      client.on(Events.InteractionCreate, interaction => {
        if (!isActive()) return;
        handleInteraction(interaction, context).catch(error => logError('خطأ في التفاعل', error));
      });
    },
    async onFailure(error) {
      logError('إعدادات Discord', error);
      await stop(1);
    }
  });
  client.on(Events.Error, error => logError('خطأ في Discord', error));
  client.on(Events.ShardError, error => logError('خطأ في اتصال البوابة', error));

  try {
    await client.login(config.DISCORD_TOKEN);
  } catch (error) {
    await stop(1);
    throw new Error(diagnostic(error));
  }
}

if (require.main === module) {
  process.on('unhandledRejection', error => logError('رفض غير معالج', error));
  process.on('uncaughtException', error => {
    // بعد خطأ قاتل يعيد PM2 تشغيل البوت بحالة سليمة
    try {
      logError('استثناء غير معالج', error);
    } finally {
      process.exit(1);
    }
  });
  start().catch(error => {
    logError('فشل تشغيل البوت', error);
    process.exitCode = 1;
  });
}

module.exports = { createClient };
