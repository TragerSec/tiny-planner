import {
  DateFormat,
  formatDate,
  parseDate,
  timeKey,
  day,
  addDays,
  monthGrid,
  shiftMonth,
  utc,
  dateKey,
} from '../core/dates';
import { setIcon } from 'obsidian';
import { enhanceSelect } from './selection';
import { words } from './i18n';
export function el<K extends keyof HTMLElementTagNameMap>(
  parent: HTMLElement,
  tag: K,
  cls = '',
  text = '',
): HTMLElementTagNameMap[K] {
  return parent.createEl(tag, { cls, text });
}
export function button(
  parent: HTMLElement,
  text: string,
  action: () => void,
  cls = '',
): HTMLButtonElement {
  const b = el(parent, 'button', cls, text);
  b.type = 'button';
  b.addEventListener('click', action);
  return b;
}
export function iconButton(
  parent: HTMLElement,
  icon: string,
  label: string,
  action: () => void,
  cls = '',
): HTMLButtonElement {
  const b = button(parent, '', action, cls);
  b.classList.add('tp-icon-button');
  setIcon(b, icon);
  b.title = label;
  b.setAttribute('aria-label', label);
  return b;
}
export function segmentedProgress(
  parent: HTMLElement,
  label: string,
  value: number,
  total: number,
  className = '',
): HTMLSpanElement {
  const meter = el(parent, 'span', `tp-segmented-progress ${className}`.trim());
  meter.setAttribute('role', 'progressbar');
  meter.setAttribute('aria-label', label);
  meter.setAttribute('aria-valuemin', '0');
  updateSegmentedProgress(meter, value, total);
  return meter;
}

export function checklistCheckbox(label: HTMLLabelElement, checked: boolean): HTMLInputElement {
  const check = input(label, 'checkbox');
  check.checked = checked;
  const mark = el(label, 'span', 'tp-checklist-mark');
  mark.setAttribute('aria-hidden', 'true');
  setIcon(mark, 'check');
  return check;
}
export function updateSegmentedProgress(
  meter: HTMLSpanElement,
  value: number,
  total: number,
): void {
  meter.hidden = !total;
  meter.setAttribute('aria-valuenow', String(value));
  meter.setAttribute('aria-valuemax', String(total));
  meter.title = `${meter.getAttribute('aria-label')} · ${value}/${total}`;
  meter.style.setProperty('--tp-segments', String(total || 1));
  meter.style.setProperty('--tp-fill', `${total ? (value / total) * 100 : 0}%`);
}
export function populateOnOpen(details: HTMLDetailsElement, populate: () => void): void {
  if (details.open) populate();
  else {
    const open = () => {
      if (!details.open) return;
      details.removeEventListener('toggle', open);
      populate();
    };
    details.addEventListener('toggle', open);
  }
}
export function input(
  parent: HTMLElement,
  type: string,
  value = '',
  placeholder = '',
): HTMLInputElement {
  const i = el(parent, 'input');
  i.type = type;
  i.value = value;
  i.placeholder = placeholder;
  return i;
}
export function field(parent: HTMLElement, label: string): HTMLElement {
  const l = el(parent, 'label', 'tp-field');
  el(l, 'span', '', label);
  return l;
}
export function select(
  parent: HTMLElement,
  options: [string, string][],
  value: string,
): HTMLSelectElement {
  const s = el(parent, 'select');
  for (const [v, t] of options) {
    const o = el(s, 'option', '', t);
    o.value = v;
  }
  s.value = value;
  enhanceSelect(s);
  return s;
}

