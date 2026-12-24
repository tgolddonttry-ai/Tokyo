const { createCanvas, GlobalFonts, loadImage } = require('@napi-rs/canvas');

// تضمين الخط العربي واللاتيني حتى على استضافة بلا خطوط
for (const weight of [500, 800]) {
  for (const script of ['arabic', 'latin']) {
    const file = 'noto-sans-arabic-' + script + '-' + weight + '-normal.woff2';
    GlobalFonts.registerFromPath(require.resolve('@fontsource/noto-sans-arabic/files/' + file), 'NC' + script + weight);
  }
}

const hasEmoji = GlobalFonts.has('Noto Color Emoji');
const openingHint = 'اشرح طلبك هنا، وبيرد عليك فريق الدعم.';
const width = 1000;
const right = 925;

function sparkle(ctx, x, y, size) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size, size);
  ctx.beginPath();
  ctx.moveTo(1, 0);
  for (let i = 0; i < 4; i++) {
    ctx.quadraticCurveTo(0.1, 0.1, 0, 1);
    ctx.rotate(Math.PI / 2);
  }
  ctx.fillStyle = '#fff6ff';
  ctx.shadowColor = '#efacff';
  ctx.shadowBlur = 16;
  ctx.fill();
  ctx.restore();
}

function background(height, claimed) {
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  ctx.beginPath();
  ctx.roundRect(0, 0, width, height, 38);
  ctx.clip();
  const base = ctx.createLinearGradient(0, 0, width, height);
  base.addColorStop(0, '#170d2a');
  base.addColorStop(0.55, '#492469');
  base.addColorStop(1, '#6935a4');
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, width, height);

  for (const [x, y, radius, color] of [[855, 28, 390, '#bc35ff5c'], [200, height, 425, '#875dff80']]) {
    const glow = ctx.createRadialGradient(x, y, 0, x, y, radius);
    glow.addColorStop(0, color);
    glow.addColorStop(1, '#6a43ee00');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, width, height);
  }
  for (const offset of [0, 35, 63]) {
    const y = height - 80 + offset;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.bezierCurveTo(240, y - 115, 590, y + 125, width, y - 42);
    ctx.lineTo(width, height);
    ctx.lineTo(0, height);
    ctx.closePath();
    ctx.fillStyle = '#e9baff14';
    ctx.fill();
  }
  for (let i = 1; i <= 80; i++) {
    ctx.fillStyle = i % 3 ? '#ffeaff62' : '#ffeaffa0';
    ctx.fillRect((i * i * 37) % width, (i * 131) % height, i % 2 + 1, i % 2 + 1);
  }
  const stars = claimed ? [[128, 88, 12], [275, 188, 7], [423, 37, 6]]
    : [[368, 133, 11], [175, 370, 11], [571, 174, 7], [894, 335, 6]];
  for (const coords of stars) sparkle(ctx, coords[0], coords[1], coords[2]);
  ctx.beginPath();
  ctx.roundRect(20, 20, width - 40, height - 40, 33);
  ctx.strokeStyle = '#f0daff49';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.save();
  ctx.shadowBlur = 22;
  ctx.shadowColor = '#d570ff';
  ctx.fillStyle = '#a775ff';
  ctx.beginPath();
  ctx.roundRect(claimed ? 20 : 971, 42, 8, height - 84, 4);
  ctx.fill();
  ctx.restore();
  return canvas;
}

function text(ctx, value, x, y, size, widthLimit, color, weight = 500) {
  ctx.save();
  ctx.direction = 'rtl';
  ctx.textAlign = 'right';
  ctx.font = weight + ' ' + size + 'px "NCarabic' + weight + '","NClatin' + weight + '","Noto Color Emoji",sans-serif';
  ctx.fillStyle = color;
  if (weight === 800) {
    ctx.shadowColor = '#db82ffaf';
    ctx.shadowBlur = 18;
  }
  // اختصار الأسماء الطويلة عند حدود الحروف المركبة
  if (ctx.measureText(value).width > widthLimit) {
    const pieces = new Intl.Segmenter('ar').segment(value);
    let prefix = '';
    for (const { segment } of pieces) {
      if (ctx.measureText(prefix + segment + '…').width > widthLimit) break;
      prefix += segment;
    }
    value = prefix + '…';
  }
  ctx.fillText(value, x, y);
  ctx.restore();
}

