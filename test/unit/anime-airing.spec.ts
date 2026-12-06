import { AnilistClient } from '../../src/features/mal/airing/anilist.client';
import type { AnilistMedia } from '../../src/features/mal/airing/anilist.types';
import { alertEmbed } from '../../src/features/mal/airing/airing.embeds';
import {
  AiringState,
  buildSchedule,
  planAiring,
  stateFromMedia,
} from '../../src/features/mal/airing/airing.logic';
import type { AiringFollower } from '../../src/features/mal/airing/airing.schema';
import { fixtureJson } from './helpers';

/** Recorded `media(id_in: [21, 195516, 195604, 154587])` response. */
const MEDIA: AnilistMedia[] = fixtureJson('anilist/media-by-ids.json').data.Page
  .media;
const byId = (id: number) => MEDIA.find((m) => m.id === id)!;
const ONE_PIECE = byId(21);
const APOTHECARY = byId(195516); // next ep 11, 12 episodes
const FRIEREN = byId(154587); // FINISHED, 28 episodes

const follower = (over: Partial<AiringFollower> = {}): AiringFollower => ({
  kind: 'user',
  id: 'u1',
  delayMinutes: 0,
  lastNotifiedEpisode: 0,
  ...over,
});

/** The stored state as it was one week before the recorded response. */
function weekBefore(
  media: AnilistMedia,
  followers: AiringFollower[],
): AiringState {
  const next = media.nextAiringEpisode!;
  return {
    ...stateFromMedia(media, 0),
    nextEpisode: next.episode - 1,
    nextAiringAt: next.airingAt - 7 * 86400,
    lastAiredEpisode: next.episode - 2,
    followers,
  };
}

describe('planAiring', () => {
  const aired = APOTHECARY.nextAiringEpisode!.airingAt - 7 * 86400;

  it('alerts each follower once the episode aired, after their delay', () => {
    const prev = weekBefore(APOTHECARY, [
      follower({ lastNotifiedEpisode: 9 }),
      follower({ id: 'u2', delayMinutes: 60, lastNotifiedEpisode: 9 }),
      follower({ kind: 'channel', id: 'c1', lastNotifiedEpisode: 9 }),
    ]);

    const first = planAiring(prev, APOTHECARY, aired + 600);
    expect(first.alerts.map((a) => [a.kind, a.follower.id])).toEqual([
      ['episode', 'u1'],
      ['episode', 'c1'],
    ]);
    expect(first.alerts[0]).toMatchObject({ episode: 10, fromEpisode: 10 });
    expect(first.state.lastAiredEpisode).toBe(10);
    expect(first.state.lastAiredAt).toBe(aired);
    expect(first.state.nextEpisode).toBe(11);

    // Restart / next tick with the saved state: nothing is resent...
    const again = planAiring(first.state, APOTHECARY, aired + 1200);
    expect(again.alerts).toEqual([]);

    // ...until the delayed follower's hour is up.
    const later = planAiring(first.state, APOTHECARY, aired + 3600);
    expect(later.alerts.map((a) => a.follower.id)).toEqual(['u2']);
    expect(planAiring(later.state, APOTHECARY, aired + 7200).alerts).toEqual(
      [],
    );
  });

  it('groups several missed episodes into one alert', () => {
    const prev = weekBefore(APOTHECARY, [follower({ lastNotifiedEpisode: 7 })]);
    const { alerts } = planAiring(prev, APOTHECARY, aired + 60);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({ episode: 10, fromEpisode: 8 });
  });

  it('alerts a schedule change of the same episode', () => {
    const next = ONE_PIECE.nextAiringEpisode!;
    const prev: AiringState = {
      ...stateFromMedia(ONE_PIECE, 0),
      nextAiringAt: next.airingAt - 7 * 86400,
      followers: [follower({ lastNotifiedEpisode: next.episode - 1 })],
    };
    const { alerts, state } = planAiring(prev, ONE_PIECE, prev.nextAiringAt!);
    expect(alerts).toEqual([
      expect.objectContaining({
        kind: 'delay',
        episode: next.episode,
        from: prev.nextAiringAt,
        to: next.airingAt,
      }),
    ]);
    expect(state.nextAiringAt).toBe(next.airingAt);
    // Unchanged next time.
    expect(
      planAiring(state, ONE_PIECE, prev.nextAiringAt! + 60).alerts,
    ).toEqual([]);
  });

  it('ignores small reschedules', () => {
    const next = ONE_PIECE.nextAiringEpisode!;
    const prev: AiringState = {
      ...stateFromMedia(ONE_PIECE, 0),
      nextAiringAt: next.airingAt - 600,
      followers: [follower({ lastNotifiedEpisode: next.episode - 1 })],
    };
    expect(planAiring(prev, ONE_PIECE, 0).alerts).toEqual([]);
  });

  it('sends the last episode then the season end, and drops the follower', () => {
    const prev: AiringState = {
      ...stateFromMedia(FRIEREN, 0),
      status: 'RELEASING',
      nextEpisode: 28,
      nextAiringAt: 1_711_000_000,
      lastAiredEpisode: 27,
      followers: [
        follower({ lastNotifiedEpisode: 27 }),
        follower({ id: 'late', delayMinutes: 120, lastNotifiedEpisode: 27 }),
      ],
    };
    const now = prev.nextAiringAt! + 1800;
    const { alerts, state } = planAiring(prev, FRIEREN, now);
    expect(alerts.map((a) => [a.kind, a.follower.id])).toEqual([
      ['episode', 'u1'],
      ['finished', 'u1'],
    ]);
    // The delayed follower keeps the show until episode 28 reaches them.
    expect(state.followers.map((f) => f.id)).toEqual(['late']);

    const end = planAiring(state, FRIEREN, prev.nextAiringAt! + 7200);
    expect(end.alerts.map((a) => [a.kind, a.follower.id])).toEqual([
      ['episode', 'late'],
      ['finished', 'late'],
    ]);
    expect(end.state.followers).toEqual([]);
  });

  it('does nothing when AniList no longer returns the show', () => {
    const prev = weekBefore(APOTHECARY, [follower({ lastNotifiedEpisode: 9 })]);
    expect(planAiring(prev, null, aired + 600).alerts).toEqual([]);
  });

  it('a new follow starts after the last aired episode', () => {
    const s = stateFromMedia(APOTHECARY, 123);
    expect(s).toMatchObject({
      anilistId: 195516,
      idMal: 61987,
      lastAiredEpisode: 10,
      nextEpisode: 11,
      title: 'The Apothecary Diaries Season 3',
    });
    expect(stateFromMedia(FRIEREN, 0).lastAiredEpisode).toBe(28);
  });
});

