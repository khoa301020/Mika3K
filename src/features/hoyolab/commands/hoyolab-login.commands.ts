import { HoyolabCommandDecorator } from './decorators';
import { Injectable, Logger } from '@nestjs/common';
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  LabelBuilder,
  MessageFlags,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
} from 'discord.js';
import type { ModalSubmitInteraction } from 'discord.js';
import { randomBytes } from 'crypto';
import type { ButtonContext, SlashCommandContext } from 'necord';
import { Button, Context, Modal, Options, Subcommand } from 'necord';
import { AppCacheService } from '../../../shared/cache';
import { AppHttpService } from '../../../shared/http';
import { HoyolabLoginDto } from '../dto/hoyolab.dto';
import {
  aigisHeaderValue,
  buildCookieFromTokens,
  HoyolabAuthService,
  IActionTicket,
  IEncryptedLogin,
  newDeviceId,
  TAppLoginResult,
} from '../hoyolab-auth.service';
import { HoYoLABConstants } from '../hoyolab.constants';
import {
  captchaBaseUrl,
  captchaKey,
  captchaResultKey,
  CAPTCHA_TTL_MS,
  ICaptchaChallenge,
} from '../hoyolab-captcha.controller';
import type { IHoYoLABGameAccount } from '../types/hoyolab';
import { accountSelectRow } from './hoyolab-account.commands';

const LOGIN_TTL_MS = 10 * 60 * 1000;

interface ILoginState {
  remark: string;
  /** RSA-encrypted with HoYoverse's public key; the bot cannot read them. */
  creds?: IEncryptedLogin;
  deviceId: string;
  ticket?: IActionTicket;
  /** Pending captcha: link token + aigis session id. */
  captcha?: { token: string; sessionId: string };
}

/**
 * `/hoyolab login`: email + password → stoken (app login), so the bot can
 * renew cookie_token_v2 for redeeming by itself. The password is encrypted
 * with HoYoverse's RSA key as soon as the form arrives and is never stored.
 */
@Injectable()
@HoyolabCommandDecorator()
export class HoyolabLoginCommands {
  private readonly logger = new Logger(HoyolabLoginCommands.name);

  constructor(
    private readonly auth: HoyolabAuthService,
    private readonly cache: AppCacheService,
    private readonly http: AppHttpService,
  ) {}

  private key(userId: string) {
    return `${userId}-hoyolab-login`;
  }

  @Subcommand({
    name: 'login',
    description:
      'Đăng nhập bằng email/mật khẩu để bot tự làm mới cookie (tự redeem lâu dài)',
  })
  public async login(
    @Context() [interaction]: SlashCommandContext,
    @Options() dto: HoyolabLoginDto,
  ) {
    await this.cache.set<ILoginState>(
      this.key(interaction.user.id),
      { remark: dto.remark, deviceId: newDeviceId() },
      LOGIN_TTL_MS,
    );
    const modal = new ModalBuilder()
      .setCustomId('hoyoLoginForm')
      .setTitle(`Đăng nhập HoYoLAB · ${dto.remark}`.slice(0, 45));
    modal.addLabelComponents(
      new LabelBuilder()
        .setLabel('Email / username HoYoverse')
        .setTextInputComponent(
          new TextInputBuilder()
            .setCustomId('account')
            .setStyle(TextInputStyle.Short)
            .setRequired(true),
        ),
      new LabelBuilder()
        .setLabel('Mật khẩu')
        .setDescription('Mã hoá ngay khi gửi, bot không lưu mật khẩu.')
        .setTextInputComponent(
          new TextInputBuilder()
            .setCustomId('password')
            .setStyle(TextInputStyle.Short)
            .setRequired(true),
        ),
    );
    await interaction.showModal(modal);
  }

