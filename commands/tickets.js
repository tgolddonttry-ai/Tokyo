const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ComponentType, MessageFlags, SlashCommandBuilder
} = require('discord.js');
const { types, reminderMs } = require('../config/tickets');
const { createEmbed } = require('../utils/embed');
const { canManageBot } = require('../utils/adminCommand');
const { logError } = require('../utils/errors');

const data = new SlashCommandBuilder().setName('tickets')
  .setDescription('تابع التذاكر المفتوحة ووقت انتظار أول رد وأداء الدعم خلال آخر 7 أيام')
  .addBooleanOption(o => o.setName('waiting').setDescription('فعّل هذا الخيار لعرض التذاكر التي تنتظر أول رد من الدعم فقط'))
  .addIntegerOption(o => o.setName('page').setDescription('رقم الصفحة، بدءًا من 1، وفي كل صفحة حتى 6 تذاكر').setMinValue(1));

const pageSize = 6;
const buttons = { previous: 'nexus:tickets:previous', next: 'nexus:tickets:next',
  filter: 'nexus:tickets:filter', refresh: 'nexus:tickets:refresh' };

function duration(ms) {
  const minutes = Math.max(0, Math.floor(ms / 60000));
  if (minutes === 0) return 'أقل من دقيقة';
  if (minutes < 60) return minutes + ' د';
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return hours + ' س و' + minutes % 60 + ' د';
  return Math.floor(hours / 24) + ' يوم و' + hours % 24 + ' س';
}

function ticketLine(ticket, now) {
  const kind = types.find(t => t.value === ticket.kind);
  const title = kind ? kind.label : 'تذكرة';
  const number = String(ticket.id).padStart(4, '0');
  const waited = now - ticket.created_at;
  const status = ticket.staff_replied_at == null
    ? (waited >= reminderMs ? '🔴' : '⏳') + ' ينتظر منذ ' + duration(waited)
    : '✅ أول رد بعد ' + duration(ticket.staff_replied_at - ticket.created_at);
  const claim = ticket.claimed_by ? 'استلمها <@' + ticket.claimed_by + '>' : 'لم تُستلم';
  return '**#' + number + ' · ' + title + '**  <#' + ticket.channel_id + '>\n' + status + '  ·  ' + claim;
}

function dashboard({ db, config }, state) {
  const now = Date.now();
  const start = now - 7 * 86400000;
  const guild = config.GUILD_ID;
  // الاستلام وحده لا يعني وصول رد للعضو. نظهر المنتظرين أولًا ثم الأقدم.
  const open = db.prepare(`SELECT id, channel_id, kind, claimed_by, staff_replied_at, created_at
    FROM tickets WHERE guild_id = ? AND channel_id IS NOT NULL AND closed_at IS NULL
    ORDER BY staff_replied_at IS NOT NULL, created_at, id`).all(guild);
  const waiting = open.filter(item => item.staff_replied_at == null);
  const overdue = waiting.filter(item => now - item.created_at >= reminderMs).length;
  const queue = state.waiting ? waiting : open;
  const pages = Math.max(1, Math.ceil(queue.length / pageSize));
  state.page = Math.max(1, Math.min(state.page, pages));
  const from = (state.page - 1) * pageSize;
  const lines = queue.slice(from, from + pageSize).map(ticket => ticketLine(ticket, now));

  // نعتمد تاريخ كل حدث، فيشمل المتوسط تذكرة فُتحت سابقًا وردّ عليها الدعم هذا الأسبوع.
  const stats = db.prepare(`SELECT
    COUNT(*) FILTER (WHERE created_at BETWEEN @start AND @now) AS opened,
    COUNT(*) FILTER (WHERE closed_at BETWEEN @start AND @now) AS closed,
    AVG(staff_replied_at - created_at) FILTER
      (WHERE staff_replied_at BETWEEN @start AND @now AND staff_replied_at >= created_at) AS average
    FROM tickets WHERE guild_id = @guild AND channel_id IS NOT NULL`).get({ start, now, guild });
  const average = stats.average == null ? 'لا توجد ردود مسجّلة' : duration(stats.average);
  const empty = state.waiting ? 'لا توجد تذاكر بانتظار أول رد.' : 'لا توجد تذاكر مفتوحة.';
  const embed = createEmbed(config).setTitle('🎫 متابعة التذاكر')
    .setDescription('مفتوحة **' + open.length + '**  ·  بانتظار الرد **' + waiting.length +
      '**  ·  🔴 انتظار ' + reminderMs / 60000 + ' دقيقة أو أكثر **' + overdue + '**')
    .addFields(
      { name: 'آخر 7 أيام', value: 'فُتحت ' + stats.opened + '  ·  أُغلقت ' + stats.closed +
          '\nمتوسط وقت أول رد خلال الفترة — ' + average },
      { name: state.waiting ? 'بانتظار أول رد' : 'كل التذاكر المفتوحة', value: lines.join('\n\n') || empty }
    )
    .setFooter({ text: 'صفحة ' + state.page + ' من ' + pages + '  •  آخر تحديث' }).setTimestamp(now);
  const button = (id, label, disabled = false) => new ButtonBuilder().setCustomId(id)
    .setStyle(ButtonStyle.Secondary).setLabel(label).setDisabled(disabled);
  const controls = new ActionRowBuilder().addComponents(
    button(buttons.previous, 'السابق', state.page === 1),
    button(buttons.next, 'التالي', state.page === pages),
    button(buttons.filter, state.waiting ? 'عرض الكل' : 'بانتظار الرد فقط'),
    button(buttons.refresh, 'تحديث').setStyle(ButtonStyle.Primary).setEmoji('🔄')
  );
  return { embeds: [embed], components: [controls], allowedMentions: { parse: [] } };
}

async function execute(interaction, context) {
  const { config } = context;
  let state = {
    waiting: interaction.options?.getBoolean?.('waiting') ?? false,
    page: interaction.options?.getInteger?.('page') ?? 1
  };
  const reply = await interaction.reply({
    ...dashboard(context, state), flags: MessageFlags.Ephemeral, withResponse: true
  });
  const message = reply?.resource?.message ?? await interaction.fetchReply();
  const collector = message.createMessageComponentCollector({
    componentType: ComponentType.Button, time: 180000,
    filter: i => i.user.id === interaction.user.id && canManageBot(i, config) &&
      i.message.id === message.id && Object.values(buttons).includes(i.customId)
  });
  let busy = false;
  collector.on('collect', async click => {
    // لا نترك نقرتين متزامنتين تعيدان ترتيب الصفحات.
    if (busy) return click.deferUpdate().catch(error => logError('تأكيد نقرة التذاكر', error));
    busy = true;
    try {
      const next = { ...state };
      if (click.customId === buttons.previous) next.page--;
      if (click.customId === buttons.next) next.page++;
      if (click.customId === buttons.filter) {
        next.waiting = !state.waiting;
        next.page = 1;
      }
      await click.update(dashboard(context, next));
      state = next;
    } catch (error) {
      logError('تحديث لوحة التذاكر', error);
    } finally {
      busy = false;
      if (collector.ended) await hideControls();
    }
  });
  async function hideControls() {
    try {
      await interaction.editReply({ components: [] });
    } catch (error) {
      logError('إخفاء أزرار لوحة التذاكر', error);
    }
  }
  collector.on('end', () => { if (!busy) return hideControls(); });
}

module.exports = { data, execute };
