import { createCommandGroupDecorator } from 'necord';
import { GUILD_ONLY } from '../../../shared/utils';
export const NHentaiCommandDecorator = createCommandGroupDecorator({
  name: 'nhentai',
  contexts: GUILD_ONLY,
  description: 'NHentai commands',
});
