export class PixivConstants {
  public static readonly PIXIV_URL = 'https://www.pixiv.net';
  public static readonly PIXIV_IMG_DOMAIN = 'i.pximg.net';
  public static readonly PIXIV_ILLUST_URL = 'https://www.pixiv.net/artworks/';
  public static readonly PIXIV_USER_URL = 'https://www.pixiv.net/users/';
  public static readonly PIXIV_LOGO =
    'https://policies.pixiv.net/favicon.a8396493.ico';
  public static readonly PIXIV_EMBED_COLOR = 0x009cff;

  /**
   * Pixiv's own web API. HibiAPI died (404) and phixiv retired its
   * /api/info endpoint in favour of this one.
   */
  public static readonly ILLUST_API = (id: string) =>
    `https://www.pixiv.net/ajax/illust/${id}?lang=en`;
  public static readonly PAGES_API = (id: string) =>
    `https://www.pixiv.net/ajax/illust/${id}/pages?lang=en`;
  /** phixiv still serves artwork pages (its /api/info is gone). */
  public static readonly PHIXIV_PAGE = (id: string) =>
    `https://www.phixiv.net/artworks/${id}`;
  public static readonly API_HEADERS = {
    Referer: 'https://www.pixiv.net/',
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
  };

  /** i.pximg.net refuses requests without a pixiv Referer, so Discord needs a proxy. */
  public static readonly PROXY_IMG_DOMAIN = 'pximg.jackli.dev';

  public static readonly PIXIV_SAFE_VALUE = 0;
  public static readonly PIXIV_ILLUST_URL_REGEX: RegExp =
    /(?:https?:\/\/)?(?:www\.)?pixiv\.net\/(?:\w+\/)?(?:artworks\/|i\/|member_illust\.php\?(?:[^\s]*&)?illust_id=)(\d+)/i;

  public static readonly EMBED_AUTHOR_NAME_LIMIT = 256;
  public static readonly EMBED_TITLE_LIMIT = 256;
  public static readonly EMBED_DESCRIPTION_LIMIT = 4096;
}
