import { ProviderHealthService } from './provider-health.service';
import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AppCacheModule } from '../../shared/cache';
import { EmbedModule } from '../../shared/embed';
import { AppHttpModule } from '../../shared/http';
import { PaginationModule } from '../../shared/pagination';
import { DeliveryPreviewScenarios } from './admin-preview/delivery-preview.scenarios';
import { DeliveryTrackerCommandProviders } from './commands';
import { DeliveryTrackerConstants } from './delivery-tracker.constants';
import { DeliveryTrackerCron } from './delivery-tracker.cron';
import { DeliveryTrackerEmbeds } from './delivery-tracker.embeds';
import { DeliveryTrackerHelper } from './delivery-tracker.helper';
import { DeliveryTrackerService } from './delivery-tracker.service';
import { DiscordTrackingNotifier } from './notifiers/discord.notifier';
import { TelegramTrackingNotifier } from './notifiers/telegram.notifier';
import { TRACKING_NOTIFIERS } from './notifiers/tracking-notifier';
import { TrackingNotifierService } from './notifiers/tracking-notifier.service';
import { TelegramTrackCommands } from './telegram/telegram-track.commands';
import { TelegramTrackFormatter } from './telegram/telegram-track.formatter';
import { GhnProvider } from './providers/ghn/ghn.provider';
import { JntProvider } from './providers/jnt/jnt.provider';
import { LexProvider } from './providers/lex/lex.provider';
import { SpxProvider } from './providers/spx/spx.provider';
import {
  DeliveryTracker,
  DeliveryTrackerSchema,
} from './schemas/delivery-tracker.schema';
import { AccountLink, AccountLinkSchema } from './linking/account-link.schema';
import { AccountLinkService } from './linking/account-link.service';
import { CrossPlatformTrackService } from './linking/cross-platform-track.service';
import { TelegramQrHandler } from './telegram/telegram-qr.handler';
import {
  TelegramQrPin,
  TelegramQrPinSchema,
} from './telegram/telegram-qr-pin.schema';
import { TelegramQrPinService } from './telegram/telegram-qr-pin.service';
import { TelegramNotifySettingsService } from './telegram/telegram-notify-settings.service';
import { TelegramTrackerUiService } from './telegram/telegram-tracker-ui.service';
import {
  TelegramChatSettings,
  TelegramChatSettingsSchema,
} from './telegram/telegram-chat-settings.schema';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: DeliveryTracker.name, schema: DeliveryTrackerSchema },
      { name: AccountLink.name, schema: AccountLinkSchema },
      { name: TelegramChatSettings.name, schema: TelegramChatSettingsSchema },
      { name: TelegramQrPin.name, schema: TelegramQrPinSchema },
    ]),
    AppHttpModule,
    AppCacheModule,
    EmbedModule,
    PaginationModule,
  ],
  providers: [
    DeliveryTrackerService,
    DeliveryTrackerHelper,
    DeliveryTrackerEmbeds,
    ...DeliveryTrackerCommandProviders,
    DeliveryTrackerCron,
    DeliveryTrackerConstants,
    DiscordTrackingNotifier,
    TelegramTrackingNotifier,
    {
      provide: TRACKING_NOTIFIERS,
      useFactory: (
        discord: DiscordTrackingNotifier,
        telegram: TelegramTrackingNotifier,
      ) => [discord, telegram],
      inject: [DiscordTrackingNotifier, TelegramTrackingNotifier],
    },
    TrackingNotifierService,
    TelegramTrackFormatter,
    AccountLinkService,
    CrossPlatformTrackService,
    TelegramTrackCommands,
    TelegramTrackerUiService,
    TelegramQrHandler,
    TelegramQrPinService,
    TelegramNotifySettingsService,
    SpxProvider,
    JntProvider,
    GhnProvider,
    LexProvider,
    ProviderHealthService,
    // Registers dashboard scenarios only when the admin dashboard is on.
    DeliveryPreviewScenarios,
  ],
  exports: [DeliveryTrackerService, ProviderHealthService],
})
export class DeliveryTrackerModule {}
