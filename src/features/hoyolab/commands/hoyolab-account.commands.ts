import { HoyolabCommandDecorator } from './decorators';
import { Injectable, Logger } from '@nestjs/common';
import {
  ActionRowBuilder,
  MessageFlags,
  StringSelectMenuBuilder,
} from 'discord.js';
import type { SlashCommandContext, StringSelectContext } from 'necord';
import { Context, Options, Subcommand, StringSelect } from 'necord';
import { AppCacheService } from '../../../shared/cache';
import { AppHttpService } from '../../../shared/http';
import {
  HoyolabDeleteRemarkDto,
  HoyolabNoteDto,
  HoyolabLinkDto,
  HoyolabNotifyDto,
  HoyolabReminderDto,
  HoyolabSaveTokenDto,
} from '../dto/hoyolab.dto';
import { HoYoLABConstants } from '../hoyolab.constants';
import { HoyolabEmbeds } from '../hoyolab.embeds';
import {
  gameAccountKey,
  HoyolabAccountTakenError,
  HoyolabService,
} from '../hoyolab.service';
import { IHoYoLABGameAccount } from '../types/hoyolab';
import { toV2 } from '../../../shared/components-v2';
import { normalizeHoyolabCookie } from '../utils/cookie-parse';
import { TG_LINK_PREFIX, TG_LINK_TTL_MS } from '../hoyolab.telegram';
import { TelegramService } from '../../../core/telegram';
import {
  IHoyolabRecipient,
  NOTIFY_KIND_LABEL,
  NOTIFY_KINDS,
  resolveVia,
  THoyolabNotifyVia,
} from '../hoyolab.notifier';
import { randomBytes } from 'crypto';
import { STAMINA_LABEL, NOTE_GAMES } from '../hoyolab-reminder.logic';

const VIA_LABEL: Record<THoyolabNotifyVia, string> = {
  discord: 'Discord',
  telegram: 'Telegram',
  both: 'Discord + Telegram',
  none: '🔕 Không gửi (vẫn chạy)',
};

export function notifyRoutesText(
  user: Pick<IHoyolabRecipient, 'notifyVia' | 'notifyChannels'>,
): string {
  return [
    '📬 **Kênh thông báo HoYoLAB**',
    ...NOTIFY_KINDS.map(
      (k) => `- ${NOTIFY_KIND_LABEL[k]}: **${VIA_LABEL[resolveVia(user, k)]}**`,
    ),
  ].join('\n');
}

const gameOf = (a: IHoYoLABGameAccount) =>
  Object.entries(HoYoLABConstants.REDEEM_TARGET).find(
    ([, value]) => value.prefix === a.game_biz.split('_')[0],
  );
const gameName = (a: IHoYoLABGameAccount) => gameOf(a)?.[1].name ?? a.game_biz;

/**
 * Select menu for the game accounts of one HoYoLAB login (save & login).
 * No option is preselected: Discord sends nothing when the selection does not
 * change, so a preselected account could not be submitted on its own.
 */
export function accountSelectRow(
  remark: string,
  gameAccounts: Array<IHoYoLABGameAccount>,
) {
  return new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId('hoyoSelectAccount')
      .setPlaceholder(`Select account for ${remark} (multiple choices)`)
      .setMinValues(1)
      .setMaxValues(gameAccounts.length)
      .addOptions(
        gameAccounts.slice(0, 25).map((gameAccount) => {
          const game = gameOf(gameAccount)?.[0];
          return {
            label: `[${gameAccount.game_uid}] (${gameAccount.nickname}) - Lv. ${gameAccount.level}`,
            description: `${(game || 'Unknown').toUpperCase()} - ${gameAccount.region_name}`,
            value: gameAccountKey(gameAccount),
          };
        }),
      ),
  );
}

export const HOYOLAB_COOKIE_GUIDE = [
  '**Lấy cookie HoYoLAB** (cookie quan trọng là HttpOnly nên `document.cookie` không lấy được):',
  '',
  '**Cách 1 – nhanh nhất (PC, Chrome/Edge):**',
  '1. Đăng nhập <https://www.hoyolab.com> rồi mở trang cá nhân.',
  '2. `F12` → tab **Network** → F5 → bấm một request bất kỳ tới `hoyolab.com`.',
  '3. Ở **Request Headers**, chuột phải dòng `Cookie` → **Copy value** (hoặc chuột phải request → *Copy as cURL*).',
  '4. Dán nguyên văn vào `/hoyolab save cookie:`. Bot tự lọc, chỉ giữ các khoá cần thiết.',
  '',
  '**Cách 2 – extension (PC hoặc Android với Kiwi/Edge):**',
  'Cài *Cookie-Editor*, mở hoyolab.com → Export → **Header String** hoặc **JSON** → dán vào `/hoyolab save`.',
  '',
  'Cần có `cookie_token_v2`, `account_id_v2` (điểm danh, redeem) và `ltoken_v2`, `ltuid_v2` (note, nhắc stamina).',
  'Cookie được mã hoá khi lưu. Đừng đăng xuất HoYoLAB trên trình duyệt đó, vì đăng xuất sẽ làm cookie hết hạn.',
].join('\n');

