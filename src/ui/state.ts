import type { CalendarView } from '../core/calendar';
export type PlannerTab =
  'today' | 'inbox' | 'calendar' | 'projects' | 'statistics' | 'payments' | 'manualTab';
export interface PlannerState extends Record<string, unknown> {
  tab: PlannerTab;
  calendarView: CalendarView;
  calendarDetailed: boolean;
  calendarOverview: boolean;
  hideCalendarDone: boolean;
  hideCalendarFailed: boolean;
  hideCalendarRecurring: boolean;
  showCalendarPayments: boolean;
  sidebarCollapsed: boolean;
  query: string;
  area: string;
  project: string;
  todayMode: 'list' | 'board';
  expenseMode: 'payments' | 'subscriptions';
  statsMode: 'business' | 'finance';
}
function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
/** Persist preferences, but open calendar dates relative to today on a fresh launch. */
export function plannerState(value: unknown): PlannerState {
  const raw = object(value);
  const choice = <T extends string>(key: string, choices: readonly T[], fallback: T): T =>
    choices.includes(raw[key] as T) ? (raw[key] as T) : fallback;
  const text = (key: string) => (typeof raw[key] === 'string' ? raw[key].slice(0, 1000) : '');
  return {
    tab:
      raw.tab === 'subscriptions'
        ? 'payments'
        : raw.tab === 'upcoming'
          ? 'calendar'
          : choice(
              'tab',
              ['today', 'inbox', 'calendar', 'projects', 'statistics', 'payments', 'manualTab'],
              'today',
            ),
    calendarView:
      raw.tab === 'upcoming'
        ? 'agenda'
        : choice('calendarView', ['day', 'week', 'two-weeks', 'month', 'agenda'], 'month'),
    calendarDetailed: raw.calendarDetailed === true,
    calendarOverview: raw.calendarOverview === true,
    hideCalendarDone: raw.hideCalendarDone === true,
    hideCalendarFailed: raw.hideCalendarFailed === true,
    hideCalendarRecurring: raw.hideCalendarRecurring === true,
    showCalendarPayments: raw.showCalendarPayments === true,
    sidebarCollapsed: raw.sidebarCollapsed === true,
    query: text('query'),
    area: text('area'),
    project: text('project'),
    todayMode: raw.tab === 'kanban' ? 'board' : choice('todayMode', ['list', 'board'], 'list'),
    expenseMode: choice('expenseMode', ['payments', 'subscriptions'], 'payments'),
    statsMode: choice('statsMode', ['business', 'finance'], 'business'),
  };
}
