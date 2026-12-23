import { SCHALE_STUDENT_URL } from './ba.constants';
import { eventName } from './ba-reminder.logic';
import type { IConfig } from './types/config';
import type { IStudent } from './types/student';

/** Lines shown per section, so a large data release still fits one card. */
const MAX_LINES = 15;

export type TNewStudent = Pick<
  IStudent,
  'Id' | 'Name' | 'PathName' | 'StarGrade'
>;

/**
 * Every event id known to SchaleDB, on any server. An upcoming event can be in
 * `CurrentEvents` before `Events` lists it. Reruns have their own id (`10` +
 * original id), so a rerun counts as new the first time it appears.
 */
export function eventIdsOf(config: Pick<IConfig, 'Regions'>): number[] {
  const ids = config.Regions.flatMap((r) => [
    ...(r.Events ?? []),
    ...(r.CurrentEvents ?? []).map((e) => e.event),
  ]);
  return [...new Set(ids)];
}

/** Items of `current` that `known` lacks. */
export function newIds(current: number[], known: number[]): number[] {
  const seen = new Set(known);
  return current.filter((id) => !seen.has(id));
}

const list = (lines: string[]) =>
  lines.length > MAX_LINES
    ? [
        ...lines.slice(0, MAX_LINES),
        `- … và ${lines.length - MAX_LINES} mục khác`,
      ].join('\n')
    : lines.join('\n');

/** Embed fields for what is new; empty when there is nothing to announce. */
export function updateFields(
  students: TNewStudent[],
  eventIds: number[],
  eventNames: Record<string, string> | undefined,
): Array<{ name: string; value: string }> {
  const fields: Array<{ name: string; value: string }> = [];
  if (students.length) {
    fields.push({
      name: `Học sinh mới (${students.length})`,
      value: list(
        students.map(
          (s) =>
            `- [${s.Name}](${SCHALE_STUDENT_URL}${s.PathName}) ${'★'.repeat(s.StarGrade)}`,
        ),
      ),
    });
  }
  if (eventIds.length) {
    fields.push({
      name: `Sự kiện mới (${eventIds.length})`,
      value: list(eventIds.map((id) => `- ${eventName(id, eventNames)}`)),
    });
  }
  return fields;
}