/** Text entry guarantees the chosen order regardless of OS/browser locale. */
export function dateInput(
  parent: HTMLElement,
  value: string,
  format: DateFormat = 'dmy',
  language: string = 'ru',
  onPick?: (key: string) => void,
): HTMLInputElement {
  const wrapper = el(parent, 'div', 'tp-date-control');
  const i = input(wrapper, 'text', formatDate(value, format) || value);
  i.classList.add('tp-date');
  i.dataset.dateFormat = format;
  i.placeholder = format === 'iso' ? 'YYYY-MM-DD' : format === 'mdy' ? 'MM/DD/YYYY' : 'DD.MM.YYYY';
  const label = parent.matches('.tp-field') ? parent.firstElementChild?.textContent : '';
  i.setAttribute('aria-label', label || i.placeholder);
  i.autocomplete = 'off';
  i.inputMode = 'numeric';
  i.maxLength = 10;
  i.addEventListener('input', () => i.setCustomValidity(''));
  i.addEventListener('blur', () => {
    const key = parseDate(i.value, format);
    if (key) i.value = formatDate(key, format);
  });
  attachCalendar(wrapper, i, language, onPick);
  return i;
}
export function readDate(i: HTMLInputElement): string {
  const result = parseDate(i.value, i.dataset.dateFormat as DateFormat);
  if (i.value.trim() && !result) {
    i.setCustomValidity(i.placeholder);
    i.reportValidity();
    throw new Error(`Invalid date. ${i.placeholder}`);
  }
  return result;
}
export function writeDate(i: HTMLInputElement, key: string): void {
  i.value = formatDate(key, i.dataset.dateFormat as DateFormat);
  i.setCustomValidity('');
  i.dispatchEvent(new i.ownerDocument.defaultView!.Event('change', { bubbles: true }));
}

export function timeInput(
  parent: HTMLElement,
  value: string,
  label: string,
  language = 'ru',
): HTMLInputElement {
  const wrapper = el(parent, 'div', 'tp-time-control');
  const i = input(wrapper, 'text', value, language === 'ru' ? 'ЧЧ:ММ' : 'HH:mm');
  i.inputMode = 'numeric';
  i.classList.add('tp-time');
  i.setAttribute('aria-label', label);
  i.autocomplete = 'off';
  i.maxLength = 5;
  i.addEventListener('input', () => i.setCustomValidity(''));
  i.addEventListener('blur', () => {
    const key = timeKey(i.value);
    if (key) i.value = key;
  });
  attachClock(wrapper, i, language);
  return i;
}
export function readTime(i: HTMLInputElement): string {
  const key = timeKey(i.value);
  if (i.value.trim() && !key)
    throw new Error('Invalid appointment time. Use HH:mm from 00:00 to 23:59.');
  return key;
}

function pickerPopup(wrapper: HTMLElement, input: HTMLInputElement, label: string, className = '') {
  const popup = el(wrapper, 'div', `tp-picker-popup ${className}`.trim());
  popup.setAttribute('popover', 'auto');
  popup.setAttribute('role', 'dialog');
  popup.setAttribute('aria-label', label);
  popup.hidden = true;
  const doc = wrapper.ownerDocument;
  const win = doc.defaultView!;
  let listeners: AbortController | undefined;
  let detached: MutationObserver | undefined;
  let anchor: HTMLButtonElement | undefined;
  const place = () => {
    if (!anchor) return;
    const viewport = win.visualViewport;
    const left = (viewport?.offsetLeft ?? 0) + 8;
    const top = (viewport?.offsetTop ?? 0) + 8;
    const right = left + (viewport?.width ?? win.innerWidth) - 16;
    const bottom = top + (viewport?.height ?? win.innerHeight) - 16;
    popup.style.maxWidth = `${Math.max(1, right - left)}px`;
    popup.style.maxHeight = `${Math.max(1, bottom - top)}px`;
    const box = anchor.getBoundingClientRect();
    const { width, height } = popup.getBoundingClientRect();
    const below = box.bottom + 6;
    const above = box.top - height - 6;
    const y = below + height > bottom && above >= top ? above : below;
    popup.style.left = `${Math.max(left, Math.min(box.right - width, right - width))}px`;
    popup.style.top = `${Math.max(top, Math.min(y, bottom - height))}px`;
  };
  const close = (restore = true) => {
    if (popup.hidden) return;
    popup.hidden = true;
    if (popup.hidePopover && popup.matches(':popover-open')) popup.hidePopover();
    anchor?.setAttribute('aria-expanded', 'false');
    anchor = undefined;
    listeners?.abort();
    detached?.disconnect();
    popup.replaceChildren();
    if (restore && input.isConnected) input.focus({ preventScroll: true });
  };
  const open = (trigger: HTMLButtonElement) => {
    anchor = trigger;
    popup.hidden = false;
    popup.showPopover?.();
    trigger.setAttribute('aria-expanded', 'true');
    place();
    listeners = new win.AbortController();
    const { signal } = listeners;
    win.addEventListener('resize', place, { signal });
    win.visualViewport?.addEventListener('resize', place, { signal });
    win.visualViewport?.addEventListener('scroll', place, { signal });
    doc.addEventListener('scroll', place, { capture: true, signal });
    if (!popup.showPopover)
      doc.addEventListener(
        'pointerdown',
        (event) => {
          if (!wrapper.contains(event.target as Node)) close(false);
        },
        { signal },
      );
    detached = new win.MutationObserver(() => {
      if (!wrapper.isConnected) close(false);
    });
    detached.observe(doc.body, { childList: true, subtree: true });
  };
  popup.addEventListener('toggle', (event) => {
    if (event.newState === 'closed' && !popup.matches(':popover-open')) close(false);
  });
  popup.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    close();
  });
  return { popup, open, close };
}

