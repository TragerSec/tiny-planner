import { Analytics } from '../core/analytics';
import { PeriodDays } from '../core/model';
import { DateFormat, formatDate } from '../core/dates';
import { button, el, populateOnOpen } from './dom';
import { Words } from './i18n';

export interface DashboardState {
  days: PeriodDays;
  chart: 'tasks' | 'time';
  details: boolean;
}
function svgNode<K extends keyof SVGElementTagNameMap>(
  parent: HTMLElement | SVGElement,
  tag: K,
  attrs: Record<string, string | number> = {},
  text = '',
): SVGElementTagNameMap[K] {
  const n = parent.createSvg(tag, { attr: attrs });
  if (text) n.textContent = text;
  return n;
}

export function dashboard(
  parent: HTMLElement,
  data: Analytics,
  state: DashboardState,
  w: Words,
  locale: string,
  refresh: () => void,
  dateFormat: DateFormat = 'dmy',
): void {
  const formatter = new Intl.NumberFormat(locale);
  const n = (value: number) => formatter.format(value);
  const time = (minutes: number) => {
    const hours = Math.floor(minutes / 60);
    const remainder = minutes % 60;
    return hours
      ? `${n(hours)} ${w.hourUnit}${remainder ? ` ${n(remainder)} ${w.minuteUnit}` : ''}`
      : `${n(remainder)} ${w.minuteUnit}`;
  };
  const root = el(parent, 'div', 'tp-dashboard');
  periodHeading(
    root,
    `${formatDate(data.activity[0]!.date, dateFormat)} — ${formatDate(data.activity.at(-1)!.date, dateFormat)}`,
    state,
    w,
    refresh,
    parent,
  );
  const activity = el(root, 'section', 'tp-stats-panel tp-activity');
  const totals = el(activity, 'dl', 'tp-activity-totals');
  for (const status of ['done', 'failed'] as const) {
    const item = el(totals, 'div', 'tp-activity-total tp-total-' + status);
    el(item, 'dt', '', w[status]);
    el(item, 'dd', '', n(data.period[status]));
  }
  const duration = el(totals, 'div', 'tp-activity-total tp-total-time');
  el(duration, 'dt', '', w.timePeriod);
  el(duration, 'dd', '', time(data.period.minutes));
  const buckets = periodBuckets(
    data.activity.map((d) => d.date),
    state.days,
  );
  const points = buckets.map((bucket) => {
    const days = data.activity.slice(bucket.start, bucket.end);
    return {
      ...bucket,
      done: days.reduce((n, d) => n + d.done, 0),
      failed: days.reduce((n, d) => n + d.failed, 0),
      minutes: days.reduce((n, d) => n + d.minutes, 0),
    };
  });
  const chartModes = el(activity, 'div', 'tp-report-chart-modes tp-stat-modes');
  chartModes.setAttribute('role', 'group');
  chartModes.setAttribute('aria-label', w.activity);
  for (const [mode, label] of [
    ['tasks', w.workChartTasks],
    ['time', w.workChartTime],
  ] as const) {
    const control = button(chartModes, label, () => {
      state.chart = mode;
      refresh();
      parent
        .querySelector<HTMLElement>(`[data-work-chart=${mode}]`)
        ?.focus({ preventScroll: true });
    });
    control.dataset.workChart = mode;
    control.setAttribute('aria-pressed', String(state.chart === mode));
  }
  const panels = el(activity, 'div', 'tp-period-charts tp-one-chart');
  const panel = el(panels, 'section', 'tp-overview-card');
  const showTime = state.chart === 'time';
  const label = showTime ? w.timeActivity : w.activity;
  const heading = el(panel, 'div', 'tp-chart-heading');
  el(heading, 'h2', '', showTime ? `${label} · ${w.minuteUnit}` : label);
  if (!showTime && (data.period.done || data.period.failed)) {
    const legend = el(heading, 'div', 'tp-chart-legend');
    for (const status of ['done', 'failed'] as const)
      el(legend, 'span', '', w[status]).dataset.series = status;
  }
  fitChart(
    panel,
    points.map((value) => ({
      ...value,
      values: showTime ? [value.minutes] : [value.done, value.failed],
      title: `${chartDates(value, dateFormat)} · ${
        showTime
          ? time(value.minutes)
          : `${w.done}: ${n(value.done)} · ${w.failed}: ${n(value.failed)}`
      }`,
    })),
    showTime ? ['tp-chart-time'] : ['tp-chart-done', 'tp-chart-failed'],
    showTime ? 'tp-time-chart' : 'tp-activity-chart',
    label,
    dateFormat,
    locale,
    showTime ? w.timeActivityEmpty : w.activityEmpty,
  );
  const haveActivity = Boolean(data.period.done || data.period.failed);
  const details = el(activity, 'details', 'tp-activity-details');
  details.open = state.details;
  details.hidden = !haveActivity;
  details.addEventListener('toggle', () => {
    if (details.isConnected) state.details = details.open;
  });
  el(details, 'summary', '', w.numericDetails);
  populateOnOpen(details, () => {
    // At most 366 rows, regardless of the number of notes or historical records.
    const scroll = el(details, 'div', 'tp-stats-table-wrap');
    const table = el(scroll, 'table', 'tp-stats-table');
    el(table, 'caption', 'tp-visually-hidden', w.numericDetails);
    const th = el(el(table, 'thead'), 'tr');
    for (const label of [w.date, w.done, w.failed, w.minutes])
      el(th, 'th', '', label).scope = 'col';
    const tbody = el(table, 'tbody');
    for (const d of [...data.activity].reverse()) {
      const row = el(tbody, 'tr');
      el(row, 'th', '', formatDate(d.date, dateFormat)).scope = 'row';
      for (const value of [d.done, d.failed, d.minutes]) el(row, 'td', '', n(value));
    }
  });
}

