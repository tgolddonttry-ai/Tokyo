const path = require('node:path');
const { createCanvas, loadImage } = require('@napi-rs/canvas');
require('./ticketCard'); // يسجّل الخطوط العربية

let background;
const font = (weight, size) => `${size}px "NCarabic${weight}", "NClatin${weight}"`;

async function welcomeCard({ avatarURL, name, number, inviter }) {
  background ??= await loadImage(path.join(__dirname, '..', 'assets', 'welcome-bg.jpg'));
  const canvas = createCanvas(1000, 1300);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#0b0708';
  ctx.fillRect(0, 0, 1000, 1300);
  ctx.drawImage(background, 0, 0, 1000, 1000);

  const avatar = await loadImage(avatarURL).catch(() => null);
  ctx.save();
  ctx.beginPath();
  ctx.arc(500, 1000, 100, 0, Math.PI * 2);
  ctx.clip();
  ctx.fillStyle = '#222';
  ctx.fillRect(400, 900, 200, 200);
  if (avatar) ctx.drawImage(avatar, 400, 900, 200, 200);
  ctx.restore();
  ctx.strokeStyle = '#d0121b';
  ctx.lineWidth = 8;
  ctx.beginPath();
  ctx.arc(500, 1000, 104, 0, Math.PI * 2);
  ctx.stroke();

  ctx.textAlign = 'center';
  const line = (text, y, color, weight, size) => {
    ctx.fillStyle = color;
    ctx.font = font(weight, size);
    ctx.fillText(text, 500, y, 920);
  };
  ctx.direction = 'ltr';
  line(name, 1165, '#ffffff', 800, 50);
  line('MEMBER #' + number, 1220, '#ff2a35', 800, 40);
  ctx.direction = 'rtl';
  line('دعاه: ' + (inviter || 'غير معروف'), 1272, '#cfc6c8', 500, 34);
  return canvas.encode('png');
}

module.exports = { welcomeCard };
