import { HoyolabCommandDecorator } from './decorators';
import { Injectable } from '@nestjs/common';
import { MessageFlags } from 'discord.js';
import type { SlashCommandContext } from 'necord';
import { Context, Options, Subcommand } from 'necord';
import { HoyolabRunJobDto } from '../dto/hoyolab.dto';
import { HoyolabCron } from '../hoyolab.cron';

/** Owner-only: run a scheduled HoYoLAB job now (for testing). */
@Injectable()
@HoyolabCommandDecorator()
export class HoyolabAdminCommands {
  constructor(private readonly cron: HoyolabCron) {}

  @Subcommand({
    name: 'run',
    description: 'Chạy ngay một tác vụ tự động (owner)',
  })
  public async run(
    @Context() [interaction]: SlashCommandContext,
    @Options() dto: HoyolabRunJobDto,
  ) {
    if (interaction.user.id !== process.env.OWNER_ID)
      return interaction.reply({
        content: '❌ Chỉ owner dùng được lệnh này.',
        flags: [MessageFlags.Ephemeral],
      });
    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
    const started = Date.now();
    switch (dto.job) {
      case 'autoRedeem':
        await this.cron.handleAutoRedeem();
        break;
      case 'dailyTasks':
        await this.cron.handleDailyTasks();
        break;
      case 'reminders':
        await this.cron.handleReminders();
        break;
      case 'dailySign':
        await this.cron.handleDailySign();
        break;
    }
    return interaction.editReply({
      content: `✅ Đã chạy \`${dto.job}\` (${Math.round((Date.now() - started) / 1000)}s). Kết quả gửi qua kênh thông báo đã chọn.`,
    });
  }
}
