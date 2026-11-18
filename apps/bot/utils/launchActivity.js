import { MessageFlags } from 'discord.js';
import { clog } from '@lirdle/logger';

const FALLBACK_MESSAGE =
  'Could not launch Lirdle. Try again, or open it from the Discord Activity menu.';

/**
 * Launch the Lirdle activity from an interaction (slash command, button, or
 * modal submit) using the LAUNCH_ACTIVITY callback, and tell the user when
 * launching fails instead of failing silently.
 *
 * @param {import('discord.js').ChatInputCommandInteraction | import('discord.js').ButtonInteraction} interaction
 * @param {string} logTag - Prefix for log lines, e.g. the caller's file path
 * @returns {Promise<boolean>} Whether the activity was launched
 */
export async function launchLirdleActivity(interaction, logTag) {
  try {
    await interaction.launchActivity();
    clog(console.log, `[${logTag}] User ${interaction.user.id} launched lirdle activity`);
    return true;
  } catch (error) {
    clog(console.error, `[${logTag}] Error launching activity:`, error);
    // Launching can fail when Activities are unavailable for the app or the
    // interaction context, so point the user at another way in.
    if (!interaction.replied && !interaction.deferred) {
      await interaction
        .reply({ content: FALLBACK_MESSAGE, flags: MessageFlags.Ephemeral })
        .catch(() => {});
    }
    return false;
  }
}
