import {
  cleanStreamingUrl,
  recommendationsEmbed,
  relationsEmbed,
  streamingEmbed,
} from '../../src/features/mal/mal.links';
import {
  MalService,
  TENRAI_MIN_GAP_MS,
} from '../../src/features/mal/mal.service';
import { fixtureJson } from './helpers';

const user = {
  username: 'me',
  displayAvatarURL: () => 'https://cdn.example/a.png',
} as any;

/** Recorded Tenrai answers for Frieren (MAL 52991). */
const relations = fixtureJson('tenrai/anime-relations.json').data;
const streaming = fixtureJson('tenrai/anime-streaming.json').data;
const recs = fixtureJson('tenrai/anime-recommendations.json').data;

describe('Tenrai link embeds', () => {
  it('lists relations with links and MAL ids', () => {
    const d = relationsEmbed(relations, 'anime', '52991', user).toJSON();
    expect(d.url).toBe('https://myanimelist.net/anime/52991');
    expect(d.description).toContain('**Sequel**');
    expect(d.description).toContain(
      '[Sousou no Frieren 2nd Season](https://myanimelist.net/anime/59978/Sousou_no_Frieren_2nd_Season)',
    );
    expect(d.description).toContain('`59978`');
  });

  it('unwraps JustWatch trackers and affiliate redirects', () => {
    const byName = Object.fromEntries(
      streaming.map((s: any) => [s.name, cleanStreamingUrl(s.url)]),
    );
    expect(byName.Netflix).toBe('https://www.netflix.com/title/81726714');
    expect(byName.Crunchyroll).toBe(
      'https://www.crunchyroll.com/watch/GE00324920ARSA',
    );
    expect(cleanStreamingUrl('https://www.hulu.com/x')).toBe(
      'https://www.hulu.com/x',
    );
    expect(cleanStreamingUrl('not a url')).toBe('not a url');
  });

  it('keeps the streaming list short enough for one embed', () => {
    const d = streamingEmbed(streaming, '52991', user).toJSON();
    expect(d.description!.length).toBeLessThanOrEqual(4000);
    expect(d.description).not.toContain('click.justwatch.com');
    expect(d.description).toContain('[Netflix](https://www.netflix.com/');
  });

  it('caps recommendations and shows votes', () => {
    const d = recommendationsEmbed(recs, 'anime', '52991', user, 5).toJSON();
    const lines = d.description!.split('\n');
    expect(lines).toHaveLength(5);
    expect(lines[0]).toContain(recs[0].entry.title);
    expect(lines[0]).toContain(`${recs[0].votes} lượt`);
  });

  it('cuts long lists before 4000 chars with a remainder note', () => {
    const many = Array.from({ length: 300 }, (_, i) => ({
      name: `Service ${i}`,
      url: `https://example.com/${'x'.repeat(40)}/${i}`,
    }));
    const d = streamingEmbed(many, '1', user).toJSON();
    expect(d.description!.length).toBeLessThanOrEqual(4000);
    expect(d.description).toMatch(/… và \d+ dịch vụ nữa$/);
  });
});

describe('MalService rate limit', () => {
  const ok = { data: { data: [] } };

  it('spaces requests at least the minimum gap apart', async () => {
    const waits: number[] = [];
    const svc = new MalService({ get: async () => ok } as any);
    svc.wait = async (ms) => void waits.push(ms);
    await Promise.all([
      svc.animeThemes('1'),
      svc.animeThemes('2'),
      svc.animeThemes('3'),
    ]);
    // First goes at once; the next two wait (close to) the full gap.
    expect(waits).toHaveLength(2);
    for (const w of waits) {
      expect(w).toBeGreaterThan(TENRAI_MIN_GAP_MS - 50);
      expect(w).toBeLessThanOrEqual(TENRAI_MIN_GAP_MS);
    }
  });

  it('waits Retry-After on 429 and retries', async () => {
    const waits: number[] = [];
    let n = 0;
    const svc = new MalService({
      get: async () => {
        if (n++ === 0) {
          throw Object.assign(new Error('429'), {
            response: { status: 429, headers: { 'retry-after': '3' } },
          });
        }
        return ok;
      },
    } as any);
    svc.wait = async (ms) => void waits.push(ms);
    await expect(svc.animeThemes('1')).resolves.toEqual({ data: [] });
    expect(waits).toContain(3000);
    expect(n).toBe(2);
  });

  it('gives up after repeated 429s and does not retry other errors', async () => {
    let n = 0;
    const svc = new MalService({
      get: async () => {
        n++;
        throw Object.assign(new Error('429'), {
          response: { status: 429, headers: {} },
        });
      },
    } as any);
    svc.wait = async () => undefined;
    await expect(svc.animeThemes('1')).rejects.toThrow('429');
    expect(n).toBe(3);

    let m = 0;
    const svc2 = new MalService({
      get: async () => {
        m++;
        throw Object.assign(new Error('404'), { response: { status: 404 } });
      },
    } as any);
    svc2.wait = async () => undefined;
    await expect(svc2.animeThemes('1')).rejects.toThrow('404');
    expect(m).toBe(1);
  });
});
