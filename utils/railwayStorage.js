const fs = require('node:fs');
const path = require('node:path');
const { gunzipSync } = require('node:zlib');
const Database = require('better-sqlite3');

// لا نسمح بتشغيل نسخة فارغة تفقد الربط بالتذاكر الموجودة في السيرفر.
function validateDatabase(filename, guildId, requirePanel = true) {
  const db = new Database(filename, { readonly: true, fileMustExist: true });
  try {
    if (db.pragma('quick_check', { simple: true }) !== 'ok' || db.pragma('foreign_key_check').length) {
      throw new Error('فشل فحص سلامة البيانات.');
    }
    if (!requirePanel) return;
    const panel = db.prepare('SELECT 1 FROM ticket_panels WHERE guild_id = ? LIMIT 1').get(guildId);
    if (!panel) throw new Error('تعذّر العثور على لوحات السيرفر في النسخة الاحتياطية.');
  } finally {
    db.close();
  }
}

function prepareRailwayStorage(config, env) {
  const file = config.DB_PATH;
  const root = path.dirname(file);
  const backup = env.NEXUS_IMPORT_GZIP_BASE64;
  delete env.NEXUS_IMPORT_GZIP_BASE64;
  if (!env.RAILWAY_VOLUME_MOUNT_PATH || path.resolve(env.RAILWAY_VOLUME_MOUNT_PATH) !== root) {
    throw new Error('اربط Volume بخدمة البوت على المسار /app/data قبل تشغيلها.');
  }
  fs.accessSync(root, fs.constants.W_OK);
  // للسيرفر الذي لا يملك تذاكر سابقة: يسمح ببدء قاعدة جديدة صراحةً.
  const allowNew = env.ALLOW_NEW_DATABASE === 'true';
  // بعد أول استعادة نستخدم القاعدة الحالية حتى لو بقي متغيّر الاستيراد مضبوطًا.
  if (fs.existsSync(file)) {
    validateDatabase(file, config.GUILD_ID, !allowNew);
    return;
  }
  if (!backup && allowNew) return;
  if (!backup) throw new Error('بانتظار استعادة nexus.sqlite على القرص الدائم لحفظ التذاكر السابقة.');
  if (fs.existsSync(file + '-wal') || fs.existsSync(file + '-shm') || fs.existsSync(file + '-journal')) {
    throw new Error('توجد ملفات SQLite قديمة. افحص القرص قبل استعادة البيانات.');
  }

  // اختبر نسخة خاصة في نفس القرص قبل اعتمادها ولا تستبدل أي ملف موجود.
  const temp = fs.mkdtempSync(path.join(root, '.restore-'));
  const staged = path.join(temp, 'nexus.sqlite');
  try {
    const bytes = gunzipSync(Buffer.from(backup, 'base64'), { maxOutputLength: 32 * 1024 * 1024 });
    fs.writeFileSync(staged, bytes, { flag: 'wx', mode: 0o600 });
    validateDatabase(staged, config.GUILD_ID);
    fs.linkSync(staged, file);
    console.log('استُعيدت قاعدة Tokyo Ghoul بنجاح. احذف متغيّر الاستيراد المؤقت من Railway.');
  } catch {
    throw new Error('تعذّرت استعادة قاعدة Tokyo Ghoul بأمان. راجع النسخة والقرص الخاص.');
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

module.exports = { prepareRailwayStorage };
