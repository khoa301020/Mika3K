const JIKAN_API = 'https://api.jikan.moe';
const JIKAN_VERSION = 'v4';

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
