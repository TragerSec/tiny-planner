import test from 'node:test';
import assert from 'node:assert/strict';
import TinyPlanner from '../src/main';
import { readFileSync } from 'node:fs';
import { words, messageText } from '../src/ui/i18n';
import { PlannerView } from '../src/ui/view';
import { TaskModal, ImportModal, SubscriptionModal, CalendarJumpModal } from '../src/ui/modals';
import {
  addDays,
  day,
  shiftMonth,
  formatDate,
  calendarPeriod,
  periodDates,
} from '../src/core/dates';
import { expand, taskItem } from '../src/core/selectors';
import { TaskDraft } from '../src/services/tasks';
const mock = require('../tests/mock-obsidian.cjs');
const tick = () => new Promise((r) => setTimeout(r, 12));
const draft = (v: Partial<TaskDraft> = {}): TaskDraft => ({
  title: 'Example',
  scheduled: day(),
  due: '',
  project: '',
  kind: 'task',
  recurrence: '',
  minutes: 0,
  priority: 'normal',
  ...v,
});
async function fixture() {
  const dom = mock.makeDOM();
  const app = mock.makeApp();
  const plugin = new TinyPlanner(app, { id: 'tiny-planner' } as any);
  await plugin.onload();
  const view = new PlannerView({ app } as any, plugin);
  await view.onOpen();
  return {
    dom,
    app,
    plugin,
    view,
    root: view.contentEl,
    async close() {
      await view.onClose();
      plugin.unload();
      dom.window.close();
    },
  };
}
function byText(root: HTMLElement, text: string): HTMLButtonElement {
  const b = [...root.querySelectorAll('button')].find((b) => b.textContent === text);
  assert.ok(b, `Missing button: ${text}`);
  return b;
}
function click(el: Element | null) {
  assert.ok(el);
  (el as HTMLElement).click();
}
function setCalendarCheck(root: HTMLElement, selector: string, checked: boolean) {
  const control = root.querySelector<HTMLInputElement>(selector)!;
  assert.ok(control);
  control.checked = checked;
  control.dispatchEvent(new window.Event('change', { bubbles: true }));
}
function change(el: HTMLInputElement | HTMLSelectElement, value: string) {
  el.value = value;
  el.dispatchEvent(new window.Event('change', { bubbles: true }));
}
function openFinanceDetails(root: HTMLElement) {
  const details = root.querySelector<HTMLDetailsElement>('.tp-finance-daily')!;
  if (!details.open) {
    details.open = true;
    details.dispatchEvent(new window.Event('toggle'));
  }
}

function submit(form: HTMLFormElement) {
  form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
}
function dragEvent(name: string, target: HTMLElement, transfer: any) {
  const e = new window.Event(name, { bubbles: true, cancelable: true });
  Object.defineProperty(e, 'dataTransfer', { value: transfer });
  target.dispatchEvent(e);
}
test('UI recurring checkbox keeps completed day visible and can reopen', async () => {
  const f = await fixture();
  try {
    await f.plugin.service.createTask(draft({ recurrence: 'FREQ=DAILY' }));
    click(f.root.querySelector('.tp-check'));
    await tick();
    assert.ok(f.root.querySelector('.tp-done'));
    assert.equal(f.root.querySelector('.tp-task-title')?.textContent, 'Example');
    click(f.root.querySelector('.tp-check'));
    await tick();
    assert.ok(f.root.querySelector('.tp-todo'));
    assert.equal(f.plugin.repo.snapshot().tasks[0]?.occurrences[day()]?.status, 'todo');
  } finally {
    await f.close();
  }
});
test('UI failed action resolves task and can reopen it', async () => {
  const f = await fixture();
  try {
    await f.plugin.service.createTask(draft());
    click(f.root.querySelector('.tp-fail-button'));
    await tick();
    assert.ok(f.root.querySelector('.tp-failed'));
    click(f.root.querySelector('.tp-fail-button'));
    await tick();
    assert.ok(f.root.querySelector('.tp-todo'));
  } finally {
    await f.close();
  }
});
test('UI Today includes overdue daily and weekly tasks', async () => {
  const f = await fixture();
  try {
    await f.plugin.service.createTask(
      draft({ title: 'Daily', scheduled: addDays(day(), -1), recurrence: 'FREQ=DAILY' }),
    );
    await f.plugin.service.createTask(
      draft({ title: 'Weekly', scheduled: addDays(day(), -7), recurrence: 'FREQ=WEEKLY' }),
    );
    const overdue = f.root.querySelector<HTMLDetailsElement>('.tp-today-overdue')!;
    assert.equal(overdue.open, false);
    overdue.open = true;
    await tick();
    assert.equal(f.root.querySelectorAll('.tp-overdue').length, 2);
  } finally {
    await f.close();
  }
});
test('unassigned tasks appear in Inbox instead of Areas and goals', async () => {
  const f = await fixture();
  try {
    await f.plugin.service.createTask(draft({ title: 'Inbox only', scheduled: '' }));
    click(f.root.querySelector('[data-tab=projects]'));
    assert.equal(f.root.querySelector('.tp-task-title'), null);
    click(f.root.querySelector('[data-tab=inbox]'));
    assert.equal(f.root.querySelector('.tp-task-title')?.textContent, 'Inbox only');
  } finally {
    await f.close();
  }
});

test('two weeks starts on the current Monday and navigates and restores its mode', async () => {
  const f = await fixture();
  try {
    const monday = calendarPeriod(day(), 7).from;
    await f.plugin.service.createTask(
      draft({ title: 'Second week', scheduled: addDays(monday, 8) }),
    );
    click(f.root.querySelector('[data-tab=calendar]'));
    click(f.root.querySelector('[data-calendar-view=two-weeks]'));
    const days = () =>
      Array.from(
        f.root.querySelectorAll<HTMLElement>('.tp-calendar-grid [data-day]'),
        (cell) => cell.dataset.day,
      );
    assert.deepEqual(
      days(),
      Array.from({ length: 14 }, (_, offset) => addDays(monday, offset)),
    );
    assert.equal(
      f.root.querySelector('.tp-calendar-grid .tp-task-title')?.textContent,
      'Second week',
    );
    click(f.root.querySelector('.tp-calendar-navigation > button:last-child'));
    assert.equal(days()[0], addDays(monday, 14));
    click(f.root.querySelector('.tp-calendar-navigation > button:first-child'));
    assert.equal(days()[0], monday);
    f.view.rebuild();
    assert.equal(
      f.root.querySelector('[data-calendar-view=two-weeks]')?.getAttribute('aria-pressed'),
      'true',
    );
  } finally {
    await f.close();
  }
});

test('UI deleted task goes to trash and Undo restores it', async () => {
  const f = await fixture();
  try {
    await f.plugin.service.createTask(draft());
    click(f.root.querySelector('.tp-delete-button'));
    byText(document.querySelector('.tp-modal')!, 'Удалить').click();
    await tick();
    assert.equal(f.plugin.repo.snapshot().tasks.length, 0);
    assert.equal(f.app.vault.trash.length, 1);
    click(f.root.querySelector('[aria-label="Отменить действие"]'));
    await tick();
    assert.equal(f.plugin.repo.snapshot().tasks.length, 1);
  } finally {
    await f.close();
  }
});
test('UI deletes one recurrence without deleting its series', async () => {
  const f = await fixture();
  try {
    await f.plugin.service.createTask(draft({ recurrence: 'FREQ=DAILY' }));
    click(f.root.querySelector('.tp-delete-button'));
    byText(document.querySelector('.tp-modal')!, 'Только этот день').click();
    await tick();
    assert.equal(f.plugin.repo.snapshot().tasks.length, 1);
    assert.equal(f.root.querySelectorAll('.tp-task').length, 0);
    assert.equal(
      expand(f.plugin.repo.snapshot().tasks[0]!, addDays(day(), 1), addDays(day(), 1)).length,
      1,
    );
  } finally {
    await f.close();
  }
});
test('UI calendar hover navigation keeps dragged node attached and drops next month', async () => {
  const f = await fixture();
  try {
    await f.plugin.service.createTask(draft());
    click(f.root.querySelector('[data-tab=calendar]'));
    const source = f.root.querySelector<HTMLElement>(`[data-day="${day()}"] .tp-task`)!;
    const originalParent = source.parentElement;
    const transfer = { setData() {}, effectAllowed: '', dropEffect: '' };
    dragEvent('dragstart', source, transfer);
    dragEvent('dragover', f.root.querySelector('[aria-label="Следующий месяц"]')!, transfer);
    await new Promise((r) => setTimeout(r, 720));
    assert.equal(source.isConnected, true);
    assert.equal(source.parentElement, originalParent);
    assert.ok(source.closest('.tp-calendar-retained'));
    const target = shiftMonth(day(), 1).slice(0, 7) + '-12';
    dragEvent('drop', f.root.querySelector(`[data-day="${target}"]`)!, transfer);
    await tick();
    assert.equal(f.plugin.repo.snapshot().tasks[0]?.scheduled, target);
    assert.ok(f.root.querySelector(`[data-day="${target}"] .tp-task`));
    assert.equal(f.root.querySelectorAll('.tp-calendar-retained').length, 0);
  } finally {
    await f.close();
  }
});
test('UI occurrence can be moved into distant month through a date dialog', async () => {
  const f = await fixture();
  try {
    await f.plugin.service.createTask(draft({ recurrence: 'FREQ=DAILY' }));
    click(f.root.querySelector('[aria-label="Перенести"]'));
    const date = document.querySelector<HTMLInputElement>('.tp-modal input.tp-date')!;
    date.value = '2027-02-06';
    byText(document.querySelector('.tp-modal')!, 'Сохранить').click();
    await tick();
    assert.equal(f.plugin.repo.snapshot().tasks[0]?.moves[day()], '2027-02-06');
  } finally {
    await f.close();
  }
});
test('UI task details manually record occurrence minutes', async () => {
  const f = await fixture();
  try {
    await f.plugin.service.createTask(draft({ recurrence: 'FREQ=DAILY' }));
    click(f.root.querySelector('.tp-task-title'));
    document.querySelector<HTMLInputElement>('.tp-modal [data-field=minutes]')!.value = '24';
    submit(document.querySelector('.tp-modal form')!);
    await tick();
    assert.equal(f.plugin.repo.snapshot().tasks[0]?.occurrences[day()]?.minutes, 24);
    assert.ok(f.root.textContent?.includes('24 мин'));
  } finally {
    await f.close();
  }
});
test('UI status in task details changes completed task back to open', async () => {
  const f = await fixture();
  try {
    await f.plugin.service.createTask(draft());
    click(f.root.querySelector('.tp-check'));
    await tick();
    click(f.root.querySelector('.tp-task-title'));
    const statuses = [...document.querySelectorAll<HTMLSelectElement>('.tp-modal select')].find(
      (s) => [...s.options].some((o) => o.value === 'failed'),
    )!;
    change(statuses, 'todo');
    submit(document.querySelector('.tp-modal form')!);
    await tick();
    assert.equal(f.plugin.repo.snapshot().tasks[0]?.status, 'todo');
  } finally {
    await f.close();
  }
});
test('UI repeat creation fills missing anchor and validates custom rules', async () => {
  const f = await fixture();
  try {
    new TaskModal(f.plugin).open();
    document.querySelector<HTMLInputElement>('.tp-modal input[type=text]')!.value = 'Routine';
    const repeat = [...document.querySelectorAll<HTMLSelectElement>('.tp-modal select')].find((s) =>
      [...s.options].some((o) => o.value === 'FREQ=DAILY'),
    )!;
    change(repeat, 'FREQ=DAILY');
    assert.equal(
      document.querySelector<HTMLInputElement>('.tp-modal input.tp-date')!.value,
      formatDate(day()),
    );
    submit(document.querySelector('.tp-modal form')!);
    await tick();
    assert.equal(f.plugin.repo.snapshot().tasks[0]?.recurrence, 'FREQ=DAILY');
  } finally {
    await f.close();
  }
});
test('UI Today/Tomorrow shortcuts change work day and preserve a separate deadline', async () => {
  const f = await fixture();
  try {
    new TaskModal(f.plugin, undefined, { due: addDays(day(), 10) }).open();
    byText(document.querySelector('.tp-modal')!, 'Завтра').click();
    const date = document.querySelector<HTMLInputElement>('.tp-task-date-field input.tp-date')!;
    const due = document.querySelector<HTMLInputElement>('[data-section=planning] input.tp-date')!;
    assert.equal(date.value, formatDate(addDays(day(), 1)));
    assert.equal(due.value, formatDate(addDays(day(), 10)));
    byText(document.querySelector('.tp-modal')!, 'Сегодня').click();
    assert.equal(date.value, formatDate(day()));
    assert.equal(due.value, formatDate(addDays(day(), 10)));
  } finally {
    await f.close();
  }
});
test('UI no-date subscription remains undated and disappears when cancelled', async () => {
  const f = await fixture();
  try {
    await f.plugin.service.createTask(draft({ kind: 'subscription', scheduled: '' }));
    f.view.navigate('subscriptions');
    click(f.root.querySelector('[data-expense-mode=subscriptions]'));
    assert.equal(f.root.querySelectorAll('.tp-subscription').length, 1);
    click(f.root.querySelector('.tp-subscription-menu summary'));
    click(f.root.querySelector('.tp-subscription-toggle'));
    await tick();
    assert.equal(f.root.querySelectorAll('.tp-subscription').length, 0);
    assert.equal(f.plugin.repo.snapshot().tasks[0]?.scheduled, '');
  } finally {
    await f.close();
  }
});
test('UI area/project creation gives a task an unambiguous hierarchy', async () => {
  const f = await fixture();
  try {
    await f.plugin.service.createNote('area', 'Home', {});
    const area = f.plugin.repo.snapshot().areas[0]!;
    await f.plugin.service.createNote('project', 'Household chores', {
      area: `[[${area.path}]]`,
      status: 'active',
    });
    const project = f.plugin.repo.snapshot().projects[0]!;
    await f.plugin.service.createTask(
      draft({ title: 'Take out the trash', project: project.path }),
    );
    click(f.root.querySelector('[data-tab=projects]'));
    assert.equal(f.root.querySelector('.tp-area h2')?.textContent, 'Home');
    assert.equal(f.root.querySelector('.tp-project strong')?.textContent, 'Household chores');
    const card = f.root.querySelector<HTMLDetailsElement>('.tp-project')!;
    assert.equal(card.open, false);
    card.open = true;
    await tick();
    assert.ok(f.root.querySelector('.tp-task-title')?.textContent?.includes('Take out the trash'));
  } finally {
    await f.close();
  }
});
test('UI project collapsed state survives external task changes', async () => {
  const f = await fixture();
  try {
    const p = await f.plugin.service.createNote('project', 'Example project', { status: 'active' });
    await f.plugin.service.createTask(draft({ project: p.path }));
    click(f.root.querySelector('[data-tab=projects]'));
    const detail = f.root.querySelector<HTMLDetailsElement>('.tp-project')!;
    detail.open = false;
    await f.plugin.service.status(taskItem(f.plugin.repo.snapshot().tasks[0]!, day()), 'done');
    assert.equal(f.root.querySelector<HTMLDetailsElement>('.tp-project')?.open, false);
  } finally {
    await f.close();
  }
});
test('UI external refresh keeps active search and focus', async () => {
  const f = await fixture();
  try {
    await f.plugin.service.createTask(draft());
    click(f.root.querySelector('.tp-filters-toggle'));
    const title = f.root.querySelector<HTMLInputElement>('input[type=search]')!;
    title.value = 'Unsaved next task';
    title.focus();
    await f.plugin.service.status(taskItem(f.plugin.repo.snapshot().tasks[0]!, day()), 'done');
    assert.equal(title.value, 'Unsaved next task');
    assert.equal(document.activeElement, title);
  } finally {
    await f.close();
  }
});
test('UI search filters tasks without resetting quick-entry fields', async () => {
  const f = await fixture();
  try {
    await f.plugin.service.createTask(draft({ title: 'Alpha' }));
    await f.plugin.service.createTask(draft({ title: 'Beta' }));
    const search = f.root.querySelector<HTMLInputElement>('input[type=search]')!;
    search.value = 'Beta';
    search.dispatchEvent(new window.Event('input', { bubbles: true }));
    assert.equal(f.root.querySelectorAll('.tp-task').length, 1);
    assert.equal(f.root.querySelector('.tp-task-title')?.textContent, 'Beta');
  } finally {
    await f.close();
  }
});
test('UI multiple views contain no repeated DOM IDs and own separate modals', async () => {
  const f = await fixture();
  let second: PlannerView | undefined;
  try {
    second = new PlannerView({ app: f.app } as any, f.plugin);
    await second.onOpen();
    new TaskModal(f.plugin).open();
    const ids = [...document.querySelectorAll('[id]')].map((n) => n.id);
    assert.equal(ids.length, new Set(ids).size);
    assert.equal(document.querySelectorAll('.tp-shell').length, 2);
    await second.onClose();
    assert.equal(f.root.querySelectorAll('.tp-shell').length, 1);
  } finally {
    await second?.onClose();
    await f.close();
  }
});
test('UI importer reports warnings and never changes original files', async () => {
  const f = await fixture();
  try {
    const note = await f.app.vault.create(
      'Tasks/Old.md',
      '---\nstatus: open\nprojects: ["[[Missing]]"]\n---\nOriginal',
    );
    const before = await f.app.vault.read(note);
    new ImportModal(f.plugin).open();
    byText(document.querySelector('.tp-modal')!, 'Импортировать копии').click();
    await tick();
    assert.ok(document.querySelector('.tp-import-warnings'));
    assert.equal(await f.app.vault.read(note), before);
  } finally {
    await f.close();
  }
});
test('UI unload detaches view updates and cancels hover navigation', async () => {
  const f = await fixture();
  await f.plugin.service.createTask(draft());
  await f.view.onClose();
  f.plugin.repo.emit();
  assert.equal(f.root.childElementCount, 0);
  f.plugin.unload();
  f.dom.window.close();
});
test('production CSS hides the custom repeat field and strikes completed/failed titles', async () => {
  const f = await fixture();
  try {
    const fs = require('node:fs'),
      path = require('node:path');
    const style = document.createElement('style');
    style.textContent = fs.readFileSync(path.join(__dirname, '../styles.css'), 'utf8');
    document.head.append(style);
    new TaskModal(f.plugin).open();
    const custom = document.querySelector<HTMLElement>('.tp-modal [hidden]')!;
    assert.ok(custom);
    assert.equal(window.getComputedStyle(custom).display, 'none');
    await f.plugin.service.createTask(draft());
    const item = taskItem(f.plugin.repo.snapshot().tasks[0]!, day());
    await f.plugin.service.status(item, 'done');
    assert.equal(
      window.getComputedStyle(f.root.querySelector('.tp-task-title')!).textDecoration,
      'line-through',
    );
    await f.plugin.service.status(item, 'failed');
    assert.equal(
      window.getComputedStyle(f.root.querySelector('.tp-task-title')!).textDecoration,
      'line-through',
    );
  } finally {
    await f.close();
  }
});
test('UI deleted selected project resets filter and keeps tasks in Inbox', async () => {
  const f = await fixture();
  try {
    const p = await f.plugin.service.createNote('project', 'To delete', {});
    await f.plugin.service.createTask(draft({ project: p.path, scheduled: '' }));
    const filters = f.root.querySelectorAll<HTMLSelectElement>('.tp-filter-panel select');
    change(filters[1]!, p.path);
    await f.plugin.service.trash(p.path);
    assert.equal(f.root.querySelectorAll('.tp-task').length, 0);
    click(f.root.querySelector('[data-tab=inbox]'));
    assert.equal(f.root.querySelectorAll('.tp-task').length, 1);
  } finally {
    await f.close();
  }
});
test('UI recurring minutes/status/details save is one undo operation', async () => {
  const f = await fixture();
  try {
    await f.plugin.service.createTask(draft({ recurrence: 'FREQ=DAILY' }));
    click(f.root.querySelector('.tp-task-title'));
    document.querySelector<HTMLInputElement>('.tp-modal input[type=text]')!.value = 'Changed title';
    document.querySelector<HTMLInputElement>('.tp-modal [data-field=minutes]')!.value = '15';
    const status = [...document.querySelectorAll<HTMLSelectElement>('.tp-modal select')].find((s) =>
      [...s.options].some((o) => o.value === 'failed'),
    )!;
    change(status, 'done');
    submit(document.querySelector('.tp-modal form')!);
    await tick();
    await f.plugin.service.undo();
    const t = f.plugin.repo.snapshot().tasks[0]!;
    assert.equal(t.title, 'Example');
    assert.equal(t.occurrences[day()], undefined);
  } finally {
    await f.close();
  }
});
test('UI disabling recurrence keeps selected completion and entered minutes', async () => {
  const f = await fixture();
  try {
    await f.plugin.service.createTask(draft({ recurrence: 'FREQ=DAILY' }));
    click(f.root.querySelector('.tp-check'));
    await tick();
    click(f.root.querySelector('.tp-task-title'));
    const repeat = [...document.querySelectorAll<HTMLSelectElement>('.tp-modal select')].find((s) =>
      [...s.options].some((o) => o.value === 'FREQ=DAILY'),
    )!;
    change(repeat, '');
    document.querySelector<HTMLInputElement>('.tp-modal [data-field=minutes]')!.value = '19';
    submit(document.querySelector('.tp-modal form')!);
    await tick();
    const t = f.plugin.repo.snapshot().tasks[0]!;
    assert.equal(t.recurrence, '');
    assert.equal(t.status, 'done');
    assert.equal(t.minutes, 19);
  } finally {
    await f.close();
  }
});
test('UI negative occurrence minutes cannot partially change title', async () => {
  const f = await fixture();
  try {
    await f.plugin.service.createTask(draft({ recurrence: 'FREQ=DAILY' }));
    click(f.root.querySelector('.tp-task-title'));
    document.querySelector<HTMLInputElement>('.tp-modal input[type=text]')!.value =
      'Should not persist';
    document.querySelector<HTMLInputElement>('.tp-modal [data-field=minutes]')!.value = '-4';
    submit(document.querySelector('.tp-modal form')!);
    await tick();
    assert.equal(f.plugin.repo.snapshot().tasks[0]?.title, 'Example');
  } finally {
    await f.close();
  }
});
test('UI a narrow desktop pane adapts independently of window width and disconnects observer', async () => {
  const f = await fixture();
  let callback: ResizeObserverCallback | undefined,
    disconnected = false;
  (window as any).ResizeObserver = class {
    constructor(fn: ResizeObserverCallback) {
      callback = fn;
    }
    observe() {}
    disconnect() {
      disconnected = true;
    }
  };
  const view = new PlannerView({ app: f.app } as any, f.plugin);
  try {
    await view.onOpen();
    callback!([{ contentRect: { width: 390 } }] as any, {} as any);
    assert(view.contentEl.classList.contains('tp-mobile'));
    callback!([{ contentRect: { width: 1200 } }] as any, {} as any);
    assert(!view.contentEl.classList.contains('tp-mobile'));
    assert(!view.contentEl.classList.contains('tp-narrow'));
    await view.onClose();
    assert(disconnected);
  } finally {
    await view.onClose();
    await f.close();
  }
});
test('UI crowded calendar displays all tasks and goal deadlines without finance entries or more buttons', async () => {
  const f = await fixture();
  try {
    for (let i = 0; i < 18; i++) await f.plugin.service.createTask(draft({ title: `Task ${i}` }));
    for (let i = 0; i < 3; i++) {
      await f.plugin.service.createNote('project', `Deadline ${i}`, {
        due: day(),
        status: 'in-progress',
      });
      await f.plugin.service.saveSubscription({
        title: `Subscription ${i}`,
        scheduled: day(),
        active: true,
        amount: 10,
        currency: 'USD',
        billingPeriod: 'monthly',
        project: '',
        description: '',
      });
    }
    click(f.root.querySelector('[data-tab=calendar]'));
    const cell = f.root.querySelector<HTMLElement>(`[data-day="${day()}"]`)!;
    assert.equal(cell.querySelectorAll('.tp-task').length, 18);
    assert.equal(cell.querySelectorAll('.tp-calendar-project').length, 3);
    assert.equal(cell.querySelectorAll('.tp-calendar-payment').length, 0);
    assert.equal(f.root.querySelectorAll('.tp-show-more,[data-range-more]').length, 0);
    assert.equal(
      f.plugin.repo.snapshot().tasks.filter((t) => t.kind !== 'subscription').length,
      18,
    );
  } finally {
    await f.close();
  }
});
test('UI project contents load on open and keep status actions working', async () => {
  const f = await fixture();
  try {
    const p = await f.plugin.service.createNote('project', 'Lazy project', { status: 'active' });
    await f.plugin.service.createTask(draft({ project: p.path }));
    click(f.root.querySelector('[data-tab=projects]'));
    let card = f.root.querySelector<HTMLDetailsElement>('.tp-project')!;
    assert.equal(card.querySelectorAll('.tp-task').length, 0);
    card.open = true;
    await tick();
    assert.equal(card.querySelectorAll('.tp-task').length, 1);
    click(card.querySelector('.tp-check'));
    await tick();
    card = f.root.querySelector<HTMLDetailsElement>('.tp-project')!;
    assert.equal(card.open, true);
    assert.ok(card.querySelector('.tp-done'));
    card.open = false;
    await tick();
    assert.equal(card.querySelectorAll('.tp-task').length, 0);
  } finally {
    await f.close();
  }
});
test('UI large project groups expose every card through pagination', async () => {
  const f = await fixture();
  try {
    for (let i = 0; i < 35; i++)
      await f.plugin.service.createNote('project', `Project ${i}`, { status: 'active' });
    click(f.root.querySelector('[data-tab=projects]'));
    assert.equal(f.root.querySelectorAll('.tp-project').length, 30);
    click(f.root.querySelector('.tp-area-goals > .tp-show-more'));
    assert.equal(f.root.querySelectorAll('.tp-project').length, 35);
    assert.equal(f.root.querySelectorAll('.tp-task').length, 0);
  } finally {
    await f.close();
  }
});

