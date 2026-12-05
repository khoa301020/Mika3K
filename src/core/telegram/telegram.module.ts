import { Global, Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { TelegramService } from './telegram.service';
import { TelegramUser, TelegramUserSchema } from './telegram-user.schema';

@Global()
@Module({
  imports: [
    MongooseModule.forFeature([
      { name: TelegramUser.name, schema: TelegramUserSchema },
    ]),
  ],
  providers: [TelegramService],
  exports: [TelegramService],
})
export class TelegramModule {}
