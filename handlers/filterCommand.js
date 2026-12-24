const { SlashCommandBuilder, MessageFlags } = require('discord.js');

function filterCommand(action) {
  const adding = action === 'add';
  const data = new SlashCommandBuilder().setName('filter-' + action)
    .setDescription(adding ? 'أضف كلمة إلى قائمة الكلمات الممنوعة في السيرفر' : 'احذف كلمة من قائمة المنع للسماح بها مجددًا')
    .addStringOption(option => option.setName('word').setDescription('اكتب كلمة واحدة من حروف أو أرقام، دون مسافات أو رموز')
      .setMinLength(1).setMaxLength(64).setRequired(true));

  async function execute(interaction, { filter }) {
    const input = interaction.options.getString('word', true);
    const result = adding ? filter.add(input) : filter.remove(input);
    const replies = {
      invalid: 'اكتب كلمة واحدة من حروف أو أرقام دون فواصل أو رموز.',
      unchanged: adding ? 'الكلمة موجودة مسبقًا في قائمة المنع.' : 'الكلمة غير موجودة في قائمة المنع.',
      updated: adding ? 'أُضيفت الكلمة وسرى المنع الآن.' : 'أُزيلت الكلمة من قائمة المنع.'
    };
    await interaction.reply({ content: replies[result], flags: MessageFlags.Ephemeral });
  }

  return { data, execute };
}

module.exports = { filterCommand };