test('UI statistics empty/filtered states have zeros, no NaN and no quick-entry clutter', async () => {
  const f = await fixture();
  try {
    click(f.root.querySelector('[data-tab=statistics]'));
    assert.equal(f.root.querySelector('.tp-quick'), null);
    assert.equal(f.root.querySelector('.tp-total-done dd')?.textContent, '0');
    assert.equal(f.root.querySelector('.tp-activity-details tbody'), null);
    assert.equal(f.root.querySelectorAll('.tp-activity-total').length, 3);
    assert.doesNotMatch(f.root.textContent!, /NaN|Infinity/);
    const search = f.root.querySelector<HTMLInputElement>('input[type=search]')!;
    search.value = 'No match';
    search.dispatchEvent(new window.Event('input', { bubbles: true }));
    assert.equal(f.root.querySelectorAll('[data-project]').length, 0);
  } finally {
    await f.close();
  }
});
test('UI statistics update after resolution, Undo and an external note edit', async () => {
  const f = await fixture();
  try {
    const t = await f.plugin.service.createTask(draft());
    click(f.root.querySelector('[data-tab=statistics]'));
    assert.equal(f.root.querySelector('.tp-total-done dd')?.textContent, '0');
    await f.plugin.service.status(taskItem(f.plugin.repo.snapshot().tasks[0]!, day()), 'done');
    assert.equal(f.root.querySelector('.tp-total-done dd')?.textContent, '1');
    assert.equal(
      f.root.querySelectorAll('.tp-activity-chart .tp-chart-point:not([data-value="0"])').length,
      1,
    );
    await f.plugin.service.undo();
    assert.equal(f.root.querySelector('.tp-total-done dd')?.textContent, '0');
    const file = f.app.vault.getAbstractFileByPath(t.path);
    f.root.querySelector<HTMLButtonElement>('[data-period="7"]')!.focus();
    await f.app.fileManager.processFrontMatter(file, (fm: any) => {
      fm.status = 'failed';
      fm.failedDate = day();
      fm.actualMinutes = 35;
    });
    await tick();
    assert.equal(f.root.querySelector('.tp-total-done dd')?.textContent, '0');
    assert.match(f.root.querySelector('.tp-total-time')!.textContent!, /35/);
    assert.equal(f.root.querySelectorAll('.tp-activity-chart path.tp-chart-failed').length, 1);
    assert.equal(document.activeElement, f.root.querySelector('[data-period="7"]'));
  } finally {
    await f.close();
  }
});
test('UI period selection changes the bounded daily table and preserves disclosure', async () => {
  const f = await fixture();
  try {
    const t = await f.plugin.service.createTask(draft());
    const file = f.app.vault.getAbstractFileByPath(t.path);
    await f.app.fileManager.processFrontMatter(file, (fm: any) => {
      fm.status = 'done';
      fm.scheduled = calendarPeriod(day(), 30).from;
      fm.completedDate = day();
    });
    await tick();
    click(f.root.querySelector('[data-tab=statistics]'));
    assert.equal(
      f.root.querySelectorAll('.tp-activity-chart .tp-chart-point:not([data-value="0"])').length,
      1,
    );
    f.root.querySelector<HTMLDetailsElement>('.tp-activity-details')!.open = true;
    await tick();
    click(f.root.querySelector('[data-period="7"]'));
    assert.equal(f.root.querySelectorAll('.tp-activity-details tbody tr').length, 7);
    const monthStart = calendarPeriod(day(), 30).from;
    const week = calendarPeriod(day(), 7);
    assert.equal(
      f.root.querySelectorAll('.tp-activity-chart .tp-chart-point:not([data-value="0"])').length,
      Number(monthStart >= week.from && monthStart <= week.to),
    );
    assert.equal(f.root.querySelector<HTMLDetailsElement>('.tp-activity-details')!.open, true);
    assert.equal(document.activeElement, f.root.querySelector('[data-period="7"]'));
    click(f.root.querySelector('[data-period="90"]'));
    assert.equal(
      f.root.querySelectorAll('.tp-activity-details tbody tr').length,
      periodDates(day(), 90).length,
    );
    assert.equal(
      f.root.querySelectorAll('.tp-activity-chart .tp-chart-point:not([data-value="0"])').length,
      1,
    );
  } finally {
    await f.close();
  }
});
test('recurring tasks use one shared description even when the editor is rebuilt', async () => {
  const f = await fixture();
  try {
    const description = 'Line one\n\nLine two';
    await f.plugin.service.createTask(draft({ recurrence: 'FREQ=DAILY', description }));
    const task = f.plugin.repo.snapshot().tasks[0]!;
    const [first, second] = expand(task, day(), addDays(day(), 1));
    const editor = new TaskModal(f.plugin, first);
    editor.open();
    editor.onOpen();
    assert.equal(editor.contentEl.querySelectorAll('textarea.tp-description').length, 1);
    assert.equal(
      editor.contentEl.querySelector<HTMLTextAreaElement>('textarea.tp-description')?.value,
      description,
    );
    submit(editor.contentEl.querySelector('form')!);
    await tick();
    assert.equal(f.plugin.repo.snapshot().tasks[0]?.description, description);
    const other = new TaskModal(f.plugin, second);
    other.open();
    assert.equal(
      other.contentEl.querySelector<HTMLTextAreaElement>('textarea.tp-description')?.value,
      description,
    );
  } finally {
    await f.close();
  }
});
test('UI checklist saves and the card shows progress without closing the task', async () => {
  const f = await fixture();
  try {
    const modal = new TaskModal(f.plugin, undefined, { scheduled: day() });
    modal.open();
    const root = modal.contentEl;
    root.querySelector<HTMLInputElement>('input[type=text]')!.value = 'Оформить страховку';
    const checklist = root.querySelector<HTMLElement>('.tp-checklist')!;
    const composer = checklist.querySelector<HTMLInputElement>('.tp-checklist-composer input')!;
    composer.value = 'Сравнить варианты';
    composer.dispatchEvent(
      new f.dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
    );
    assert.equal(composer.value, '');
    composer.value = 'Выбрать врача';
    root.querySelector<HTMLInputElement>(
      '[data-section=blockers] .tp-checklist-composer input',
    )!.value = '   ';
    checklist.querySelector<HTMLInputElement>('input[type=checkbox]')!.click();
    submit(root.querySelector('form')!);
    await tick();
    const task = f.plugin.repo.snapshot().tasks[0]!;
    assert.equal(task.checklist?.[0]?.done, true);
    assert.equal(task.checklist?.[1]?.done, false);
    assert.equal(task.checklist?.[1]?.title, 'Выбрать врача');
    assert.equal(task.blockers?.length ?? 0, 0);
    assert.equal(task.status, 'todo');
    const meter = () => f.root.querySelector('.tp-checklist-progress');
    assert.equal(meter()?.getAttribute('role'), 'progressbar');
    assert.equal(meter()?.getAttribute('aria-valuenow'), '1');
    assert.equal(meter()?.getAttribute('aria-valuemax'), '2');
    assert.equal(meter()?.textContent, '');

    const edit = new TaskModal(f.plugin, taskItem(task, day()));
    edit.open();
    assert.equal(
      edit.contentEl.querySelector<HTMLInputElement>('.tp-checklist input[type=checkbox]')?.checked,
      true,
    );
    edit.contentEl
      .querySelector<HTMLButtonElement>('.tp-checklist-step:nth-child(2) button')!
      .click();
    submit(edit.contentEl.querySelector('form')!);
    await tick();
    assert.equal(meter()?.getAttribute('aria-valuenow'), '1');
    assert.equal(meter()?.getAttribute('aria-valuemax'), '1');
  } finally {
    await f.close();
  }
});

test('UI task description supports multiline lists and all workflow states', async () => {
  const f = await fixture();
  try {
    const modal = new TaskModal(f.plugin);
    modal.open();
    const root = modal.contentEl;
    root.querySelector<HTMLInputElement>('input[type=text]')!.value = 'Detailed task';
    root.querySelector<HTMLTextAreaElement>('textarea')!.value =
      '- [ ] Review\n- [ ] Release\n\nLonger explanation';
    const status = [...root.querySelectorAll('select')].find(
      (s) => s.options.length === 5 && s.options[0]?.value === 'backlog',
    )!;
    change(status, 'backlog');
    submit(root.querySelector('form')!);
    await tick();
    const task = f.plugin.repo.snapshot().tasks[0]!;
    assert.equal(task.status, 'backlog');
    assert.ok(task.description.includes('\n- [ ] Release'));
    assert.equal(f.root.querySelector('.tp-quick'), null);
  } finally {
    await f.close();
  }
});

test('UI date setting controls entry and labels; invalid dates cannot silently become undated', async () => {
  const f = await fixture();
  try {
    for (const [format, text] of [
      ['dmy', '03.10.2026'],
      ['mdy', '10/03/2026'],
      ['iso', '2026-10-03'],
    ] as const) {
      f.plugin.settings.dateFormat = format;
      const modal = new TaskModal(f.plugin, undefined, { scheduled: '2026-10-03' });
      modal.open();
      assert.equal(modal.contentEl.querySelector<HTMLInputElement>('.tp-date')!.value, text);
      modal.close();
    }
    f.plugin.settings.dateFormat = 'dmy';
    const modal = new TaskModal(f.plugin);
    modal.open();
    modal.contentEl.querySelector<HTMLInputElement>('input[type=text]')!.value = 'Invalid';
    modal.contentEl.querySelector<HTMLInputElement>('.tp-date')!.value = '31.02.2026';
    submit(modal.contentEl.querySelector('form')!);
    await tick();
    assert.equal(f.plugin.repo.snapshot().tasks.length, 0);
    assert.ok(document.body.contains(modal.contentEl));
    modal.close();
  } finally {
    await f.close();
  }
});
test('the task creation shortcut follows Obsidian popout windows and detaches on close', async () => {
  const f = await fixture();
  try {
    f.plugin.settings.taskShortcuts = { add: 'Ctrl+Alt+J' };
    const iframe = document.createElement('iframe');
    document.body.appendChild(iframe);
    const popout = iframe.contentWindow!;
    const press = () =>
      popout.document.body.dispatchEvent(
        new f.dom.window.KeyboardEvent('keydown', {
          bubbles: true,
          cancelable: true,
          code: 'KeyJ',
          ctrlKey: true,
          altKey: true,
        }),
      );
    f.app.workspace.emit('window-open', {}, popout);
    assert.equal(press(), false);
    assert.ok(document.querySelector('.tp-task-create'));
    click(byText(document.querySelector('.tp-modal')!, 'Отмена'));
    f.app.workspace.emit('window-close', {}, popout);
    assert.equal(press(), true);
    assert.equal(document.querySelector('.tp-task-create'), null);
  } finally {
    await f.close();
  }
});
test('declarative settings remain searchable alongside the legacy settings tab', async () => {
  const f = await fixture();
  try {
    const tab = (f.plugin as any).settingTabs[0];
    const names = tab
      .getSettingDefinitions()
      .flatMap((group: { items: { name: string }[] }) => group.items.map((item) => item.name));
    const w = words(f.plugin.settings.language);
    assert.deepEqual(names, [
      w.folder,
      w.language,
      w.dateFormat,
      w.expenseCurrency,
      w.uiScale,
      w.add,
      w.edit,
      w.shortcutComplete,
      w.planTask,
      w.backupTitle,
      w.import,
    ]);
    tab.display(); // Retain compatibility with Obsidian versions older than 1.13.
    assert.equal(tab.containerEl.querySelectorAll('select').length >= 2, true);
    f.app.workspace.getLeavesOfType = () => [{ view: f.view }];
    tab.update(); // Exercise the modern render callbacks, persistence and re-indexing.
    const language = tab.containerEl.querySelector('select') as HTMLSelectElement;
    change(language, 'en');
    await tick();
    assert.equal(f.plugin.settings.language, 'en');
    assert.equal((f.plugin as any).data.language, 'en');
    assert.equal(tab.settingItems[0].items[0].name, words('en').folder);
    assert.ok(f.root.querySelector('[data-tab=today]')?.textContent?.includes('Today'));
    const controls = [...tab.containerEl.querySelectorAll('select')] as HTMLSelectElement[];
    change(
      controls.find((s) => s.options[0]?.value === 'dmy')!,
      'iso',
    );
    await tick();
    assert.equal(f.plugin.settings.dateFormat, 'iso');

    change(
      controls.find((s) => s.options[0]?.value === '85')!,
      '115',
    );
    await tick();
    assert.equal((f.plugin as any).data.uiScalePercent, 115);
    assert.equal(f.root.style.getPropertyValue('--tp-ui-scale'), '1.15');
  } finally {
    await f.close();
  }
});

test('settings language changes work without the Obsidian 1.13 update API', async () => {
  const previousVersion = mock.apiVersion;
  mock.apiVersion = '1.7.2';
  const f = await fixture();
  try {
    const tab = (f.plugin as any).settingTabs[0];
    tab.update = undefined; // The method does not exist on supported older hosts.
    tab.display();
    const controls = [...tab.containerEl.querySelectorAll('select')] as HTMLSelectElement[];
    change(
      controls.find((s) => s.options[0]?.value === 'ru')!,
      'en',
    );
    await tick();
    assert.equal(f.plugin.settings.language, 'en');
    assert.equal((f.plugin as any).data.language, 'en');
    assert.ok(tab.containerEl.textContent.includes(words('en').folder));
    // Exercise the fallback even if a caller invokes a modern render callback.
    const language = tab.getSettingDefinitions()[0].items[1];
    tab.containerEl.replaceChildren();
    language.render(new mock.Setting(tab.containerEl));
    change(tab.containerEl.querySelector('select'), 'ru');
    await tick();
    assert.equal(f.plugin.settings.language, 'ru');
    assert.equal((f.plugin as any).data.language, 'ru');
    assert.ok(tab.containerEl.textContent.includes(words('ru').folder));
  } finally {
    mock.apiVersion = previousVersion;
    await f.close();
  }
});

test('UI settings date dropdown persists selection and rebuilds open views', async () => {
  const f = await fixture();
  try {
    f.app.workspace.getLeavesOfType = () => [{ view: f.view }];
    const tab = (f.plugin as any).settingTabs[0];
    tab.display();
    const control = [...tab.containerEl.querySelectorAll('select')].find(
      (s: any) => s.options[0]?.value === 'dmy',
    ) as HTMLSelectElement;
    assert.ok(control);
    change(control, 'mdy');
    await tick();
    assert.equal(f.plugin.settings.dateFormat, 'mdy');
    assert.equal((f.plugin as any).data.dateFormat, 'mdy');
    assert.equal(
      f.root.querySelector<HTMLTimeElement>('.tp-header-date')?.textContent,
      formatDate(day(), 'mdy'),
    );
    change(control, 'iso');
    await tick();
  } finally {
    await f.close();
  }
});

