import { Injectable, Logger } from '@nestjs/common';
import type { SlashCommandContext } from 'necord';
import {
  Context,
  createCommandGroupDecorator,
  NumberOption,
  Options,
  StringOption,
  Subcommand,
} from 'necord';
import { GUILD_AND_DM } from '../../shared/utils';
import { discordView } from './reminder.format';
import { MAX_PER_USER, ReminderService } from './reminder.service';
import { parseWhen } from './reminder-time';
import type { ReminderRepeat } from './reminder-time';

const RemindCommand = createCommandGroupDecorator({
  name: 'remind',
  contexts: GUILD_AND_DM,
  description: 'Nhắc việc',
});

export class RemindSetDto {
  @StringOption({
    name: 'when',
    description: 'Khi nào: 10m, 2h, 20:30, mai 9h, thứ 6 8h, 25/12 8h tối',
    required: true,
  })
  when: string;

  @StringOption({
    name: 'message',
    description: 'Nhắc gì',
    required: true,
    max_length: 500,
  })
  message: string;

  @StringOption({
    name: 'repeat',
    description: 'Lặp lại',
    required: false,
    choices: [
      { name: 'Hằng ngày', value: 'daily' },
      { name: 'Hằng tuần', value: 'weekly' },
    ],
  })
  repeat?: ReminderRepeat;
}

export class RemindDeleteDto {
  @NumberOption({
    name: 'number',
    description: 'Số thứ tự trong /remind list',
    required: true,
    min_value: 1,
  })
  number: number;
}

@Injectable()
@RemindCommand()
export class ReminderCommands {
  private readonly logger = new Logger(ReminderCommands.name);

  constructor(private readonly reminders: ReminderService) {}

  @Subcommand({ name: 'set', description: 'Hẹn giờ nhắc việc' })
  async set(
    @Context() [interaction]: SlashCommandContext,
    @Options() dto: RemindSetDto,
  ) {
    const when = parseWhen(dto.when);
    if (!when) {
      return interaction.reply(
        discordView.error(`Không hiểu thời gian \`${dto.when}\`.`, true),
      );
    }
    if (dto.repeat) when.repeat = dto.repeat;
    try {
      const res = await this.reminders.create({
        platform: 'discord',
        userId: interaction.user.id,
        channelId: interaction.channelId ?? undefined,
        guildId: interaction.guildId ?? undefined,
        message: dto.message,
        when,
      });
      if (!res.ok) {
        return interaction.reply(
          discordView.error(
            res.reason === 'limit'
              ? `Tối đa ${MAX_PER_USER} nhắc việc. Xoá bớt bằng \`/remind delete\`.`
              : 'Nội dung trống.',
          ),
        );
      }
      return interaction.reply(discordView.created(res.reminder));
    } catch (err) {
      this.logger.error('Error in /remind set:', err);
      return interaction.reply(discordView.error('Có lỗi xảy ra.'));
    }
  }

  @Subcommand({ name: 'list', description: 'Xem các nhắc việc của bạn' })
  async list(@Context() [interaction]: SlashCommandContext) {
    const items = await this.reminders.list('discord', interaction.user.id);
    return interaction.reply(discordView.list(items));
  }

  @Subcommand({ name: 'delete', description: 'Xoá một nhắc việc' })
  async delete(
    @Context() [interaction]: SlashCommandContext,
    @Options() dto: RemindDeleteDto,
  ) {
    const removed = await this.reminders.removeAt(
      'discord',
      interaction.user.id,
      Math.floor(dto.number),
    );
    return interaction.reply(
      removed
        ? discordView.deleted(removed)
        : discordView.error('Không có nhắc việc số đó. Xem `/remind list`.'),
    );
  }
}
