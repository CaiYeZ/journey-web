import type { Note } from './types';

export interface OnThisDayGroup {
  year: number;
  notes: Note[];
}

/** Saved notes only. There is no invented diary date: createdAt is the existing contract. */
export function notesOnThisDay(notes: Note[], todayKey: string): OnThisDayGroup[] {
  const monthDay = todayKey.slice(5);
  const currentYear = Number(todayKey.slice(0, 4));
  const groups = new Map<number, Note[]>();
  for (const note of notes) {
    if (!note.createdAt) continue;
    const date = note.createdAt.slice(0, 10);
    const year = Number(date.slice(0, 4));
    if (year >= currentYear || date.slice(5) !== monthDay) continue;
    const list = groups.get(year) ?? [];
    list.push(note);
    groups.set(year, list);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => b - a)
    .map(([year, list]) => ({
      year,
      notes: list.sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? ''))
    }));
}
