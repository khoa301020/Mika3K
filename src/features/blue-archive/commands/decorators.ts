import { createCommandGroupDecorator } from 'necord';
import { GUILD_AND_DM } from '../../../shared/utils';
export const BuruakaCommandDecorator = createCommandGroupDecorator({
  name: 'buruaka',
  contexts: GUILD_AND_DM,
  description: 'Blue Archive commands',
});
