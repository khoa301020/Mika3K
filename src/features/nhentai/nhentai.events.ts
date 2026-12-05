import { Injectable, Logger } from '@nestjs/common';
import { Context, On } from 'necord';
import type { ContextOf } from 'necord';
import { ChannelType } from 'discord.js';
import { INHentai, NHentaiService } from './nhentai.service';
import { NotifyChannelService, NotifyType } from '../../shared/notify-channel';
import { toV2 } from '../../shared/components-v2';
import { NHentaiEmbed } from './presenters';
import { findNHentaiCodes, lookupNHentaiCodes } from './nhentai.view';

/** Discord: auto-view codes in NSFW channels that enabled it. */
@Injectable()
export class NHentaiEvents {
  private readonly logger = new Logger(NHentaiEvents.name);

  constructor(
    private readonly nhentaiService: NHentaiService,
    private readonly notifyChannelService: NotifyChannelService,
  ) {}

  @On('messageCreate')
  public async onMessageCreate(
    @Context() [message]: ContextOf<'messageCreate'>,
  ) {
    if (message.author.bot) return;
    if (message.channel.type !== ChannelType.GuildText) return;
    if (!message.channel.nsfw) return;

    const isEnabled = await this.notifyChannelService.isChannelEnabled(
      message.channelId,
      NotifyType.NHENTAI_AUTOVIEW,
    );
    if (!isEnabled) return;
    if (
      process.env.BOT_PREFIX &&
      message.content.startsWith(process.env.BOT_PREFIX)
    )
      return;

    const codes = findNHentaiCodes(message.content);
    if (!codes.length) return;

    let found: INHentai[];
    try {
      await message.channel.sendTyping();
      found = (await lookupNHentaiCodes(this.nhentaiService, codes)).flatMap(
        (r) => (r.status === 'ok' ? [r.gallery] : []),
      );
    } catch (err) {
      this.logger.error('Failed to autoview nHentai codes', err);
      found = [];
    }

    if (!found.length) {
      await message.react('❌').catch(() => {});
      return;
    }

    await message
      .reply(
        toV2({
          embeds: found.map((g) => NHentaiEmbed(g, message.author)),
          allowedMentions: { repliedUser: false },
        }),
      )
      .catch((err) => this.logger.error('Could not send nHentai embeds', err));
  }
}
