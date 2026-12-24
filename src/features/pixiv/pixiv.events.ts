import { Injectable, Logger } from '@nestjs/common';
import { Context, On } from 'necord';
import type { ContextOf } from 'necord';
import { ChannelType, Client, MessageFlags } from 'discord.js';
import { AppHttpService } from '../../shared/http';
import { AutoEmbedSettingsService } from '../sns-embed/auto-embed.settings';
import { allowsNsfw } from '../sns-embed/sns-embed.nsfw';
import { PixivConstants } from './pixiv.constants';
import {
  phixivCard,
  phixivPageUrls,
  PixivIllustMessage,
  pixivImageUrls,
} from './pixiv.embeds';
import { FxSnsMessage } from '../sns-embed/sns-embed.embeds';
import { SnsEmbedConstants } from '../sns-embed/sns-embed.constants';
import type { IFxEmbed } from '../sns-embed/types';
import type { IPixivAjaxResponse, IPixivIllust, IPixivPage } from './types';

@Injectable()
export class PixivEvents {
  private readonly logger = new Logger(PixivEvents.name);

  constructor(
    private readonly httpService: AppHttpService,
    private readonly client: Client,
    private readonly autoEmbed: AutoEmbedSettingsService,
  ) {}

  /** Illust + its pages, or null if pixiv refuses (deleted, login-only, ...). */
  async fetchIllust(id: string): Promise<{
    illust: IPixivIllust;
    pages: IPixivPage[];
    images: string[];
  } | null> {
    const get = async <T>(url: string) =>
      (
        await this.httpService.get<IPixivAjaxResponse<T>>(url, {
          headers: PixivConstants.API_HEADERS,
          timeout: 15_000,
          validateStatus: (s) => s < 500,
        })
      ).data;
    const res = await get<IPixivIllust>(PixivConstants.ILLUST_API(id));
    if (!res || res.error || !res.body?.illustId) return null;
    let pages: IPixivPage[] = [];
    if (res.body.pageCount > 1) {
      const p = await get<IPixivPage[]>(PixivConstants.PAGES_API(id)).catch(
        () => null,
      );
      if (p && !p.error && Array.isArray(p.body)) pages = p.body;
    }
    let images = pixivImageUrls(res.body, pages);
    // Login-only (R-18) works: the API hides the images, phixiv has them.
    if (!images.length) {
      const html = await this.httpService
        .get<string>(PixivConstants.PHIXIV_PAGE(id), {
          headers: { 'User-Agent': SnsEmbedConstants.BOT_USER_AGENT },
          responseType: 'text',
          timeout: 15_000,
        })
        .then((r) => r.data)
        .catch(() => '');
      images = phixivPageUrls(html, res.body.pageCount);
    }
    return { illust: res.body, pages, images };
  }

  /** Backup source: phixiv's artwork page (see phixivCard). */
  async fetchPhixiv(id: string): Promise<IFxEmbed | null> {
    try {
      const res = await this.httpService.get<string>(
        PixivConstants.PHIXIV_PAGE(id),
        {
          headers: { 'User-Agent': SnsEmbedConstants.BOT_USER_AGENT },
          responseType: 'text',
          timeout: 15_000,
        },
      );
      return phixivCard(res.data, id);
    } catch {
      return null;
    }
  }

  @On('messageCreate')
  public async onPixivMessage(
    @Context() [message]: ContextOf<'messageCreate'>,
  ) {
    if (message.author.bot) return;
    const type = message.channel.type;
    if (
      type !== ChannelType.GuildText &&
      type !== ChannelType.PublicThread &&
      type !== ChannelType.PrivateThread
    )
      return;

    const illustId = message.content.match(
      PixivConstants.PIXIV_ILLUST_URL_REGEX,
    )?.[1];
    if (!illustId) return;
    if (!(await this.autoEmbed.isEnabled(message.channel))) return;

    try {
      if ('sendTyping' in message.channel)
        await message.channel.sendTyping().catch(() => {});

      const result = await this.fetchIllust(illustId).catch(() => null);
      if (!result) {
        const card = await this.fetchPhixiv(illustId);
        if (!card) return;
        const nsfwAllowed = allowsNsfw(message.channel);
        await message.suppressEmbeds(true).catch(() => {});
        await message.reply({
          components: FxSnsMessage(
            nsfwAllowed ? card : { ...card, images: [] },
            this.client,
            {
              warning: nsfwAllowed ? undefined : SnsEmbedConstants.NSFW_NOTICE,
            },
          ),
          flags: MessageFlags.IsComponentsV2,
          allowedMentions: { repliedUser: false },
        });
        return;
      }

      const hideMedia =
        result.illust.xRestrict !== PixivConstants.PIXIV_SAFE_VALUE &&
        !allowsNsfw(message.channel);

      await message.suppressEmbeds(true).catch(() => {});
      await message.reply({
        components: PixivIllustMessage(result.illust, result.pages, {
          client: this.client,
          hideMedia,
          images: result.images,
        }),
        flags: MessageFlags.IsComponentsV2,
        allowedMentions: { repliedUser: false },
      });
    } catch (err) {
      this.logger.error('Pixiv embed error', err);
    }
  }
}
