import { setIcon } from 'obsidian';
import { financialAnalytics } from '../core/expenses';
import { Task, PeriodDays } from '../core/model';
import { DateFormat, formatDate } from '../core/dates';
import { el, button, populateOnOpen } from './dom';
import { Words } from './i18n';
import { chartDates, fitChart, periodBuckets } from './dashboard';
export interface FinanceState {
  days: PeriodDays;
  limit: number;
  details?: boolean;
}
const moneyFormatters = new Map<string, Intl.NumberFormat>();
export function money(amount: number, currency: string, locale: string): string {
  let formatter = moneyFormatters.get(locale);
  if (!formatter) {
    formatter = new Intl.NumberFormat(locale, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 6,
    });
    moneyFormatters.set(locale, formatter);
  }
  return `${formatter.format(amount)} ${currency}`;
}
export function financeDashboard(
  parent: HTMLElement,
  data: ReturnType<typeof financialAnalytics>,
  state: FinanceState,
  w: Words,
  locale: string,
  dateFormat: DateFormat,
  refresh: () => void,
  projectLabel: (t: Task) => string,
): HTMLElement {
  const root = el(parent, 'div', 'tp-finance');
  financeOverview(root, data, w, locale);
  if (!data.actualTotals.size) return root;
  const currencies = [...data.actualTotals.keys()].sort();
  const panel = el(root, 'section', 'tp-stats-panel tp-finance-activity');
  const charts = el(panel, 'div', 'tp-finance-series');
  const buckets = periodBuckets(
    data.activity.map((d) => d.date),
    state.days,
  );
  // Attach every panel before measuring: grid columns change as siblings are added.
  const seriesPanels = currencies.map((code) => {
    const series = el(charts, 'section', 'tp-finance-currency');
    series.dataset.currency = code;
    const heading = el(series, 'div', 'tp-finance-currency-heading');
    el(heading, 'strong', '', money(data.actualTotals.get(code) || 0, code, locale));
    return { code, series };
  });
  for (const { code, series } of seriesPanels) {
    const points = buckets.map((bucket) => {
      const amount = data.activity
        .slice(bucket.start, bucket.end)
        .reduce((sum, d) => sum + (d.totals.get(code) || 0), 0);
      return {
        ...bucket,
        values: [amount],
        title: `${chartDates(bucket, dateFormat)} · ${money(amount, code, locale)}`,
      };
    });
    fitChart(
      series,
      points,
      ['tp-chart-time'],
      'tp-finance-chart',
      w.dailySpending + ' · ' + code,
      dateFormat,
      locale,
    );
  }
  const daily = el(panel, 'details', 'tp-finance-daily tp-activity-details');
  el(daily, 'summary', '', w.numericDetails);
  daily.open = state.details === true;
  populateOnOpen(daily, () => {
    const dailyList = el(daily, 'div', 'tp-finance-daily-list');
    for (const d of [...data.activity].reverse()) {
      const row = el(dailyList, 'div', 'tp-expense-record');
      el(row, 'span', '', formatDate(d.date, dateFormat));
      const amounts = el(row, 'div', 'tp-finance-daily-values');
      for (const code of currencies) {
        const value = el(amounts, 'strong', '', money(d.totals.get(code) || 0, code, locale));
        value.dataset.currency = code;
      }
    }
  });
  const groups = new Map<string, { task: Task; currency: string; amount: number }>();
  for (const e of data.actual) {
    if (!e.amount) continue;
    const key = JSON.stringify([
      e.currency,
      e.task.project,
      e.task.project ? '' : e.task.expenseArea,
    ]);
    const group = groups.get(key);
    if (group) group.amount += e.amount;
    else groups.set(key, { task: e.task, currency: e.currency, amount: e.amount });
  }
  if (!groups.size) return root;
  const allocation = el(root, 'section', 'tp-stats-panel tp-cost-panel');
  const allocationHead = el(allocation, 'div', 'tp-stats-heading');
  el(allocationHead, 'h2', '', w.byProjectCosts);
  const costs = [...groups.values()].sort(
    (a, b) => a.currency.localeCompare(b.currency) || b.amount - a.amount,
  );
  for (const g of costs.slice(0, state.limit)) {
    const row = el(allocation, 'div', 'tp-cost-allocation');
    el(row, 'span', '', projectLabel(g.task));
    el(row, 'strong', '', money(g.amount, g.currency, locale));
    const track = el(row, 'div', 'tp-project-chart-track');
    const share = (g.amount / (data.actualTotals.get(g.currency) || 1)) * 100;
    el(track, 'span').style.width = `${Math.min(share, 100)}%`;
  }
  if (costs.length > state.limit)
    button(allocation, w.showMore, () => {
      state.limit += 40;
      refresh();
    });
  return root;
}
function financeOverview(
  parent: HTMLElement,
  data: ReturnType<typeof financialAnalytics>,
  w: Words,
  locale: string,
): void {
  const metrics = el(parent, 'div', 'tp-finance-metrics');
  const metric = (label: string, totals: Map<string, number>, iconName: string, key: string) => {
    const card = el(metrics, 'section', 'tp-metric');
    card.dataset.metric = key;
    const heading = el(card, 'div', 'tp-metric-heading');
    const icon = el(heading, 'span', 'tp-metric-icon');
    icon.setAttribute('aria-hidden', 'true');
    setIcon(icon, iconName);
    el(heading, 'h2', '', label);
    if (!totals.size) el(card, 'strong', 'tp-metric-value', '—');
    for (const [currency, amount] of totals)
      el(card, 'strong', 'tp-finance-total', money(amount, currency, locale));
  };
  metric(w.actualCost, data.actualTotals, 'circle-check', 'paid');
  metric(w.plannedCost, data.plannedTotals, 'calendar-clock', 'forecast');
}
