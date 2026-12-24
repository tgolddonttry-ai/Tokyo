const path = require('node:path');
const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder
} = require('discord.js');
const { types, ids } = require('../config/tickets');
const { createEmbed } = require('./embed');

function ticketLabel(kind) {
  const item = types.find(type => type.value === kind);
  return item ? item.emoji + ' ' + item.label : 'تذكرة دعم';
}

function panelView(config, quickButton) {
  const menu = new StringSelectMenuBuilder()
    .setCustomId(ids.menu)
    .setPlaceholder('🎫 اختر نوع التذكرة')
    .setMinValues(1).setMaxValues(1)
    .addOptions(types);
  const components = [new ActionRowBuilder().addComponents(menu)];
  if (quickButton) {
    components.push(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(ids.open).setStyle(ButtonStyle.Primary)
        .setLabel('فتح تذكرة دعم فني').setEmoji('🎫')
    ));
  }

  // عند وجود صور الهوية نحتفظ بها في بطاقة مستقلة عن صورة التعليمات
  const card = { attachment: path.join(__dirname, '..', 'assets', 'ticket-panel.png'), name: 'ticket-panel.png' };
  const embed = createEmbed(config);
  if (config.BANNER_URL) {
    embed.setDescription('اختر نوع التذكرة من القائمة. يمكنك فتح تذكرة واحدة في كل مرة.');
    return { files: [card], embeds: [embed], components };
  }
  embed.setImage('attachment://ticket-panel.png');
  return { files: [card], embeds: [embed], components };
}

function controlView(ticket) {
  const controls = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(ids.claim).setStyle(ButtonStyle.Primary)
      .setLabel(ticket.claimed_by ? 'تم الاستلام' : 'استلام').setEmoji('🙋').setDisabled(Boolean(ticket.claimed_by)),
    new ButtonBuilder().setCustomId(ids.close).setStyle(ButtonStyle.Secondary)
      .setLabel('إغلاق').setEmoji('🔒'),
    new ButtonBuilder().setCustomId(ids.quickReply).setStyle(ButtonStyle.Secondary)
      .setLabel('رد جاهز').setEmoji('💬')
  );
  return { components: [controls] };
}

function logView(config, ticket, count, part, total) {
  return createEmbed(config)
    .setTitle('سجل التذكرة #' + ticket.id + '  •  ' + ticketLabel(ticket.kind))
    .addFields(
      { name: 'صاحب التذكرة', value: '<@' + ticket.user_id + '>', inline: true },
      { name: 'استلمها', value: ticket.claimed_by ? '<@' + ticket.claimed_by + '>' : 'لم تُستلم', inline: true },
      { name: 'أغلقها', value: '<@' + ticket.closed_by + '>', inline: true },
      { name: 'عدد الرسائل', value: String(count), inline: true },
      { name: 'ملف المحادثة', value: part + ' / ' + total, inline: true }
    ).setTimestamp();
}

module.exports = { panelView, controlView, logView };
