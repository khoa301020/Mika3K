export class SnsEmbedConstants {
  public static readonly BOT_USER_AGENT =
    'Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)';

  public static readonly EMBED_TITLE_LIMIT = 256;
  public static readonly EMBED_DESCRIPTION_LIMIT = 4096;
  public static readonly EMBED_FIELD_NAME_LIMIT = 256;
  public static readonly EMBED_FIELD_VALUE_LIMIT = 1024;
  public static readonly EMBED_AUTHOR_NAME_LIMIT = 256;

  /** Links handled per message, so a pasted list does not flood the channel. */
  public static readonly MAX_LINKS_PER_MESSAGE = 3;
  /** Reaction on a message whose links could not be loaded. */
  public static readonly FAILED_REACTION = '❌' as const;
  /** Telegram allows only a fixed reaction set, without ❌. */
  public static readonly TG_FAILED_REACTION = '🤷' as const;
  public static readonly FETCH_TIMEOUT_MS = 15_000;

  public static readonly NSFW_NOTICE =
    '🔞 Post is marked NSFW: media is only shown in NSFW channels.';

  // Discord upload limits by premium tier (in bytes)
  public static readonly DISCORD_UPLOAD_LIMITS: Record<number, number> = {
    0: 10 * 1024 * 1024,
    1: 25 * 1024 * 1024,
    2: 50 * 1024 * 1024,
    3: 100 * 1024 * 1024,
  };
}
