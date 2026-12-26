import { describe, expect, it } from 'vitest';
import {
  addDays,
  addMonths,
  dateKeyNow,
  dateKeyOf,
  isLeapYear,
  isValidDateKey,
  localDateTimeNow,
  monthGrid,
  parseLocalDateTime,
  presetRange,
  withDatetimeLocalValue
} from './time';

describe('wall-clock timestamps', () => {
  it('formats local fields without converting through UTC', () => {
    expect(localDateTimeNow(new Date(2026, 0, 2, 3, 4, 5, 6))).toBe('2026-01-02T03:04:05.006');
    expect(dateKeyNow(new Date(2026, 11, 31, 23, 59))).toBe('2026-12-31');
    expect(dateKeyOf('2025-09-14T23:30:00.000')).toBe('2025-09-14');
  });

  it('accepts the date shapes written by Android and rejects timezone-bearing values', () => {
    expect(parseLocalDateTime('2025-09-14T09:30')).toBe('2025-09-14T09:30:00.000');
    expect(parseLocalDateTime('2025-09-14 09:30:12.7')).toBe('2025-09-14T09:30:12.700');
    expect(parseLocalDateTime('2025-09-14T09:30:12Z')).toBeNull();
    expect(parseLocalDateTime('2025-02-30T09:30')).toBeNull();
    expect(parseLocalDateTime('not-a-date')).toBeNull();
  });

  it('keeps hidden seconds when a developer edits the minute in datetime-local', () => {
    expect(withDatetimeLocalValue('2025-09-14T09:30:45.123', '2024-02-29T23:59')).toBe(
      '2024-02-29T23:59:45.123'
    );
    expect(withDatetimeLocalValue(null, '2024-02-29T23:59')).toBe('2024-02-29T23:59:00.000');
  });
});

describe('local calendar arithmetic', () => {
  it('handles leap years, month ends and year boundaries', () => {
    expect(isLeapYear(2024)).toBe(true);
    expect(isLeapYear(2100)).toBe(false);
    expect(isValidDateKey('2024-02-29')).toBe(true);
    expect(isValidDateKey('2025-02-29')).toBe(false);
    expect(addDays('2025-12-31', 1)).toBe('2026-01-01');
    expect(addMonths(2025, 12, 1)).toEqual({ year: 2026, month: 1 });
    expect(addMonths(2025, 1, -1)).toEqual({ year: 2024, month: 12 });
  });

  it('builds six Monday-first weeks', () => {
    const grid = monthGrid(2026, 1);
    expect(grid).toHaveLength(42);
    expect(grid[0]).toBe('2025-12-29');
    expect(grid[3]).toBe('2026-01-01');
    expect(grid[41]).toBe('2026-02-08');
  });

  it('calculates stable concrete ranges for every shortcut', () => {
    const today = '2026-03-01';
    expect(presetRange('today', today)).toEqual({ from: '2026-03-01', to: '2026-03-01' });
    expect(presetRange('yesterday', today)).toEqual({ from: '2026-02-28', to: '2026-02-28' });
    expect(presetRange('last7', today)).toEqual({ from: '2026-02-23', to: '2026-03-01' });
    expect(presetRange('week', today)).toEqual({ from: '2026-02-23', to: '2026-03-01' });
    expect(presetRange('month', today)).toEqual({ from: '2026-03-01', to: '2026-03-31' });
    expect(presetRange('year', today)).toEqual({ from: '2026-01-01', to: '2026-12-31' });
  });
});
