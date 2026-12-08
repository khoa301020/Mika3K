import type { Api, RawApi } from 'grammy';
import type { InputRichMessageMedia, Message } from 'grammy/types';

type RichMedia = InputRichMessageMedia;

/**
 * Bot API 10.1 rich messages: headings, tables, notice boxes, collapsible
 * sections. Text written for the old HTML parse mode keeps working: its
 * line breaks become `<br/>` (rich HTML collapses whitespace like a page).
 */
export function toRichHtml(html: string): string {
  return html.replace(/\r?\n/g, '<br/>');
}

type SendOptions = Parameters<Api<RawApi>['sendRichMessage']>[2];
type EditOptions = {
  reply_markup?: Parameters<
    Api<RawApi>['raw']['editMessageText']
  >[0]['reply_markup'];
};

export function sendRich(
  api: Api<RawApi>,
  chatId: number | string,
  html: string,
  other?: SendOptions,
  media?: RichMedia[],
): Promise<Message> {
  return api.sendRichMessage(
    chatId,
    { html: toRichHtml(html), ...(media?.length ? { media } : {}) },
    other,
  );
}

export function editRich(
  api: Api<RawApi>,
  chatId: number | string,
  messageId: number,
  html: string,
  other: EditOptions = {},
) {
  return api.raw.editMessageText({
    chat_id: chatId,
    message_id: messageId,
    rich_message: { html: toRichHtml(html) },
    ...other,
  } as any);
}
