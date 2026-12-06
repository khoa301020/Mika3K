/** One form field of a scenario. The dashboard builds its form from these. */
export interface PreviewField {
  key: string;
  label: string;
  type: 'text' | 'number' | 'select' | 'checkbox' | 'json' | 'textarea';
  options?: string[];
  help?: string;
}

export type PreviewInput = Record<string, unknown>;

export type PreviewPlatform = 'discord' | 'telegram';

/** The bot owner's own chats: the only places a preview may go. */
export interface PreviewDestination {
  discordUserId?: string;
  telegramChatId?: string;
}

/** What the dashboard shows for a dry run, per platform. */
export interface PreviewRender {
  discord?: unknown;
  telegram?: unknown;
}

/**
 * A message the bot can send, with editable sample data. Modules register
 * theirs in AdminPreviewRegistry. render() and send() must not write to the
 * database: on prod the dashboard is read-only.
 */
export interface PreviewScenario {
  /** Unique, e.g. `delivery.update`. */
  id: string;
  module: string;
  label: string;
  description?: string;
  platforms: PreviewPlatform[];
  fields: PreviewField[];
  /** Starting values. `input` holds the current form, to re-seed from a sample. */
  seed(input?: PreviewInput): Promise<PreviewInput>;
  render(input: PreviewInput): Promise<PreviewRender>;
  send(
    input: PreviewInput,
    platforms: PreviewPlatform[],
    to: PreviewDestination,
  ): Promise<void>;
}
