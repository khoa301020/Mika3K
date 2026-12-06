import type { AnilistMedia } from './anilist.types';
import { mediaTitle } from './anilist.types';
import type { AiringAnime, AiringFollower } from './airing.schema';

/** A reschedule smaller than this is noise, not a delay worth an alert. */
export const SCHEDULE_CHANGE_THRESHOLD_SEC = 3600;

export type AiringState = Omit<AiringAnime, never>;

export type AiringAlert =
  | {
      kind: 'episode';
      follower: AiringFollower;
      episode: number;
      /** First episode in this alert when several aired since last time. */
      fromEpisode: number;
    }
  | {
      kind: 'delay';
      follower: AiringFollower;
      episode: number;
      from: number;
      to: number;
    }
  | { kind: 'finished'; follower: AiringFollower; cancelled: boolean };

export interface AiringPlan {
  state: AiringState;
  alerts: AiringAlert[];
}

/** Fields for a freshly followed show: episodes already out are never alerted. */
export function stateFromMedia(
  media: AnilistMedia,
  nowSec: number,
): Omit<AiringState, 'followers'> {
  const next = media.nextAiringEpisode;
  const aired = next
    ? next.episode - 1
    : media.status === 'FINISHED'
      ? (media.episodes ?? 0)
      : 0;
  return {
    anilistId: media.id,
    idMal: media.idMal,
    title: mediaTitle(media),
    siteUrl: media.siteUrl,
    coverImage: media.coverImage?.large ?? null,
    status: media.status,
    totalEpisodes: media.episodes,
    nextEpisode: next?.episode ?? null,
    nextAiringAt: next?.airingAt ?? null,
    lastAiredEpisode: aired,
    lastAiredAt: aired > 0 ? nowSec : null,
  };
}

export function isAiring(media: AnilistMedia): boolean {
  return (
    media.status === 'RELEASING' ||
    media.status === 'NOT_YET_RELEASED' ||
    media.status === 'HIATUS'
  );
}

/**
 * Compares the stored state of a show with AniList's current data and
 * returns the new state plus the alerts to send. Pure: the cron applies it.
 */
export function planAiring(
  prev: AiringState,
  media: AnilistMedia | null,
  nowSec: number,
): AiringPlan {
  const s: AiringState = {
    ...prev,
    followers: prev.followers.map((f) => ({ ...f })),
  };
  const alerts: AiringAlert[] = [];
  if (!media) return { state: s, alerts };

  const next = media.nextAiringEpisode;
  const ended =
    !next && (media.status === 'FINISHED' || media.status === 'CANCELLED');

  // 1. Did the episode we were waiting for air?
  if (s.nextEpisode != null && s.nextAiringAt != null) {
    let aired = 0;
    if (next && next.episode > s.nextEpisode) {
      aired = next.episode - 1;
    } else if (!next && (ended || s.nextAiringAt <= nowSec)) {
      aired =
        media.status === 'FINISHED'
          ? Math.max(media.episodes ?? 0, s.nextEpisode)
          : s.nextAiringAt <= nowSec
            ? s.nextEpisode
            : 0;
    }
    if (aired > s.lastAiredEpisode) {
      s.lastAiredEpisode = aired;
      s.lastAiredAt = Math.min(s.nextAiringAt, nowSec);
    }
  } else if (ended && (media.episodes ?? 0) > s.lastAiredEpisode) {
    s.lastAiredEpisode = media.episodes ?? 0;
    s.lastAiredAt = nowSec;
  }

  // 2. Was the same episode moved?
  if (
    next &&
    s.nextEpisode === next.episode &&
    s.nextAiringAt != null &&
    Math.abs(next.airingAt - s.nextAiringAt) >= SCHEDULE_CHANGE_THRESHOLD_SEC
  ) {
    for (const follower of s.followers) {
      alerts.push({
        kind: 'delay',
        follower,
        episode: next.episode,
        from: s.nextAiringAt,
        to: next.airingAt,
      });
    }
  }

  s.title = mediaTitle(media);
  s.idMal = media.idMal;
  s.siteUrl = media.siteUrl;
  s.coverImage = media.coverImage?.large ?? s.coverImage;
  s.status = media.status;
  s.totalEpisodes = media.episodes;
  s.nextEpisode = next?.episode ?? null;
  s.nextAiringAt = next?.airingAt ?? null;

  // 3. New episodes, each follower after their own delay.
  for (const f of s.followers) {
    if (
      s.lastAiredEpisode > f.lastNotifiedEpisode &&
      (s.lastAiredAt ?? 0) + (f.delayMinutes ?? 0) * 60 <= nowSec
    ) {
      alerts.push({
        kind: 'episode',
        follower: f,
        episode: s.lastAiredEpisode,
        fromEpisode: f.lastNotifiedEpisode + 1,
      });
      f.lastNotifiedEpisode = s.lastAiredEpisode;
    }
  }

  // 4. Season over: say so once the follower has every episode, then drop them.
  if (ended) {
    const cancelled = media.status === 'CANCELLED';
    s.followers = s.followers.filter((f) => {
      if (!cancelled && f.lastNotifiedEpisode < s.lastAiredEpisode) {
        return true;
      }
      alerts.push({ kind: 'finished', follower: f, cancelled });
      return false;
    });
  }

  return { state: s, alerts };
}

export interface ScheduleEntry {
  anilistId: number;
  title: string;
  episode: number;
  airingAt: number;
  siteUrl: string;
}

/** Followed shows whose next episode airs within the window, soonest first. */
export function buildSchedule(
  shows: Pick<
    AiringState,
    'anilistId' | 'title' | 'nextEpisode' | 'nextAiringAt' | 'siteUrl'
  >[],
  nowSec: number,
  horizonSec: number,
): ScheduleEntry[] {
  return shows
    .filter(
      (s) =>
        s.nextEpisode != null &&
        s.nextAiringAt != null &&
        s.nextAiringAt >= nowSec &&
        s.nextAiringAt <= nowSec + horizonSec,
    )
    .map((s) => ({
      anilistId: s.anilistId,
      title: s.title,
      episode: s.nextEpisode!,
      airingAt: s.nextAiringAt!,
      siteUrl: s.siteUrl,
    }))
    .sort((a, b) => a.airingAt - b.airingAt);
}
