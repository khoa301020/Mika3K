import { createCommandGroupDecorator } from 'necord';
import { GUILD_AND_DM } from '../../../shared/utils';
export const MalCommandDecorator = createCommandGroupDecorator({
  name: 'mal',
  contexts: GUILD_AND_DM,
  description: 'MyAnimeList commands',
});