export function periodHeading(
  parent: HTMLElement,
  range: string,
  state: { days: PeriodDays },
  w: Words,
  refresh: () => void,
  focusRoot: HTMLElement,
): HTMLElement {
  const heading = el(parent, 'div', 'tp-stats-heading tp-period-heading');
  const context = el(heading, 'div', 'tp-period-context');
  periodChooser(context, state, w, refresh, focusRoot);
  el(context, 'span', 'tp-muted tp-period-range', range);
  return heading;
}
function periodChooser(
  parent: HTMLElement,
  state: { days: PeriodDays },
  w: Words,
  refresh: () => void,
  focusRoot: HTMLElement,
): void {
  const periods = el(parent, 'div', 'tp-periods');
  periods.setAttribute('role', 'group');
  periods.setAttribute('aria-label', w.period);
  for (const days of [7, 30, 90, 365] as const) {
    const b = button(
      periods,
      w[days === 7 ? 'days7' : days === 30 ? 'days30' : days === 90 ? 'days90' : 'days365'],
      () => {
        state.days = days;
        refresh();
        focusRoot
          .querySelector<HTMLButtonElement>(`[data-period="${days}"]`)
          ?.focus({ preventScroll: true });
      },
    );
    b.title = w.currentPeriod + ' · ' + b.textContent;
    b.dataset.period = String(days);
    b.setAttribute('aria-pressed', String(state.days === days));
  }
}
interface PeriodBucket {
  start: number;
  end: number;
  from: string;
  to: string;
}
/** Daily for short periods, weekly for quarters, calendar months for years. No days are omitted. */
export function periodBuckets(dates: readonly string[], days: PeriodDays): PeriodBucket[] {
  const buckets: PeriodBucket[] = [];
  for (let start = 0; start < dates.length;) {
    let end = start + 1;
    if (days === 90) end = Math.min(start + 7, dates.length);
    else if (days === 365)
      while (end < dates.length && dates[end]!.slice(0, 7) === dates[start]!.slice(0, 7)) end++;
    buckets.push({ start, end, from: dates[start]!, to: dates[end - 1]! });
    start = end;
  }
  return buckets;
}
export function chartDates(
  bucket: Pick<PeriodBucket, 'from' | 'to'>,
  dateFormat: DateFormat,
): string {
  const first = formatDate(bucket.from, dateFormat);
  return bucket.from === bucket.to ? first : `${first} — ${formatDate(bucket.to, dateFormat)}`;
}
interface ChartPoint extends PeriodBucket {
  values: number[];
  title: string;
}
/** Keep every bucket on one axis with sparse date labels. */
export function fitChart(
  parent: HTMLElement,
  points: ChartPoint[],
  colors: string[],
  cls: string,
  label: string,
  dateFormat: DateFormat,
  locale: string,
  emptyLabel?: string,
): void {
  if (!points.length) return;
  const empty = points.every((point) => point.values.every((value) => value === 0));
  if (empty && emptyLabel) el(parent, 'p', 'tp-overview-empty', emptyLabel);
  const frame = el(parent, 'div', 'tp-fit-chart');
  frame.hidden = empty && emptyLabel !== undefined;
  const padding = parent.ownerDocument.defaultView?.getComputedStyle(parent);
  const width = Math.max(
    160,
    (parent.clientWidth || 640) -
      (parseFloat(padding?.paddingLeft || '') || 0) -
      (parseFloat(padding?.paddingRight || '') || 0),
  );
  const max = Math.max(0, ...points.map((point) => Math.max(...point.values))) || 1;
  const number = new Intl.NumberFormat(locale, {
    maximumFractionDigits: max < 1 ? 6 : 2,
    notation: 'compact',
  });
  const middle = cls === 'tp-finance-chart' ? max / 2 : Math.floor(max / 2);
  const axis = [
    0,
    ...(number.format(middle) !== number.format(0) && number.format(middle) !== number.format(max)
      ? [middle]
      : []),
    max,
  ];
  const chartHeight = 164;
  const part = points;
  const chart = svgNode(frame, 'svg', {
    viewBox: `0 0 ${width} ${chartHeight}`,
    width: '100%',
    height: chartHeight,
    class: cls,
    role: 'group',
    'aria-label': label,
  });
  svgNode(
    chart,
    'title',
    {},
    `${label} · ${formatDate(part[0]!.from, dateFormat)} — ${formatDate(part.at(-1)!.to, dateFormat)}`,
  );
  const left =
      cls === 'tp-finance-chart'
        ? Math.max(48, ...axis.map((value) => number.format(value).length * 7.5 + 12))
        : 48,
    bottom = 135,
    plot = 115;
  for (const value of axis) {
    const y = bottom - (value / max) * plot;
    svgNode(chart, 'line', { x1: left, x2: width - 12, y1: y, y2: y, class: 'tp-chart-grid' });
    svgNode(
      chart,
      'text',
      { x: left - 6, y: y + 4, 'text-anchor': 'end', class: 'tp-chart-label' },
      number.format(value),
    );
  }
  const xAt = (index: number) =>
    left + 18 + (width - left - 48) * (part.length > 1 ? index / (part.length - 1) : 0.5);
  colors.forEach((color, series) => {
    const hasValues = part.some((point) => point.values[series]);

    // Zero-to-zero segments repeat the grid baseline without conveying activity.
    const yAt = (value: number) => bottom - (value / max) * plot;
    let path = '';
    let connected = false;
    for (let i = 1; i < part.length; i++) {
      const previous = part[i - 1]!.values[series] ?? 0;
      const current = part[i]!.values[series] ?? 0;
      if (!previous && !current) {
        connected = false;
        continue;
      }
      if (!connected) path += `M ${xAt(i - 1)} ${yAt(previous)} `;
      path += `L ${xAt(i)} ${yAt(current)} `;
      connected = true;
    }
    svgNode(chart, 'path', {
      d: path,
      class: `tp-chart-line ${color}`,
      'aria-hidden': 'true',
      'data-empty': String(!hasValues),
    });
  });
  const readout = el(frame, 'output', 'tp-chart-readout');
  const defaultPoint = [...part].reverse().find((point) => point.values.some(Boolean)) ?? part[0]!;
  readout.textContent = defaultPoint.title;
  const guide = svgNode(chart, 'line', {
    x1: left,
    x2: left,
    y1: bottom - plot,
    y2: bottom,
    class: 'tp-chart-guide',
    'aria-hidden': 'true',
  });
  let selected = -1;
  const showPoint = (index: number) => {
    if (index === selected) return;
    selected = index;
    if (readout.textContent !== part[index]!.title) readout.textContent = part[index]!.title;
    guide.setAttribute('x1', String(xAt(index)));
    guide.setAttribute('x2', String(xAt(index)));
    guide.classList.add('is-visible');
  };
  const focusPoints: SVGCircleElement[] = [];
  const month = new Intl.DateTimeFormat(locale, { month: 'short', timeZone: 'UTC' });
  part.forEach((p, i) => {
    p.values.forEach((value, index) => {
      const point = svgNode(chart, 'circle', {
        cx: xAt(i),
        cy: bottom - (value / max) * plot,
        r: value ? 3 : 2,
        class: `tp-chart-point ${colors[index]}`,
        'data-value': value,
        'data-series': index,
        'data-date': p.from,
        'data-through': p.to,
        tabindex: index === 0 && i === 0 ? 0 : -1,
        role: 'img',
        'aria-label': p.title,
      });
      if (index === 0) focusPoints.push(point);
      point.addEventListener('focus', () => showPoint(i));
    });
    const x = xAt(i);
    const monthly = p.from.slice(0, 7) === p.to.slice(0, 7) && p.end - p.start > 7;
    const text = monthly
      ? month.format(new Date(p.from + 'T00:00:00Z'))
      : dateFormat === 'iso'
        ? p.from.slice(5)
        : dateFormat === 'mdy'
          ? p.from.slice(5, 7) + '/' + p.from.slice(8)
          : p.from.slice(8) + '.' + p.from.slice(5, 7);
    const tick = svgNode(
      chart,
      'text',
      {
        x,
        y: bottom + 18,
        class: 'tp-chart-label tp-day-tick',
        'text-anchor': 'middle',
        'data-date': p.from,
        'data-through': p.to,
      },
      i === 0 ||
        i === part.length - 1 ||
        (i % Math.max(1, Math.ceil(part.length / Math.max(2, Math.floor((width - left) / 62)))) ===
          0 &&
          xAt(part.length - 1) - x >= 48)
        ? text
        : '',
    );
    svgNode(tick, 'title', {}, chartDates(p, dateFormat));
  });
  const readPointer = (event: PointerEvent) => {
    const box = chart.getBoundingClientRect();
    if (!box.width) return;
    const x = ((event.clientX - box.left) / box.width) * width;
    const index =
      part.length === 1
        ? 0
        : Math.min(
            part.length - 1,
            Math.max(
              0,
              Math.round(((x - xAt(0)) / (xAt(part.length - 1) - xAt(0))) * (part.length - 1)),
            ),
          );
    showPoint(index);
  };
  chart.addEventListener('pointermove', readPointer);
  const resetPoint = () => {
    selected = -1;
    readout.textContent = defaultPoint.title;
    guide.classList.remove('is-visible');
  };
  chart.addEventListener('pointerleave', () => {
    const focused = focusPoints.indexOf(chart.ownerDocument.activeElement as SVGCircleElement);
    if (focused < 0) resetPoint();
    else showPoint(focused);
  });
  chart.addEventListener('focusout', (event) => {
    if (!chart.contains(event.relatedTarget as Node | null)) resetPoint();
  });
  chart.addEventListener('pointerdown', readPointer);
  chart.addEventListener('keydown', (event) => {
    const current = focusPoints.indexOf(event.target as SVGCircleElement);
    if (current < 0) return;
    const next =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? part.length - 1
          : event.key === 'ArrowLeft'
            ? Math.max(0, current - 1)
            : event.key === 'ArrowRight'
              ? Math.min(current + 1, part.length - 1)
              : current;
    if (next === current) return;
    event.preventDefault();
    focusPoints[current]!.setAttribute('tabindex', '-1');
    focusPoints[next]!.setAttribute('tabindex', '0');
    focusPoints[next]!.focus();
  });
}
