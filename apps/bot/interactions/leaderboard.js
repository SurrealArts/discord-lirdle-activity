import { clog } from '@lirdle/logger';
import { getLeaderboard, getTodayDateString } from '@lirdle/db/leaderboard.js';
import { db } from '@lirdle/db';
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder } from 'discord.js';
import {
  buildLeaderboardEmbed,
  fetchUsernameMap,
  formatDateLabel,
  formatMonthLabel,
  leaderboardTitle,
} from '../utils/leaderboardEmbed.js';

export const run = async (client, interaction) => {
  let deferred = false;
  try {
    await interaction.deferReply();
    deferred = true;

    const period = interaction.options.getString('period') || 'daily';
    const guildId = interaction.guildId;

    if (!guildId || !interaction.guild) {
      return await interaction.editReply({ content: 'This command can only be used in a server.' });
    }

    const config = await db.guildConfig.findUnique({ where: { guildId } });
    const ping = config?.leaderboardPing === true;

    const today = getTodayDateString();
    const dateLabel =
      period === 'daily'
        ? formatDateLabel(today)
        : period === 'monthly'
          ? formatMonthLabel(today)
          : null;

    const entries = await getLeaderboard(guildId, period, period === 'daily' ? today : undefined);

    if (entries.length === 0) {
      const emptyEmbed = new EmbedBuilder()
        .setColor('#6b7280')
        .setTitle(leaderboardTitle(period, dateLabel))
        .setDescription('No games played yet for this period.\nUse `/lirdle` to start playing!');
      return await interaction.editReply({ embeds: [emptyEmbed] });
    }

    const usernameMap = await fetchUsernameMap(
      interaction.guild,
      entries.map((entry) => entry.userId),
    );
    const embed = buildLeaderboardEmbed({ period, entries, usernameMap, dateLabel, ping });

    const playButton = new ButtonBuilder()
      .setCustomId('play_now')
      .setLabel('Play Now!')
      .setStyle(ButtonStyle.Primary);
    const row = new ActionRowBuilder().addComponents(playButton);

    await interaction.editReply({ embeds: [embed], components: [row] });
  } catch (error) {
    clog(console.error, '[apps/bot/interactions/leaderboard.js] Error:', error);
    if (deferred) {
      await interaction.editReply({ content: 'Failed to fetch leaderboard.' }).catch(() => {});
    }
  }
};
