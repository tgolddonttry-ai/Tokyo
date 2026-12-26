const path = require('node:path');
const { createCanvas, loadImage } = require('@napi-rs/canvas');
require('./ticketCard'); // يسجّل الخطوط العربية

let background;
const font = (weight, size) => `${size}px "NCarabic${weight}", "NClatin${weight}"`;

function panel(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fill(); // fillStyle محدّد قبل الاستدعاء
  ctx.strokeStyle = '#d0121b';
  ctx.lineWidth = 5;
  ctx.stroke();
}

async function welcomeCard({ avatarURL, name, number }) {
  background ??= await loadImage(path.join(__dirname, '..', 'assets', 'welcome-bg.png'));
  const W = background.width;   // 1344
  const H = background.height;  // 756
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');

  // الخلفية كاملة
  ctx.drawImage(background, 0, 0, W, H);

  // لوحة يسار: صورة العضو + اسمه تحتها
  ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
  panel(ctx, 60, 110, 350, 540, 40);

  const avatar = await loadImage(avatarURL).catch(() => null);
  const ax = 235, ay = 300, ar = 100;
  ctx.save();
  ctx.beginPath();
  ctx.arc(ax, ay, ar, 0, Math.PI * 2);
  ctx.clip();
  ctx.fillStyle = '#222';
  ctx.fillRect(ax - ar, ay - ar, ar * 2, ar * 2);
  if (avatar) ctx.drawImage(avatar, ax - ar, ay - ar, ar * 2, ar * 2);
  ctx.restore();
  ctx.strokeStyle = '#d0121b';
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.arc(ax, ay, ar + 3, 0, Math.PI * 2);
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.direction = 'ltr';
  ctx.shadowColor = 'rgba(0, 0, 0, 0.8)';
  ctx.shadowBlur = 8;
  ctx.fillStyle = '#ffffff';
  ctx.font = font(800, 46);
  ctx.fillText(name, ax, 485, 320);

  // في النص: رقم العضو
  ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
  panel(ctx, 462, 258, 420, 240, 36);
  ctx.fillStyle = '#ffffff';
  ctx.font = font(800, 34);
  ctx.fillText('MEMBER', 672, 335);
  ctx.fillStyle = '#ff2a35';
  ctx.font = font(800, 104);
  ctx.fillText('#' + number, 672, 445, 380);
  ctx.shadowBlur = 0;
  return canvas.encode('png');
}

module.exports = { welcomeCard };