/** The popover owns its dismissal; no document listeners survive detached forms. */
function attachCalendar(
  wrapper: HTMLElement,
  input: HTMLInputElement,
  language: string,
  onPick?: (key: string) => void,
): void {
  const w = words(language);
  const locale = language === 'ru' ? 'ru-RU' : 'en-US';
  const { popup, open, close } = pickerPopup(wrapper, input, w.chooseDate);
  let month = day().slice(0, 7) + '-01';
  let focusDay = '';
  const choose = (key: string) => {
    if (onPick) onPick(key);
    else writeDate(input, key);
    close();
  };
  const render = (focusControl = '') => {
    popup.replaceChildren();
    const header = el(popup, 'div', 'tp-picker-header');
    const previous = iconButton(header, 'chevron-left', w.previous, () => {
      month = shiftMonth(month, -1);
      render('previous');
    });
    previous.dataset.pickerControl = 'previous';
    const monthFormat = new Intl.DateTimeFormat(locale, { month: 'long', timeZone: 'UTC' });
    const monthSelect = select(
      header,
      Array.from({ length: 12 }, (_, index) => {
        const key = String(index + 1).padStart(2, '0');
        return [key, monthFormat.format(utc(`2026-${key}-01`))];
      }),
      month.slice(5, 7),
    );
    monthSelect.setAttribute('aria-label', w.pickerMonth);
    monthSelect.dataset.pickerControl = 'month';
    const year = Number(month.slice(0, 4));
    const years = [...new Set([...Array.from({ length: 201 }, (_, n) => 1900 + n), year])].sort(
      (a, b) => a - b,
    );
    const yearSelect = select(
      header,
      years.map((n) => [String(n).padStart(4, '0'), String(n)]),
      month.slice(0, 4),
    );
    yearSelect.setAttribute('aria-label', w.pickerYear);
    yearSelect.dataset.pickerControl = 'year';
    monthSelect.addEventListener('change', () => {
      month = `${month.slice(0, 4)}-${monthSelect.value}-01`;
      render('month');
    });
    yearSelect.addEventListener('change', () => {
      month = `${yearSelect.value}-${month.slice(5, 7)}-01`;
      render('year');
    });
    const next = iconButton(header, 'chevron-right', w.next, () => {
      month = shiftMonth(month, 1);
      render('next');
    });
    next.dataset.pickerControl = 'next';
    previous.disabled = !dateKey(shiftMonth(month, -1));
    next.disabled = !dateKey(shiftMonth(month, 1));
    const weekdays = el(popup, 'div', 'tp-picker-weekdays');
    const weekdayFormat = new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' });
    for (let n = 0; n < 7; n++)
      el(weekdays, 'span', '', weekdayFormat.format(utc(addDays('2026-10-05', n))));
    const days = el(popup, 'div', 'tp-picker-days');
    const format = input.dataset.dateFormat as DateFormat;
    const today = day();
    const selected = parseDate(input.value, format);
    const candidate = focusDay || selected || today;
    const tabbable = candidate.slice(0, 7) === month.slice(0, 7) ? candidate : month;
    for (const key of monthGrid(month)) {
      const b = button(days, String(Number(key.slice(8))), () => choose(key), 'tp-picker-day');
      if (!dateKey(key)) {
        b.hidden = true;
        continue;
      }
      b.dataset.pickerDay = key;
      b.setAttribute('aria-label', formatDate(key, format));
      b.setAttribute('aria-pressed', String(key === selected));
      if (key === today) b.setAttribute('aria-current', 'date');
      b.classList.toggle('tp-picker-outside', key.slice(0, 7) !== month.slice(0, 7));
      b.tabIndex = key === tabbable ? 0 : -1;
    }
    const offsets: Record<string, number> = {
      ArrowLeft: -1,
      ArrowRight: 1,
      ArrowUp: -7,
      ArrowDown: 7,
    };
    days.addEventListener('keydown', (event) => {
      const offset = offsets[event.key];
      const button = event.target as HTMLButtonElement;
      const key = button.dataset.pickerDay;
      if (typeof offset !== 'number' || !key) return;
      event.preventDefault();
      const target = addDays(key, offset);
      if (!dateKey(target)) return;
      focusDay = target;
      if (focusDay.slice(0, 7) !== month.slice(0, 7)) {
        month = focusDay.slice(0, 7) + '-01';
        render('day');
        return;
      }
      const nextDay = days.querySelector<HTMLButtonElement>(`[data-picker-day="${focusDay}"]`)!;
      days.querySelector<HTMLElement>('[tabindex="0"]')?.setAttribute('tabindex', '-1');
      nextDay.tabIndex = 0;
      nextDay.focus();
    });
    const actions = el(popup, 'div', 'tp-picker-actions');
    button(actions, w.today, () => choose(day()));
    if (!onPick) button(actions, w.clearDate, () => choose(''));
    if (focusControl)
      popup
        .querySelector<HTMLElement>(
          focusControl === 'day'
            ? `[data-picker-day="${focusDay}"]`
            : `[data-picker-control="${focusControl}"]`,
        )
        ?.focus();
  };
  const trigger = iconButton(
    wrapper,
    'calendar',
    w.chooseDate,
    () => {
      if (!popup.hidden) {
        close();
        return;
      }
      const selected = parseDate(input.value, input.dataset.dateFormat as DateFormat);
      month = (selected || day()).slice(0, 7) + '-01';
      focusDay = '';
      render();
      open(trigger);
      popup.querySelector<HTMLElement>('.tp-picker-day[tabindex="0"]')?.focus();
    },
    'tp-date-picker-button',
  );
  trigger.setAttribute('aria-haspopup', 'dialog');
  trigger.setAttribute('aria-expanded', 'false');
}

