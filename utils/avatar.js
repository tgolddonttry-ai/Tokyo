const { readFile, rename } = require('node:fs/promises');
const path = require('node:path');
const { Routes } = require('discord.js');

// لا نغيّر صورة الحساب إلا عند وجود ملف جديد مخصّص لهذا البوت.
async function applyPendingAvatar(client, config) {
  if (client.user.id !== config.CLIENT_ID) return;
  const file = path.join(path.dirname(config.DB_PATH), 'avatar-' + config.CLIENT_ID + '.webp');
  let image;
  try {
    image = await readFile(file);
  } catch (error) {
    if (error.code === 'ENOENT') return;
    throw error;
  }
  if (image.length > 8 * 1024 * 1024 || image.toString('ascii', 0, 4) !== 'RIFF' ||
      image.toString('ascii', 8, 12) !== 'WEBP') {
    throw new Error('استخدم صورة WebP صالحة بحجم لا يتجاوز 8 ميغابايت.');
  }
  const updated = await client.user.setAvatar('data:image/webp;base64,' + image.toString('base64'));
  // بعد نجاح الرفع نؤرشف الملف حتى لا يتكرر عند كل تشغيل.
  await rename(file, file + '.applied');
  const current = await client.rest.get(Routes.user('@me'));
  if (current.id !== config.CLIENT_ID || !current.avatar || current.avatar !== updated.avatar) {
    throw new Error('تم الرفع وتعثّر التحقق من صورة الحساب.');
  }
  console.log('تم التحقق من صورة البوت في Discord — ' + current.avatar);
}

module.exports = { applyPendingAvatar };
