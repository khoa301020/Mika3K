import { createCommandGroupDecorator } from 'necord';
import { GUILD_AND_DM } from '../../../shared/utils';
export const NovelCommandDecorator = createCommandGroupDecorator({
  name: 'novel',
  contexts: GUILD_AND_DM,
  description: 'Novel commands',
});
