import { Injectable, Logger } from '@nestjs/common';
import { Context, type ContextOf, Once } from 'necord';
import { setElementEmojis } from './hoyolab-characters.view';

/**
 * Element icons as the bot's own application emojis (no server needed,
 * usable in DMs and select menus). On start the bot lists its emojis,
 * uploads any missing icon once, then hands the ids to the views; until
 * then (or if Discord refuses) the views keep Unicode emojis.
 */
const GI = 'https://gi.yatta.moe/assets/UI/UI_Buff_Element_';
const HSR =
  'https://raw.githubusercontent.com/Mar-7th/StarRailRes/master/icon/element/';

/** HoYoLAB element key (lowercase) → [emoji name, icon URL]. */
export const ELEMENT_ICONS: Record<string, [string, string]> = {
  pyro: ['gi_pyro', `${GI}Fire.png`],
  hydro: ['gi_hydro', `${GI}Water.png`],
  anemo: ['gi_anemo', `${GI}Wind.png`],
  electro: ['gi_electro', `${GI}Electric.png`],
  dendro: ['gi_dendro', `${GI}Grass.png`],
  cryo: ['gi_cryo', `${GI}Ice.png`],
  geo: ['gi_geo', `${GI}Rock.png`],
  fire: ['hsr_fire', `${HSR}Fire.png`],
  ice: ['hsr_ice', `${HSR}Ice.png`],
  wind: ['hsr_wind', `${HSR}Wind.png`],
  lightning: ['hsr_lightning', `${HSR}Thunder.png`],
  physical: ['hsr_physical', `${HSR}Physical.png`],
  quantum: ['hsr_quantum', `${HSR}Quantum.png`],
  imaginary: ['hsr_imaginary', `${HSR}Imaginary.png`],
};

@Injectable()
export class HoyolabEmojiService {
  private readonly logger = new Logger(HoyolabEmojiService.name);

  @Once('clientReady')
  async onReady(@Context() [client]: ContextOf<'clientReady'>) {
    await this.sync(client).catch((e) =>
      this.logger.warn(`element emojis: ${(e as Error)?.message}`),
    );
  }

  // Structural type: necord and discord.js may resolve different Client typings.
  async sync(client: { application: any }) {
    const app = client.application;
    if (!app) return;
    const have = await app.emojis.fetch();
    const map: Record<string, { id: string; name: string }> = {};
    let added = 0;
    for (const [element, [name, url]] of Object.entries(ELEMENT_ICONS)) {
      let emoji = have.find((e: any) => e.name === name);
      if (!emoji)
        try {
          emoji = await app.emojis.create({ attachment: url, name });
          added++;
        } catch (e) {
          this.logger.warn(`emoji ${name}: ${(e as Error)?.message}`);
          continue;
        }
      map[element] = { id: emoji.id, name };
    }
    setElementEmojis(map);
    this.logger.log(
      `Element emojis ready: ${Object.keys(map).length}/${Object.keys(ELEMENT_ICONS).length}${added ? ` (${added} uploaded)` : ''}`,
    );
  }
}
