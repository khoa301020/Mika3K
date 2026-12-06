export type AnilistMediaStatus =
  'FINISHED' | 'RELEASING' | 'NOT_YET_RELEASED' | 'CANCELLED' | 'HIATUS';

export interface AnilistMedia {
  id: number;
  idMal: number | null;
  title: { romaji: string | null; english: string | null };
  siteUrl: string;
  status: AnilistMediaStatus;
  episodes: number | null;
  format: string | null;
  coverImage: { large: string | null } | null;
  nextAiringEpisode: { episode: number; airingAt: number } | null;
}

export function mediaTitle(m: Pick<AnilistMedia, 'title'>): string {
  return m.title.english || m.title.romaji || 'Unknown';
}
