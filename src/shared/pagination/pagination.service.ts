import { Injectable } from '@nestjs/common';
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  CommandInteraction,
  EmbedBuilder,
  Message,
  StringSelectMenuBuilder,
  ComponentType,
  MessageFlags,
  InteractionReplyOptions,
  InteractionEditReplyOptions,
  TextDisplayBuilder,
} from 'discord.js';
import type {
  ButtonInteraction,
  MessageComponentInteraction,
} from 'discord.js';
import {
  embedToContainer,
  MessageRow,
  TextBudget,
  V2TopLevelComponent,
} from '../components-v2';

export interface PaginationPage {
  embeds: EmbedBuilder[];
  content?: string;
  /**
   * Extra action rows for this page (e.g. detail buttons). With the embed
   * layout they only show on single-page results; with the v2 layout they
   * show on every page, next to the navigation row.
   */
  components?: MessageRow[];
}

export type PaginationType = 'button' | 'menu';

/** 'embed' = classic embeds; 'v2' = components v2 containers. */
export type PaginationLayout = 'embed' | 'v2';

const MAX_MENU_OPTIONS = 25;
const NAV_PREFIX = 'pg_';

export interface PaginationOptions {
  type?: PaginationType;
  layout?: PaginationLayout;
  ephemeral?: boolean;
  showStartEnd?: boolean;
  enableExit?: boolean;
  timeout?: number;
  labels?: string[];
}

@Injectable()
export class PaginationService {
  async paginate(
    interaction: CommandInteraction | ButtonInteraction,
    pages: PaginationPage[],
    options: PaginationOptions = {},
  ): Promise<void> {
    const {
      type: requestedType = 'button',
      layout = 'embed',
      ephemeral = true,
      showStartEnd = true,
      enableExit = !ephemeral,
      timeout = 120_000,
      labels,
    } = options;

    if (pages.length === 0) return;

    // A select menu holds at most 25 options; fall back to buttons beyond that.
    const type: PaginationType =
      requestedType === 'menu' && pages.length > MAX_MENU_OPTIONS
        ? 'button'
        : requestedType;

    const isV2 = layout === 'v2';
    const multiPage = pages.length > 1;
    let currentPage = 0;

    const navRow = (): MessageRow =>
      type === 'menu'
        ? this.buildMenuRow(pages, currentPage, labels)
        : this.buildButtonRow(pages, currentPage, showStartEnd, enableExit);

    /** Message body for the current page, with or without navigation. */
    const render = (withNav: boolean) =>
      isV2
        ? {
            components: this.renderV2(
              pages[currentPage],
              withNav && multiPage ? navRow() : undefined,
            ),
            flags: MessageFlags.IsComponentsV2 as const,
          }
        : {
            ...pages[currentPage],
            components:
              withNav && multiPage
                ? [navRow()]
                : multiPage
                  ? []
                  : (pages[currentPage].components ?? []),
          };

    let message: Message;

    if (interaction.replied || interaction.deferred) {
      message = await interaction.editReply(render(true));
    } else {
      const body = render(true);
      const response = await interaction.reply({
        ...(body as InteractionReplyOptions),
        flags: [
          ...(ephemeral ? [MessageFlags.Ephemeral as const] : []),
          ...(isV2 ? [MessageFlags.IsComponentsV2 as const] : []),
        ],
        withResponse: true,
      });
      const replyMessage = response.resource?.message;
      if (!replyMessage) return;
      message = replyMessage;
    }

    if (!multiPage || !(message instanceof Message)) return;

    const collector = message.createMessageComponentCollector({
      time: timeout,
      componentType:
        type === 'menu' ? ComponentType.StringSelect : ComponentType.Button,
      // Only navigation: detail buttons on the same message belong to their
      // own @Button handlers and must not be acknowledged here as well.
      filter: (i: MessageComponentInteraction) =>
        i.customId.startsWith(NAV_PREFIX),
    });

    // eslint-disable-next-line @typescript-eslint/no-misused-promises
    collector.on('collect', async (i: any) => {
      if (i.user.id !== interaction.user.id) {
        await i.reply({
          content: 'This is not your interaction.',
          flags: [MessageFlags.Ephemeral],
        });
        return;
      }

      if (i.isStringSelectMenu?.()) {
        currentPage = parseInt(i.values[0], 10);
      } else {
        switch (i.customId) {
          case 'pg_first':
            currentPage = 0;
            break;
          case 'pg_prev':
            currentPage = Math.max(0, currentPage - 1);
            break;
          case 'pg_next':
            currentPage = Math.min(pages.length - 1, currentPage + 1);
            break;
          case 'pg_last':
            currentPage = pages.length - 1;
            break;
          case 'pg_exit':
            collector.stop('exit');
            await i.update(render(false));
            return;
        }
      }

      await i.update(render(true));
    });

    // eslint-disable-next-line @typescript-eslint/no-misused-promises
    collector.on('end', async (_collected, reason) => {
      if (reason === 'exit') return;
      // Drop the navigation but keep the page. Editing through the
      // interaction also works for ephemeral replies, unlike message.edit.
      await interaction
        .editReply(render(false) as InteractionEditReplyOptions)
        .catch(() => {});
    });
  }

  /**
   * One page as v2 components: optional content line, one container per
   * embed; page rows and the navigation row go in the last container.
   */
  private renderV2(page: PaginationPage, nav?: MessageRow) {
    const budget = new TextBudget();
    const out: V2TopLevelComponent[] = [];
    const rows = [...(page.components ?? []), ...(nav ? [nav] : [])];
    if (page.content) {
      out.push(new TextDisplayBuilder().setContent(budget.take(page.content)));
    }
    page.embeds.forEach((embed, index) => {
      const isLast = index === page.embeds.length - 1;
      out.push(embedToContainer(embed, { budget, rows: isLast ? rows : [] }));
    });
    return out;
  }

  private buildButtonRow(
    pages: PaginationPage[],
    current: number,
    showStartEnd: boolean,
    enableExit: boolean,
  ): ActionRowBuilder<ButtonBuilder> {
    const row = new ActionRowBuilder<ButtonBuilder>();

    if (showStartEnd) {
      row.addComponents(
        new ButtonBuilder()
          .setCustomId('pg_first')
          .setLabel('⏮️')
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(current === 0),
      );
    }

    row.addComponents(
      new ButtonBuilder()
        .setCustomId('pg_prev')
        .setLabel('◀️')
        .setStyle(ButtonStyle.Primary)
        .setDisabled(current === 0),
      new ButtonBuilder()
        .setCustomId('pg_next')
        .setLabel('▶️')
        .setStyle(ButtonStyle.Primary)
        .setDisabled(current === pages.length - 1),
    );

    if (showStartEnd) {
      row.addComponents(
        new ButtonBuilder()
          .setCustomId('pg_last')
          .setLabel('⏩')
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(current === pages.length - 1),
      );
    }

    if (enableExit) {
      row.addComponents(
        new ButtonBuilder()
          .setCustomId('pg_exit')
          .setLabel('❌')
          .setStyle(ButtonStyle.Danger),
      );
    }

    return row;
  }

  private buildMenuRow(
    pages: PaginationPage[],
    current: number,
    labels?: string[],
  ): ActionRowBuilder<StringSelectMenuBuilder> {
    const menu = new StringSelectMenuBuilder()
      .setCustomId('pg_menu')
      .setPlaceholder('Please select...');

    pages.forEach((_, index) => {
      menu.addOptions({
        label: labels?.[index] ?? `Page ${index + 1}`,
        value: index.toString(),
        default: index === current,
      });
    });

    return new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu);
  }
}