describe('buildSchedule', () => {
  it('lists followed shows airing in the window, soonest first', () => {
    const shows = MEDIA.map((m) => ({
      ...stateFromMedia(m, 0),
      followers: [],
    }));
    const now = APOTHECARY.nextAiringEpisode!.airingAt - 3600;
    const day = buildSchedule(shows, now, 86400).map((e) => e.anilistId);
    expect(day).toEqual([195516]);
    const week = buildSchedule(shows, now, 7 * 86400).map((e) => e.anilistId);
    expect(week).toEqual([195516, 195604]);
    expect(buildSchedule(shows, now, 30 * 86400)[2].anilistId).toBe(21);
  });
});

describe('alertEmbed', () => {
  it('shows episode, cover and AniList/MAL links', () => {
    const state = { ...stateFromMedia(APOTHECARY, 0), followers: [] };
    const json = alertEmbed(state, {
      kind: 'episode',
      follower: follower(),
      episode: 10,
      fromEpisode: 10,
    }).toJSON();
    expect(json.title).toBe('The Apothecary Diaries Season 3');
    expect(json.thumbnail?.url).toContain('bx195516');
    expect(json.description).toContain('Tập 10/12');
    expect(json.description).toContain('https://anilist.co/anime/195516');
    expect(json.description).toContain('https://myanimelist.net/anime/61987');
  });
});

describe('AnilistClient', () => {
  const ok = (media: AnilistMedia[]) => ({
    data: { data: { Page: { media } } },
  });

  it('batches ids 50 per request', async () => {
    const calls: number[][] = [];
    const client = new AnilistClient({
      post: async (_u: string, body: any) => {
        calls.push(body.variables.ids);
        return ok([]);
      },
    } as any);
    client.wait = async () => undefined;
    await client.mediaByIds(Array.from({ length: 120 }, (_, i) => i + 1));
    expect(calls.map((c) => c.length)).toEqual([50, 50, 20]);
  });

  it('backs off on 429 using Retry-After', async () => {
    const waits: number[] = [];
    let n = 0;
    const client = new AnilistClient({
      post: async () => {
        if (n++ === 0) {
          throw Object.assign(new Error('429'), {
            response: { status: 429, headers: { 'retry-after': '7' } },
          });
        }
        return ok(MEDIA);
      },
    } as any);
    client.wait = async (ms) => void waits.push(ms);
    const media = await client.mediaByIds([21]);
    expect(media).toHaveLength(4);
    expect(waits).toContain(7000);
  });

  it('does not retry a 400', async () => {
    let n = 0;
    const client = new AnilistClient({
      post: async () => {
        n++;
        throw Object.assign(new Error('400'), { response: { status: 400 } });
      },
    } as any);
    client.wait = async () => undefined;
    await expect(client.search('x')).rejects.toThrow('400');
    expect(n).toBe(1);
  });
});