test('UI subscriptions have dedicated forms, financial totals and cancel/resume Undo', async () => {
  const f = await fixture();
  try {
    f.view.navigate('subscriptions');
    click(f.root.querySelector('[data-expense-mode=subscriptions]'));
    assert.equal(f.root.querySelector('.tp-quick'), null);
    click(byText(f.root, 'Добавить подписку'));
    const modal = document.querySelector<HTMLElement>('.tp-modal')!;
    modal.querySelector<HTMLInputElement>('input[type=text]')!.value = 'Safe service';
    modal.querySelector<HTMLInputElement>('input[type=number]')!.value = '120';
    modal.querySelectorAll<HTMLInputElement>('input[type=text]')[1]!.value = 'EUR';
    const period = [...modal.querySelectorAll('select')].find(
      (s) => s.options[0]?.value === 'monthly',
    )!;
    change(period, 'yearly');
    submit(modal.querySelector('form')!);
    await tick();
    assert.equal(f.root.querySelectorAll('.tp-subscription').length, 1);
    assert.match(f.root.querySelector('.tp-cost-total')!.textContent!, /10,00 EUR/);
    assert.equal(f.root.querySelectorAll('.tp-check, .tp-fail-button, .tp-board-card').length, 0);
    const task = f.plugin.repo.snapshot().tasks[0]!;
    await assert.rejects(
      f.plugin.service.status(taskItem(task, day()), 'done'),
      /no task workflow/,
    );
    click(f.root.querySelector('.tp-subscription-menu summary'));
    click(f.root.querySelector('.tp-subscription-toggle'));
    await tick();
    assert.equal(f.root.querySelectorAll('.tp-subscription').length, 0);
    assert.equal(f.plugin.repo.snapshot().tasks[0]?.subscriptionActive, false);
    change(
      f.root.querySelector<HTMLSelectElement>('.tp-subscription-summary select')!,
      'cancelled',
    );
    assert.equal(f.root.querySelectorAll('.tp-subscription').length, 1);
    click(f.root.querySelector('.tp-subscription-menu summary'));
    click(f.root.querySelector('.tp-subscription-toggle'));
    await tick();
    assert.equal(f.plugin.repo.snapshot().tasks[0]?.subscriptionActive, true);
    await f.plugin.service.undo();
    assert.equal(f.plugin.repo.snapshot().tasks[0]?.subscriptionActive, false);
    for (const tab of ['today', 'inbox', 'upcoming', 'calendar', 'kanban', 'projects']) {
      f.view.navigate(tab as Parameters<PlannerView['navigate']>[0]);
      assert.equal(f.root.querySelectorAll('.tp-task, .tp-board-card').length, 0, tab);
    }
    click(f.root.querySelector('[data-tab=statistics]'));
    click(f.root.querySelector('[data-stats-mode=business]'));
    assert.equal(f.root.querySelectorAll('.tp-dashboard').length, 1);
    const legacy = new TaskModal(f.plugin, taskItem(task, day()));
    legacy.open();
    assert.equal(
      document.querySelector('.tp-modal input[type=number]')?.getAttribute('step'),
      'any',
    );
  } finally {
    await f.close();
  }
});

test('UI repetition end is editable for presets, inclusive, reloadable and reversible', async () => {
  const f = await fixture();
  try {
    const until = addDays(day(), 2);
    await f.plugin.service.createTask(
      draft({ recurrence: `FREQ=DAILY;UNTIL=${until.replaceAll('-', '')}T235959Z` }),
    );
    const task = f.plugin.repo.snapshot().tasks[0]!;
    const modal = new TaskModal(f.plugin, taskItem(task, day()));
    modal.open();
    // The recurrence preset remains a preset even with a stored UNTIL.
    const daily = [...document.querySelectorAll<HTMLSelectElement>('.tp-modal select')].find(
      (s) => s.value === 'FREQ=DAILY',
    );
    assert.ok(daily);
    const end = document.querySelector<HTMLInputElement>('.tp-modal .tp-repeat-until')!;
    assert.equal(end.disabled, false);
    assert.equal(end.value, formatDate(until, f.plugin.settings.dateFormat));
    end.value = formatDate(addDays(day(), 1), f.plugin.settings.dateFormat);
    submit(document.querySelector<HTMLFormElement>('.tp-modal form')!);
    await tick();
    assert.equal(
      f.plugin.repo.snapshot().tasks[0]?.recurrence,
      `FREQ=DAILY;UNTIL=${addDays(day(), 1).replaceAll('-', '')}T235959Z`,
    );
    assert.equal(
      expand(f.plugin.repo.snapshot().tasks[0]!, addDays(day(), 2), addDays(day(), 4)).length,
      0,
    );
    await f.plugin.service.undo();
    assert.equal(f.plugin.repo.snapshot().tasks[0]?.recurrence, task.recurrence);
  } finally {
    document.querySelector('.modal-container')?.remove();
    await f.close();
  }
});
test('UI recurrence date error leaves the modal and note intact', async () => {
  const f = await fixture();
  try {
    const modal = new TaskModal(f.plugin, undefined, draft({ recurrence: 'FREQ=WEEKLY' }));
    modal.open();
    const end = document.querySelector<HTMLInputElement>('.tp-repeat-until')!;
    end.value = formatDate(addDays(day(), -1), f.plugin.settings.dateFormat);
    submit(document.querySelector<HTMLFormElement>('.tp-modal form')!);
    await tick();
    assert.ok(document.querySelector('.tp-modal'));
    assert.equal(f.plugin.repo.snapshot().tasks.length, 0);
    end.value = '';
    submit(document.querySelector<HTMLFormElement>('.tp-modal form')!);
    await tick();
    assert.equal(f.plugin.repo.snapshot().tasks[0]?.recurrence, 'FREQ=WEEKLY');
  } finally {
    document.querySelector('.modal-container')?.remove();
    await f.close();
  }
});

test('UI toggling repeat modes preserves invalid end text until validation on save', async () => {
  const f = await fixture();
  try {
    const modal = new TaskModal(f.plugin, undefined, draft({ recurrence: 'FREQ=DAILY' }));
    modal.open();
    const repeat = [...document.querySelectorAll<HTMLSelectElement>('.tp-modal select')].find(
      (s) => s.value === 'FREQ=DAILY',
    )!;
    const end = document.querySelector<HTMLInputElement>('.tp-repeat-until')!;
    end.value = 'invalid';
    change(repeat, '');
    assert.equal(end.value, '');
    change(repeat, 'FREQ=WEEKLY');
    assert.equal(end.value, 'invalid');
    submit(document.querySelector<HTMLFormElement>('.tp-modal form')!);
    await tick();
    assert.equal(f.plugin.repo.snapshot().tasks.length, 0);
    assert.ok(document.querySelector('.tp-modal'));
    modal.close();
  } finally {
    await f.close();
  }
});

test('translations cover matching dictionaries, Boards, commands and actionable errors', async () => {
  assert.deepEqual(Object.keys(words('ru')).sort(), Object.keys(words('en')).sort());
  assert.equal(words('ru').kanban, 'Доски');
  assert.equal(words('en').kanban, 'Boards');
  assert.match(
    messageText('Invalid appointment time. Use HH:mm from 00:00 to 23:59.', 'ru'),
    /ЧЧ:ММ/,
  );
  assert.match(
    messageText('Note not found: Tasks/Экзамен.md', 'ru'),
    /Заметка не найдена: Tasks\/Экзамен.md/,
  );
  const f = await fixture();
  try {
    assert.equal((f.plugin as any).commands.length, 10);
    assert.ok((f.plugin as any).commands.some((c: any) => c.name === 'Открыть планировщик'));
    f.plugin.settings.language = 'en';
    f.plugin.registerCommands();
    assert.equal((f.plugin as any).commands.length, 10);
    assert.ok((f.plugin as any).commands.some((c: any) => c.name === 'Open planner'));
    f.plugin.settings.language = 'ru';
    f.plugin.registerCommands();
    assert.equal((f.plugin as any).commands.length, 10);
    assert.equal(f.root.querySelector('[data-today-mode=board]')?.textContent, 'Доска');
  } finally {
    await f.close();
  }
});
test('Russian translations cover literal production validation errors without generic fallback', () => {
  for (const file of [
    'src/core/recurrence.ts',
    'src/services/tasks.ts',
    'src/ui/dom.ts',
    'src/ui/modals.ts',
  ]) {
    const source = readFileSync(file, 'utf8');
    for (const match of source.matchAll(/throw new Error\(\s*'([^']+)'/g)) {
      const literal = match[1];
      if (literal === undefined) continue;
      const translated = messageText(literal, 'ru');
      assert.notEqual(translated, literal);
      assert.ok(!translated.includes('Подробности в консоли'), literal);
    }
  }
});