function safeName(name) {
  return String(name || 'عضو').replace(/[\p{Cc}\p{Bidi_Control}]/gu, '').trim().slice(0, 100) || 'عضو';
}

function footer(ctx, createdAt, y) {
  const date = new Date(createdAt ?? Date.now()).toISOString();
  const stamp = date.slice(0, 10) + '  •  ' + date.slice(11, 16) + ' UTC';
  text(ctx, 'Tokyo Ghoul  •  ' + stamp, right, y, 22, 770, '#e2cff8');
}

// لا نحمّل رابطًا عشوائيًا أو نسمح بإعادة التوجيه
async function discordAvatar(source) {
  if (!source) return null;
  const url = URL.parse(source);
  if (!url || url.protocol !== 'https:' || url.hostname !== 'cdn.discordapp.com' ||
      url.port || url.username || url.password ||
      !/^\/(?:embed\/avatars\/\d+|(?:guilds\/\d+\/users\/\d+\/avatars|avatars\/\d+)\/[a-z0-9_]+)\.(?:png|webp|jpe?g)$/i.test(url.pathname)) return null;
  url.search = '?size=256';
  try {
    const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(3000) });
    const maxBytes = 2 * 1024 * 1024;
    if (!response.ok || !/^image\/(?:webp|jpeg|png)\b/i.test(response.headers.get('content-type')) ||
        Number(response.headers.get('content-length')) > maxBytes) {
      await response.body?.cancel();
      return null;
    }
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.length;
      if (size > maxBytes) return null;
      chunks.push(chunk);
    }
    return await loadImage(Buffer.concat(chunks));
  } catch {
    return null;
  }
}

async function avatar(ctx, source) {
  const image = await discordAvatar(source);
  ctx.save();
  ctx.beginPath();
  ctx.arc(144, 124, 75, 0, Math.PI * 2);
  ctx.fillStyle = '#3f236b';
  ctx.shadowBlur = 26;
  ctx.shadowColor = '#c66bff';
  ctx.fill();
  ctx.strokeStyle = '#bd8aff';
  ctx.lineWidth = 5;
  ctx.stroke();
  ctx.shadowBlur = 0;
  ctx.clip();
  if (image) ctx.drawImage(image, 69, 49, 150, 150);
  else {
    ctx.fillStyle = '#e4ccff';
    ctx.beginPath();
    ctx.arc(144, 104, 26, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(144, 189, 49, Math.PI, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

async function openingCard({ number, label, displayName, avatarURL, createdAt, emoji = '🛠️' }) {
  const canvas = background(430, false);
  const ctx = canvas.getContext('2d');
  await avatar(ctx, avatarURL);
  const heading = label + ' #' + String(number).padStart(4, '0');
  if (hasEmoji) text(ctx, emoji, right, 100, 45, 84, '#fff');
  else sparkle(ctx, 900, 85, 20);
  text(ctx, heading, 858, 101, 45, 608, '#fff', 800);
  text(ctx, 'صاحب التذكرة  •  ' + safeName(displayName), right, 233, 33, 681, '#f9efff');
  text(ctx, openingHint, right, 300, 29, 855, '#f4ebff');
  footer(ctx, createdAt, 375);
  return canvas.encode('png');
}

async function claimedCard({ displayName, createdAt }) {
  const canvas = background(230, true);
  const ctx = canvas.getContext('2d');
  const note = 'استلم التذكرة ' + safeName(displayName) + ' وراح يساعدك.';
  if (hasEmoji) text(ctx, '🙋', right, 103, 37, 65, '#fff');
  else sparkle(ctx, 900, 91, 18);
  text(ctx, note, 866, 101, 32, 685, '#fcf6ff');
  footer(ctx, createdAt, 175);
  return canvas.encode('png');
}

module.exports = { openingCard, openingHint, claimedCard };
