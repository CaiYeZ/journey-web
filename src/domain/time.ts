import type { DateFilter } from './types';

const pad = (value: number, size = 2) => String(value).padStart(size, '0');
const DAY_MS = 86_400_000;

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function isLeapYear(year: number): boolean {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

export function isValidDateKey(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  return year >= 1 && month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month);
}

export function dateKeyFromParts(year: number, month: number, day: number): string {
  return `${pad(year, 4)}-${pad(month)}-${pad(day)}`;
}

export function dateKeyNow(now = new Date()): string {
  return dateKeyFromParts(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

export function addDays(dateKey: string, amount: number): string {
  if (!isValidDateKey(dateKey)) throw new Error('无效日期');
  const [year, month, day] = dateKey.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day) + amount * DAY_MS);
  return dateKeyFromParts(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
}

export function addMonths(year: number, month: number, amount: number): { year: number; month: number } {
  const zero = year * 12 + (month - 1) + amount;
  return { year: Math.floor(zero / 12), month: ((zero % 12) + 12) % 12 + 1 };
}

/** Week starts on Monday. Returns exactly six weeks. */
export function monthGrid(year: number, month: number): string[] {
  const first = new Date(Date.UTC(year, month - 1, 1));
  const mondayOffset = (first.getUTCDay() + 6) % 7;
  const start = new Date(first.getTime() - mondayOffset * DAY_MS);
  return Array.from({ length: 42 }, (_, index) => {
    const date = new Date(start.getTime() + index * DAY_MS);
    return dateKeyFromParts(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
  });
}

export type DatePreset =
  | 'today'
  | 'yesterday'
  | 'last7'
  | 'week'
  | 'month'
  | 'year'
  | 'custom';

export function presetRange(preset: DatePreset, todayKey: string): DateFilter | null {
  if (preset === 'custom') return null;
  const [year, month] = todayKey.split('-').map(Number);
  let from = todayKey;
  let to = todayKey;
  if (preset === 'yesterday') from = addDays(todayKey, -1);
  if (preset === 'last7') from = addDays(todayKey, -6);
  if (preset === 'week') {
    const day = new Date(`${todayKey}T00:00:00Z`).getUTCDay();
    from = addDays(todayKey, -((day + 6) % 7));
    to = addDays(from, 6);
  }
  if (preset === 'month') {
    from = dateKeyFromParts(year, month, 1);
    to = dateKeyFromParts(year, month, daysInMonth(year, month));
  }
  if (preset === 'year') {
    from = dateKeyFromParts(year, 1, 1);
    to = dateKeyFromParts(year, 12, 31);
  }
  if (preset === 'yesterday') to = from;
  return { from, to };
}

/** Parse only timezone-free values, as written by Android's LocalDateTime adapter. */
export function parseLocalDateTime(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  const match =
    /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?$/.exec(text);
  if (!match) return null;
  const dateKey = `${match[1]}-${match[2]}-${match[3]}`;
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6] ?? 0);
  if (!isValidDateKey(dateKey) || hour > 23 || minute > 59 || second > 59) return null;
  const millis = (match[7] ?? '').padEnd(3, '0').slice(0, 3);
  return `${dateKey}T${pad(hour)}:${pad(minute)}:${pad(second)}.${millis}`;
}

export function localDateTimeNow(now = new Date()): string {
  return `${dateKeyNow(now)}T${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}.${pad(now.getMilliseconds(), 3)}`;
}

export function dateKeyOf(localDateTime: string): string {
  return localDateTime.slice(0, 10);
}

export function formatNoteDate(localDateTime: string | null): string {
  return localDateTime ? localDateTime.slice(0, 16).replace('T', ' ') : '未记录时间';
}

export function formatClock(localDateTime: string | null): string {
  return localDateTime ? localDateTime.slice(11, 16) : '';
}

export function backupTimeText(now = new Date()): string {
  return `${dateKeyNow(now)} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
}

export function backupFileDate(now = new Date()): string {
  return `${dateKeyNow(now).replaceAll('-', '')}_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
}

export function datetimeLocalValue(localDateTime: string | null): string {
  return localDateTime ? localDateTime.slice(0, 16) : '';
}

/** Keep seconds and milliseconds unknown to an HTML datetime-local control. */
export function withDatetimeLocalValue(original: string | null, value: string): string | null {
  if (!value) return null;
  const parsed = parseLocalDateTime(value);
  if (!parsed) return original;
  if (!original) return parsed;
  return `${parsed.slice(0, 16)}:${original.slice(17, 23)}`;
}

export function weekdayLabel(dateKey: string): string {
  const labels = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];
  const day = new Date(`${dateKey}T00:00:00Z`).getUTCDay();
  return labels[day];
}

export function longDateLabel(dateKey: string): string {
  const [, month, day] = dateKey.split('-').map(Number);
  return `${month}月${day}日 ${weekdayLabel(dateKey)}`;
}

export function yearMonthLabel(year: number, month: number): string {
  return `${year}年${month}月`;
}

export function isWithinRange(dateKey: string, from: string, to: string): boolean {
  return dateKey >= from && dateKey <= to;
}

/** A real local-midnight delay, used to refresh “today” while the app stays open. */
export function millisecondsUntilNextLocalDay(now = new Date()): number {
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 0, 50);
  return Math.max(1_000, next.getTime() - now.getTime());
}