@Injectable()
@HoyolabCommandDecorator()
export class HoyolabAccountCommands {
  private readonly logger = new Logger(HoyolabAccountCommands.name);

  constructor(
    private readonly hoyolabService: HoyolabService,
    private readonly hoyolabEmbeds: HoyolabEmbeds,
    private readonly cacheService: AppCacheService,
    private readonly httpService: AppHttpService,
    private readonly telegram: TelegramService,
  ) {}

  @Subcommand({ name: 'save', description: 'Save Mihoyo cookie token' })
  public async saveToken(
    @Context() [interaction]: SlashCommandContext,
    @Options() dto: HoyolabSaveTokenDto,
  ) {
    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
    const { remark } = dto;
    const check = normalizeHoyolabCookie(dto.cookie);
    if (!check.ok)
      return interaction.editReply({ content: `❌ ${check.reason}` });
    const { cookie } = check;
    try {
      const res: any = await this.httpService.get(
        HoYoLABConstants.HOYOLAB_GET_USER,
        { headers: { cookie } },
      );
      if (res.data?.retcode === -100 || res.retcode === -100)
        return interaction.editReply({
          content:
            '❌ HoYoLAB báo cookie hết hạn. Đăng nhập lại hoyolab.com rồi copy cookie mới (xem `/hoyolab guide`).',
        });

      await this.cacheService.set(`${interaction.user.id}-hoyolab`, {
        remark,
        cookie,
        listAccounts: res.data?.data?.list || res.data?.list,
      });

      const gameAccounts: Array<IHoYoLABGameAccount> =
        res.data?.data?.list || res.data?.list;

      const rowSelectAccount = accountSelectRow(remark, gameAccounts);

      return interaction.editReply({
        content: `Select account for **${remark}** (multiple choices)`,
        components: [rowSelectAccount],
      });
    } catch (e) {
      this.logger.error('Error fetching Hoyolab user:', e);
      return interaction.editReply({
        content: '❌ Cookie invalid or API error.',
      });
    }
  }