  @Modal('hoyoLoginForm')
  public async onLoginForm(@Context() [interaction]: [ModalSubmitInteraction]) {
    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
    const state = await this.cache.get<ILoginState>(
      this.key(interaction.user.id),
    );
    if (!state)
      return interaction.editReply({
        content: '❌ Phiên đăng nhập đã hết hạn, chạy lại `/hoyolab login`.',
      });
    state.creds = this.auth.encrypt(
      interaction.fields.getTextInputValue('account').trim(),
      interaction.fields.getTextInputValue('password'),
    );
    await this.cache.set(this.key(interaction.user.id), state, LOGIN_TTL_MS);
    const result = await this.auth.appLogin(state.creds, state.deviceId);
    return this.handleResult(interaction, state, result);
  }

  @Button('hoyoLoginCode')
  public async onCodeButton(@Context() [interaction]: ButtonContext) {
    const modal = new ModalBuilder()
      .setCustomId('hoyoLoginCodeForm')
      .setTitle('Mã xác minh email');
    modal.addLabelComponents(
      new LabelBuilder()
        .setLabel('Mã trong email HoYoverse')
        .setTextInputComponent(
          new TextInputBuilder()
            .setCustomId('code')
            .setStyle(TextInputStyle.Short)
            .setMinLength(4)
            .setMaxLength(10)
            .setRequired(true),
        ),
    );
    await interaction.showModal(modal);
  }

  @Button('hoyoLoginResend')
  public async onResend(@Context() [interaction]: ButtonContext) {
    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
    const state = await this.cache.get<ILoginState>(
      this.key(interaction.user.id),
    );
    if (!state?.ticket)
      return interaction.editReply({ content: '❌ Phiên đã hết hạn.' });
    const code = await this.auth.sendEmailCode(state.ticket);
    return interaction.editReply({
      content:
        code === 0
          ? '📧 Đã gửi lại mã.'
          : `❌ Không gửi lại được mã (retcode ${code}).`,
    });
  }

  @Modal('hoyoLoginCodeForm')
  public async onCodeForm(@Context() [interaction]: [ModalSubmitInteraction]) {
    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
    const state = await this.cache.get<ILoginState>(
      this.key(interaction.user.id),
    );
    if (!state?.creds || !state.ticket)
      return interaction.editReply({
        content: '❌ Phiên đăng nhập đã hết hạn, chạy lại `/hoyolab login`.',
      });
    const verify = await this.auth.verifyEmailCode(
      state.ticket,
      interaction.fields.getTextInputValue('code'),
    );
    if (verify.retcode !== 0)
      return interaction.editReply({
        content: `❌ Mã không đúng hoặc đã hết hạn (${verify.retcode}: ${verify.message}).`,
        components: [this.codeButtons()],
      });
    const result = await this.auth.appLogin(
      state.creds,
      state.deviceId,
      state.ticket,
    );
    return this.handleResult(interaction, state, result);
  }

  @Button('hoyoLoginCaptchaDone')
  public async onCaptchaDone(@Context() [interaction]: ButtonContext) {
    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
    const state = await this.cache.get<ILoginState>(
      this.key(interaction.user.id),
    );
    if (!state?.creds || !state.captcha)
      return interaction.editReply({
        content: '❌ Phiên đăng nhập đã hết hạn, chạy lại `/hoyolab login`.',
      });
    const result = await this.cache.get<Record<string, string>>(
      captchaResultKey(state.captcha.token),
    );
    if (!result)
      return interaction.editReply({
        content:
          '🧩 Chưa thấy kết quả captcha. Giải xong trên trang rồi bấm lại.',
      });
    const { token, sessionId } = state.captcha;
    state.captcha = undefined;
    await this.cache.del(captchaKey(token));
    await this.cache.del(captchaResultKey(token));
    this.logger.log(
      `captcha result: ${Object.entries(result)
        .map(([k, v]) => `${k}(${v.length})`)
        .join(', ')}`,
    );
    const login = await this.auth.appLogin(
      state.creds,
      state.deviceId,
      state.ticket,
      aigisHeaderValue(sessionId, result),
    );
    return this.handleResult(interaction, state, login);
  }