/** A theme-owned 24-hour picker avoids OS-dependent AM/PM and native input styling. */
function attachClock(wrapper: HTMLElement, input: HTMLInputElement, language: string): void {
  const w = words(language);
  const { popup, open, close } = pickerPopup(wrapper, input, w.chooseTime, 'tp-clock-popup');
  const apply = (value: string) => {
    input.value = value;
    input.setCustomValidity('');
    input.dispatchEvent(new input.ownerDocument.defaultView!.Event('change', { bubbles: true }));
    close();
  };
  const trigger = iconButton(
    wrapper,
    'clock',
    w.chooseTime,
    () => {
      if (!popup.hidden) {
        close();
        return;
      }
      const value = timeKey(input.value) || '09:00';
      const grid = el(popup, 'div', 'tp-clock-grid');
      const hours = select(
        field(grid, w.clockHours),
        Array.from({ length: 24 }, (_, n) => [
          String(n).padStart(2, '0'),
          String(n).padStart(2, '0'),
        ]),
        value.slice(0, 2),
      );
      hours.setAttribute('aria-label', w.clockHours);
      const minutes = select(
        field(grid, w.clockMinutes),
        Array.from({ length: 60 }, (_, n) => [
          String(n).padStart(2, '0'),
          String(n).padStart(2, '0'),
        ]),
        value.slice(3, 5),
      );
      minutes.setAttribute('aria-label', w.clockMinutes);
      const actions = el(popup, 'div', 'tp-picker-actions');
      button(actions, w.clearTime, () => apply(''));
      button(actions, w.applyTime, () => apply(`${hours.value}:${minutes.value}`), 'mod-cta');
      open(trigger);
      hours.focus();
    },
    'tp-time-picker-button',
  );
  trigger.setAttribute('aria-haspopup', 'dialog');
  trigger.setAttribute('aria-expanded', 'false');
}

/** Reserve both intrinsic label widths, including translated text and host font metrics. */
export function stabilizeButton(
  target: HTMLButtonElement,
  labels: readonly [string, string],
): void {
  const text = target.textContent || '';
  target.textContent = '';
  target.classList.add('tp-stable-button');
  target.dataset.labelA = labels[0];
  target.dataset.labelB = labels[1];
  el(target, 'span', 'tp-button-label', text);
}