  @StringSelect('hoyoSelectAccount')
  public async handleSelectAccount(
    @Context() [interaction]: StringSelectContext,
  ) {
    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });

    const cachedHoyoInfo = await this.cacheService.get<{
      remark: string;
      cookie: string;
      listAccounts: Array<IHoYoLABGameAccount>;
      app?: { stoken: string; mid: string };
    }>(`${interaction.user.id}-hoyolab`);

    if (!cachedHoyoInfo) {
      return interaction.editReply({
        content: '❌ Session expired or error occurred.',
      });
    }

    await this.cacheService.del(`${interaction.user.id}-hoyolab`);

    const selected: Array<string> = interaction.values;
    const selectedAccounts = cachedHoyoInfo.listAccounts.filter((account) =>
      selected.includes(gameAccountKey(account)),
    );

    let user: Awaited<ReturnType<HoyolabService['saveCredentials']>>;
    try {
      user = await this.hoyolabService.saveCredentials(
        interaction.user.id,
        cachedHoyoInfo.remark,
        cachedHoyoInfo.cookie,
        selectedAccounts,
        cachedHoyoInfo.app,
      );
    } catch (e) {
      if (e instanceof HoyolabAccountTakenError)
        return interaction.editReply({
          content: [
            '❌ Chưa lưu được vì tài khoản game sau đã được người dùng Discord khác liên kết:',
            ...e.accounts.map(
              (a) => `- **${gameName(a)}** · ${a.nickname} · \`${a.game_uid}\``,
            ),
            'Chạy lại lệnh và chỉ chọn các tài khoản game còn lại.',
          ].join('\n'),
        });
      this.logger.error('Failed to save HoYoLAB credentials', e);
      return interaction.editReply({ content: '❌ Failed to save user.' });
    }

    if (!user)
      return interaction.editReply({ content: '❌ Failed to save user.' });

    return interaction.editReply({
      content: `✅ Saved user remark **${cachedHoyoInfo.remark}** for ${user.userId}`,
    });
  }

  @Subcommand({ name: 'info', description: 'Get your HoYoLAB info' })
  public async info(@Context() [interaction]: SlashCommandContext) {
    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
    const user = await this.hoyolabService.getUserInfo(interaction.user.id);
    if (!user)
      return interaction.editReply({
        content: '❌ Account data not found, please save the cookie first.',
      });

    const embed = this.hoyolabEmbeds.info(user as any);
    return interaction.editReply(toV2({ embeds: [embed] }));
  }

  @Subcommand({ name: 'note', description: 'Get HoYoLAB game note' })
  public async note(
    @Context() [interaction]: SlashCommandContext,
    @Options() dto: HoyolabNoteDto,
  ) {
    await interaction.deferReply();
    const user = await this.hoyolabService.getUserInfo(interaction.user.id);
    if (!user)
      return interaction.editReply({
        content: '❌ Account data not found, please save the cookie first.',
      });

    const gameAccounts = user.hoyoUsers
      .map((hoyoUser) =>
        hoyoUser.gameAccounts
          .filter((gameAccount) => gameAccount.game === dto.target)
          .map((gameAccount) =>
            Object.assign(gameAccount, { cookie: hoyoUser.cookieString }),
          ),
      )
      .flat();

    if (gameAccounts.length === 0)
      return interaction.editReply({ content: '❌ No account found.' });

    let notes = await Promise.all(
      gameAccounts.map(async (gameAccount: any) => {
        const { cookie } = gameAccount;
        try {
          const res = await this.hoyolabService.getNote(gameAccount, cookie);
          const noteData = res.data;
          if (noteData) {
            noteData.id = gameAccount.game_uid;
            noteData.nickname = gameAccount.nickname;
          }
          return noteData;
        } catch {
          return null;
        }
      }),
    );

    notes = notes.filter((note) => note !== null);

    if (notes.length === 0)
      return interaction.editReply({
        content: '❌ No note found or API returned empty.',
      });

    const embeds = notes.map((note) =>
      this.hoyolabEmbeds.note(note, dto.target),
    );
    return interaction.editReply(toV2({ embeds }));
  }

  @Subcommand({
    name: 'guide',
    description: 'Cách lấy cookie HoYoLAB nhanh nhất',
  })
  public async guide(@Context() [interaction]: SlashCommandContext) {
    return interaction.reply({
      flags: [MessageFlags.Ephemeral],
      content: HOYOLAB_COOKIE_GUIDE,
    });
  }

  @Subcommand({
    name: 'notify',
    description:
      'Chọn kênh thông báo (Discord/Telegram/cả hai/tắt) cho từng loại',
  })
  public async notify(
    @Context() [interaction]: SlashCommandContext,
    @Options() dto: HoyolabNotifyDto,
  ) {
    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
    const userId = interaction.user.id;
    const kind = dto.type ?? 'all';
    const wantsTelegram = dto.via === 'telegram' || dto.via === 'both';
    if (wantsTelegram && !this.telegram.enabled)
      return interaction.editReply({
        content: '❌ Bot Telegram chưa được bật trên server này.',
      });

    const user = await this.hoyolabService.setNotifyRoute(
      userId,
      kind,
      dto.via,
    );
    if (!user)
      return interaction.editReply({
        content: '❌ Account data not found, please save the cookie first.',
      });

    const lines = [notifyRoutesText(user)];
    if (wantsTelegram && !user.telegramId)
      lines.push(
        '',
        '-# Chưa liên kết Telegram nên tin vẫn gửi qua Discord. Liên kết bằng `/hoyolab link platform:Telegram`.',
      );
    return interaction.editReply({ content: lines.join('\n') });
  }

  @Subcommand({
    name: 'link',
    description: 'Liên kết nền tảng khác (Telegram) với tài khoản này',
  })
  public async link(
    @Context() [interaction]: SlashCommandContext,
    @Options() dto: HoyolabLinkDto,
  ) {
    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
    const userId = interaction.user.id;
    if (!this.telegram.enabled)
      return interaction.editReply({
        content: '❌ Bot Telegram chưa được bật trên server này.',
      });
    const user = await this.hoyolabService.getUserInfo(userId);
    if (!user)
      return interaction.editReply({
        content:
          '❌ Chưa có tài khoản HoYoLAB, lưu cookie bằng `/hoyolab login` hoặc `/hoyolab save` trước.',
      });
    if (dto.action === 'unlink') {
      await this.hoyolabService.unlinkTelegram(userId);
      return interaction.editReply({
        content: user.telegramId
          ? '✅ Đã huỷ liên kết Telegram. Thông báo chuyển về Discord.'
          : 'ℹ️ Tài khoản này chưa liên kết Telegram.',
      });
    }
    const code = randomBytes(4).toString('hex').toUpperCase();
    await this.cacheService.set(
      `${TG_LINK_PREFIX}${code}`,
      userId,
      TG_LINK_TTL_MS,
    );
    const botName = this.telegram.bot?.botInfo?.username;
    return interaction.editReply({
      content: [
        `### 🔗 Liên kết Telegram${user.telegramId ? ' (thay liên kết cũ)' : ''}`,
        `1. Mở chat riêng với bot ${botName ? `<https://t.me/${botName}>` : 'Telegram của Mika3K'}`,
        `2. Gửi \`/hoyolink ${code}\``,
        '-# Mã dùng một lần, hết hạn sau 10 phút. Sau khi liên kết, các lệnh `/status`, `/hoyoroll`, `/characters`, `/endgame`, `/diary` dùng được cả trong group có bot.',
        '-# Liên kết không đổi kênh thông báo; chọn kênh bằng `/hoyolab notify`.',
      ].join('\n'),
    });
  }

  @Subcommand({
    name: 'reminder',
    description: 'Cài đặt nhắc stamina / expedition qua DM',
  })
  public async reminder(
    @Context() [interaction]: SlashCommandContext,
    @Options() dto: HoyolabReminderDto,
  ) {
    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
    if (dto.threshold !== undefined && !dto.game)
      return interaction.editReply({
        content: '❌ Chọn `game` khi đặt `threshold`.',
      });
    const settings = await this.hoyolabService.updateReminderSettings(
      interaction.user.id,
      (cur) => {
        const next = { ...cur, thresholds: { ...cur.thresholds } };
        if (dto.enabled !== undefined) next.enabled = dto.enabled;
        if (dto.expeditions !== undefined) next.expeditions = dto.expeditions;
        if (dto.realmCurrency !== undefined)
          next.realmCurrency = dto.realmCurrency;
        if (dto.autoRedeem !== undefined) next.autoRedeem = dto.autoRedeem;
        if (dto.dailyTasks !== undefined) next.dailyTasks = dto.dailyTasks;
        if (dto.game && dto.threshold !== undefined)
          next.thresholds[dto.game] = dto.threshold || null;
        return next;
      },
    );
    if (!settings)
      return interaction.editReply({
        content: '❌ Account data not found, please save the cookie first.',
      });
    const lines = [
      `🔔 Nhắc nhở: **${settings.enabled ? 'BẬT' : 'TẮT'}** (kiểm tra mỗi 30 phút, gửi DM)`,
      ...NOTE_GAMES.map(
        (g) =>
          `- ${STAMINA_LABEL[g]}: ngưỡng **${settings.thresholds?.[g] || 'max - 10'}**`,
      ),
      `- Expedition / Assignment xong: **${settings.expeditions ? 'BẬT' : 'TẮT'}**`,
      `- Realm Currency đầy: **${settings.realmCurrency ? 'BẬT' : 'TẮT'}**`,
      `- Nhắc nhiệm vụ ngày (trước reset 3 tiếng và 30 phút): **${settings.dailyTasks !== false ? 'BẬT' : 'TẮT'}**`,
      `- Tự nhập code mới (mỗi giờ, không phụ thuộc nút bật/tắt chung): **${settings.autoRedeem !== false ? 'BẬT' : 'TẮT'}**`,
    ];
    return interaction.editReply({ content: lines.join('\n') });
  }

  @Subcommand({
    name: 'delete_remark',
    description: 'Delete HoYoLAB user remark',
  })
  public async deleteRemark(
    @Context() [interaction]: SlashCommandContext,
    @Options() dto: HoyolabDeleteRemarkDto,
  ) {
    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
    try {
      await this.hoyolabService.deleteAccount(interaction.user.id, dto.remark);
      return interaction.editReply({
        content: `✅ User remark **${dto.remark}** has been deleted.`,
      });
    } catch (err: any) {
      return interaction.editReply({
        content: err.message || '❌ Error deleting remark.',
      });
    }
  }
}