  private codeButtons() {
    return new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId('hoyoLoginCode')
        .setLabel('Nhập mã email')
        .setStyle(ButtonStyle.Primary),
      new ButtonBuilder()
        .setCustomId('hoyoLoginResend')
        .setLabel('Gửi lại mã')
        .setStyle(ButtonStyle.Secondary),
    );
  }

  private async handleResult(
    interaction: ModalSubmitInteraction | ButtonContext[0],
    state: ILoginState,
    result: TAppLoginResult,
  ) {
    const userId = interaction.user.id;
    switch (result.kind) {
      case 'email':
        state.ticket = result.ticket;
        await this.cache.set(this.key(userId), state, LOGIN_TTL_MS);
        return interaction.editReply({
          content:
            '📧 HoYoverse đã gửi mã xác minh tới email của bạn. Bấm **Nhập mã email** khi nhận được (mã hết hạn sau vài phút).',
          components: [this.codeButtons()],
        });
      case 'captcha': {
        const base = captchaBaseUrl();
        if (!result.aigis || !base) {
          await this.cache.del(this.key(userId));
          return interaction.editReply({
            content:
              '🧩 HoYoverse yêu cầu captcha nhưng bot không mở được trang giải (thiếu dữ liệu captcha hoặc URL công khai). Dùng `/hoyolab save` (cookie) như cũ.',
          });
        }
        const token = randomBytes(18).toString('base64url');
        await this.cache.set<ICaptchaChallenge>(
          captchaKey(token),
          { userId, aigis: result.aigis },
          CAPTCHA_TTL_MS,
        );
        state.captcha = { token, sessionId: result.aigis.session_id };
        await this.cache.set(this.key(userId), state, LOGIN_TTL_MS);
        return interaction.editReply({
          content:
            '🧩 HoYoverse yêu cầu giải captcha. Mở link, giải xong rồi quay lại bấm **Tôi đã giải xong** (link hết hạn sau 10 phút).',
          components: [
            new ActionRowBuilder<ButtonBuilder>().addComponents(
              new ButtonBuilder()
                .setLabel('Mở captcha')
                .setStyle(ButtonStyle.Link)
                .setURL(`${base}/api/hoyolab-captcha/${token}`),
              new ButtonBuilder()
                .setCustomId('hoyoLoginCaptchaDone')
                .setLabel('Tôi đã giải xong')
                .setStyle(ButtonStyle.Success),
            ),
          ],
        });
      }
      case 'error':
        await this.cache.del(this.key(userId));
        return interaction.editReply({
          content: `❌ Đăng nhập thất bại (${result.retcode}): ${result.message}`,
        });
      case 'ok':
        break;
    }

    await this.cache.del(this.key(userId));
    try {
      const tokens = await this.auth.tokensByStoken(result.stoken, result.mid);
      if (!tokens.cookieToken || !tokens.ltoken)
        throw new Error('getBySToken không trả đủ token');
      const cookie = buildCookieFromTokens(result.aid, result.mid, tokens);
      const res: any = await this.http.get(HoYoLABConstants.HOYOLAB_GET_USER, {
        headers: { cookie },
      });
      const list: IHoYoLABGameAccount[] = res.data?.data?.list ?? [];
      if (!list.length)
        return interaction.editReply({
          content: '❌ Đăng nhập được nhưng không thấy tài khoản game nào.',
        });
      await this.cache.set(`${userId}-hoyolab`, {
        remark: state.remark,
        cookie,
        listAccounts: list,
        app: { stoken: result.stoken, mid: result.mid },
      });
      return interaction.editReply({
        content: `✅ Đăng nhập thành công. Chọn tài khoản cho **${state.remark}**:`,
        components: [accountSelectRow(state.remark, list)],
      });
    } catch (e) {
      this.logger.warn(`login finish: ${(e as Error)?.message}`);
      return interaction.editReply({
        content: `❌ Đăng nhập được nhưng lấy cookie thất bại: ${(e as Error)?.message}`,
      });
    }
  }
}
