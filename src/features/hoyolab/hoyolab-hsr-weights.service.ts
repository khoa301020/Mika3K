import { Injectable, Logger } from '@nestjs/common';
import { AppHttpService } from '../../shared/http';
import { IHsrWeights, parseFribbelsScoring } from './hoyolab-relic-score';

/**
 * Per-character HSR substat weights from fribbels/hsr-optimizer (MIT, data
 * read at runtime, nothing vendored). Configs live in
 * src/lib/conditionals/character/<id hundreds>/<Name>.ts with `id: '<id>'`.
 * Folder listings and parsed weights are cached for a day; on failure the
 * caller falls back to HoYoLAB's recommended substats.
 */
const REPO = 'fribbels/hsr-optimizer';
const DIR = 'src/lib/conditionals/character';
const TTL_MS = 24 * 60 * 60 * 1000;

@Injectable()
export class HsrScoringWeights {
  private readonly logger = new Logger(HsrScoringWeights.name);
  private readonly cache = new Map<
    string,
    { at: number; w: IHsrWeights | null }
  >();
  private readonly folders = new Map<string, { at: number; files: string[] }>();

  constructor(private readonly http: AppHttpService) {}

  async get(id: number | string): Promise<IHsrWeights | null> {
    const key = String(id);
    const hit = this.cache.get(key);
    if (hit && Date.now() - hit.at < TTL_MS) return hit.w;
    let w: IHsrWeights | null = null;
    try {
      w = await this.load(key);
    } catch (e) {
      this.logger.warn(`hsr weights ${key}: ${(e as Error)?.message}`);
      if (hit) return hit.w;
    }
    this.cache.set(key, { at: Date.now(), w });
    return w;
  }

  /** Reads the folder's configs, caching every character met on the way. */
  private async load(id: string): Promise<IHsrWeights | null> {
    const folder = `${Math.floor(Number(id) / 100) * 100}`;
    for (const path of await this.list(folder)) {
      const res: any = await this.http.get(
        `https://raw.githubusercontent.com/${REPO}/main/${path}`,
        { timeout: 10000, responseType: 'text' },
      );
      const src = String(res.data ?? '');
      const found = /CharacterConfig = {\s*id: '(\d+)'/.exec(src)?.[1];
      if (!found) continue;
      const w = parseFribbelsScoring(src);
      if (found === id) return w;
      this.cache.set(found, { at: Date.now(), w });
    }
    return null;
  }

  private async list(folder: string): Promise<string[]> {
    const hit = this.folders.get(folder);
    if (hit && Date.now() - hit.at < TTL_MS) return hit.files;
    const res: any = await this.http.get(
      `https://api.github.com/repos/${REPO}/contents/${DIR}/${folder}`,
      { timeout: 10000, headers: { Accept: 'application/vnd.github+json' } },
    );
    const files = (res.data ?? [])
      .filter((f: any) => f.type === 'file' && /\.ts$/.test(f.name))
      .filter((f: any) => !/\.test\.ts$/.test(f.name))
      .map((f: any) => f.path as string);
    this.folders.set(folder, { at: Date.now(), files });
    return files;
  }
}
