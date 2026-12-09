import {
  ContainerBuilder,
  MessageFlags,
  SeparatorBuilder,
  SeparatorSpacingSize,
  TextDisplayBuilder,
} from 'discord.js';
import { formatDuration, formatVn, ReminderRepeat } from './reminder-time';

export const REPEAT_LABEL: Record<ReminderRepeat, string> = {
  daily: 'hằng ngày',
  weekly: 'hằng tuần',
};

/** Accent of every reminder container. */
export const REMINDER_COLOR = 0xf5a623;

export interface ReminderView {
  message: string;
  at: Date;
  repeat?: ReminderRepeat;
}

/** "thứ 6, 12/12 20:30 · còn 2 giờ 5 phút · 🔁 hằng ngày" */
export function whenLine(r: ReminderView, now = new Date()): string {
  const left = formatDuration(r.at.getTime() - now.getTime());
  const rep = r.repeat ? ` · 🔁 ${REPEAT_LABEL[r.repeat]}` : '';
  return `🕒 ${formatVn(r.at)} · còn ${left}${rep}`;
}

export const HELP_LINES = [
  'Sau một lúc: `10m`, `2h`, `1h30m`, `1d`, `15 phút`',
  'Giờ trong ngày: `20:30`, `20h30`, `8h tối`, `lúc 7h`',
  'Ngày: `mai 9h`, `mốt 14h`, `thứ 6 8h`, `cn 10h`, `25/12 8h`',
  'Lặp lại: `hằng ngày 7h`, `mỗi tuần thứ 2 9h`',
];

// ─── Discord: Components V2 ─────────────────────────────────────

const text = (s: string) => new TextDisplayBuilder().setContent(s);
const sep = (divider = true) =>
  new SeparatorBuilder()
    .setDivider(divider)
    .setSpacing(SeparatorSpacingSize.Small);

const v2 = (c: ContainerBuilder, ephemeral = false) => ({
  components: [c],
  flags: ephemeral
    ? MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral
    : MessageFlags.IsComponentsV2,
});

const box = (color = REMINDER_COLOR) =>
  new ContainerBuilder().setAccentColor(color);

export const discordView = {
  fired: (userId: string, r: ReminderView) => {
    const c = box().addTextDisplayComponents(
      text(`### ⏰ Nhắc việc\n<@${userId}> ${r.message}`),
    );
    if (r.repeat) {
      c.addSeparatorComponents(sep()).addTextDisplayComponents(
        text(`-# 🔁 ${REPEAT_LABEL[r.repeat]} · lần tới ${formatVn(r.at)}`),
      );
    }
    return { ...v2(c), allowedMentions: { users: [userId] } };
  },
  created: (r: ReminderView, now?: Date) =>
    v2(
      box().addTextDisplayComponents(
        text(`### ✅ Đã hẹn\n**${r.message}**\n${whenLine(r, now)}`),
      ),
      true,
    ),
  list: (items: ReminderView[], now?: Date) => {
    const c = box().addTextDisplayComponents(
      text(`### ⏰ Nhắc việc của bạn (${items.length})`),
    );
    if (!items.length) {
      c.addTextDisplayComponents(
        text('Chưa có nhắc việc nào. Tạo bằng `/remind set`.'),
      );
    }
    items.forEach((r, i) => {
      c.addSeparatorComponents(sep()).addTextDisplayComponents(
        text(`**${i + 1}.** ${r.message}\n-# ${whenLine(r, now)}`),
      );
    });
    if (items.length) {
      c.addSeparatorComponents(sep(false)).addTextDisplayComponents(
        text('-# Xoá: `/remind delete number:<số>`'),
      );
    }
    return { ...v2(c, true), allowedMentions: { parse: [] } };
  },
  deleted: (r: ReminderView) => ({
    ...v2(
      box(0x99aab5).addTextDisplayComponents(
        text(`🗑️ Đã xoá: **${r.message}**`),
      ),
      true,
    ),
    allowedMentions: { parse: [] },
  }),
  error: (msg: string, withHelp = false) =>
    v2(
      box(0xed4245).addTextDisplayComponents(
        text(
          `❌ ${msg}` +
            (withHelp
              ? `\n\n**Cách hẹn giờ** (giờ Việt Nam)\n${HELP_LINES.map((l) => `- ${l}`).join('\n')}`
              : ''),
        ),
      ),
      true,
    ),
};

// ─── Telegram: Bot API 10.1 rich messages ───────────────────────

export const escapeHtml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const tgHelp =
  '<aside><b>Cách hẹn giờ</b> (giờ Việt Nam)<br/>' +
  HELP_LINES.map((l) => `• ${l.replace(/`([^`]+)`/g, '<code>$1</code>')}`).join(
    '<br/>',
  ) +
  '</aside>';

export const telegramText = {
  fired: (r: ReminderView, mention?: string) =>
    `<h3>⏰ Nhắc việc</h3>${mention ? `${mention} ` : ''}<b>${escapeHtml(r.message)}</b>` +
    (r.repeat
      ? `<br/><sub><i>🔁 ${REPEAT_LABEL[r.repeat]} · lần tới ${formatVn(r.at)}</i></sub>`
      : ''),
  created: (r: ReminderView, now?: Date) =>
    `<h3>✅ Đã hẹn</h3><b>${escapeHtml(r.message)}</b><br/><sub>${whenLine(r, now)}</sub>`,
  list: (items: ReminderView[], now?: Date) =>
    `<h3>⏰ Nhắc việc của bạn (${items.length})</h3>` +
    (items.length
      ? '<table bordered striped compact><tr><th>#</th><th>Nội dung</th><th>Lúc</th><th>Còn</th></tr>' +
        items
          .map(
            (r, i) =>
              `<tr><td>${i + 1}</td><td>${escapeHtml(r.message)}</td><td>${formatVn(r.at)}${r.repeat ? `<br/>🔁 ${REPEAT_LABEL[r.repeat]}` : ''}</td><td>${formatDuration(r.at.getTime() - (now ?? new Date()).getTime())}</td></tr>`,
          )
          .join('') +
        '</table><sub>Xoá: /unremind &lt;số&gt;</sub>'
      : 'Chưa có nhắc việc nào. Tạo bằng <code>/remind mai 9h đi chợ</code>'),
  deleted: (r: ReminderView) => `🗑️ Đã xoá: <b>${escapeHtml(r.message)}</b>`,
  usage: (error?: string) =>
    `${error ? `❌ ${error}` : '<h3>⏰ Nhắc việc</h3>Dùng: <code>/remind mai 9h đi chợ</code>'}${tgHelp}`,
};
