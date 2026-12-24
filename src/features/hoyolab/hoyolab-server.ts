/** Game servers grouped by daily reset (04:00 server time, no DST). */
export type THoyoServer = 'asia' | 'europe' | 'america';

const SERVERS: Record<THoyoServer, { label: string; resetUtcHour: number }> = {
  // Also TW/HK/MO: same UTC+8 clock.
  asia: { label: 'Asia', resetUtcHour: 20 },
  europe: { label: 'Europe', resetUtcHour: 3 },
  america: { label: 'America', resetUtcHour: 9 },
};
export const HOYO_SERVERS = Object.keys(SERVERS) as THoyoServer[];

/** Daily-task reminders go out this many minutes before the reset. */
export const DAILY_REMIND_MINUTES = [180, 30];

const DAY_MIN = 24 * 60;

/**
 * Server of a game account from its region code: os_usa / os_euro (Genshin),
 * prod_official_usa / _eur (HSR), prod_gf_us / _eu (ZZZ). The rest is UTC+8.
 */
export function serverOf(region?: string | null): THoyoServer {
  if (/_usa?$/.test(region ?? '')) return 'america';
  if (/_eu(r|ro)?$/.test(region ?? '')) return 'europe';
  return 'asia';
}

/** Servers whose daily-task reminder is due at this half-hour tick. */
export function dailyRemindServers(now: Date): THoyoServer[] {
  // Round: a cron tick can fire slightly off the exact minute.
  const minute = (Math.round(now.getTime() / (30 * 60_000)) * 30) % DAY_MIN;
  return HOYO_SERVERS.filter((s) =>
    DAILY_REMIND_MINUTES.includes(
      (SERVERS[s].resetUtcHour * 60 - minute + DAY_MIN) % DAY_MIN,
    ),
  );
}

/** "16:00 (server America)", in Vietnam time. */
export function resetLabel(server: THoyoServer): string {
  const { label, resetUtcHour } = SERVERS[server];
  const hour = String((resetUtcHour + 7) % 24).padStart(2, '0');
  return `${hour}:00 (server ${label})`;
}
