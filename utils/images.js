// نستخدم بيانات ديسكورد فقط، دون فتح روابط الأعضاء أو تنزيل المرفقات.
const imageName = /\.(?:apng|avif|bmp|gif|heic|heif|ico|jfif|jpe?g|jpe|jxl|png|svgz?|tiff?|webp)$/iu;
const otherMedia = /\.(?:3gp|aac|avi|flac|flv|m4[av]|mkv|mov|mp[34]|mpe?g|ogg|opus|pdf|wav|webm|wmv)$/iu;

function pathName(value) {
  if (!value) return '';
  // قد يحتوي رابط المرفق على توقيع أو اسم ملف مرمّز.
  const path = value.split(/[?#]/u, 1)[0];
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

function imageAttachment(file) {
  const mime = (file.contentType || file.content_type || '').split(';', 1)[0].trim().toLowerCase();
  if (mime.startsWith('image/')) return true;
  if (/^(video\/|audio\/|application\/pdf$)/u.test(mime)) return false;

  const names = [file.name || file.filename || '', pathName(file.url), pathName(file.proxyURL)];
  if (names.some(name => imageName.test(name))) return true;

  // للفيديو أبعاد أيضًا. نستخدمها عند غياب النوع والامتداد المعروفين فقط.
  if (mime && mime !== 'application/octet-stream') return false;
  return file.width > 0 && file.height > 0 && !names.some(name => otherMedia.test(name));
}

function imageEmbed(embed) {
  const data = embed.data || embed;
  if (data.type === 'image' || data.type === 'gifv') return true;
  // معاينة صفحة أو صورة غلاف فيديو عادي ليست صورة أرسلها العضو.
  if (data.type === 'video' && data.provider?.name?.toLowerCase() === 'tenor') return true;
  return (!data.type || data.type === 'rich') && Boolean(data.image?.url);
}

// يفحص رسالة واحدة، بما فيها لقطة الرسالة المحوّلة عند تمريرها منفردة.
function hasImage(message) {
  if (message.stickers?.size || message.stickers?.length || message.sticker_items?.length) return true;
  for (const file of message.attachments?.values() || []) {
    if (imageAttachment(file)) return true;
  }
  return message.embeds?.some(imageEmbed) ?? false;
}

module.exports = { hasImage };
