const path = require('node:path');
const { createCanvas, loadImage } = require('@napi-rs/canvas');
require('./ticketCard'); // يسجّل الخطوط العربية

let background;
const font = (weight, size) => `${size}px "NCarabic${weight}", "NClatin${weight}"`;

async function welcomeCard({ avatarURL, name, number, inviter }) {
  background ??= await loadImage(path.join(__dirname, '..', 'assets', 'welcome-bg.png'));
  const W = 1000;
  const H = 1300;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');

  // نرسم الخلفية بعرضها كامل (من غير قصّ) ونكمّل الباقي بلون غامق.
  const dh = Math.round((W * background.height) / background.width);
  ctx.fillStyle = '#0b0708';
  ctx.fillRect(0, 0, W, H);
  ctx.drawImage(background, 0, 0, W, dh);

  // لوحة داكنة شفافة في النص عشان الكلام يبقى واضح مهما كان شكل الخلفية.
  ctx.fillStyle = 'rgba(0, 0, 0, 0.6)';
  ctx.beginPath();
  ctx.roundRect(80, 540, W - 160, 580, 42);
  ctx.fill();
  ctx.strokeStyle = '#d0121b';
  ctx.lineWidth = 6;
  ctx.stroke();

  // صورة العضو دائرية بحلقة حمرا.
  const avatar = await loadImage(avatarURL).catch(() => null);
  ctx.save();
  ctx.beginPath();
  ctx.arc(500, 700, 105, 0, Math.PI * 2);
  ctx.clip();
  ctx.fillStyle = '#222';
  ctx.fillRect(395, 595, 210, 210);
  if (avatar) ctx.drawImage(avatar, 395, 595, 210, 210);
  ctx.restore();
  ctx.strokeStyle = '#d0121b';
  ctx.lineWidth = 8;
  ctx.beginPath();
  ctx.arc(500, 700, 109, 0, Math.PI * 2);
  ctx.stroke();

  ctx.textAlign = 'center';
  const line = (text, y, color, weight, size) => {
    ctx.fillStyle = color;
    ctx.font = font(weight, size);
    ctx.fillText(text, 500, y, 820);
  };
  ctx.direction = 'ltr';
  line(name, 920, '#ffffff', 800, 50);
  line('MEMBER #' + number, 985, '#ff2a35', 800, 38);
  ctx.direction = 'rtl';
  line('دعاه: ' + (inviter || 'غير معروف'), 1045, '#cfc6c8', 500, 34);
  return canvas.encode('png');
}

module.exports = { welcomeCard };
