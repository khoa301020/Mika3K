import { Injectable, Logger } from '@nestjs/common';
import {
  AttachmentBuilder,
  MessageFlags,
  MessageReplyOptions,
} from 'discord.js';
import { Client } from 'discord.js';
import { AppHttpService } from '../../shared/http';
import { SnsEmbedConstants } from './sns-embed.constants';
import { FxSnsMessage } from './sns-embed.embeds';
import { SnsLink } from './providers';
import { isErrorPage } from './providers/fallback';
import { IFxEmbed, SnsFetcher } from './types';

@Injectable()
export class SnsEmbedService implements SnsFetcher {
  private readonly logger = new Logger(SnsEmbedService.name);

  constructor(
    private readonly httpService: AppHttpService,
    private readonly client: Client,
  ) {}

  async json<T = any>(
    url: string,
    headers?: Record<string, string>,
  ): Promise<T> {
    const res = await this.httpService.get<T>(url, {
      headers,
      timeout: SnsEmbedConstants.FETCH_TIMEOUT_MS,
      validateStatus: (s) => s < 500, // fxtwitter answers 404 with JSON
    });
    return res.data;
  }

  async html(url: string): Promise<string> {
    const res = await this.httpService.get<string>(url, {
      timeout: SnsEmbedConstants.FETCH_TIMEOUT_MS,
      headers: { 'User-Agent': SnsEmbedConstants.BOT_USER_AGENT },
      responseType: 'text',
    });
    return res.data;
  }

  async resolve(link: SnsLink): Promise<IFxEmbed | null> {
    try {
      const data = await link.provider.resolve(link.url, this);
      return data && !isErrorPage(data) ? data : null;
    } catch (err) {
      this.logger.warn(
        `${link.provider.name} fetch failed for ${link.url}: ${(err as Error).message}`,
      );
      return null;
    }
  }

  /**
   * The reply for one resolved post: videos under the upload limit are
   * attached; NSFW posts lose their media outside NSFW channels.
   */
  async buildReply(
    data: IFxEmbed,
    {
      premiumTier = 0,
      nsfwAllowed,
    }: { premiumTier?: number; nsfwAllowed: boolean },
  ): Promise<MessageReplyOptions> {
    const hideMedia = Boolean(data.nsfw) && !nsfwAllowed;
    const warnings: string[] = [];
    let files: AttachmentBuilder[] = [];
    let videoUrls: string[] = [];
    let videoRefs: string[] = [];

    if (hideMedia) {
      warnings.push(SnsEmbedConstants.NSFW_NOTICE);
    } else if (data.videos?.length) {
      const limit =
        SnsEmbedConstants.DISCORD_UPLOAD_LIMITS[premiumTier] ??
        SnsEmbedConstants.DISCORD_UPLOAD_LIMITS[0];
      const checked = await Promise.all(
        data.videos.map(async (video, i) =>
          (await this.checkVideoSize(video)) <= limit
            ? new AttachmentBuilder(video).setName(
                `${data.source}-${i + 1}.mp4`,
              )
            : null,
        ),
      );
      files = checked.filter((v): v is AttachmentBuilder => v !== null);
      // Too big for an upload (or size unknown): Discord streams it from
      // the URL instead, like the link-fixer sites do.
      videoUrls = data.videos.filter((_, i) => checked[i] === null);
      videoRefs = data.videos.map((url, i) =>
        checked[i] ? `attachment://${checked[i].name}` : url,
      );
    }

    return {
      components: FxSnsMessage(
        hideMedia ? { ...data, images: [], videos: [] } : data,
        this.client,
        {
          attachmentNames: files.map((f) => f.name ?? ''),
          videoUrls,
          videoRefs,
          warning: warnings.join('\n') || undefined,
        },
      ),
      flags: MessageFlags.IsComponentsV2,
      allowedMentions: { repliedUser: false, parse: [] },
      files,
    };
  }

  /** Size in bytes from a HEAD request; unknown sizes count as too big. */
  async checkVideoSize(url: string): Promise<number> {
    try {
      const res = await fetch(url, {
        method: 'HEAD',
        headers: { 'User-Agent': SnsEmbedConstants.BOT_USER_AGENT },
        redirect: 'follow',
      });
      const len = parseInt(res.headers.get('content-length') || '', 10);
      return res.ok && len > 0 ? len : Infinity;
    } catch {
      return Infinity;
    }
  }
}
