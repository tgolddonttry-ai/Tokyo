const { readFileSync, writeFileSync, renameSync } = require('node:fs');
const { dirname, join } = require('node:path');

// حالة محلية مختصرة دون توكن أو بيانات أعضاء. الكتابة لا تعطل البوت إذا تعذّر الوصول للملف.
function writeStatus(dbPath, sample, active) {
  const file = join(dirname(dbPath), 'service-status.json');
  const temporary = file + '.' + process.pid;
  const data = { time: Date.now(), pid: process.pid, active, ready: sample.ready, heartbeatAge: sample.heartbeatAge };
  try {
    writeFileSync(temporary, JSON.stringify(data), { mode: 0o600 });
    renameSync(temporary, file);
  } catch {
    return false;
  }
  return true;
}

function serviceStatus(directory) {
  try {
    const state = JSON.parse(readFileSync(join(directory, 'service-status.json'), 'utf8'));
    const age = Date.now() - state.time;
    if (!Number.isFinite(age) || age < 0 || age > 45000 || !Number.isSafeInteger(state.pid) || state.pid <= 0) {
      return 'stale';
    }
    process.kill(state.pid, 0);
    if (!state.ready) return 'offline';
    return state.active ? 'online' : 'waiting';
  } catch {
    return 'stale';
  }
}

if (require.main === module) {
  const state = serviceStatus(join(__dirname, '..', 'data'));
  const messages = {
    online: 'البوت متصل ببوابة Discord ومفعّل في السيرفر.',
    waiting: 'البوت متصل وينتظر إتاحة السيرفر أو اكتمال التحقق.',
    offline: 'اتصال البوابة غير جاهز. راجع سجل التشغيل.',
    stale: 'لا توجد حالة حديثة. انتظر 15 ثانية بعد التشغيل ثم أعد الفحص.'
  };
  console.log(messages[state]);
  process.exitCode = state === 'online' ? 0 : 1;
}

module.exports = { writeStatus, serviceStatus };