test('calendar picker chooses dates and years, clears values and updates repeat preview', async () => {
  const f = await fixture();
  try {
    const modal = new TaskModal(f.plugin, undefined, { scheduled: '2026-10-04' });
    modal.open();
    const root = modal.contentEl;
    const repeat = [...root.querySelectorAll<HTMLSelectElement>('select')].find((s) =>
      [...s.options].some((o) => o.value === 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR'),
    )!;
    change(repeat, 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR');
    assert.match(root.querySelector('.tp-repeat-preview')?.textContent || '', /05.10.2026/);
    const date = root.querySelector<HTMLInputElement>('.tp-date')!;
    const control = date.closest('.tp-date-control')!;
    click(control.querySelector('.tp-date-picker-button'));
    const picker = control.querySelector<HTMLElement>('.tp-picker-popup')!;
    assert.equal(picker.hidden, false);
    click(picker.querySelector('[data-picker-day="2026-10-07"]'));
    assert.equal(date.value, '07.10.2026');
    assert.match(root.querySelector('.tp-repeat-preview')?.textContent || '', /07.10.2026/);
    assert.equal(picker.hidden, true);
    click(control.querySelector('.tp-date-picker-button'));
    change(picker.querySelector<HTMLSelectElement>('[data-picker-control=year]')!, '2027');
    change(picker.querySelector<HTMLSelectElement>('[data-picker-control=month]')!, '02');
    assert.equal(
      picker.querySelector('[tabindex="0"]')?.getAttribute('data-picker-day'),
      '2027-02-01',
    );
    click(picker.querySelector('[data-picker-day="2027-02-06"]'));
    assert.equal(date.value, '06.02.2027');
    const end = root.querySelector<HTMLInputElement>('.tp-repeat-until')!;
    click(end.closest('.tp-date-control')!.querySelector('.tp-date-picker-button'));
    const endPicker = end
      .closest('.tp-date-control')!
      .querySelector<HTMLElement>('.tp-picker-popup')!;
    change(endPicker.querySelector<HTMLSelectElement>('[data-picker-control=year]')!, '2026');
    change(endPicker.querySelector<HTMLSelectElement>('[data-picker-control=month]')!, '10');
    click(endPicker.querySelector('[data-picker-day="2026-10-09"]'));
    assert.equal(end.value, '09.10.2026');
    click(end.closest('.tp-date-control')!.querySelector('.tp-date-picker-button'));
    byText(endPicker, 'Очистить дату').click();
    assert.equal(end.value, '');
    modal.close();
  } finally {
    await f.close();
  }
});
test('guide opens from the command palette, localized in both UI languages and carries safe author metadata', async () => {
  const f = await fixture();
  try {
    (f.plugin as any).manifest = { author: 'Author <img src=x>', version: '1.0.0' };
    const tabs = [...f.root.querySelectorAll<HTMLElement>('[data-tab]')];
    assert.equal(tabs.at(-1)?.dataset.tab, 'statistics');
    f.view.navigate('manualTab');
    assert.ok(f.root.querySelector('.tp-manual'));
    assert.equal(f.root.querySelector<HTMLElement>('.tp-manual')?.lang, 'ru');
    assert.match(f.root.querySelector('.tp-manual')!.textContent!, /[А-Яа-яЁё]/);
    assert.match(f.root.querySelector('.tp-manual')!.textContent || '', /Сфера → цель → задача/);
    assert.match(f.root.querySelector('.tp-manual')!.textContent || '', /Author <img src=x>/);
    assert.equal(f.root.querySelectorAll('.tp-manual img').length, 0);
    assert.equal(f.root.querySelector('.tp-quick'), null);
    assert.equal(f.root.querySelector<HTMLElement>('.tp-filter-panel')!.hidden, true);
    for (const tab of [
      'today',
      'inbox',
      'upcoming',
      'calendar',
      'projects',
      'kanban',
      'statistics',
    ]) {
      f.view.navigate(tab as Parameters<PlannerView['navigate']>[0]);
      assert.equal(f.root.querySelectorAll('.tp-help, .tp-board-help, .tp-tagline').length, 0);
    }
    f.plugin.settings.language = 'en';
    f.view.navigate('manualTab');
    assert.equal(f.root.querySelector('.tp-header h1')?.textContent, 'Guide');
    assert.equal(f.root.querySelector<HTMLElement>('.tp-manual')?.lang, 'en');
    assert.match(f.root.querySelector('.tp-manual')?.textContent || '', /Area → goal → task/);
    assert.doesNotMatch(f.root.querySelector('.tp-manual')!.textContent!, /[А-Яа-яЁё]/);
  } finally {
    await f.close();
  }
});

test('24-hour clock picker applies, cancels and clears local time without adding idle selects', async () => {
  const f = await fixture();
  try {
    const modal = new TaskModal(f.plugin);
    modal.open();
    const root = modal.contentEl;
    const time = root.querySelector<HTMLInputElement>('.tp-time')!;
    const control = time.closest('.tp-time-control')!;
    const trigger = control.querySelector<HTMLElement>('.tp-time-picker-button')!;
    const picker = control.querySelector<HTMLElement>('.tp-clock-popup')!;
    assert.equal(picker.querySelectorAll('select').length, 0);
    click(trigger);
    assert.equal(picker.hidden, false);
    change(picker.querySelector<HTMLSelectElement>('[aria-label="Часы"]')!, '14');
    change(picker.querySelector<HTMLSelectElement>('[aria-label="Минуты"]')!, '35');
    byText(picker, 'Выбрать время').click();
    assert.equal(time.value, '14:35');
    assert.equal(picker.hidden, true);
    assert.equal(picker.querySelectorAll('select').length, 0);
    click(trigger);
    change(picker.querySelector<HTMLSelectElement>('[aria-label="Часы"]')!, '22');
    picker.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assert.equal(time.value, '14:35');
    assert.equal(document.activeElement, time);
    click(trigger);
    byText(picker, 'Очистить время').click();
    assert.equal(time.value, '');
    time.value = '930';
    time.dispatchEvent(new window.Event('blur'));
    assert.equal(time.value, '09:30');
    modal.close();
  } finally {
    await f.close();
  }
});
test('priority sits with titles and guide contains chapters, contents and dividers', async () => {
  const f = await fixture();
  try {
    await f.plugin.service.createTask(draft({ priority: 'high', title: 'Important task' }));
    const row = f.root.querySelector('.tp-high-priority')!;
    assert.ok(row.querySelector('.tp-task-heading .tp-priority'));
    assert.equal(row.querySelector('.tp-task-meta .tp-priority'), null);
    f.view.navigate('kanban');
    assert.ok(f.root.querySelector('.tp-board-card .tp-task-heading .tp-priority'));
    f.view.navigate('manualTab');
    assert.equal(f.root.querySelectorAll('.tp-manual section').length, 11);
    assert.equal(f.root.querySelectorAll('.tp-manual-divider').length, 10);
    assert.equal(f.root.querySelectorAll('ol.tp-manual-links a.tp-manual-link').length, 11);
    const contents = f.root.querySelector('.tp-manual-contents')!;
    assert.equal(contents.getAttribute('aria-label'), null);
    for (const link of f.root.querySelectorAll<HTMLAnchorElement>('.tp-manual-link')) {
      assert.ok(f.root.querySelector(link.getAttribute('href')!));
    }
    assert.equal(f.root.querySelectorAll('.tp-manual-heading .tp-manual-number').length, 11);
  } finally {
    await f.close();
  }
});

test('calendar puts completed work first, orders times within states and excludes finance', async () => {
  const f = await fixture();
  try {
    for (const [title, status, scheduledTime] of [
      ['Open early', 'in-progress', '07:00'],
      ['Done untimed', 'done', ''],
      ['Done late', 'done', '21:00'],
      ['Failed', 'failed', '08:00'],
      ['Open late', 'todo', '19:00'],
    ] as const)
      await f.plugin.service.createTask(draft({ title, status, scheduledTime }));
    await f.plugin.service.saveSubscription({
      title: 'Video archive',
      scheduled: day(),
      active: true,
      amount: 14,
      currency: 'USD',
      billingPeriod: 'monthly',
      project: '',
      description: '',
    });
    click(f.root.querySelector('[data-tab=calendar]'));
    const cell = f.root.querySelector<HTMLElement>(`[data-day="${day()}"]`)!;
    assert.deepEqual(
      [...cell.querySelectorAll('.tp-task-title')].map((n) => n.textContent),
      ['Done late', 'Done untimed', 'Failed', 'Open early', 'Open late'],
    );
    assert.doesNotMatch(cell.textContent!, /Video archive/);
    assert.equal(f.root.querySelectorAll('.tp-task[data-path*="YouTube"]').length, 0);
    assert.equal(
      cell.querySelector('.tp-check')?.getAttribute('aria-description'),
      words('ru').done,
    );
  } finally {
    await f.close();
  }
});
test('subscription forecasts stay in Payments and respect cancellation, filters and Undo', async () => {
  const f = await fixture();
  try {
    const p = await f.plugin.service.createNote('project', 'Video', {});
    await f.plugin.service.saveSubscription({
      title: 'Video archive',
      scheduled: day().slice(0, 7) + '-01',
      active: true,
      amount: 14,
      currency: 'USD',
      billingPeriod: 'monthly',
      project: p.path,
      description: '',
    });
    const task = f.plugin.repo.snapshot().tasks[0]!;
    f.view.navigate('calendar');
    assert.doesNotMatch(f.root.querySelector('.tp-main')!.textContent!, /Video archive/);
    f.view.navigate('payments');
    const forecast = () => f.root.querySelector('.tp-finance-plan')?.textContent || '';
    // A one-month horizon can exclude a charge already passed. Use the full year.
    click(f.root.querySelector('[data-period="365"]'));
    assert.match(forecast(), /Video archive/);
    await f.plugin.service.subscriptionActive(task, false);
    assert.doesNotMatch(forecast(), /Video archive/);
    await f.plugin.service.undo();
    assert.match(forecast(), /Video archive/);
    const search = f.root.querySelector<HTMLInputElement>('input[type=search]')!;
    search.value = 'No match';
    search.dispatchEvent(new window.Event('input', { bubbles: true }));
    assert.doesNotMatch(forecast(), /Video archive/);
  } finally {
    await f.close();
  }
});
test('dashboard removes reopened minutes from primary totals and time chart, keeps saved minutes and supports Undo', async () => {
  const f = await fixture();
  try {
    await f.plugin.service.createTask(draft({ status: 'done', minutes: 32 }));
    click(f.root.querySelector('[data-tab=statistics]'));
    click(f.root.querySelector('[data-work-chart=time]'));
    assert.match(f.root.querySelector('.tp-total-time')!.textContent!, /32/);
    assert.equal(
      f.root.querySelectorAll('.tp-time-chart .tp-chart-point:not([data-value="0"])').length,
      1,
    );
    assert.equal(f.root.querySelector('.tp-total-done dd')?.textContent, '1');
    await f.plugin.service.status(
      taskItem(f.plugin.repo.snapshot().tasks[0]!, day()),
      'in-progress',
    );
    assert.match(f.root.querySelector('.tp-total-time')!.textContent!, /0 мин/);
    assert.equal(
      f.root.querySelectorAll('.tp-time-chart .tp-chart-point:not([data-value="0"])').length,
      0,
    );
    assert.equal(f.plugin.repo.snapshot().tasks[0]?.minutes, 32);
    await f.plugin.service.undo();
    assert.equal(
      f.root.querySelectorAll('.tp-time-chart .tp-chart-point:not([data-value="0"])').length,
      1,
    );
    assert.match(f.root.querySelector('.tp-total-time')!.textContent!, /32/);
  } finally {
    await f.close();
  }
});
test('closed board cards keep status and goal cards display progress', async () => {
  const f = await fixture();
  try {
    const p = await f.plugin.service.createNote('project', 'Project chart', {});
    await f.plugin.service.createTask(draft({ project: p.path, status: 'done' }));
    f.view.navigate('kanban');
    assert.equal(f.root.querySelector('.tp-board-card')?.classList.contains('tp-done'), true);
    f.view.navigate('projects');
    const goalProgress = f.root.querySelector('.tp-goal-progress');
    assert.equal(goalProgress?.getAttribute('aria-valuenow'), '1');
    assert.equal(goalProgress?.getAttribute('aria-valuemax'), '1');
  } finally {
    await f.close();
  }
});

test('task context is available in lists, calendar details and boards; overdue repeats retain their meaning', async () => {
  const f = await fixture();
  try {
    const area = await f.plugin.service.createNote('area', 'Work', {});
    const project = await f.plugin.service.createNote('project', 'Launch', { area: area.path });
    const yesterday = addDays(day(), -1);
    await f.plugin.service.createTask(
      draft({
        title: 'Late repeat',
        project: project.path,
        scheduled: yesterday,
        recurrence: 'FREQ=DAILY',
      }),
    );
    await f.plugin.service.createTask(
      draft({ title: 'Closed task', project: project.path, scheduled: yesterday, status: 'done' }),
    );
    for (const tab of ['today', 'calendar', 'kanban']) {
      f.view.navigate(tab as Parameters<PlannerView['navigate']>[0]);
      const card = [...f.root.querySelectorAll<HTMLElement>('.tp-task, .tp-board-card')].find((n) =>
        n.textContent?.includes('Late repeat'),
      )!;
      assert.ok(card);
      if (tab === 'calendar') {
        click(card.querySelector('.tp-card-menu-toggle'));
        assert.equal(
          card.querySelector('.tp-card-menu .tp-project-label')?.textContent,
          'Work / Launch',
        );
      } else assert.match(card.textContent!, /Work \/ Launch/);
      if (tab === 'calendar')
        assert.match(card.querySelector('.tp-overdue-label')!.textContent!, /Просрочено/);
      else assert.equal(card.querySelector('.tp-overdue-label'), null);
    }
    click(f.root.querySelector('[data-tab=calendar]'));
    const closed = [...f.root.querySelectorAll<HTMLElement>('.tp-task')].find((n) =>
      n.textContent?.includes('Closed task'),
    )!;
    assert.equal(closed.querySelector('.tp-overdue-label'), null);
    assert.equal(closed.classList.contains('tp-overdue'), false);
    const repeat = f.plugin.repo.snapshot().tasks.find((t) => t.title === 'Late repeat')!;
    await f.plugin.service.move(expand(repeat, yesterday, yesterday)[0]!, addDays(day(), 1));
    const moved = f.root.querySelector<HTMLElement>(`.tp-task[data-key="${yesterday}"]`)!;
    assert.equal(moved.dataset.date, addDays(day(), 1));
    assert.equal(moved.querySelector('.tp-overdue-label'), null);
  } finally {
    await f.close();
  }
});

test('meeting and status markers coexist with priority in lists, calendar and boards', async () => {
  const f = await fixture();
  try {
    for (const kind of ['meeting', 'payment', 'status'] as const)
      await f.plugin.service.createTask(draft({ title: `Marked ${kind}`, kind, priority: 'high' }));
    await f.plugin.service.createTask(draft({ title: 'Plain task' }));
    for (const language of ['ru', 'en']) {
      f.plugin.settings.language = language as 'ru' | 'en';
      for (const tab of ['today', 'calendar', 'kanban']) {
        f.view.navigate(tab as Parameters<PlannerView['navigate']>[0]);
        assert.doesNotMatch(f.root.querySelector('.tp-main')!.textContent!, /Marked payment/);
        for (const kind of ['meeting', 'status'] as const) {
          const card = [...f.root.querySelectorAll<HTMLElement>('.tp-task, .tp-board-card')].find(
            (n) => n.textContent?.includes(`Marked ${kind}`),
          )!;
          const marker = card.querySelector<HTMLElement>('.tp-kind-badge')!;
          assert.equal(marker.dataset.kind, kind);
          assert.equal(marker.getAttribute('aria-label'), words(language)[kind]);
          assert.equal(
            card
              .querySelector(tab === 'calendar' ? '.tp-calendar-card-rail' : '.tp-task-heading')
              ?.querySelector('.tp-priority')?.textContent,
            '!',
          );
          assert.ok(marker.querySelector('svg'));
        }
        const plain = [...f.root.querySelectorAll<HTMLElement>('.tp-task, .tp-board-card')].find(
          (n) => n.textContent?.includes('Plain task'),
        )!;
        assert.equal(plain.querySelector('.tp-kind-badge'), null);
      }
    }
  } finally {
    await f.close();
  }
});

test('payments inherit their goal area and only appear in the calendar when enabled', async () => {
  const f = await fixture();
  try {
    f.plugin.settings.expenseCurrency = 'EUR';
    const area = await f.plugin.service.createNote('area', 'Travel', {});
    const goal = await f.plugin.service.createNote('project', 'Trip', { area: area.path });
    f.view.navigate('today');
    click(byText(f.root, words('ru').add));
    const taskForm = document.querySelector<HTMLElement>('.tp-modal')!;
    const kind = taskForm.querySelector('select option[value=meeting]')!.parentElement!;
    assert.equal(kind.querySelector('option[value=payment]'), null);
    click(byText(taskForm, words('ru').cancel));
    f.view.navigate('payments');
    click(byText(f.root, words('ru').addPayment));
    const modal = document.querySelector<HTMLElement>('.tp-modal')!;
    assert.ok(modal.querySelector('.tp-payment-form'));
    modal.querySelector<HTMLInputElement>('input[type=text]')!.value = 'Team lunch';
    modal.querySelector<HTMLInputElement>('input[type=number]')!.value = '75';
    const [goalSelect, areaSelect] = modal.querySelectorAll('select');
    assert.equal(areaSelect!.disabled, false);
    change(areaSelect!, area.path);
    change(goalSelect!, goal.path);
    assert.equal(areaSelect!.disabled, true);
    assert.equal(areaSelect!.closest<HTMLElement>('.tp-field')!.hidden, true);
    submit(modal.querySelector('form')!);
    await tick();
    const [payment] = f.plugin.repo.snapshot().tasks;
    assert.equal(payment?.amount, 75);
    assert.equal(payment?.currency, 'EUR');
    assert.equal(payment?.expenseArea ?? '', '');
    assert.equal(payment?.project, goal.path);
    assert.match(
      f.root.querySelector('.tp-expense-history')!.textContent!,
      /Team lunch.*75,00 EUR/,
    );
    for (const tab of ['today', 'calendar', 'projects'] as const) {
      f.view.navigate(tab);
      if (tab === 'projects') {
        click(f.root.querySelector('.tp-project-summary'));
        await tick();
      }
      assert.doesNotMatch(f.root.querySelector('.tp-main')!.textContent!, /Team lunch/);
      if (tab === 'calendar') {
        setCalendarCheck(f.root, '[data-calendar-payments]', true);
        assert.equal(f.root.querySelectorAll('.tp-calendar-expense').length, 1);
        assert.match(f.root.querySelector('.tp-calendar-expense')!.textContent!, /Team lunch/);
        click(f.root.querySelector('[data-calendar-view=agenda]'));
        assert.equal(f.root.querySelectorAll('.tp-calendar-agenda .tp-calendar-expense').length, 1);
        setCalendarCheck(f.root, '[data-calendar-payments]', false);
        assert.equal(f.root.querySelector('.tp-calendar-expense'), null);
      }
    }
    f.view.navigate('statistics');
    click(f.root.querySelector('[data-stats-mode=finance]'));
    assert.match(f.root.querySelector('.tp-finance-metrics')!.textContent!, /75,00 EUR/);
    f.view.navigate('payments');
    click(f.root.querySelector('.tp-expense-history .tp-expense-record button:last-child'));
    await tick();
    assert.match(f.root.querySelector('.tp-finance-plan')!.textContent!, /Team lunch/);
    assert.equal(f.plugin.repo.snapshot().tasks[0]?.amount, 75);
  } finally {
    await f.close();
  }
});
test('UI financial filters isolate department spending and currencies', async () => {
  const f = await fixture();
  try {
    const area = await f.plugin.service.createNote('area', 'Operations', {});
    const project = await f.plugin.service.createNote('project', 'Office', { area: area.path });
    await f.plugin.service.createTask(
      draft({
        kind: 'payment',
        title: 'Rent',
        project: project.path,
        amount: 50,
        currency: 'USD',
        status: 'done',
      }),
    );
    for (const [areaName, amount] of [
      ['Home', 40],
      ['Health', 10],
    ] as const) {
      const expenseArea = (await f.plugin.service.createNote('area', areaName, {})).path;
      await f.plugin.service.createTask(
        draft({
          kind: 'payment',
          title: areaName,
          expenseArea,
          amount,
          currency: 'EUR',
          status: 'done',
        }),
      );
    }
    click(f.root.querySelector('[data-tab=statistics]'));
    click(f.root.querySelector('[data-stats-mode=finance]'));

    assert.match(f.root.querySelector('.tp-finance-metrics')!.textContent!, /50,00 USD/);
    assert.match(f.root.querySelector('.tp-finance-metrics')!.textContent!, /50,00 EUR/);
    const allocation = [...f.root.querySelectorAll('.tp-cost-allocation')].map(
      (row) => row.textContent,
    );
    assert.deepEqual(allocation, [
      'Home40,00 EUR',
      'Health10,00 EUR',
      'Operations / Office50,00 USD',
    ]);
    change(f.root.querySelector<HTMLSelectElement>('.tp-filter-panel select')!, area.path);
    assert.equal(f.root.querySelector('.tp-finance-metrics')!.textContent!.includes('EUR'), false);
    assert.match(f.root.querySelector('.tp-cost-allocation')!.textContent!, /Operations \/ Office/);
    click(f.root.querySelector('[data-period="365"]'));
    assert.equal(f.root.querySelectorAll('.tp-finance-chart .tp-day-tick').length, 12);
    assert.equal(f.root.querySelector('.tp-finance-daily-list'), null);
    openFinanceDetails(f.root);
    assert.equal(
      f.root.querySelectorAll('.tp-finance-daily-list > div').length,
      periodDates(day(), 365).length,
    );
  } finally {
    await f.close();
  }
});

test('UI hide completed belongs only to the calendar and retains failed tasks and note data', async () => {
  const f = await fixture();
  try {
    await f.plugin.service.createTask(
      draft({ title: 'Completed example', status: 'done', minutes: 25 }),
    );
    await f.plugin.service.createTask(draft({ title: 'Failed example', status: 'failed' }));
    await f.plugin.service.createTask(draft({ title: 'Active example' }));
    click(f.root.querySelector('[data-tab=calendar]'));
    const notes = JSON.stringify(f.plugin.repo.snapshot().tasks);
    assert.ok(
      f.root.querySelector('.tp-calendar-grid')!.textContent!.includes('Completed example'),
    );
    click(f.root.querySelector('[data-calendar-hide-done]'));
    assert.equal(
      f.root.querySelector('.tp-calendar-grid')!.textContent!.includes('Completed example'),
      false,
    );
    assert.ok(f.root.querySelector('.tp-calendar-grid')!.textContent!.includes('Failed example'));
    assert.equal(
      f.root.querySelector<HTMLInputElement>('[data-calendar-hide-done]')!.checked,
      false,
    );
    assert.equal(JSON.stringify(f.plugin.repo.snapshot().tasks), notes);
    click(f.root.querySelector('[data-tab=today]'));
    assert.equal(f.root.querySelector('[data-calendar-hide-done]'), null);
    click(f.root.querySelector('[data-tab=calendar]'));
    assert.equal(
      f.root.querySelector('.tp-calendar-grid')!.textContent!.includes('Completed example'),
      false,
    );
    click(f.root.querySelector('[data-calendar-hide-done]'));
    assert.ok(
      f.root.querySelector('.tp-calendar-grid')!.textContent!.includes('Completed example'),
    );
  } finally {
    await f.close();
  }
});
test('UI calendar hides recurring cards independently and retains load, billing, notes and view state', async () => {
  const f = await fixture();
  try {
    for (const v of [
      { title: 'Repeat work', recurrence: 'FREQ=DAILY', plannedMinutes: 45 },
      { title: 'Repeat payment', recurrence: 'FREQ=WEEKLY', kind: 'payment' as const, amount: 12 },
      { title: 'One-off work', plannedMinutes: 30 },
      { title: 'One-off done', status: 'done' as const },
    ])
      await f.plugin.service.createTask(draft(v));
    await f.plugin.service.saveSubscription({
      title: 'Billing stays',
      scheduled: day(),
      active: true,
      amount: 14,
      currency: 'USD',
      billingPeriod: 'monthly',
      project: '',
      description: '',
    });
    const notes = JSON.stringify(f.plugin.repo.snapshot());
    for (const language of ['ru', 'en'] as const) {
      f.plugin.settings.language = language;
      f.view.rebuild();
      click(f.root.querySelector('[data-tab=calendar]'));
      click(f.root.querySelector('[data-calendar-view=day]'));
      const toggle = () => f.root.querySelector('[data-calendar-hide-recurring]')!;
      assert.equal(
        toggle().parentElement?.textContent,
        language === 'ru' ? 'Повторяющиеся' : 'Recurring',
      );
      click(toggle());
      assert.equal((toggle() as HTMLInputElement).checked, false);
      assert.equal(toggle(), document.activeElement);
      assert.equal(
        toggle().parentElement?.textContent,
        language === 'ru' ? 'Повторяющиеся' : 'Recurring',
      );
      for (const mode of ['day', 'week', 'month']) {
        click(f.root.querySelector(`[data-calendar-view=${mode}]`));
        const titles = f.root.querySelector('.tp-calendar-grid')!.textContent!;
        assert.equal(titles.includes('Repeat work'), false);
        assert.equal(titles.includes('Repeat payment'), false);
        assert.ok(titles.includes('One-off work'));
        assert.ok(titles.includes('One-off done'));
        assert.equal(titles.includes('Billing stays'), false);
      }
      click(f.root.querySelector('[data-calendar-hide-done]'));
      assert.equal(
        f.root.querySelector('.tp-calendar-grid')!.textContent!.includes('One-off done'),
        false,
      );
      click(f.root.querySelector('[data-tab=today]'));
      assert.equal(f.root.querySelector('[data-calendar-hide-recurring]'), null);
      assert.ok(f.root.textContent!.includes('Repeat work'));
      click(f.root.querySelector('[data-tab=calendar]'));
      f.view.rebuild();
      assert.equal((toggle() as HTMLInputElement).checked, false);
      click(toggle());
      assert.ok(f.root.querySelector('.tp-calendar-grid')!.textContent!.includes('Repeat work'));
      assert.equal(
        f.root.querySelector('.tp-calendar-grid')!.textContent!.includes('One-off done'),
        false,
      );
      click(f.root.querySelector('[data-calendar-hide-done]'));
      assert.equal(JSON.stringify(f.plugin.repo.snapshot()), notes);
    }
  } finally {
    await f.close();
  }
});
test('UI expense period scopes paid history and planning without changing monthly subscription estimates', async () => {
  const f = await fixture();
  try {
    await f.plugin.service.createTask(
      draft({ kind: 'payment', title: 'Recent cost', amount: 12, status: 'done' }),
    );
    await f.plugin.service.createTask(
      draft({
        kind: 'payment',
        title: 'Older cost',
        amount: 20,
        status: 'done',
        paidOn: addDays(day(), -15),
      }),
    );
    f.view.navigate('payments');
    click(f.root.querySelector('[data-period="7"]'));
    assert.ok(f.root.querySelector('.tp-expense-history')!.textContent!.includes('Recent cost'));
    assert.equal(
      f.root.querySelector('.tp-expense-history')!.textContent!.includes('Older cost'),
      false,
    );
    assert.equal(f.root.querySelectorAll('.tp-main .tp-period-range').length, 1);
    click(f.root.querySelector('[data-period="365"]'));
    assert.ok(f.root.querySelector('.tp-expense-history')!.textContent!.includes('Older cost'));
    click(f.root.querySelector('[data-tab=statistics]'));
    click(f.root.querySelector('[data-stats-mode=finance]'));
    assert.equal(f.root.querySelector('[data-period="365"]')?.getAttribute('aria-pressed'), 'true');
  } finally {
    await f.close();
  }
});

test('UI Expenses separates payment operations from subscription management in both languages', async () => {
  const f = await fixture();
  try {
    await f.plugin.service.createTask(
      draft({ title: 'Awaiting example', kind: 'payment', amount: 12 }),
    );
    for (const language of ['ru', 'en'] as const) {
      f.plugin.settings.language = language;
      f.view.rebuild();
      f.view.navigate('subscriptions');
      click(f.root.querySelector('[data-expense-mode=payments]'));
      assert.equal(
        f.root.querySelector('.tp-finance-plan .tp-payment-action')!.getAttribute('aria-label'),
        language === 'ru' ? 'Отметить оплату' : 'Record payment',
      );
      assert.ok(f.root.querySelector('.tp-finance-plan'));
      assert.equal(f.root.querySelector('.tp-expense-history'), null);
      assert.equal(f.root.querySelector('.tp-subscription-summary'), null);
      click(f.root.querySelector('[data-expense-mode=subscriptions]'));
      assert.equal(
        document.activeElement,
        f.root.querySelector('[data-expense-mode=subscriptions]'),
      );
      assert.ok(f.root.querySelector('.tp-subscription-summary'));
      const workspace = f.root.querySelector('.tp-expenses-workspace')!;
      assert.ok(workspace.contains(f.root.querySelector('.tp-subscription-summary')));
      assert.equal(
        f.root.querySelector('.tp-finance-actions .mod-cta')?.textContent,
        words(language).addSubscription,
      );
      assert.equal(f.root.querySelector('.tp-expense-history'), null);
      assert.equal(f.root.querySelector('.tp-finance-plan'), null);
      assert.equal(f.root.querySelectorAll('.tp-periods').length, 0);
      assert.equal(f.root.querySelectorAll('.tp-finance-actions button').length, 1);
      click(f.root.querySelector('[data-expense-mode=payments]'));
      click(byText(f.root, words(language).addPayment));
      assert.equal(
        f.root.querySelector('[data-expense-mode=payments]')!.getAttribute('aria-pressed'),
        'true',
      );
      click(
        byText(
          document.querySelector<HTMLElement>('.tp-modal')!,
          language === 'ru' ? 'Отмена' : 'Cancel',
        ),
      );
      click(f.root.querySelector('[data-expense-mode=subscriptions]'));
      click(byText(f.root, words(language).addSubscription));
      assert.equal(
        f.root.querySelector('[data-expense-mode=subscriptions]')!.getAttribute('aria-pressed'),
        'true',
      );
      click(
        byText(
          document.querySelector<HTMLElement>('.tp-modal')!,
          language === 'ru' ? 'Отмена' : 'Cancel',
        ),
      );
    }
  } finally {
    await f.close();
  }
});
test('payments outside the current year remain accessible and editable', async () => {
  const f = await fixture();
  try {
    const { from, to } = calendarPeriod(day(), 365);
    const past = addDays(from, -1);
    const future = addDays(to, 1);
    await f.plugin.service.createTask(
      draft({
        title: 'Archived receipt',
        kind: 'payment',
        amount: 25,
        scheduled: past,
        paidOn: past,
        status: 'done',
      }),
    );
    await f.plugin.service.createTask(
      draft({ title: 'Next year payment', kind: 'payment', amount: 30, scheduled: future }),
    );
    f.view.navigate('payments');
    click(f.root.querySelector('[data-period="365"]'));
    const archive = () => f.root.querySelector<HTMLDetailsElement>('.tp-payment-issues')!;
    assert.ok(archive());
    assert.equal(archive().querySelectorAll('.tp-expense-record').length, 0);
    archive().open = true;
    archive().dispatchEvent(new window.Event('toggle'));
    assert.equal(archive().querySelectorAll('.tp-expense-record').length, 2);
    click(byText(archive(), 'Archived receipt'));
    assert.equal(
      document.querySelector<HTMLInputElement>('.tp-payment-form input')?.value,
      'Archived receipt',
    );
    click(byText(document.querySelector<HTMLElement>('.tp-payment-form')!, words('ru').cancel));
    click(f.root.querySelector('[data-period="30"]'));
    assert.equal(archive().open, true);
    click(byText(archive(), 'Next year payment'));
    assert.equal(
      document.querySelector<HTMLInputElement>('.tp-payment-form input')?.value,
      'Next year payment',
    );
  } finally {
    await f.close();
  }
});
test('UI explanations are confined to the bilingual guide and all expense ranges use the selected calendar period', async () => {
  const f = await fixture();
  try {
    for (const tab of ['statistics']) {
      f.view.navigate(tab as Parameters<PlannerView['navigate']>[0]);
      if (tab === 'statistics') {
        click(f.root.querySelector('[data-stats-mode=finance]'));
      }
      for (const period of [7, 30, 90, 365] as const) {
        click(f.root.querySelector(`[data-period="${period}"]`));
        const { from, to } = calendarPeriod(day(), period);
        const range = `${formatDate(from, 'dmy')} — ${formatDate(to, 'dmy')}`;
        const panels = f.root.querySelectorAll(
          '.tp-finance-metrics .tp-metric, .tp-expense-history, .tp-finance-plan, .tp-finance-forecast',
        );
        assert.equal(panels.length, tab === 'statistics' ? 2 : 0);
        if (tab === 'statistics') {
          assert.equal(f.root.querySelector('.tp-expense-history'), null);
          assert.equal(f.root.querySelector('.tp-finance-plan'), null);
        } else assert.equal(f.root.querySelector('.tp-finance-metrics'), null);
        assert.equal(
          f.root.querySelector('.tp-period-context .tp-period-range')?.textContent,
          range,
        );
        for (const panel of panels) assert.equal(panel.textContent!.includes(range), false);
      }
    }
    f.view.navigate('manualTab');
    const guide = () => f.root.querySelector('.tp-manual')!.textContent!;
    assert.match(guide(), /текущие календарные периоды/);
    assert.match(guide(), /фактические даты оплаты/);
    assert.match(
      guide(),
      /Отменённые подписки и подписки без даты исключены из предстоящих платежей/,
    );
    f.plugin.settings.language = 'en';
    f.view.rebuild();
    assert.match(guide(), /current calendar period/);
    assert.match(guide(), /actual payment dates/);
    assert.match(guide(), /Cancelled or undated subscriptions are excluded from upcoming payments/);
  } finally {
    await f.close();
  }
});

test('UI late completion keeps September work out of the current October totals and preserves closure metadata', async () => {
  const f = await fixture();
  try {
    const previous = addDays(calendarPeriod(day(), 30).from, -2);
    await f.plugin.service.createTask(
      draft({ title: 'Late closure', scheduled: previous, minutes: 25 }),
    );
    const task = f.plugin.repo.snapshot().tasks[0]!;
    await f.plugin.service.status(taskItem(task, day()), 'done');
    assert.equal(f.plugin.repo.snapshot().tasks[0]!.resolvedOn, day());
    click(f.root.querySelector('[data-tab=statistics]'));
    assert.equal(
      f.root.querySelectorAll('.tp-activity-chart .tp-chart-point:not([data-value="0"])').length,
      0,
    );
    assert.equal(
      f.root.querySelectorAll('.tp-time-chart .tp-chart-point:not([data-value="0"])').length,
      0,
    );
    assert.match(f.root.querySelector('.tp-total-time')!.textContent!, /0/);
    click(f.root.querySelector('[data-period="365"]'));
    assert.equal(
      f.root.querySelectorAll('.tp-activity-chart .tp-chart-point:not([data-value="0"])').length,
      1,
    );
  } finally {
    await f.close();
  }
});
test('UI project pickers sort by area then project for tasks, filters and subscriptions', async () => {
  const f = await fixture();
  try {
    const z = await f.plugin.service.createNote('area', 'Я', {});
    const a = await f.plugin.service.createNote('area', 'А', {});
    await f.plugin.service.createNote('project', 'Альфа', { area: z.path });
    await f.plugin.service.createNote('project', 'Ясный', { area: a.path });
    await f.plugin.service.createNote('project', 'Альфа', { area: a.path });
    const expected = ['А / Альфа', 'А / Ясный', 'Я / Альфа'];
    const projectSelect = (parent: ParentNode) =>
      [...parent.querySelectorAll<HTMLSelectElement>('select')].find((n) =>
        [...n.options].some((o) => o.textContent === expected[0]),
      )!;
    const labels = (select: HTMLSelectElement) =>
      [...select.options].slice(1).map((o) => o.textContent);
    assert.deepEqual(labels(projectSelect(f.root.querySelector('.tp-filter-panel')!)), expected);
    const taskModal = new TaskModal(f.plugin);
    taskModal.open();
    assert.deepEqual(labels(projectSelect(document.querySelector('.tp-modal')!)), expected);
    taskModal.close();
    new SubscriptionModal(f.plugin).open();
    assert.deepEqual(labels(projectSelect(document.querySelector('.tp-modal')!)), expected);
  } finally {
    await f.close();
  }
});

test('UI twenty distant tasks appear on work dates and deadlines without disclosure buttons', async () => {
  const f = await fixture();
  try {
    const due = addDays(day(), 90);
    for (let i = 0; i < 20; i++)
      await f.plugin.service.createTask(draft({ title: `Long ${i}`, due }));
    click(f.root.querySelector('[data-tab=calendar]'));
    const todayCell = f.root.querySelector(`[data-day="${day()}"]`)!;
    assert.equal(todayCell.querySelectorAll('.tp-task').length, 20);
    assert.equal(
      f.root.querySelector(`[data-day="${addDays(day(), 1)}"]`)?.querySelectorAll('.tp-task')
        .length,
      0,
    );
    assert.equal(f.root.querySelectorAll('.tp-show-more,[data-range-more]').length, 0);
    (f.view as any).month = due.slice(0, 7) + '-01';
    f.view.rebuild();
    const cell = () => f.root.querySelector(`[data-day="${due}"]`)!;
    assert.equal(cell().querySelectorAll('.tp-calendar-deadline').length, 20);
    assert.ok(cell().querySelector('.tp-calendar-deadline[data-calendar-range]'));
    click(cell().querySelector('.tp-check'));
    await tick();
    click(f.root.querySelector('[data-calendar-hide-done]'));
    assert.equal(cell().querySelectorAll('.tp-task').length, 19);
  } finally {
    await f.close();
  }
});
test('UI bottom-of-day ranges retain full labels, priority, kind, dates and note controls', async () => {
  const f = await fixture();
  try {
    const area = await f.plugin.service.createNote('area', 'Work', {});
    const project = await f.plugin.service.createNote('project', 'Playbooks', { area: area.path });
    const start = day().slice(0, 7) + '-01';
    await f.plugin.service.createTask(
      draft({
        title: 'A very long task title for a three month project',
        scheduled: start,
        due: addDays(start, 90),
        project: project.path,
        priority: 'high',
        kind: 'status',
      }),
    );
    click(f.root.querySelector('[data-tab=calendar]'));
    (f.view as any).month = addDays(start, 90).slice(0, 7) + '-01';
    f.view.rebuild();
    const band = f.root.querySelector<HTMLElement>('.tp-calendar-deadline')!;
    assert.ok(band.querySelector('.tp-kind-badge[data-kind=status]'));
    assert.ok(band.querySelector('.tp-priority'));
    click(band.querySelector('.tp-card-menu-toggle'));
    assert.equal(
      band.querySelector('.tp-card-menu .tp-project-label')?.textContent,
      'Work / Playbooks',
    );
    assert.ok(band.textContent!.includes('Work /'));
    assert.equal(band.dataset.from, addDays(start, 90));
    assert.equal(band.dataset.to, addDays(start, 90));
    assert.equal(band.draggable, true);
    click(band.querySelector('.tp-task-title'));
    assert.ok(document.querySelector('.tp-modal form'));
  } finally {
    await f.close();
  }
});

test('UI calendar views expose day/week/month and hide legacy estimates', async () => {
  const f = await fixture();
  try {
    await f.plugin.service.createTask(
      draft({
        plannedMinutes: 90,
        workDates: [addDays(day(), 1), addDays(day(), 2)],
        due: addDays(day(), 5),
      }),
    );
    click(f.root.querySelector('[data-tab=calendar]'));
    click(f.root.querySelector('[data-calendar-view=week]'));
    assert.equal(f.root.querySelectorAll('.tp-day').length, 7);
    click(f.root.querySelector('[data-calendar-view=day]'));
    assert.equal(f.root.querySelectorAll('.tp-day').length, 1);
    assert.equal(f.root.querySelector('.tp-day-load'), null);
    assert.equal(f.root.querySelector('.tp-workload-panel'), null);
    click(f.root.querySelector('.tp-card-menu-toggle'));
    assert.equal(f.root.querySelector('.tp-planned-minutes'), null);
    click(f.root.querySelector('.tp-task-title'));
    assert.equal(document.querySelector('[data-field=plannedMinutes]'), null);
    assert.equal(document.querySelector<HTMLInputElement>('[data-field=minutes]')!.value, '0');
  } finally {
    await f.close();
  }
});
test('UI task forms disclose work-day controls and preserve saved dates in both languages', async () => {
  for (const language of ['ru', 'en'] as const) {
    const f = await fixture();
    try {
      f.plugin.settings.language = language;
      f.view.rebuild();
      const create = new TaskModal(f.plugin);
      create.open();
      assert.ok(create.contentEl.querySelector('.tp-work-dates'));
      assert.equal(
        create.contentEl.querySelector('[data-section=planning]')?.closest('details') ===
          create.contentEl.querySelector('[data-section=options]'),
        true,
      );
      assert.equal(
        create.contentEl.querySelector('.tp-work-date-add')?.getAttribute('aria-label'),
        words(language).addWorkDate,
      );
      create.contentEl.querySelector<HTMLInputElement>('input[type=text]')!.value = 'Simple task';
      submit(create.contentEl.querySelector('form')!);
      await tick();
      const simple = f.plugin.repo.snapshot().tasks.find((t) => t.title === 'Simple task')!;
      assert.ok(simple);
      assert.deepEqual(simple.workDates, []);
      assert.doesNotMatch(
        await f.app.vault.read(f.app.vault.getAbstractFileByPath(simple.path)),
        /^workDates:/m,
      );

      const workDates = [addDays(day(), 1), addDays(day(), 2)];
      const file = await f.plugin.service.createTask(
        draft({
          title: 'Existing plan',
          workDates,
          due: addDays(day(), 5),
          plannedMinutes: 91,
          minutes: 11,
        }),
      );
      await f.app.fileManager.processFrontMatter(file, (fm: any) => {
        fm.customExample = 'Keep this';
      });
      await f.app.vault.modify(file, (await f.app.vault.read(file)) + '\nKeep note body.\n');
      await f.plugin.repo.load();
      const task = f.plugin.repo.snapshot().tasks.find((t) => t.path === file.path)!;
      const edit = new TaskModal(f.plugin, taskItem(task, day()));
      edit.open();
      assert.equal(edit.contentEl.querySelectorAll('.tp-work-date-list .tp-filter-chip').length, 2);
      assert.equal(
        edit.contentEl.querySelector<HTMLDetailsElement>('[data-section=planning]')?.open,
        true,
      );
      edit.contentEl.querySelector<HTMLInputElement>('input[type=text]')!.value = 'Edited plan';
      assert.equal(edit.contentEl.querySelector('[data-field=plannedMinutes]'), null);
      submit(edit.contentEl.querySelector('form')!);
      await tick();
      const saved = f.plugin.repo.snapshot().tasks.find((t) => t.path === file.path)!;
      assert.deepEqual(saved.workDates, workDates);
      assert.equal(saved.title, 'Edited plan');
      assert.equal(saved.scheduled, task.scheduled);
      assert.equal(saved.due, task.due);
      assert.equal(saved.minutes, 11);
      assert.equal(saved.plannedMinutes, 91);
      const text = await f.app.vault.read(file);
      assert.match(text, /customExample: Keep this/);
      assert.match(text, /Keep note body\./);
      await f.plugin.service.undo();
      const undone = f.plugin.repo.snapshot().tasks.find((t) => t.path === file.path)!;
      assert.equal(undone.title, 'Existing plan');
      assert.deepEqual(undone.workDates, workDates);
      assert.equal(undone.plannedMinutes, 91);
    } finally {
      await f.close();
    }
  }
});
test('calendar date jump rejects impossible dates, accepts leap day and never writes task notes', async () => {
  const f = await fixture();
  try {
    let chosen = '';
    new CalendarJumpModal(f.plugin, '2026-02-01', (value) => {
      chosen = value;
    }).open();
    const form = document.querySelector<HTMLFormElement>('.tp-calendar-jump-form')!;
    const date = form.querySelector<HTMLInputElement>('[data-jump-day]')!;
    const year = form.querySelector<HTMLInputElement>('[data-jump-year]')!;
    date.value = '29';
    submit(form);
    assert.equal(chosen, '');
    assert.ok(date.validationMessage);
    change(year, '2028');
    submit(form);
    assert.equal(chosen, '2028-02-29');
    assert.equal(f.plugin.repo.snapshot().tasks.length, 0);
  } finally {
    await f.close();
  }
});

test('UI scale applies to owning view and modal without changing the global document', async () => {
  const f = await fixture();
  try {
    f.plugin.settings.uiScalePercent = 115;
    f.app.workspace.getLeavesOfType = () => [{ view: f.view }];
    f.plugin.applyAppearance();
    assert.equal(f.root.style.getPropertyValue('--tp-ui-scale'), '1.15');
    assert.equal(f.dom.window.document.body.style.getPropertyValue('--tp-ui-scale'), '');
    f.view.rebuild();
    assert.equal(f.root.style.getPropertyValue('--tp-ui-scale'), '1.15');
    const modal = new TaskModal(f.plugin);
    modal.open();
    assert.equal(modal.contentEl.style.getPropertyValue('--tp-ui-scale'), '1.15');
    modal.close();
  } finally {
    await f.close();
  }
});

test('UI description uses a translated document icon without a button and literal text opens from the title', async () => {
  const f = await fixture();
  try {
    const description = '<img src=x onerror=alert(1)>\n- Private detail';
    await f.plugin.service.createTask(
      draft({ description, plannedMinutes: 180, kind: 'meeting', priority: 'high' }),
    );
    for (const language of ['ru', 'en'] as const) {
      f.plugin.settings.language = language;
      f.view.rebuild();
      const indicator = f.root.querySelector<HTMLElement>('.tp-description-icon')!;
      assert.equal(indicator.textContent, '');
      assert.equal(indicator.tagName, 'SPAN');
      assert.equal(indicator.parentElement?.className, 'tp-task-heading');
      assert.ok(indicator.parentElement?.querySelector('.tp-kind-badge'));
      assert.ok(indicator.parentElement?.querySelector('.tp-priority'));
      assert.equal(f.root.querySelector('.tp-planned-minutes'), null);
      assert.equal(indicator.title, words(language).description);
      assert.equal(indicator.querySelectorAll('svg').length, 1);
      assert.equal(f.root.querySelector('.tp-description-button'), null);
      assert.equal(indicator.getAttribute('aria-label'), words(language).description);
      assert.equal(f.root.querySelector('img'), null);
      click(indicator.closest('.tp-task')!.querySelector('.tp-task-title'));
      assert.equal(
        document.querySelector<HTMLTextAreaElement>('.tp-modal textarea.tp-description')?.value,
        description,
      );
      click(byText(document.querySelector('.tp-modal')!, words(language).cancel));
    }
  } finally {
    await f.close();
  }
});

test('UI folder rename and deletion refresh planner records without child file events', async () => {
  const f = await fixture();
  try {
    const task = await f.plugin.service.createTask(draft());
    await tick();
    for (const [path, record] of [...f.app.vault.files]) {
      if (path !== 'Planner' && !path.startsWith('Planner/')) continue;
      f.app.vault.files.delete(path);
      const moved = path.replace(/^Planner/, 'Archive');
      record.file.path = moved;
      f.app.vault.files.set(moved, record);
    }
    f.app.vault.emit('rename', new mock.TFolder('Archive'), 'Planner');
    await tick();
    await tick();
    assert.equal(f.plugin.repo.snapshot().tasks[0]?.path, task.path);
    assert.ok(task.path.startsWith('Archive/'));
    assert.equal(f.root.querySelectorAll('.tp-task').length, 1);
    for (const path of [...f.app.vault.files.keys()])
      if (path === 'Archive' || path.startsWith('Archive/')) f.app.vault.files.delete(path);
    f.app.vault.emit('delete', new mock.TFolder('Archive'));
    assert.equal(f.plugin.repo.snapshot().tasks.length, 0);
    assert.equal(f.root.querySelectorAll('.tp-task').length, 0);
  } finally {
    await f.close();
  }
});

test('UI completed work shows plan and recorded spent time in lists, calendar and boards', async () => {
  const f = await fixture();
  try {
    const both = await f.plugin.service.createTask(
      draft({ title: 'Compared work', status: 'done', plannedMinutes: 180, minutes: 135 }),
    );
    const noSpent = await f.plugin.service.createTask(
      draft({ title: 'No spent record', status: 'done', plannedMinutes: 90 }),
    );
    const noPlan = await f.plugin.service.createTask(
      draft({ title: 'No estimate', status: 'done', minutes: 50 }),
    );
    const recurring = await f.plugin.service.createTask(
      draft({
        title: 'Repeat duration',
        status: 'done',
        recurrence: 'FREQ=DAILY',
        plannedMinutes: 60,
        minutes: 75,
      }),
    );
    for (const language of ['ru', 'en'] as const) {
      f.plugin.settings.language = language;
      f.view.rebuild();
      for (const tab of ['today', 'calendar', 'kanban']) {
        f.view.navigate(tab as Parameters<PlannerView['navigate']>[0]);
        if (tab === 'today') click(f.root.querySelector('[data-today-mode=list]'));
        if (tab === 'calendar') {
          click(f.root.querySelector('[data-calendar-view=day]'));
          setCalendarCheck(f.root, '[data-calendar-details]', true);
        }
        const selectCard = (path: string) =>
          [...f.root.querySelectorAll<HTMLElement>('.tp-task,.tp-board-card')].find(
            (n) => n.dataset.path === path,
          )!;
        const card = selectCard(both.path);
        assert.equal(card.querySelector('.tp-planned-minutes'), null);
        assert.equal(
          card.querySelector('.tp-actual-minutes')?.textContent,
          language === 'ru' ? 'Потрачено: 2 ч 15 мин' : 'Spent: 2 h 15 min',
        );
        assert.equal(selectCard(noSpent.path).querySelector('.tp-actual-minutes'), null);
        assert.equal(selectCard(noPlan.path).querySelector('.tp-planned-minutes'), null);
        assert.equal(
          selectCard(noPlan.path).querySelector('.tp-actual-minutes')?.textContent,
          language === 'ru' ? 'Потрачено: 50 мин' : 'Spent: 50 min',
        );
        assert.equal(
          selectCard(recurring.path).querySelector('.tp-actual-minutes')?.textContent,
          language === 'ru' ? 'Потрачено: 1 ч 15 мин' : 'Spent: 1 h 15 min',
        );
      }
    }
    const task = f.plugin.repo.snapshot().tasks.find((t) => t.path === both.path)!;
    await f.plugin.service.status(taskItem(task, day()), 'todo');
    click(f.root.querySelector('[data-tab=today]'));
    click(f.root.querySelector('[data-today-mode=list]'));
    const open = [...f.root.querySelectorAll<HTMLElement>('.tp-task')].find(
      (n) => n.dataset.path === both.path,
    )!;
    assert.equal(open.querySelector('.tp-planned-minutes'), null);
    assert.equal(f.plugin.repo.snapshot().tasks.find((t) => t.path === both.path)?.minutes, 135);
  } finally {
    await f.close();
  }
});

test('UI finance charts and details show paid currencies separately from forecasts', async () => {
  const f = await fixture();
  try {
    for (const [code, amount, status] of [
      ['USD', 20, 'done'],
      ['AMD', 100000, 'done'],
      ['JPY', 0, 'done'],
      ['CAD', 40, 'todo'],
    ] as const) {
      await f.plugin.service.createTask(
        draft({
          title: `Currency ${code}`,
          kind: 'payment',
          status,
          amount,
          currency: code,
          scheduled: day(),
          paidOn: status === 'done' ? day() : undefined,
        }),
      );
    }
    const before = JSON.stringify(f.plugin.repo.snapshot());
    for (const language of ['ru', 'en'] as const) {
      f.plugin.settings.language = language;
      f.view.rebuild();
      click(f.root.querySelector('[data-tab=statistics]'));
      click(f.root.querySelector('[data-stats-mode=finance]'));

      assert.deepEqual(
        [...f.root.querySelectorAll<HTMLElement>('.tp-finance-currency')].map(
          (n) => n.dataset.currency,
        ),
        ['AMD', 'JPY', 'USD'],
      );
      const peaks: number[] = [];
      for (const [code, amount] of [
        ['AMD', 100000],
        ['USD', 20],
      ] as const) {
        const lane = f.root.querySelector(`.tp-finance-currency[data-currency="${code}"]`)!;
        const points = [...lane.querySelectorAll<SVGElement>('.tp-chart-point')];
        assert.equal(
          points.reduce((sum, n) => sum + Number(n.dataset.value), 0),
          amount,
        );
        peaks.push(
          Number(points.find((n) => Number(n.dataset.value) === amount)!.getAttribute('cy')),
        );
        assert.ok(lane.querySelector('strong')!.textContent!.endsWith(code));
      }
      assert.equal(peaks[0], peaks[1], 'Each currency uses its own monetary scale');
      assert.match(f.root.querySelector('[data-metric="forecast"]')!.textContent!, /CAD/);
      assert.equal(
        f.root
          .querySelector('[data-currency="JPY"]')!
          .textContent!.includes(words(language).financeEmpty),
        false,
      );
      openFinanceDetails(f.root);
      const current = [...f.root.querySelectorAll('.tp-finance-daily-list > div')].find(
        (n) => n.firstElementChild!.textContent === formatDate(day()),
      )!;
      assert.equal(current.querySelectorAll('strong[data-currency]').length, 3);
      assert.ok(current.querySelector('[data-currency="AMD"]')!.textContent!.includes('AMD'));
      const paths = [...f.root.querySelectorAll('.tp-finance-chart path')].map((n) =>
        n.getAttribute('d'),
      );
      assert.deepEqual(
        [...f.root.querySelectorAll('.tp-finance-chart path')].map((n) => n.getAttribute('d')),
        paths,
      );
      {
        const search = f.root.querySelector<HTMLInputElement>(
          '.tp-filter-panel input[type=search]',
        )!;
        search.value = 'Currency USD';
        search.dispatchEvent(new window.Event('input', { bubbles: true }));
      }
      assert.equal(f.root.querySelectorAll('.tp-finance-currency').length, 1);
      {
        const search = f.root.querySelector<HTMLInputElement>(
          '.tp-filter-panel input[type=search]',
        )!;
        search.value = 'No matching expense';
        search.dispatchEvent(new window.Event('input', { bubbles: true }));
      }
      assert.equal(f.root.querySelectorAll('.tp-finance-chart').length, 0);
      assert.equal(f.root.querySelector('.tp-finance-activity'), null);
      {
        const search = f.root.querySelector<HTMLInputElement>(
          '.tp-filter-panel input[type=search]',
        )!;
        search.value = '';
        search.dispatchEvent(new window.Event('input', { bubbles: true }));
      }
    }
    assert.equal(JSON.stringify(f.plugin.repo.snapshot()), before);
  } finally {
    await f.close();
  }
});

test('UI header date advances on the midnight repository refresh without rebuilding controls', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-10-07T12:00:00Z') });
  const f = await fixture();
  try {
    const header = f.root.querySelector<HTMLTimeElement>('.tp-header-date')!;
    const icon = header.querySelector('[aria-hidden=true]');
    const oldDay = day();
    t.mock.timers.tick(86400000);
    f.plugin.repo.emit();
    assert.notEqual(day(), oldDay);
    assert.equal(header.dateTime, day());
    assert.equal(header.textContent, formatDate(day()));
    assert.equal(header.getAttribute('aria-label'), `${words('ru').today}: ${formatDate(day())}`);
    assert.equal(header.querySelector('[aria-hidden=true]'), icon);
  } finally {
    await f.close();
  }
});

test('UI board drag highlight respects nodes from the owning window', async () => {
  const f = await fixture();
  const otherWindow = new (require('jsdom').JSDOM)('').window;
  const primaryNode = globalThis.Node;
  try {
    await f.plugin.service.createTask(draft());
    f.view.navigate('kanban');
    const card = f.root.querySelector<HTMLElement>('.tp-board-card')!;
    const column = card.closest<HTMLElement>('.tp-board-column')!;
    const transfer = { setData() {}, effectAllowed: '', dropEffect: '' };
    dragEvent('dragstart', card, transfer);
    dragEvent('dragover', column, transfer);
    assert.ok(column.classList.contains('tp-board-drop'));
    globalThis.Node = otherWindow.Node;
    const leave = new f.dom.window.Event('dragleave', { bubbles: true });
    Object.defineProperty(leave, 'relatedTarget', { value: card });
    column.dispatchEvent(leave);
    assert.ok(column.classList.contains('tp-board-drop'));
    const outside = new f.dom.window.Event('dragleave', { bubbles: true });
    column.dispatchEvent(outside);
    assert.equal(column.classList.contains('tp-board-drop'), false);
  } finally {
    globalThis.Node = primaryNode;
    otherWindow.close();
    await f.close();
  }
});

test('low priority round-trips through the task modal and remains marked across views', async () => {
  const f = await fixture();
  try {
    new TaskModal(f.plugin, undefined, { title: 'Low task', scheduled: day() }).open();
    let modal = document.querySelector<HTMLElement>('.tp-modal')!;
    const priority = [...modal.querySelectorAll('select')].find((n) =>
      [...n.options].some((o) => o.value === 'low'),
    )!;
    assert.ok(priority);
    change(priority, 'low');
    submit(modal.querySelector('form')!);
    await tick();
    const task = f.plugin.repo.snapshot().tasks.find((t) => t.title === 'Low task')!;
    assert.equal(task.priority, 'low');
    assert.match(await f.app.vault.read(f.plugin.service.file(task.path)), /priority: low/);
    for (const tab of ['today', 'calendar', 'kanban']) {
      f.view.navigate(tab as Parameters<PlannerView['navigate']>[0]);
      const badge = f.root.querySelector('.tp-low-priority .tp-priority')!;
      assert.equal(badge.textContent, '↓');
      assert.equal(badge.getAttribute('aria-label'), 'Низкий приоритет');
    }
    click(f.root.querySelector('[data-tab=today]'));
    click(f.root.querySelector('[data-today-mode=list]'));
    click(f.root.querySelector('.tp-task-title'));
    modal = document.querySelector('.tp-modal')!;
    const savedPriority = [...modal.querySelectorAll('select')].find((n) =>
      [...n.options].some((o) => o.value === 'low'),
    )!;
    assert.equal(savedPriority.value, 'low');
    change(savedPriority, 'high');
    submit(modal.querySelector('form')!);
    await tick();
    assert.equal(
      f.plugin.repo.snapshot().tasks.find((t) => t.path === task.path)?.priority,
      'high',
    );
    assert.equal(f.root.querySelector('.tp-high-priority .tp-priority')?.textContent, '!');
    await f.plugin.service.undo();
    assert.equal(f.plugin.repo.snapshot().tasks.find((t) => t.path === task.path)?.priority, 'low');
  } finally {
    await f.close();
  }
});

test('calendar failed filter is independent of completed and recurring filters and preserves notes', async () => {
  const f = await fixture();
  try {
    for (const status of ['todo', 'failed', 'done'] as const)
      await f.plugin.service.createTask(draft({ title: `One ${status}`, status }));
    await f.plugin.service.createTask(
      draft({ title: 'Repeat failed', recurrence: 'FREQ=DAILY;COUNT=2', status: 'failed' }),
    );
    const before = await Promise.all(
      f.plugin.repo.snapshot().tasks.map((t) => f.app.vault.read(f.plugin.service.file(t.path))),
    );
    click(f.root.querySelector('[data-tab=calendar]'));
    const titles = () =>
      [...f.root.querySelectorAll(`[data-day="${day()}"] .tp-task-title`)].map(
        (n) => n.textContent,
      );
    for (const view of ['day', 'week', 'month']) {
      click(f.root.querySelector(`[data-calendar-view=${view}]`));
      assert.ok(titles().includes('One failed'));
      click(f.root.querySelector('[data-calendar-hide-failed]'));
      assert.equal(
        f.root.querySelector<HTMLInputElement>('[data-calendar-hide-failed]')?.checked,
        false,
      );
      assert.ok(!titles().includes('One failed'));
      assert.ok(!titles().includes('Repeat failed'));
      assert.ok(titles().includes('One done'));
      click(f.root.querySelector('[data-calendar-hide-done]'));
      assert.deepEqual(titles(), ['One todo']);
      click(f.root.querySelector('[data-calendar-hide-recurring]'));
      click(f.root.querySelector('[data-calendar-hide-failed]'));
      assert.ok(titles().includes('One failed'));
      assert.ok(!titles().includes('Repeat failed'));
      click(f.root.querySelector('[data-calendar-hide-done]'));
      click(f.root.querySelector('[data-calendar-hide-recurring]'));
    }
    assert.deepEqual(
      await Promise.all(
        f.plugin.repo.snapshot().tasks.map((t) => f.app.vault.read(f.plugin.service.file(t.path))),
      ),
      before,
    );
    f.plugin.settings.language = 'en';
    f.view.rebuild();
    assert.equal(
      f.root.querySelector('[data-calendar-hide-failed]')?.parentElement?.textContent,
      'Failed',
    );
  } finally {
    await f.close();
  }
});

test('explicit subscription edit saves every field without changing path or charge history and supports Undo', async () => {
  const f = await fixture();
  try {
    const file = await f.plugin.service.createNote('task', 'Subscription', {
      taskType: 'subscription',
      amount: 12,
      currency: 'USD',
      billingPeriod: 'monthly',
      scheduled: day(),
      subscriptionActive: true,
      custom: 'keep',
      topCharges: { '2026-09-01': { amount: 10, currency: 'USD', paidOn: '2026-09-01' } },
    });
    const before = await f.app.vault.read(file);
    f.view.navigate('subscriptions');
    click(byText(f.root, 'Подписки'));
    click(f.root.querySelector('.tp-subscription-menu summary'));
    click(f.root.querySelector('.tp-subscription-edit'));
    const modal = document.querySelector<HTMLElement>('.tp-modal')!;
    assert.equal(modal.querySelector('h2')?.textContent, 'Редактировать подписку');
    const inputs = modal.querySelectorAll('input');
    inputs[0]!.value = 'Renamed subscription';
    const amount = modal.querySelector<HTMLInputElement>('input[type=number]')!;
    amount.value = '35.5';
    const currency = [...inputs].find((n) => n.value === 'USD')!;
    currency.value = 'EUR';
    const period = [...modal.querySelectorAll('select')].find((n) =>
      [...n.options].some((o) => o.value === 'yearly'),
    )!;
    change(period, 'yearly');
    const date = modal.querySelector<HTMLInputElement>('.tp-date')!;
    date.value = formatDate(addDays(day(), 4), f.plugin.settings.dateFormat);
    const active = [...modal.querySelectorAll('select')].find((n) =>
      [...n.options].some((o) => o.value === 'cancelled'),
    )!;
    change(active, 'cancelled');
    modal.querySelector('textarea')!.value = 'New description';
    submit(modal.querySelector('form')!);
    await tick();
    const edited = f.plugin.repo.snapshot().tasks.find((t) => t.path === file.path)!;
    assert.equal(edited.title, 'Renamed subscription');
    assert.equal(edited.amount, 35.5);
    assert.equal(edited.currency, 'EUR');
    assert.equal(edited.billingPeriod, 'yearly');
    assert.equal(edited.scheduled, addDays(day(), 4));
    assert.equal(edited.subscriptionActive, false);
    assert.equal(edited.description, 'New description');
    assert.deepEqual(edited.charges, {
      '2026-09-01': { amount: 10, currency: 'USD', paidOn: '2026-09-01' },
    });
    assert.match(await f.app.vault.read(file), /custom: keep/);
    await f.plugin.service.undo();
    assert.equal(await f.app.vault.read(file), before);
  } finally {
    await f.close();
  }
});

test('priority ordering separates high, normal and low without changing time precedence', async () => {
  const f = await fixture();
  try {
    await f.plugin.service.createTask(draft({ title: 'A low', priority: 'low' }));
    await f.plugin.service.createTask(draft({ title: 'B normal', priority: 'normal' }));
    await f.plugin.service.createTask(draft({ title: 'Z high', priority: 'high' }));
    await f.plugin.service.createTask(
      draft({ title: 'Timed low', priority: 'low', scheduledTime: '08:00' }),
    );
    assert.deepEqual(
      [...f.root.querySelectorAll('.tp-task-title')].map((n) => n.textContent),
      ['Timed low', 'Z high', 'B normal', 'A low'],
    );
  } finally {
    await f.close();
  }
});

test('subscription title-only form save preserves external price, description, activity and charge changes', async () => {
  const f = await fixture();
  try {
    await f.plugin.service.saveSubscription({
      title: 'Safe subscription',
      description: 'before',
      project: '',
      amount: 12,
      currency: 'USD',
      billingPeriod: 'monthly',
      scheduled: day(),
      active: true,
    });
    const task = f.plugin.repo.snapshot().tasks[0]!;
    new SubscriptionModal(f.plugin, task).open();
    const file = f.plugin.service.file(task.path);
    await f.app.fileManager.processFrontMatter(file, (fm: any) => {
      fm.amount = 99;
      fm.description = 'external';
      fm.subscriptionActive = false;
      fm.status = 'done';
      fm.topCharges = { [day()]: { amount: 8, currency: 'EUR', paidOn: day() } };
      fm.custom = 'untouched';
    });
    await f.plugin.repo.refresh(file);
    const form = document.querySelector<HTMLFormElement>('.tp-modal form')!;
    form.querySelector<HTMLInputElement>('input[type=text]')!.value = 'New title';
    submit(form);
    await tick();
    const live = f.plugin.repo.snapshot().tasks[0]!;
    assert.equal(live.title, 'New title');
    assert.equal(live.amount, 99);
    assert.equal(live.description, 'external');
    assert.equal(live.subscriptionActive, false);
    assert.equal(live.charges?.[day()]?.amount, 8);
    assert.match(await f.app.vault.read(file), /custom: untouched/);
    await f.plugin.service.undo();
    const restored = f.plugin.repo.snapshot().tasks[0]!;
    assert.equal(restored.title, 'Safe subscription');
    assert.equal(restored.amount, 99);
    assert.equal(restored.description, 'external');
  } finally {
    await f.close();
  }
});

test('subscription conflicting field rejects the whole save, leaves the form open and shows a localized error', async () => {
  const f = await fixture();
  try {
    await f.plugin.service.saveSubscription({
      title: 'Conflict subscription',
      description: 'before',
      project: '',
      amount: 12,
      currency: 'USD',
      billingPeriod: 'monthly',
      scheduled: day(),
      active: true,
    });
    const task = f.plugin.repo.snapshot().tasks[0]!;
    new SubscriptionModal(f.plugin, task).open();
    const file = f.plugin.service.file(task.path);
    const form = document.querySelector<HTMLFormElement>('.tp-modal form')!;
    form.querySelector<HTMLInputElement>('input[type=text]')!.value = 'Must not save';
    form.querySelector<HTMLInputElement>('input[type=number]')!.value = '25';
    await f.app.fileManager.processFrontMatter(file, (fm: any) => {
      fm.amount = 99;
    });
    const before = await f.app.vault.read(file);
    submit(form);
    await tick();
    assert.equal(await f.app.vault.read(file), before);
    assert.ok(form.isConnected);
    assert.match(
      form.querySelector('[role=alert]')?.textContent || '',
      /Подписка изменена вне формы/,
    );
    assert.ok(!mock.notices.some((s: string) => s.includes('Подписка изменена вне формы')));
    assert.equal(form.querySelector<HTMLButtonElement>('button[type=submit]')!.disabled, false);
  } finally {
    await f.close();
  }
});

test('two stale subscription forms merge disjoint changes but cannot silently undo external cancellation', async () => {
  const f = await fixture();
  try {
    const original = {
      title: 'Two forms',
      description: 'before',
      project: '',
      amount: 12,
      currency: 'USD',
      billingPeriod: 'monthly' as const,
      scheduled: day(),
      active: true,
    };
    await f.plugin.service.saveSubscription(original);
    const baseline = f.plugin.repo.snapshot().tasks[0]!;
    await f.plugin.service.saveSubscription({ ...original, title: 'First edit' }, baseline);
    await f.plugin.service.saveSubscription({ ...original, description: 'Second edit' }, baseline);
    const live = f.plugin.repo.snapshot().tasks[0]!;
    assert.equal(live.title, 'First edit');
    assert.equal(live.description, 'Second edit');
    await f.plugin.service.subscriptionActive(live, false);
    await f.plugin.service.saveSubscription({ ...original, amount: 25 }, baseline);
    assert.equal(f.plugin.repo.snapshot().tasks[0]?.subscriptionActive, false);
    assert.equal(f.plugin.repo.snapshot().tasks[0]?.amount, 25);
  } finally {
    await f.close();
  }
});

test('themed selects provide keyboard selection, safe text, search, pagination and live native updates', async () => {
  const f = await fixture();
  try {
    const { select } = await import('../src/ui/dom');
    const host = document.createElement('div');
    host.lang = 'en';
    f.root.append(host);
    const options: [string, string][] = Array.from({ length: 20 }, (_, i) => [
      String(i),
      `Option ${String(i).padStart(2, '0')}`,
    ]);
    options.push(['unsafe', '<img src=x onerror=alert(1)>']);
    const native = select(host, options, '2');
    native.setAttribute('aria-label', 'Safe choice');
    const wrapper = native.parentElement!;
    const trigger = wrapper.querySelector<HTMLButtonElement>('.tp-select-trigger')!;
    click(trigger);
    assert.equal(trigger.getAttribute('aria-expanded'), 'true');
    assert.equal(wrapper.querySelectorAll('.tp-select-option').length, 8);
    click(wrapper.querySelector('[aria-label="Next options"]'));
    assert.match(wrapper.querySelector('.tp-select-pager')!.textContent!, /2 \/ 3/);
    const search = wrapper.querySelector<HTMLInputElement>('.tp-select-search')!;
    search.value = '19';
    search.dispatchEvent(new window.Event('input', { bubbles: true }));
    assert.equal(wrapper.querySelectorAll('.tp-select-option').length, 1);
    click(wrapper.querySelector('.tp-select-option'));
    assert.equal(native.value, '19');
    assert.equal(trigger.getAttribute('aria-expanded'), 'false');
    assert.equal(document.activeElement, trigger);
    trigger.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
    wrapper
      .querySelector('.tp-select-options')!
      .dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    assert.equal(native.value, '0');
    native.value = 'unsafe';
    native.dispatchEvent(new window.Event('change', { bubbles: true }));
    assert.equal(
      trigger.querySelector('.tp-select-value')?.textContent,
      '<img src=x onerror=alert(1)>',
    );
    assert.equal(wrapper.querySelector('img'), null);
    native.disabled = true;
    await tick();
    assert.equal(trigger.disabled, true);
    native.disabled = false;
    await tick();
    click(trigger);
    document.body.dispatchEvent(new window.Event('pointerdown', { bubbles: true }));
    assert.equal(trigger.getAttribute('aria-expanded'), 'false');
  } finally {
    await f.close();
  }
});

test('programmatic selection updates presentation without running change handlers', async () => {
  const f = await fixture();
  try {
    const { select } = await import('../src/ui/dom');
    const { setSelectValue } = await import('../src/ui/selection');
    const native = select(
      f.root,
      [
        ['', 'Choose'],
        ['a', 'Alpha'],
      ],
      'a',
    );
    let changes = 0;
    native.addEventListener('change', () => changes++);
    setSelectValue(native, '');
    assert.equal(native.parentElement!.querySelector('.tp-select-value')?.textContent, 'Choose');
    assert.equal(changes, 0);
    click(native.parentElement!.querySelector('.tp-select-trigger'));
    native.disabled = true;
    await tick();
    assert.equal(
      native.parentElement!.querySelector('.tp-select-trigger')?.getAttribute('aria-expanded'),
      'false',
    );
  } finally {
    await f.close();
  }
});

test('clock opens with the saved hour and minute visible and preserves them on apply', async () => {
  const f = await fixture();
  try {
    const modal = new TaskModal(f.plugin, undefined, { scheduledTime: '22:47' });
    modal.open();
    click(modal.contentEl.querySelector('.tp-time-picker-button'));
    const clock = modal.contentEl.querySelector('.tp-clock-popup')!;
    assert.deepEqual(
      [...clock.querySelectorAll('.tp-select-value')].map((node) => node.textContent),
      ['22', '47'],
    );
    click(byText(clock as HTMLElement, words('ru').applyTime));
    assert.equal(modal.contentEl.querySelector<HTMLInputElement>('.tp-time')?.value, '22:47');
    modal.close();
  } finally {
    await f.close();
  }
});

test('choice panel height fitting is bounded and does not recurse through rendering', async () => {
  const f = await fixture();
  try {
    const { select } = await import('../src/ui/dom');
    const native = select(
      f.root,
      Array.from({ length: 40 }, (_, n) => [String(n), `Item ${n}`]),
      '39',
    );
    const trigger = native.parentElement!.querySelector('.tp-select-trigger');
    assert.equal(native.parentElement!.querySelector('.tp-select-panel'), null);
    click(trigger);
    const panel = native.parentElement!.querySelector<HTMLElement>('.tp-select-panel')!;
    click(trigger);
    let measurements = 0;
    panel.getBoundingClientRect = () => {
      measurements++;
      return {
        width: 200,
        height: 10000,
        left: 0,
        right: 200,
        top: 0,
        bottom: 10000,
        x: 0,
        y: 0,
        toJSON() {},
      };
    };
    click(native.parentElement!.querySelector('.tp-select-trigger'));
    assert.equal(panel.querySelectorAll('.tp-select-option').length, 1);
    assert.ok(measurements <= 10, `Unbounded fitting: ${measurements}`);
    assert.match(panel.querySelector('.tp-select-pager')!.textContent!, /40 \/ 40/);
  } finally {
    await f.close();
  }
});

test('subscription merge accepts an unchanged legacy project alias as the canonical project', async () => {
  const f = await fixture();
  try {
    const a = await f.plugin.service.createNote('project', 'Alias A', {});
    const b = await f.plugin.service.createNote('project', 'Alias B', {});
    const file = await f.plugin.service.createNote('task', 'Alias subscription', {
      taskType: 'subscription',
      project: '[[Alias A]]',
      amount: 12,
      currency: 'USD',
      billingPeriod: 'monthly',
      subscriptionActive: true,
    });
    const task = f.plugin.repo.snapshot().tasks.find((t) => t.path === file.path)!;
    assert.equal(task.project, a.path);
    await f.plugin.service.saveSubscription(
      {
        title: task.title,
        description: task.description,
        project: b.path,
        amount: task.amount,
        currency: task.currency,
        billingPeriod: task.billingPeriod,
        scheduled: task.scheduled,
        active: task.subscriptionActive,
      },
      task,
    );
    assert.equal(f.plugin.repo.snapshot().tasks.find((t) => t.path === file.path)?.project, b.path);
  } finally {
    await f.close();
  }
});

test('calendar discloses metadata via ellipsis and range marks have no completion controls', async () => {
  const f = await fixture();
  try {
    const area = await f.plugin.service.createNote('area', 'Hidden sphere', {});
    const project = await f.plugin.service.createNote('project', 'Visible project', {
      area: area.path,
    });
    await f.plugin.service.createTask(
      draft({
        title: 'Minimal range',
        project: project.path,
        scheduled: day(),
        due: addDays(day(), 3),
        scheduledTime: '14:30',
        plannedMinutes: 60,
        description: '<b>literal</b>',
        priority: 'low',
        kind: 'meeting',
      }),
    );
    click(f.root.querySelector('[data-tab=calendar]'));
    const row = f.root.querySelector(`[data-day="${day()}"] .tp-task`)!;
    const menu = row.querySelector<HTMLDetailsElement>('.tp-card-menu')!;
    assert.equal(menu.open, false);
    assert.equal(menu.querySelector('.tp-task-meta, .tp-task-actions'), null);
    assert.equal(row.querySelector('.tp-task-body > .tp-task-meta'), null);
    assert.equal(row.querySelector<HTMLElement>('.tp-task-title')?.dataset.scheduledTime, '14:30');
    assert.ok(row.querySelector('.tp-calendar-card-rail .tp-kind-badge'));
    assert.ok(row.querySelector('.tp-calendar-card-rail .tp-priority'));
    assert.equal(row.classList.contains('tp-card-expanded'), false);
    menu.open = true;
    await tick();
    assert.equal(row.classList.contains('tp-card-expanded'), true);
    assert.equal(
      menu.querySelector('.tp-project-label')?.textContent,
      'Hidden sphere / Visible project',
    );
    assert.equal(menu.querySelector('.tp-appointment-time'), null);
    assert.equal(menu.querySelector('.tp-planned-minutes'), null);
    menu.dispatchEvent(new f.dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await tick();
    assert.equal(menu.open, false);
    assert.equal(row.classList.contains('tp-card-expanded'), false);
    const mark = f.root.querySelector(
      `[data-day="${addDays(day(), 1)}"] .tp-calendar-continuation`,
    )!;
    assert.ok(mark);
    assert.equal(
      mark.querySelector<HTMLElement>('.tp-continuation-title')?.dataset.scheduledTime,
      '14:30',
    );
    assert.match(mark.getAttribute('aria-label')!, /14:30/);
    assert.equal(mark.querySelector('[role=checkbox], .tp-check, .tp-task-actions'), null);
    const task = f.plugin.repo.snapshot().tasks.find((t) => t.title === 'Minimal range')!;
    const before = await f.app.vault.read(f.plugin.service.file(task.path));
    click(mark);
    assert.equal(
      document.querySelector<HTMLInputElement>('.tp-modal input.tp-date')?.value,
      formatDate(day(), f.plugin.settings.dateFormat),
    );
    assert.equal(await f.app.vault.read(f.plugin.service.file(task.path)), before);
    click(byText(document.querySelector<HTMLElement>('.tp-modal')!, words('ru').cancel));
    await f.plugin.service.status(taskItem(task, day()), 'failed');
    await tick();
    click(f.root.querySelector('[data-calendar-hide-failed]'));
    assert.equal(f.root.querySelector('.tp-calendar-continuation'), null);
    await f.plugin.service.undo();
    await tick();
    assert.ok(f.root.querySelector('.tp-calendar-continuation'));
  } finally {
    await f.close();
  }
});

test('calendar keeps assigned time beside the title in Minimal and Detailed views without duplicate metadata', async () => {
  const f = await fixture();
  try {
    await f.plugin.service.createTask(
      draft({ title: 'Timed task', scheduledTime: '09:05', due: addDays(day(), 2) }),
    );
    await f.plugin.service.createTask(draft({ title: 'Untimed task' }));
    const before = JSON.stringify(f.plugin.repo.snapshot());
    click(f.root.querySelector('[data-tab=calendar]'));
    for (const period of ['day', 'week', 'month']) {
      click(f.root.querySelector(`[data-calendar-view=${period}]`));
      for (const appearance of ['minimal', 'detailed']) {
        setCalendarCheck(f.root, '[data-calendar-details]', appearance === 'detailed');
        for (const title of f.root.querySelectorAll<HTMLElement>('.tp-task-title')) {
          if (title.textContent === 'Timed task') {
            assert.equal(title.dataset.scheduledTime, '09:05');
            assert.match(title.getAttribute('aria-label')!, /09:05/);
            assert.equal(
              title.closest('.tp-task')!.querySelector('.tp-task-meta .tp-appointment-time'),
              null,
            );
          } else assert.equal(title.hasAttribute('data-scheduled-time'), false);
        }
      }
    }
    assert.equal(JSON.stringify(f.plugin.repo.snapshot()), before);
  } finally {
    await f.close();
  }
});

test('calendar display stays usable across period and details changes without note writes', async () => {
  const f = await fixture();
  try {
    await f.plugin.service.createTask(draft({ title: 'Design spacing', due: addDays(day(), 3) }));
    const before = JSON.stringify(f.plugin.repo.snapshot());
    click(f.root.querySelector('[data-tab=calendar]'));
    const panel = () => f.root.querySelector<HTMLElement>('.tp-calendar-display-panel')!;
    assert.equal(panel().hidden, true);
    click(f.root.querySelector('[data-calendar-display]'));
    assert.equal(panel().hidden, false);
    assert.equal(f.root.querySelector('[data-calendar-roomy]'), null);
    for (const period of ['month', 'day', 'week', 'month']) {
      click(f.root.querySelector(`[data-calendar-view=${period}]`));
      for (const detailed of [true, false]) {
        setCalendarCheck(f.root, '[data-calendar-details]', detailed);
        const overview = () => f.root.querySelector<HTMLInputElement>('[data-calendar-overview]')!;
        assert.equal(overview().disabled, false);
        click(overview());
        assert.equal(overview().checked, true);
        assert.equal(panel().hidden, false);
        click(overview());
        assert.equal(overview().checked, false);
      }
    }
    panel().dispatchEvent(
      new f.dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    assert.equal(panel().hidden, true);
    assert.equal(document.activeElement, f.root.querySelector('[data-calendar-display]'));
    assert.equal(JSON.stringify(f.plugin.repo.snapshot()), before);
  } finally {
    await f.close();
  }
});

test('calendar continuations follow all statuses and Undo; disclosure uses vertical dots', async () => {
  const f = await fixture();
  try {
    await f.plugin.service.createTask(draft({ title: 'Status range', due: addDays(day(), 3) }));
    click(f.root.querySelector('[data-tab=calendar]'));
    const task = () => f.plugin.repo.snapshot().tasks.find((t) => t.title === 'Status range')!;
    const mark = () => f.root.querySelector<HTMLElement>('.tp-calendar-continuation')!;
    assert.equal(
      f.root.querySelector('.tp-card-menu-toggle svg')?.getAttribute('data-icon'),
      'ellipsis-vertical',
    );
    for (const status of ['done', 'failed', 'in-progress', 'todo'] as const) {
      await f.plugin.service.status(taskItem(task(), day()), status);
      await tick();
      assert.equal(mark().dataset.status, status);
      assert.ok(mark().classList.contains('tp-' + status));
      assert.ok(mark().getAttribute('aria-label')?.includes(words('ru')[status]));
      assert.equal(mark().querySelector('[role=checkbox]'), null);
    }
    await f.plugin.service.undo();
    await tick();
    assert.equal(mark().dataset.status, 'in-progress');
  } finally {
    await f.close();
  }
});

test('optional month overview limits entries after filters, opens the complete day and preserves notes', async () => {
  const f = await fixture();
  try {
    for (let i = 0; i < 7; i++)
      await f.plugin.service.createTask(
        draft({ title: `Overview ${i}`, scheduledTime: `0${i + 1}:00` }),
      );
    const completed = f.plugin.repo.snapshot().tasks.find((t) => t.title === 'Overview 0')!;
    await f.plugin.service.status(taskItem(completed, day()), 'done');
    await tick();
    const before = JSON.stringify(f.plugin.repo.snapshot());
    click(f.root.querySelector('[data-tab=calendar]'));
    const cell = () => f.root.querySelector<HTMLElement>(`[data-day="${day()}"]`)!;
    assert.equal(cell().querySelectorAll('.tp-task').length, 7);
    assert.equal(cell().querySelector('.tp-overview-hidden'), null);
    click(f.root.querySelector('[data-calendar-overview]'));
    assert.equal(cell().querySelectorAll('.tp-task:not(.tp-overview-hidden)').length, 3);
    assert.equal(cell().querySelectorAll('.tp-overview-hidden').length, 4);
    assert.match(cell().querySelector('[data-calendar-more]')!.textContent!, /4/);
    click(f.root.querySelector('[data-calendar-hide-done]'));
    assert.equal(cell().querySelectorAll('.tp-overview-hidden').length, 3);
    assert.equal(cell().querySelector('.tp-done'), null);
    click(cell().querySelector('[data-calendar-more]'));
    assert.equal(
      f.root.querySelector('[data-calendar-view=day]')!.getAttribute('aria-pressed'),
      'true',
    );
    assert.equal(cell().querySelectorAll('.tp-task').length, 6);
    assert.equal(cell().querySelector('.tp-overview-hidden'), null);
    assert.equal(
      (f.root.querySelector('[data-calendar-overview]') as HTMLInputElement).disabled,
      false,
    );
    click(f.root.querySelector('[data-calendar-view=month]'));
    assert.equal(cell().querySelectorAll('.tp-overview-hidden').length, 3);
    click(f.root.querySelector('[data-calendar-overview]'));
    assert.equal(cell().querySelector('.tp-overview-hidden'), null);
    assert.equal(JSON.stringify(f.plugin.repo.snapshot()), before);
    for (const weekend of f.root.querySelectorAll<HTMLElement>('.tp-day-weekend'))
      assert.ok([0, 6].includes(new Date(weekend.dataset.day + 'T00:00:00Z').getUTCDay()));
  } finally {
    await f.close();
  }
});

test('dense calendar days render in batches, reveal the right cards and preserve notes', async () => {
  const f = await fixture();
  try {
    await Promise.all(
      Array.from({ length: 82 }, (_, index) =>
        f.plugin.service.createTask(draft({ title: `Dense ${String(index).padStart(2, '0')}` })),
      ),
    );
    await f.plugin.service.createNote('project', 'Dense goal deadline', { due: day() });
    await tick();
    const before = JSON.stringify(f.plugin.repo.snapshot());
    click(f.root.querySelector('[data-tab=calendar]'));
    const cell = () => f.root.querySelector<HTMLElement>(`[data-day="${day()}"]`)!;
    const more = () => cell().querySelector<HTMLButtonElement>('[data-calendar-more]');
    const entries = () => cell().querySelectorAll('.tp-task, .tp-calendar-project');
    assert.equal(entries().length, 40);
    assert.match(more()!.textContent!, /43$/);
    click(more());
    assert.equal(entries().length, 80);
    assert.match(more()!.textContent!, /3$/);
    assert.equal(document.activeElement?.textContent, 'Dense 39');
    click(more());
    assert.equal(entries().length, 83);
    assert.equal(more(), null);
    assert.equal(JSON.stringify(f.plugin.repo.snapshot()), before);
  } finally {
    await f.close();
  }
});
test('month overview counts work cards, goal deadlines and continuations without finance entries', async () => {
  const f = await fixture();
  try {
    await f.plugin.service.createNote('project', 'Overview project', { due: day() });
    for (const title of ['First task', 'Second task'])
      await f.plugin.service.createTask(draft({ title }));
    await f.plugin.service.createTask(
      draft({ title: 'Continuation', scheduled: addDays(day(), -1), due: addDays(day(), 1) }),
    );
    await f.plugin.service.createTask(
      draft({ title: 'Deadline', scheduled: addDays(day(), -1), due: day() }),
    );
    await f.plugin.service.saveSubscription({
      title: 'Subscription',
      description: '',
      project: '',
      amount: 12,
      currency: 'USD',
      billingPeriod: 'monthly',
      scheduled: day(),
      active: true,
    });
    await tick();
    const before = JSON.stringify(f.plugin.repo.snapshot());
    click(f.root.querySelector('[data-tab=calendar]'));
    click(f.root.querySelector('[data-calendar-overview]'));
    const cell = () => f.root.querySelector<HTMLElement>(`[data-day="${day()}"]`)!;
    assert.equal(
      cell().querySelectorAll(
        '.tp-calendar-project:not(.tp-overview-hidden), .tp-task:not(.tp-overview-hidden), .tp-calendar-continuation:not(.tp-overview-hidden), .tp-calendar-payment:not(.tp-overview-hidden)',
      ).length,
      3,
    );
    assert.match(cell().querySelector('[data-calendar-more]')!.textContent!, /2$/);
    click(cell().querySelector('[data-calendar-more]'));
    assert.ok(cell().querySelector('.tp-calendar-project'));
    assert.ok(cell().querySelector('.tp-calendar-continuation'));
    assert.ok(cell().querySelector('.tp-calendar-deadline'));
    assert.equal(cell().querySelector('.tp-calendar-payment'), null);
    assert.equal(cell().querySelector('.tp-overview-hidden'), null);
    assert.equal(JSON.stringify(f.plugin.repo.snapshot()), before);
  } finally {
    await f.close();
  }
});

test('calendar details show context without opening menus and never write notes', async () => {
  const f = await fixture();
  try {
    await f.plugin.service.createTask(draft({ title: 'Appearance task', due: addDays(day(), 2) }));
    click(f.root.querySelector('[data-tab=calendar]'));
    const menus = () => [...f.root.querySelectorAll<HTMLDetailsElement>('.tp-card-menu')];
    const task = f.plugin.repo.snapshot().tasks.find((t) => t.title === 'Appearance task')!;
    const before = await f.app.vault.read(f.plugin.service.file(task.path));
    assert.ok(menus().length > 0);
    assert.ok(menus().every((menu) => !menu.open));
    setCalendarCheck(f.root, '[data-calendar-details]', true);
    await tick();
    assert.ok(menus().every((menu) => !menu.open));
    assert.equal(f.root.querySelector<HTMLInputElement>('[data-calendar-details]')?.checked, true);
    assert.ok(f.root.querySelector('.tp-calendar-detailed'));
    assert.ok(f.root.querySelector('.tp-task-body .tp-deadline-label'));
    click(menus()[0]!.querySelector('summary'));
    assert.equal(menus()[0]!.open, true);
    assert.ok(menus()[0]!.querySelector('.tp-task-actions'));
    assert.equal(menus()[0]!.querySelector('.tp-task-meta'), null);
    f.root
      .querySelector('.tp-header')!
      .dispatchEvent(new f.dom.window.Event('pointerdown', { bubbles: true }));
    await tick();
    assert.ok(menus().every((menu) => !menu.open));
    for (const mode of ['day', 'week', 'month']) {
      click(f.root.querySelector(`[data-calendar-view=${mode}]`));
      await tick();
      assert.ok(menus().length > 0 && menus().every((menu) => !menu.open));
    }
    click(f.root.querySelector('[data-tab=today]'));
    click(f.root.querySelector('[data-tab=calendar]'));
    await tick();
    assert.ok(menus().every((menu) => !menu.open));
    setCalendarCheck(f.root, '[data-calendar-details]', false);
    await tick();
    assert.ok(menus().every((menu) => !menu.open));
    assert.equal(await f.app.vault.read(f.plugin.service.file(task.path)), before);
    f.plugin.settings.language = 'en';
    f.view.rebuild();
    assert.equal(f.root.querySelector<HTMLInputElement>('[data-calendar-details]')?.checked, false);
    assert.equal(
      f.root.querySelector('[data-calendar-details]')?.parentElement?.textContent,
      'Task details',
    );
  } finally {
    await f.close();
  }
});

test('task type Status uses a flag while the final deadline uses calendar-clock', async () => {
  const f = await fixture();
  try {
    await f.plugin.service.createTask(
      draft({ title: 'Distinct deadline', kind: 'status', due: addDays(day(), 2) }),
    );
    click(f.root.querySelector('[data-tab=calendar]'));
    const card = f.root.querySelector('.tp-calendar-deadline')!;
    assert.equal(card.querySelector('.tp-kind-badge svg')?.getAttribute('data-icon'), 'flag');
    assert.equal(
      card.querySelector('.tp-calendar-role-icon svg')?.getAttribute('data-icon'),
      'calendar-clock',
    );
  } finally {
    await f.close();
  }
});

test('built-in guide provides a localized color and icon legend with distinct deadline and status meanings', async () => {
  const f = await fixture();
  try {
    for (const language of ['ru', 'en'] as const) {
      f.plugin.settings.language = language;
      f.view.navigate('manualTab');
      f.view.rebuild();
      const legend = f.root.querySelector('.tp-manual-legend')!;
      assert.ok(legend);
      assert.equal(legend.querySelectorAll('.tp-manual-swatch').length, 5);
      for (const status of ['backlog', 'todo', 'in-progress', 'done', 'failed'])
        assert.ok(legend.querySelector(`[data-status="${status}"]`));
      for (const icon of [
        'flag',
        'calendar-clock',
        'repeat',
        'file-text',
        'ellipsis-vertical',
        'users-round',
      ])
        assert.ok(legend.querySelector(`svg[data-icon="${icon}"]`));
      assert.ok(legend.textContent?.includes(language === 'ru' ? 'Жёлтый' : 'Yellow'));
      assert.ok(legend.textContent?.includes('✓'));
      assert.ok(legend.textContent?.includes(language === 'ru' ? 'Просрочено' : 'overdue'));
      assert.ok(
        [...f.root.querySelectorAll('.tp-manual-link')].some((link) =>
          link.textContent?.includes(language === 'ru' ? 'Цвета и значки' : 'Colors and icons'),
        ),
      );
    }
  } finally {
    await f.close();
  }
});

test('UI project and area deletion confirms, preserves linked notes and supports Undo', async () => {
  const f = await fixture();
  try {
    const area = await f.plugin.service.createNote('area', 'Delete UI area', {});
    const project = await f.plugin.service.createNote('project', 'Delete UI project', {
      area: area.path,
    });
    await f.plugin.service.createTask(
      draft({ title: 'Preserved linked task', project: project.path }),
    );
    const task = f.plugin.repo.snapshot().tasks[0]!;
    const beforeTask = await f.app.vault.read(f.app.vault.getAbstractFileByPath(task.path));
    const beforeProject = await f.app.vault.read(f.app.vault.getAbstractFileByPath(project.path));
    click(f.root.querySelector('[data-tab=projects]'));
    change(f.root.querySelectorAll<HTMLSelectElement>('.tp-filter-panel select')[1]!, project.path);
    click(f.root.querySelector('.tp-delete-project'));
    byText(document.querySelector('.tp-modal')!, 'Отмена').click();
    assert.equal(f.plugin.repo.snapshot().projects.length, 1);
    click(f.root.querySelector('.tp-delete-project'));
    byText(document.querySelector('.tp-modal')!, 'Удалить').click();
    await tick();
    assert.equal(f.plugin.repo.snapshot().projects.length, 0);
    assert.equal(await f.app.vault.read(f.app.vault.getAbstractFileByPath(task.path)), beforeTask);
    await f.plugin.service.undo();
    await tick();
    assert.equal(
      await f.app.vault.read(f.app.vault.getAbstractFileByPath(project.path)),
      beforeProject,
    );
    click(f.root.querySelector('.tp-delete-area'));
    byText(document.querySelector('.tp-modal')!, 'Удалить').click();
    await tick();
    assert.equal(f.plugin.repo.snapshot().areas.length, 0);
    assert.equal(f.plugin.repo.snapshot().projects.length, 1);
    assert.equal(
      await f.app.vault.read(f.app.vault.getAbstractFileByPath(project.path)),
      beforeProject,
    );
    assert.equal(await f.app.vault.read(f.app.vault.getAbstractFileByPath(task.path)), beforeTask);
    await f.plugin.service.undo();
    await tick();
    assert.equal(f.plugin.repo.snapshot().areas.length, 1);
  } finally {
    await f.close();
  }
});

test('UI failing overdue work removes it from Today but keeps it in calendar and Undo reopens it', async () => {
  const f = await fixture();
  try {
    await f.plugin.service.createTask(
      draft({ scheduled: addDays(day(), -1), due: addDays(day(), -1) }),
    );
    const task = f.plugin.repo.snapshot().tasks[0]!;
    click(f.root.querySelector('.tp-today-overdue > summary'));
    await tick();
    click(f.root.querySelector('.tp-fail-button'));
    await tick();
    assert.equal(f.root.querySelector('.tp-task'), null);
    assert.equal(f.plugin.repo.snapshot().tasks[0]!.status, 'failed');
    click(f.root.querySelector('[data-tab=calendar]'));
    assert.ok(f.root.querySelector(`[data-path="${task.path}"].tp-failed`));
    await f.plugin.service.undo();
    await tick();
    click(f.root.querySelector('[data-tab=today]'));
    assert.ok(f.root.querySelector('.tp-overdue'));
  } finally {
    await f.close();
  }
});

test('same-day task starts and ends in one card in every calendar view and detail mode', async () => {
  const f = await fixture();
  try {
    await f.plugin.service.createTask(draft({ title: 'Same-day deadline', due: day() }));
    click(f.root.querySelector('[data-tab=calendar]'));
    for (const mode of ['day', 'week', 'month']) {
      click(f.root.querySelector(`[data-calendar-view=${mode}]`));
      for (const detailed of [false, true]) {
        setCalendarCheck(f.root, '[data-calendar-details]', detailed);
        const rows = f.root.querySelectorAll('.tp-task');
        assert.equal(rows.length, 1);
        assert.ok(rows[0]!.classList.contains('tp-calendar-starts'));
        assert.ok(rows[0]!.classList.contains('tp-calendar-ends'));
      }
    }
  } finally {
    await f.close();
  }
});

test('Contact type saves as ordinary work and has a translated marker on every task surface', async () => {
  const f = await fixture();
  try {
    for (const language of ['ru', 'en'] as const) {
      f.plugin.settings.language = language;
      f.view.navigate('today');
      const modal = new TaskModal(f.plugin, undefined, {
        title: `Contact ${language}`,
        scheduled: day(),
      });
      modal.open();
      const kind = [...modal.contentEl.querySelectorAll('select')].find((s) =>
        [...s.options].some((o) => o.value === 'contact'),
      )!;
      change(kind, 'contact');
      submit(modal.contentEl.querySelector('form')!);
      await tick();
      const task = f.plugin.repo.snapshot().tasks.find((t) => t.title === `Contact ${language}`)!;
      assert.equal(task.kind, 'contact');
      assert.match(await f.app.vault.read(f.plugin.service.file(task.path)), /taskType: contact/);
      for (const tab of ['today', 'calendar', 'kanban'] as const) {
        f.view.navigate(tab);
        const badge = [...f.root.querySelectorAll<HTMLElement>('[data-kind=contact]')].find(
          (b) => b.closest<HTMLElement>('[data-path]')?.dataset.path === task.path,
        )!;
        assert.ok(badge);
        assert.equal(badge.getAttribute('aria-label'), words(language).contact);
        assert.ok(badge.querySelector('svg'));
      }
    }
  } finally {
    await f.close();
  }
});

test('view preferences restore safely while calendar dates follow today and notes remain untouched', async () => {
  const f = await fixture();
  try {
    await f.plugin.service.createTask(draft());
    const before = await f.app.vault.read(
      f.plugin.service.file(f.plugin.repo.snapshot().tasks[0]!.path),
    );
    f.view.navigate('calendar');
    click(f.root.querySelector('[data-calendar-view=week]'));
    click(f.root.querySelector('[data-calendar-hide-failed]'));
    const state = f.view.getState();
    const restored = new PlannerView({ app: f.app } as any, f.plugin);
    await restored.setState({ ...state, calendarFocus: '1900-01-01' });
    await restored.onOpen();
    assert.equal(restored.getState().calendarView, 'week');
    assert.equal(restored.getState().hideCalendarFailed, true);
    assert.ok(restored.contentEl.querySelector(`[data-day="${day()}"]`));
    assert.equal(
      await f.app.vault.read(f.plugin.service.file(f.plugin.repo.snapshot().tasks[0]!.path)),
      before,
    );
    await restored.setState({
      tab: '<script>',
      calendarView: 'bad',
      query: 100,
      sidebarCollapsed: 'yes',
    });
    assert.equal(restored.getState().tab, 'today');
    assert.equal(restored.getState().query, '');
    await restored.onClose();
  } finally {
    await f.close();
  }
});

test('active search has a removable chip and a contextual empty state', async () => {
  const f = await fixture();
  try {
    assert.match(f.root.querySelector('.tp-empty')!.textContent!, /На сегодня/);

    const search = f.root.querySelector<HTMLInputElement>('.tp-filter-panel input')!;
    search.value = 'No result';
    search.dispatchEvent(new window.Event('input', { bubbles: true }));
    assert.equal(f.root.querySelectorAll('.tp-filter-chip').length, 1);
    assert.match(f.root.querySelector('.tp-empty')!.textContent!, /Ничего не найдено/);
    click(f.root.querySelector('.tp-filter-chip'));
    assert.equal(f.root.querySelector<HTMLInputElement>('.tp-filter-panel input')!.value, '');
  } finally {
    await f.close();
  }
});

test('new task requires only a title and discards input from a cancelled form', async () => {
  const f = await fixture();
  try {
    const first = new TaskModal(f.plugin);
    first.open();
    const root = first.contentEl;
    const options = root.querySelector<HTMLDetailsElement>('[data-section=options]')!;
    assert.equal(options.open, false);
    assert.equal(root.querySelectorAll('details').length, 1);
    for (const section of ['planning', 'repeat', 'tracking', 'description']) {
      assert.equal(root.querySelector(`[data-section=${section}]`)?.closest('details'), options);
    }
    assert.equal(root.querySelector('[data-section=checklist]')?.closest('details'), null);
    assert.ok(root.querySelector('.tp-task-fields select')?.querySelector('option[value=""]'));
    root.querySelector<HTMLInputElement>('input[type=text]')!.value = 'Cancelled title';
    root.querySelector('textarea')!.value = 'Cancelled notes';
    first.close();

    const next = new TaskModal(f.plugin);
    next.open();
    const title = next.contentEl.querySelector<HTMLInputElement>('input[type=text]')!;
    assert.equal(title.value, '');
    assert.equal(next.contentEl.querySelector('textarea')!.value, '');
    assert.equal(f.plugin.repo.snapshot().tasks.length, 0);
    title.value = 'Inbox task';
    submit(next.contentEl.querySelector('form')!);
    await tick();
    const task = f.plugin.repo.snapshot().tasks[0]!;
    assert.equal(task.title, 'Inbox task');
    assert.equal(task.status, 'backlog');
    assert.equal(task.scheduled, '');
  } finally {
    await f.close();
  }
});

test('work-day editor adds, rejects duplicate and late days, removes dates and preserves exact estimates', async () => {
  const f = await fixture();
  try {
    const modal = new TaskModal(f.plugin, undefined, {
      title: 'Work schedule',
      scheduled: day(),
      due: addDays(day(), 3),
      plannedMinutes: 91,
    });
    modal.open();
    const root = modal.contentEl;
    const pick = root.querySelector<HTMLInputElement>('.tp-work-dates .tp-date')!;
    const add = root.querySelector('.tp-work-date-add')!;
    const choose = (key: string) => {
      click(root.querySelector('.tp-work-dates .tp-date-picker-button'));
      const dayButton = root.querySelector(`.tp-work-dates [data-picker-day="${key}"]`);
      if (!dayButton) click(root.querySelector('.tp-work-dates [data-picker-control=next]'));
      click(root.querySelector(`.tp-work-dates [data-picker-day="${key}"]`));
    };
    choose(addDays(day(), 1));
    choose(addDays(day(), 2));
    assert.equal(root.querySelectorAll('.tp-work-date-list .tp-filter-chip').length, 2);
    assert.equal(root.querySelector('.tp-work-distribution'), null);
    pick.value = formatDate(addDays(day(), 1));
    click(add);
    assert.equal(root.querySelector<HTMLElement>('.tp-field-error')!.hidden, false);
    pick.value = formatDate(addDays(day(), 4));
    click(add);
    assert.equal(root.querySelectorAll('.tp-work-date-list .tp-filter-chip').length, 2);
    click(root.querySelector('.tp-work-date-list .tp-filter-chip'));
    submit(root.querySelector('form')!);
    await tick();
    assert.deepEqual(f.plugin.repo.snapshot().tasks[0]?.workDates, [addDays(day(), 2)]);
    assert.equal(f.plugin.repo.snapshot().tasks[0]?.plannedMinutes, 91);
  } finally {
    await f.close();
  }
});

test('visual repeat builder saves two-week weekdays and COUNT with an inclusive cutoff', async () => {
  const f = await fixture();
  try {
    const modal = new TaskModal(f.plugin, undefined, {
      title: 'Contact weekly',
      kind: 'contact',
      scheduled: '2026-10-05',
    });
    modal.open();
    const root = modal.contentEl;
    const repeat = [...root.querySelectorAll('select')].find((s) =>
      [...s.options].some((o) => o.value === 'builder'),
    )!;
    change(repeat, 'builder');
    change(root.querySelector<HTMLInputElement>('[data-field=repeatInterval]')!, '2');
    click(root.querySelector('.tp-repeat-days input[value=MO]'));
    click(root.querySelector('.tp-repeat-days input[value=TH]'));
    change(root.querySelector<HTMLInputElement>('[data-field=repeatCount]')!, '4');
    change(root.querySelector<HTMLInputElement>('.tp-repeat-until')!, formatDate('2026-11-30'));
    assert.match(root.querySelector('.tp-repeat-preview')!.textContent!, /05.10.2026/);
    assert.equal(root.querySelector<HTMLElement>('.tp-work-dates')!.hidden, true);
    submit(root.querySelector('form')!);
    await tick();
    const task = f.plugin.repo.snapshot().tasks[0]!;
    assert.equal(
      task.recurrence,
      'FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH;COUNT=4;UNTIL=20261130T235959Z',
    );
    assert.deepEqual(
      expand(task, '2026-10-01', '2026-11-30').map((i) => i.date),
      ['2026-10-05', '2026-10-08', '2026-10-19', '2026-10-22'],
    );
    const edit = new TaskModal(f.plugin, taskItem(task, '2026-10-05'));
    edit.open();
    submit(edit.contentEl.querySelector('form')!);
    await tick();
    assert.equal(f.plugin.repo.snapshot().tasks[0]!.recurrence, task.recurrence);
  } finally {
    await f.close();
  }
});

test('saving failures keep fields and show an inline error, then allow retry', async () => {
  const f = await fixture();
  try {
    const modal = new TaskModal(f.plugin, undefined, { title: 'Retry me' });
    modal.open();
    const minutes = modal.contentEl.querySelector<HTMLInputElement>('[data-field=minutes]')!;
    minutes.value = '-1';
    submit(modal.contentEl.querySelector('form')!);
    await tick();
    assert.ok(modal.contentEl.isConnected);
    assert.equal(
      modal.contentEl.querySelector<HTMLInputElement>('input[type=text]')!.value,
      'Retry me',
    );
    assert.match(
      modal.contentEl.querySelector('[role=alert]')!.textContent!,
      /Не удалось сохранить/,
    );
    assert.equal(f.plugin.repo.snapshot().tasks.length, 0);
    minutes.value = '30';
    submit(modal.contentEl.querySelector('form')!);
    await tick();
    assert.equal(f.plugin.repo.snapshot().tasks[0]?.minutes, 30);
  } finally {
    await f.close();
  }
});

test('stale task form refuses to overwrite an external edit and preserves the open form', async () => {
  const f = await fixture();
  try {
    const file = await f.plugin.service.createTask(draft({ title: 'Original title' }));
    const task = f.plugin.repo.snapshot().tasks.find((t) => t.path === file.path)!;
    const modal = new TaskModal(f.plugin, taskItem(task, day()));
    modal.open();
    modal.contentEl.querySelector<HTMLInputElement>('input[type=text]')!.value = 'My edited title';
    await f.app.fileManager.processFrontMatter(file, (fm: any) => {
      fm.title = 'External title';
    });
    await f.plugin.repo.refresh(file);
    submit(modal.contentEl.querySelector('form')!);
    await tick();
    assert.equal(
      f.plugin.repo.snapshot().tasks.find((t) => t.path === file.path)!.title,
      'External title',
    );
    assert.equal(
      modal.contentEl.querySelector<HTMLInputElement>('input[type=text]')!.value,
      'My edited title',
    );
    assert.match(modal.contentEl.querySelector('[role=alert]')!.textContent!, /изменена вне формы/);
    modal.close();
    const reopened = new TaskModal(
      f.plugin,
      taskItem(
        f.plugin.repo.snapshot().tasks.find((t) => t.path === file.path)!,
        day(),
      ),
    );
    reopened.open();
    assert.equal(
      reopened.contentEl.querySelector<HTMLInputElement>('input[type=text]')!.value,
      'External title',
    );
    reopened.contentEl.querySelector<HTMLInputElement>('input[type=text]')!.value =
      'My edited title';
    submit(reopened.contentEl.querySelector('form')!);
    await tick();
    assert.equal(
      f.plugin.repo.snapshot().tasks.find((t) => t.path === file.path)!.title,
      'My edited title',
    );
  } finally {
    await f.close();
  }
});

test('UI goal result is editable, readable and independent of existing task results', async () => {
  const f = await fixture();
  try {
    const project = await f.plugin.service.createNote('project', 'Insurance', {});
    await f.plugin.service.createTask(
      draft({ title: 'Choose a doctor', project: project.path, result: 'Legacy task outcome' }),
    );
    const task = f.plugin.repo.snapshot().tasks[0]!;
    const edit = new TaskModal(f.plugin, taskItem(task, day()));
    edit.open();
    assert.equal(edit.contentEl.querySelector('.tp-result'), null);
    edit.contentEl.querySelector<HTMLTextAreaElement>('.tp-description')!.value = 'Updated brief';
    submit(edit.contentEl.querySelector('form')!);
    await tick();
    assert.equal(f.plugin.repo.snapshot().tasks[0]!.result, 'Legacy task outcome');

    click(f.root.querySelector('[data-tab=projects]'));
    f.root.querySelector<HTMLDetailsElement>('.tp-project')!.open = true;
    await tick();
    assert.equal(f.root.querySelector('.tp-goal-result'), null);
    click(byText(f.root, 'Добавить результат'));
    const dialog = document.querySelector('.tp-modal')!;
    const result = dialog.querySelector<HTMLTextAreaElement>('.tp-result')!;
    assert.equal(document.activeElement, result);
    result.value = 'Policy issued\n<img src=x onerror=alert(1)>';
    submit(dialog.querySelector('form')!);
    await tick();

    const outcome = f.root.querySelector('.tp-goal-result')!;
    assert.equal(outcome.querySelector('p')?.textContent, result.value);
    assert.equal(outcome.querySelector('img'), null);
    assert.equal(f.plugin.repo.project(project.path)?.result, result.value);

    click(outcome.querySelector('[aria-label="Изменить результат"]'));
    const reopened = document.querySelector('.tp-modal')!;
    const saved = reopened.querySelector<HTMLTextAreaElement>('.tp-result')!;
    assert.equal(saved.value, result.value);
    saved.value = '';
    submit(reopened.querySelector('form')!);
    await tick();
    assert.equal(f.plugin.repo.project(project.path)?.result, undefined);
    await f.plugin.service.undo();
    await tick();
    assert.equal(f.root.querySelector('.tp-goal-result p')?.textContent, result.value);
  } finally {
    await f.close();
  }
});

test('UI month highlights exactly the visible dates of the current Monday-based week', async () => {
  const f = await fixture();
  try {
    click(f.root.querySelector('[data-tab=calendar]'));
    const week = calendarPeriod(day(), 7);
    const highlighted = [...f.root.querySelectorAll<HTMLElement>('.tp-current-week')].map(
      (cell) => cell.dataset.day!,
    );
    assert.deepEqual(
      highlighted,
      periodDates(week.from, 7).filter((date) => f.root.querySelector(`[data-day="${date}"]`)),
    );
    assert.equal(highlighted.length, 7);
    assert.ok(f.root.querySelector('.tp-day-today.tp-current-week'));
  } finally {
    await f.close();
  }
});

test('search cache reuses text and invalidates after task and project edits', async () => {
  const f = await fixture();
  try {
    const file = await f.plugin.service.createTask(
      draft({ title: 'Alpha', result: 'Recorded outcome' }),
    );
    const view = f.view as any;
    view.query = 'recorded';
    assert.equal(view.filtered().length, 1);
    const task = f.plugin.repo.snapshot().tasks[0]!;
    let ledgerReads = 0;
    const ledger = task.occurrences;
    Object.defineProperty(task, 'occurrences', {
      configurable: true,
      get: () => {
        ledgerReads++;
        return ledger;
      },
    });
    view.query = 'outcome';
    assert.equal(view.filtered().length, 1);
    assert.equal(ledgerReads, 0, 'typing another query must reuse the indexed text');
    await f.plugin.service.patch(file.path, (fm) => {
      fm.result = 'Revised conclusion';
    });
    view.query = 'recorded';
    assert.equal(view.filtered().length, 0);
    view.query = 'revised';
    assert.equal(view.filtered().length, 1);
    await f.plugin.service.patch(file.path, (fm) => {
      fm.topOccurrences = { [day()]: { status: 'done', result: 'Historical evidence' } };
    });
    view.query = 'historical';
    assert.equal(view.filtered().length, 1);
    const project = await f.plugin.service.createNote('project', 'Original project', {
      title: 'Original project',
      status: 'active',
    });
    await f.plugin.service.patch(file.path, (fm) => {
      fm.project = `[[${project.path}]]`;
    });
    view.query = 'original project';
    assert.equal(view.filtered().length, 1);
    await f.plugin.service.patch(project.path, (fm) => {
      fm.title = 'Renamed project';
    });
    assert.equal(view.filtered().length, 0);
    view.query = 'renamed project';
    assert.equal(view.filtered().length, 1);
    view.query = '';
    assert.equal(view.filtered().length, 1);
  } finally {
    await f.close();
  }
});

test('select search announces active options and removes options hidden while open', async () => {
  const f = await fixture();
  try {
    const { select } = await import('../src/ui/dom');
    const native = select(
      f.root,
      Array.from({ length: 20 }, (_, i) => [String(i), `Choice ${i}`]),
      '0',
    );
    const wrapper = native.parentElement!;
    click(wrapper.querySelector('.tp-select-trigger'));
    const search = wrapper.querySelector<HTMLInputElement>('.tp-select-search')!;
    search.value = 'Choice 19';
    search.dispatchEvent(new window.Event('input', { bubbles: true }));
    const option = wrapper.querySelector<HTMLElement>('.tp-select-option')!;
    assert.equal(search.getAttribute('aria-activedescendant'), option.id);
    assert.equal(option.getAttribute('aria-setsize'), '1');
    native.options[19]!.hidden = true;
    await tick();
    assert.equal(wrapper.querySelectorAll('.tp-select-option').length, 0);
    assert.equal(search.getAttribute('aria-activedescendant'), null);
  } finally {
    await f.close();
  }
});

test('multi-select Inbox and direct checklist updates use their visible entry points', async () => {
  const f = await fixture();
  try {
    const w = words('ru');
    const project = await f.plugin.service.createNote('project', 'Здоровье', {});
    await f.plugin.service.createTask(
      draft({
        title: 'Inbox A',
        scheduled: '',
        checklist: [{ id: 'one', title: 'Step', done: false }],
      }),
    );
    await f.plugin.service.createTask(draft({ title: 'Inbox B', scheduled: '' }));
    f.view.navigate('inbox');
    click(f.root.querySelector('.tp-progress-action'));
    click(document.querySelector('.tp-progress-editor input'));
    await tick();
    assert.equal(
      f.plugin.repo.snapshot().tasks.find((task) => task.title === 'Inbox A')!.checklist?.[0]?.done,
      true,
    );
    document
      .querySelector('.tp-progress-editor')
      ?.closest('.modal-container')
      ?.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape' }));
    // Select both undated notes and apply a goal while leaving their dates empty.
    click(f.root.querySelector('[data-inbox-select]'));
    for (const box of f.root.querySelectorAll('.tp-task [role=checkbox]')) click(box);
    click(byText(f.root, `${w.editSelected} (2)`));
    const bulk = document.querySelector<HTMLFormElement>('.tp-batch-form')!;
    change(bulk.querySelector('select')!, project.path);
    submit(bulk);
    await tick();
    const edited = f.plugin.repo.snapshot().tasks.filter((task) => task.title.startsWith('Inbox '));
    assert.equal(edited.length, 2);
    assert.ok(edited.every((task) => task.project === project.path && task.scheduled === ''));

    click(byText(f.root, w.add));
    const form = document.querySelector<HTMLFormElement>('.tp-task-create')!;
    const title = 'Позвонить завтра 10:00 #Здоровье';
    form.querySelector<HTMLInputElement>('input[type=text]')!.value = title;
    submit(form);
    await tick();
    const added = f.plugin.repo.snapshot().tasks.find((task) => task.title === title)!;
    assert.equal(added.scheduled, '');
    assert.equal(added.project, '');
  } finally {
    await f.close();
  }
});
