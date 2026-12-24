const { SlashCommandBuilder, MessageFlags, ModalBuilder, LabelBuilder, TextInputBuilder, TextInputStyle } = require('discord.js');
const { consentPanel, unavailableReason, bulkDisabled } = require('../handlers/directMessages');

const data = new SlashCommandBuilder()
  .setName('dm')
  .setDescription('نشر لوحة الموافقة أو إرسال رسالة خاصة واحدة لعضو وافق عليها')
  .addStringOption(option => option.setName('target').setDescription('اختر الإجراء').setRequired(true)
    .addChoices({ name: 'نشر لوحة الموافقة في هذا الروم', value: 'panel' }, { name: 'مراسلة عضو وافق', value: 'single' }))
  .addUserOption(option => option.setName('member').setDescription('حدّد العضو عند اختيار مراسلة عضو وافق'));

async function execute(interaction, context) {
  const mode = interaction.options.getString('target', true);
  const member = interaction.options.getUser('member');
  const explain = content => interaction.reply({ content, flags: MessageFlags.Ephemeral });
  if (mode === 'panel') {
    if (member) return explain('احذف خيار العضو لنشر لوحة الموافقة في هذا الروم.');
    return interaction.reply(consentPanel(context.config.GUILD_ID));
  }
  // قد يستمر ظهور الخيار القديم قبل تحديث أوامر السيرفر.
  if (mode !== 'single') return explain(bulkDisabled);
  if (!member || member.bot) return explain('اختر عضوًا من السيرفر غير البوتات.');
  const reason = unavailableReason(context, member.id);
  if (reason) return explain(reason);

  const input = new TextInputBuilder().setCustomId('content').setStyle(TextInputStyle.Paragraph)
    .setMinLength(1).setMaxLength(2000).setRequired(true).setPlaceholder('اكتب رسالتك هنا');
  const modal = new ModalBuilder()
    .setCustomId('nexus:dm:compose:' + member.id)
    .setTitle('رسالة خاصة واحدة')
    .addLabelComponents(new LabelBuilder()
      .setLabel('نص الرسالة')
      .setDescription('إلى ' + member.username + ' لمرة واحدة. قد تمنع قيود Discord أو إعدادات الخصوصية وصولها.')
      .setTextInputComponent(input));
  return interaction.showModal(modal);
}

module.exports = { data, execute };
