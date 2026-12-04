import { createCommandGroupDecorator } from 'necord';
import { GUILD_AND_DM } from '../../../shared/utils';
export const HoyolabCommandDecorator = createCommandGroupDecorator({
  name: 'hoyolab',
  contexts: GUILD_AND_DM,
  description: 'HoYoLAB commands',
});
