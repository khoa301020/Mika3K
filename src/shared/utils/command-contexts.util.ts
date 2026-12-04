import { InteractionContextType } from 'discord.js';

/**
 * Interaction contexts for application commands (replaces the deprecated
 * `dmPermission`). Commands that need a guild (members, per-guild data,
 * NSFW channels) must use GUILD_ONLY so they are hidden in DMs.
 */
export const GUILD_ONLY: readonly InteractionContextType[] = [
  InteractionContextType.Guild,
];

export const GUILD_AND_DM: readonly InteractionContextType[] = [
  InteractionContextType.Guild,
  InteractionContextType.BotDM,
];
