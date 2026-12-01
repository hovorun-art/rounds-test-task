import { i18n } from './i18n';

const MINUTE = 60_000;
const UNITS = [
  ['day', 24 * 60 * MINUTE],
  ['hour', 60 * MINUTE],
  ['minute', MINUTE],
] as const;

function format(iso: string, options: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat(i18n.language, options).format(new Date(iso));
}

export const formatDate = (iso: string) => format(iso, { dateStyle: 'medium' });

export const formatMonthDay = (iso: string) => format(iso, { month: 'short', day: 'numeric' });
export const formatTime = (iso: string) => format(iso, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

export const formatDateTime = (iso: string) =>
  format(iso, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

/** "Today, 14:16" for a time of the current day, else "Mar 4, 23:59". */
export function formatDayTime(iso: string, now = Date.now()): string {
  const isToday = new Date(iso).toDateString() === new Date(now).toDateString();
  return isToday ? i18n.t('time.today', { time: formatTime(iso) }) : formatDateTime(iso);
}

/** Whether a time is less than 24 hours back from now. */
export function isWithinDay(iso: string, now = Date.now()): boolean {
  return now - new Date(iso).getTime() < UNITS[0][1];
}

/** "4 minutes ago": the largest unit that fits, down to the minute, rounded down. */
export function timeAgo(iso: string, now = Date.now()): string {
  const elapsed = Math.max(0, now - new Date(iso).getTime());
  const [unit, size] = UNITS.find(([, size]) => elapsed >= size) ?? UNITS[2];
  return new Intl.RelativeTimeFormat(i18n.language, { numeric: 'always' }).format(-Math.floor(elapsed / size), unit);
}
