import { expand } from './selectors';
import { addDays, calendarPeriod, dateKey, monthGrid } from './dates';
import { Occurrence, Task } from './model';
export type CalendarView = 'day' | 'week' | 'two-weeks' | 'month' | 'agenda';

/** Pack shared rows by the days actually occupied, including nonconsecutive repeats. */
export function calendarLanes(days: readonly ReadonlySet<string>[]): Map<string, number> {
  const series = new Map<string, { mask: number; count: number }>();
  for (const [index, paths] of days.entries()) {
    for (const path of paths) {
      const current = series.get(path) ?? { mask: 0, count: 0 };
      current.mask |= 1 << index;
      current.count++;
      series.set(path, current);
    }
  }
  const shared = [...series].filter(([, group]) => group.count > 1);
  shared.sort(([a, first], [b, second]) => second.count - first.count || a.localeCompare(b));
  const masks: number[] = [];
  const lanes = new Map<string, number>();
  for (const [path, { mask }] of shared) {
    const free = masks.findIndex((other) => !(other & mask));
    const lane = free === -1 ? masks.length : free;
    masks[lane] = (masks[lane] ?? 0) | mask;
    lanes.set(path, lane);
  }
  return lanes;
}

export function calendarDays(view: CalendarView, focus: string, month: string): string[] {
  if (view === 'day') return [focus];
  if (view === 'agenda')
    return Array.from({ length: 7 }, (_, index) => addDays(focus, index)).filter(dateKey);
  if (view === 'month') return monthGrid(month).filter(dateKey);
  const monday = calendarPeriod(focus, 7).from;
  const length = view === 'week' ? 7 : 14;
  return Array.from({ length }, (_, index) => addDays(monday, index)).filter(dateKey);
}
function workDays(task: Task): string[] {
  if (!task.workDates?.length) return task.scheduled ? [task.scheduled] : [];
  return [...new Set([task.scheduled, ...task.workDates].filter(Boolean))].sort();
}
/** Work sessions and deadlines are distinct calendar events; recurrence keeps its native keys. */
export function calendarItems(task: Task, from: string, to: string): Occurrence[] {
  if (task.kind === 'subscription' || task.kind === 'payment') return [];
  if (task.recurrence)
    return expand(task, from, to).map((i) => ({ ...i, calendarRole: 'work' as const }));
  const work = workDays(task);
  const dates = [...new Set([...work, task.due].filter(Boolean))].sort();
  return dates
    .filter((d) => d >= from && d <= to)
    .map((date) => ({
      task,
      key: '',
      date,
      end: task.due || work.at(-1) || date,
      status: task.status,
      minutes: task.minutes,
      recurring: false,
      calendarRole: work.includes(date) ? 'work' : 'deadline',
    }));
}
/** Presentation only: bounded by visible dates, never work or completion occurrences. */
export function calendarContinuations(task: Task, visibleDates: readonly string[]): string[] {
  if (
    task.recurrence ||
    task.kind === 'subscription' ||
    task.kind === 'payment' ||
    !task.scheduled ||
    !task.due ||
    task.scheduled >= task.due ||
    !visibleDates.length
  )
    return [];
  const work = new Set(workDays(task));
  return visibleDates.filter((date) => date > task.scheduled && date < task.due && !work.has(date));
}
