const { Events, Routes, ApplicationCommandType, RESTJSONErrorCodes } = require('discord.js');
const { registerCommands } = require('../register-commands');
const { inviteUrl } = require('../invite');
const { verifyGuild, diagnostic, MembershipLost } = require('../check-connection');

const transientCodes = new Set([
  'ECONNRESET', 'ECONNREFUSED', 'EPIPE', 'ETIMEDOUT', 'EAI_AGAIN', 'ENOTFOUND', 'ENETUNREACH', 'EHOSTUNREACH',
  'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT', 'UND_ERR_SOCKET'
]);

function isTransient(error) {
  const status = error?.status;
  if (status != null) return status === 408 || status === 429 || (status >= 500 && status < 600);
  return error?.name === 'AbortError' || error?.name === 'TimeoutError' ||
    transientCodes.has(error?.code) || transientCodes.has(error?.cause?.code);
}

// يبقى العميل متصلًا وهو ينتظر موافقة مسؤول السيرفر على الدعوة
function bindActivation(context, { register, onActive, onFailure, print = console.log }) {
  const { client, config, commands } = context;
  let phase = 'connecting';
  let revision = 0;
  let listening = false;
  let retryTimer;
  let retryMs = 5000;
  const isActive = () => phase === 'active';

  function waitForGuild(guild, reason) {
    if (guild.id !== config.GUILD_ID || ['connecting', 'failed', 'stopped'].includes(phase)) return;
    clearTimeout(retryTimer);
    retryMs = 5000;
    revision++;
    phase = 'waiting';
    print(new Date().toISOString() + ' — ' + reason);
  }

  async function activate(guild) {
    if (phase !== 'waiting' || guild?.id !== config.GUILD_ID || !guild.available ||
        client.guilds.cache.get(config.GUILD_ID) !== guild) return;
    clearTimeout(retryTimer);
    // نتجاهل نتائج أي محاولة سابقة إذا خرج البوت ثم عاد خلال الفحص
    const current = ++revision;
    const valid = () => revision === current && guild.available && client.guilds.cache.get(config.GUILD_ID) === guild;
    phase = 'checking';
    try {
      const summary = await verifyGuild(client, config);
      if (!valid()) return;
      print(summary);
      if (register) {
        phase = 'registering';
        // نخفّف وقت بدء التشغيل وطلبات Discord عند التعافي من انقطاع.
        let changed = commands;
        if (guild.commands?.fetch) {
          const current = await guild.commands.fetch();
          if (!valid()) return;
          changed = new Map();
          for (const [name, command] of commands) {
            const existing = current.find(item => item.type === ApplicationCommandType.ChatInput && item.name === name);
            const definition = JSON.parse(JSON.stringify(command.data.toJSON()));
            if (!existing?.equals(definition, true)) changed.set(name, command);
          }
        }
        await registerCommands(changed, config, client.rest, valid);
        if (!valid()) return;
        // اقرأ القائمة الفعلية بعد التسجيل دون حذف أو تعديل أي أمر آخر
        try {
          const route = Routes.applicationGuildCommands(config.CLIENT_ID, config.GUILD_ID);
          const live = await client.rest.get(route);
          if (!valid()) return;
          const names = live.filter(entry => entry.type === ApplicationCommandType.ChatInput && commands.has(entry.name))
            .map(entry => '/' + entry.name);
          print('الأوامر المؤكدة في Discord — ' + (names.join(' ') || 'لم يظهر أي أمر بعد'));
        } catch (error) {
          if (!valid()) return;
          if ([RESTJSONErrorCodes.UnknownGuild, RESTJSONErrorCodes.MissingAccess].includes(error.code)) throw error;
          print('تلقّينا تأكيد التسجيل وتعذّرت إعادة قراءة القائمة من Discord.');
        }
      }
      phase = 'starting';
      if (!listening) {
        onActive(isActive);
        listening = true;
      }
      retryMs = 5000;
      phase = 'active';
      print('متصل باسم ' + client.user.tag + ' في ' + guild.name + ' | عدد الأوامر ' + commands.size);
    } catch (error) {
      if (current !== revision) return;
      if (!valid()) {
        waitForGuild(guild, 'تعذّر الوصول إلى السيرفر أثناء التفعيل. في انتظار عودة الاتصال أو العضوية.');
        const replacement = client.guilds.cache.get(config.GUILD_ID);
        if (replacement && replacement !== guild) await activate(replacement);
        return;
      }
      const lostAccess = error instanceof MembershipLost ||
        [RESTJSONErrorCodes.UnknownGuild, RESTJSONErrorCodes.MissingAccess].includes(error?.code);
      if ((phase === 'checking' || phase === 'registering') && (lostAccess || isTransient(error))) {
        // قد يبقى السيرفر في الذاكرة دون حدث جديد. نعيد فحص العضوية والمالك قبل أي تسجيل.
        phase = 'waiting';
        const delay = lostAccess ? 60000 : retryMs;
        retryMs = Math.min(delay * 2, 60000);
        const reason = lostAccess ? 'تعذّر الوصول إلى السيرفر.' : 'تعذّر الاتصال مؤقتًا بـ Discord.';
        print(reason + ' سنعيد التحقق بعد ' + delay / 1000 + ' ثانية.');
        retryTimer = setTimeout(() => {
          if (valid()) void activate(guild);
        }, delay);
        retryTimer.unref();
        return;
      }
      const message = phase === 'checking' ? diagnostic(error) : 'تعذّر تجهيز الأوامر. راجع تثبيت التطبيق والصلاحيات.';
      phase = 'failed';
      await onFailure(new Error(message));
    }
  }

  const onDelete = guild => waitForGuild(guild, 'لم يعد البوت عضوًا في السيرفر. راجع سجل التدقيق لمعرفة السبب.');
  const onUnavailable = guild => waitForGuild(guild, 'السيرفر غير متاح مؤقتًا. في انتظار عودته.');
  async function onReady() {
    if (phase !== 'connecting') return;
    if (client.application.id !== config.CLIENT_ID) {
      return onFailure(new Error('التوكن لا ينتمي إلى التطبيق المحدد في CLIENT_ID.'));
    }
    phase = 'waiting';
    const guild = client.guilds.cache.get(config.GUILD_ID);
    if (!guild) {
      print('تم تسجيل الدخول. في انتظار إضافة البوت إلى Tokyo Ghoul عبر الرابط التالي');
      print(inviteUrl(config));
    } else if (!guild.available) {
      print('البوت متصل وينتظر عودة السيرفر.');
    } else {
      await activate(guild);
    }
  }

  client.on(Events.GuildCreate, activate);
  client.on(Events.GuildAvailable, activate);
  client.on(Events.GuildDelete, onDelete);
  client.on(Events.GuildUnavailable, onUnavailable);
  client.once(Events.ClientReady, onReady);
  return () => {
    phase = 'stopped';
    revision++;
    clearTimeout(retryTimer);
    client.off(Events.GuildCreate, activate);
    client.off(Events.GuildAvailable, activate);
    client.off(Events.GuildDelete, onDelete);
    client.off(Events.GuildUnavailable, onUnavailable);
    client.off(Events.ClientReady, onReady);
  };
}

module.exports = { bindActivation };
