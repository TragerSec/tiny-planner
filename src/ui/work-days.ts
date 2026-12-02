import { dateKey, parseDate, formatDate, DateFormat } from '../core/dates';
import { button, dateInput, el, field, input } from './dom';
import { Words } from './i18n';
export function workDaysEditor(
  parent: HTMLElement,
  initial: string[],
  date: HTMLInputElement,
  due: HTMLInputElement,
  repeat: HTMLSelectElement,
  w: Words,
  format: DateFormat,
  language: string,
) {
  const box = el(parent, 'div', 'tp-work-dates');
  const state = input(box, 'hidden', JSON.stringify(initial));
  state.dataset.field = 'workDates';
  const read = (): string[] => {
    let raw: unknown;
    try {
      raw = JSON.parse(state.value || '[]');
    } catch {
      return [];
    }
    return Array.isArray(raw)
      ? [
          ...new Set(
            raw.filter(
              (item): item is string => typeof item === 'string' && dateKey(item) === item,
            ),
          ),
        ].sort()
      : [];
  };
  const entry = el(box, 'div', 'tp-work-date-entry');
  const pick = dateInput(field(entry, w.workDates), '', format, language, (key) => append(key));
  const list = el(box, 'div', 'tp-work-date-list');
  const error = el(box, 'p', 'tp-field-error');
  error.setAttribute('role', 'status');
  error.hidden = true;
  const refresh = () => {
    box.hidden = !!repeat.value;
    pick.disabled = !!repeat.value;
    list.replaceChildren();
    const dates = read();
    for (const value of dates) {
      const chip = button(
        list,
        formatDate(value, format),
        () => {
          state.value = JSON.stringify(read().filter((d) => d !== value));
          state.dispatchEvent(
            new state.ownerDocument.defaultView!.Event('change', { bubbles: true }),
          );
        },
        'tp-filter-chip',
      );
      el(chip, 'span', '', '×').setAttribute('aria-hidden', 'true');
      chip.setAttribute('aria-label', `${w.remove}: ${formatDate(value, format)}`);
    }
    error.hidden = true;
  };
  const append = (value: string) => {
    if (repeat.value) return;
    const end = parseDate(due.value, format);
    const dates = read();
    if (
      !value ||
      dates.includes(value) ||
      value === parseDate(date.value, format) ||
      (end && value > end) ||
      dates.length >= 1000
    ) {
      error.textContent = w.invalidWorkDate;
      error.hidden = false;
      return;
    }
    state.value = JSON.stringify([...dates, value].sort());
    pick.value = '';
    state.dispatchEvent(new state.ownerDocument.defaultView!.Event('change', { bubbles: true }));
  };
  const addTyped = () => append(parseDate(pick.value, format));
  const add = button(entry, '+', addTyped, 'tp-work-date-add');
  pick.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.isComposing || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    addTyped();
  });
  add.setAttribute('aria-label', w.addWorkDate);
  add.title = w.addWorkDate;
  for (const control of [date, due, repeat, state]) control.addEventListener('change', refresh);
  refresh();
  return { box, value: read };
}
