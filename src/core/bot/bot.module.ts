import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { IntentsBitField, Options, Partials } from 'discord.js';
import { NecordModule } from 'necord';
import { BotGateway } from './bot.gateway';

@Module({
  imports: [
    NecordModule.forRootAsync({
      useFactory: (configService: ConfigService) => ({
        token: configService.get<string>('BOT_TOKEN')!,
        prefix: configService.get<string>('BOT_PREFIX') || '$',
        intents: [
          IntentsBitField.Flags.Guilds,
          IntentsBitField.Flags.GuildMembers,
          IntentsBitField.Flags.GuildMessages,
          IntentsBitField.Flags.GuildMessageReactions,
          IntentsBitField.Flags.GuildVoiceStates,
          IntentsBitField.Flags.MessageContent,
          IntentsBitField.Flags.DirectMessages,
          IntentsBitField.Flags.DirectMessageReactions,
        ],
        partials: [Partials.Channel, Partials.Message],
        // Bound client caches: default message cache is unlimited and
        // presences are never used, which grows heap on a 512 MB instance.
        makeCache: Options.cacheWithLimits({
          ...Options.DefaultMakeCacheSettings,
          MessageManager: 50,
          PresenceManager: 0,
        }),
        sweepers: {
          ...Options.DefaultSweeperSettings,
          messages: { interval: 1800, lifetime: 900 },
        },
      }),
      inject: [ConfigService],
    }),
  ],
  providers: [BotGateway],
  exports: [NecordModule],
})
export class BotModule {}
