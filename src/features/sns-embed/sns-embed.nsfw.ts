import { Channel, ChannelType } from 'discord.js';

/**
 * Whether NSFW media may be shown here: NSFW text channels, threads of one,
 * and DMs (the user's own space). Anything unknown counts as safe-for-work.
 */
export function allowsNsfw(channel: Channel | null | undefined): boolean {
  if (!channel) return false;
  if (channel.type === ChannelType.DM) return true;
  if ('nsfw' in channel && channel.nsfw) return true;
  if (channel.isThread())
    return Boolean(
      channel.parent && 'nsfw' in channel.parent && channel.parent.nsfw,
    );
  return false;
}
