import { launchLirdleActivity } from '../utils/launchActivity.js';

/**
 * Handle the "Play Now!" button used by the leaderboard, status, share and
 * live-dashboard messages. Opens the Lirdle activity for the user.
 * @param {import('discord.js').Client} client
 * @param {import('discord.js').ButtonInteraction} interaction
 */
export const run = async (client, interaction) => {
  if (interaction.customId !== 'play_now') return;
  await launchLirdleActivity(interaction, 'apps/bot/interactions/play_now.js');
};
