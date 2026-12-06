/** www.pixiv.net/ajax/illust/:id (public, no login for all-ages works). */
export interface IPixivAjaxResponse<T> {
  error: boolean;
  message: string;
  body: T;
}

export interface IPixivUrls {
  mini?: string | null;
  thumb?: string | null;
  small?: string | null;
  regular?: string | null;
  original?: string | null;
}

export interface IPixivIllust {
  illustId: string;
  illustTitle: string;
  illustComment: string;
  illustType: number;
  createDate: string;
  /** 0 = all ages, 1 = R-18, 2 = R-18G. */
  xRestrict: number;
  aiType?: number;
  urls: IPixivUrls;
  tags: { tags: Array<{ tag: string; translation?: { en?: string } }> };
  userId: string;
  userName: string;
  userAccount: string;
  pageCount: number;
  bookmarkCount: number;
  likeCount: number;
  commentCount: number;
  viewCount: number;
}

export interface IPixivPage {
  urls: IPixivUrls & { thumb_mini?: string };
  width: number;
  height: number;
}
