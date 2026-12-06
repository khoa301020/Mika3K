// The public Jikan API (api.jikan.moe) shut down on 2026-10-01. Tenrai v1
// serves the same paths and response shape as Jikan v4.
const JIKAN_API = 'https://api.tenrai.org';
const JIKAN_VERSION = 'v1';

export const REGEX_GET_ID = /\[(\d+)\]/;
export const COLOR_BY_APPROVED = (isApproved: boolean) =>
  isApproved ? 0x00ff00 : 0x484a48;
export const MAL_LOGO =
  'https://upload.wikimedia.org/wikipedia/commons/7/7a/MyAnimeList_Logo.png';

export const GENRES_PER_PAGE = 10;
export const EPISODES_PER_PAGE = 10;

// API URLs
export const JIKAN_ANIME_SEARCH = `${JIKAN_API}/${JIKAN_VERSION}/anime`;
export const JIKAN_MANGA_SEARCH = `${JIKAN_API}/${JIKAN_VERSION}/manga`;
export const JIKAN_CHARACTER_SEARCH = `${JIKAN_API}/${JIKAN_VERSION}/characters`;
export const JIKAN_PEOPLE_SEARCH = `${JIKAN_API}/${JIKAN_VERSION}/people`;
export const JIKAN_GENRES_ANIME = `${JIKAN_API}/${JIKAN_VERSION}/genres/anime`;
export const JIKAN_GENRES_MANGA = `${JIKAN_API}/${JIKAN_VERSION}/genres/manga`;

export const ANIME_CHARACTERS = (id: string) =>
  `${JIKAN_API}/${JIKAN_VERSION}/anime/${id}/characters`;
export const ANIME_EPISODES = (id: string) =>
  `${JIKAN_API}/${JIKAN_VERSION}/anime/${id}/episodes`;
export const ANIME_THEMES = (id: string) =>
  `${JIKAN_API}/${JIKAN_VERSION}/anime/${id}/themes`;
export const ANIME_STAFF = (id: string) =>
  `${JIKAN_API}/${JIKAN_VERSION}/anime/${id}/staff`;
export const ANIME_STATISTICS = (id: string) =>
  `${JIKAN_API}/${JIKAN_VERSION}/anime/${id}/statistics`;
export const MANGA_CHARACTERS = (id: string) =>
  `${JIKAN_API}/${JIKAN_VERSION}/manga/${id}/characters`;
export const MANGA_STATISTICS = (id: string) =>
  `${JIKAN_API}/${JIKAN_VERSION}/manga/${id}/statistics`;
export const RELATIONS = (kind: 'anime' | 'manga', id: string) =>
  `${JIKAN_API}/${JIKAN_VERSION}/${kind}/${id}/relations`;
export const RECOMMENDATIONS = (kind: 'anime' | 'manga', id: string) =>
  `${JIKAN_API}/${JIKAN_VERSION}/${kind}/${id}/recommendations`;
export const ANIME_STREAMING = (id: string) =>
  `${JIKAN_API}/${JIKAN_VERSION}/anime/${id}/streaming`;
export const SEASONS = `${JIKAN_API}/${JIKAN_VERSION}/seasons`;
