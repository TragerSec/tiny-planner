import { Modal, Notice, setIcon, setTooltip } from 'obsidian';
import {
  Area,
  ChecklistStep,
  ChecklistKind,
  Kind,
  Occurrence,
  Project,
  Task,
  Status,
  STATUSES,
  defaultTaskStatus,
  isActive,
  occurrenceChecklist,
} from '../core/model';
import { addDays, day, dateKey, formatDate, parseDate } from '../core/dates';
import { reviewTasks } from '../core/review';
import { expenseValue, plannedExpenses } from '../core/expenses';
import { nextPaymentDate } from '../core/subscriptions';
import { TaskDraft } from '../services/tasks';
import { recurrenceEnd, withRecurrenceEnd, firstRepeatDate } from '../core/recurrence';
import {
  button,
  iconButton,
  stabilizeButton,
  el,
  field,
  input,
  select,
  dateInput,
  readDate,
  writeDate,
  timeInput,
  readTime,
  segmentedProgress,
  checklistCheckbox,
  updateSegmentedProgress,
} from './dom';
import { syncDatedStatus, setSelectValue } from './selection';
import { repeatEditor, repeatPreview, simpleSchedule } from './repeat-editor';
import { workDaysEditor } from './work-days';
import { words, Words, messageText } from './i18n';
import type TinyPlanner from '../main';
export class BaseModal extends Modal {
  readonly w: Words;
  private formError?: HTMLElement;
  private listeners?: AbortController;
  constructor(readonly plugin: TinyPlanner) {
    super(plugin.app);
    this.w = words(plugin.settings.language);
  }
  onOpen(): void {
    this.listeners?.abort();
    this.contentEl.replaceChildren();
    this.formError = undefined;
    const win = this.contentEl.ownerDocument.defaultView!;
    this.listeners = new win.AbortController();
    const signal = this.listeners.signal;
    this.contentEl.classList.add('tp-modal');
    this.contentEl.lang = this.plugin.settings.language;
    const wrapsChecklist = this.contentEl.ownerDocument.defaultView?.CSS?.supports(
      'field-sizing',
      'content',
    );
    const grow = (areas: HTMLTextAreaElement[]) => {
      const visible = areas.filter(
        (area) =>
          area.getClientRects().length > 0 &&
          !(wrapsChecklist && area.classList.contains('tp-checklist-title')),
      );
      for (const area of visible) area.style.removeProperty('height');
      const heights = visible.map((area) =>
        Math.max(area.classList.contains('tp-checklist-title') ? 0 : 96, area.scrollHeight + 2),
      );
      visible.forEach((area, index) => area.setCssStyles({ height: `${heights[index]}px` }));
    };
    const growAll = () =>
      grow([...this.contentEl.querySelectorAll<HTMLTextAreaElement>('textarea')]);
    this.contentEl.addEventListener(
      'input',
      (event) => {
        const target = event.target as HTMLElement;
        if (target.tagName === 'TEXTAREA') grow([target as HTMLTextAreaElement]);
      },
      { signal },
    );
    this.contentEl.addEventListener('toggle', growAll, { capture: true, signal });
    this.contentEl.addEventListener(
      'invalid',
      (event) => {
        let parent = (event.target as HTMLElement).parentElement;
        while (parent && parent !== this.contentEl) {
          if (parent.tagName === 'DETAILS') (parent as HTMLDetailsElement).open = true;
          parent = parent.parentElement;
        }
      },
      { capture: true, signal },
    );
    this.contentEl.ownerDocument.defaultView?.queueMicrotask(growAll);
    this.contentEl.style.setProperty(
      '--tp-ui-scale',
      String(this.plugin.normalizeUiScale(this.plugin.settings.uiScalePercent) / 100),
    );
  }
  onClose(): void {
    this.listeners?.abort();
    this.contentEl.replaceChildren();
  }
  async run(fn: () => Promise<unknown>, close = true): Promise<void> {
    const signal = this.listeners?.signal;
    this.formError?.remove();
    this.formError = undefined;
    try {
      await fn();
      if (close && !signal?.aborted) this.close();
    } catch (e) {
      const message = messageText(
        e instanceof Error ? e.message : String(e),
        this.plugin.settings.language,
      );
      if (signal?.aborted) {
        new Notice(message);
        return;
      }
      const actions = this.contentEl.querySelector('.tp-modal-actions');
      this.formError ??= el(actions?.parentElement ?? this.contentEl, 'p', 'tp-form-error');
      if (actions) actions.before(this.formError);
      this.formError.setAttribute('role', 'alert');
      this.formError.textContent = `${this.w.saveError} ${message}`;
      this.formError.scrollIntoView?.({ block: 'nearest' });
    }
  }
}
export class InboxBatchModal extends BaseModal {
  constructor(
    plugin: TinyPlanner,
    private readonly tasks: Task[],
    private readonly onApplied: (paths: string[]) => void,
  ) {
    super(plugin);
  }
  onOpen(): void {
    super.onOpen();
    const { w } = this;
    el(this.contentEl, 'h2', '', w.editSelected);
    const summary = el(this.contentEl, 'p', 'tp-muted');
    const remaining = new Map(this.tasks.map((task) => [task.path, task]));
    const form = el(this.contentEl, 'form', 'tp-batch-form');
    const grid = el(form, 'div', 'tp-form-grid');
    const date = dateInput(
      field(grid, w.date),
      '',
      this.plugin.settings.dateFormat,
      this.plugin.settings.language,
    );
    const goals = [...this.plugin.repo.snapshot().projects].sort((a, b) =>
      this.plugin.compareProjects(a, b),
    );
    const goal = select(
      field(grid, w.project),
      [
        ['keep', w.keepGoal],
        ['', w.noProject],
        ...goals.map((project): [string, string] => [
          project.path,
          this.plugin.projectLabel(project),
        ]),
      ],
      'keep',
    );
    const actions = el(form, 'div', 'tp-modal-actions');
    const cancel = button(actions, w.cancel, () => this.close());
    const save = el(actions, 'button', 'mod-cta', w.save);
    save.type = 'submit';
    const refresh = () => {
      summary.textContent = `${w.bulkSummary} · ${remaining.size}`;
      save.disabled = !date.value.trim() && goal.value === 'keep';
    };
    for (const control of [date, goal]) control.addEventListener('change', refresh);
    date.addEventListener('input', refresh);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      if (save.disabled) return;
      const project = goal.value === 'keep' ? undefined : goal.value;
      save.disabled = cancel.disabled = true;
      void this.run(async () => {
        const scheduled = readDate(date);
        if (!scheduled && project === undefined) throw new Error(w.bulkHelp);
        const applied: string[] = [];
        const failures: string[] = [];
        for (const [path, task] of remaining) {
          try {
            await this.plugin.service.updateInbox(path, scheduled, project);
            applied.push(path);
            remaining.delete(path);
          } catch (error) {
            failures.push(
              `${task.title} · ${messageText(error instanceof Error ? error.message : String(error), this.plugin.settings.language)}`,
            );
          }
        }
        if (applied.length) this.onApplied(applied);
        if (failures.length) throw new Error(`${w.bulkFailed}: ${failures.join('; ')}`);
      }).finally(() => {
        cancel.disabled = false;
        refresh();
      });
    });
    refresh();
  }
}

export class WeeklyReviewModal extends BaseModal {
  constructor(
    plugin: TinyPlanner,
    private readonly tasks: Task[],
  ) {
    super(plugin);
  }
  onOpen(): void {
    super.onOpen();
    const { w } = this;
    el(this.contentEl, 'h2', '', w.weekReview);
    const { overdue, upcoming } = reviewTasks(this.tasks, day());
    if (!overdue.length && !upcoming.length) el(this.contentEl, 'p', 'tp-muted', w.reviewEmpty);
    for (const [label, items] of [
      [w.overdue, overdue],
      [w.nextSevenDays, upcoming],
    ] as const) {
      if (!items.length) continue;
      const section = el(this.contentEl, 'section', 'tp-review-section');
      el(section, 'h3', '', label);
      for (const item of items) {
        const row = el(section, 'div', 'tp-review-row');
        button(
          row,
          item.task.title,
          () => {
            this.close();
            new TaskModal(this.plugin, item).open();
          },
          'tp-review-title',
        );
        const date = item.end || item.date;
        const time = el(row, 'time', 'tp-muted', formatDate(date, this.plugin.settings.dateFormat));
        time.dateTime = date;
        iconButton(row, 'calendar-days', w.reschedule, () => {
          this.close();
          new MoveModal(this.plugin, item).open();
        });
      }
    }
  }
}

export class ChecklistProgressModal extends BaseModal {
  constructor(
    plugin: TinyPlanner,
    private readonly item: Occurrence,
    private readonly kind: ChecklistKind,
  ) {
    super(plugin);
  }
  onOpen(): void {
    super.onOpen();
    const { w, item, kind } = this;
    this.contentEl.classList.add('tp-progress-dialog');
    el(this.contentEl, 'h2', '', w[kind]);
    el(this.contentEl, 'p', 'tp-muted tp-progress-task', item.task.title);
    const list = el(this.contentEl, 'div', 'tp-progress-editor');
    for (const step of occurrenceChecklist(item.task, item.recurring, item.key, kind)) {
      const label = el(list, 'label', 'tp-checklist-toggle tp-progress-step');
      const check = checklistCheckbox(label, step.done);
      el(label, 'span', 'tp-progress-step-title', step.title);
      check.addEventListener('change', () => {
        const done = check.checked;
        check.disabled = true;
        void this.run(async () => {
          try {
            await this.plugin.service.setChecklistStep(item, kind, step.id, done);
          } catch (error) {
            check.checked = !done;
            throw error;
          }
        }, false).finally(() => {
          check.disabled = false;
          if (
            check.isConnected &&
            (label.contains(check.ownerDocument.activeElement) ||
              check.ownerDocument.activeElement === check.ownerDocument.body)
          )
            check.focus();
        });
      });
    }
  }
}

export class TaskModal extends BaseModal {
  constructor(
    plugin: TinyPlanner,
    readonly item?: Occurrence,
    readonly defaults: Partial<TaskDraft> = {},
  ) {
    super(plugin);
  }
  onOpen(): void {
    super.onOpen();
    const w = this.w;
    const task = this.item?.task;
    if (task?.kind === 'subscription') {
      this.close();
      new SubscriptionModal(this.plugin, task).open();
      return;
    }
    if (task?.kind === 'payment') {
      this.close();
      new PaymentModal(this.plugin, this.item).open();
      return;
    }
    el(this.contentEl, 'h2', '', task ? w.edit : w.add);
    if (this.item?.recurring && this.item.date && this.item.date !== task?.scheduled)
      el(
        this.contentEl,
        'p',
        'tp-muted',
        formatDate(this.item.date, this.plugin.settings.dateFormat),
      );
    this.modalEl.classList.add('tp-task-dialog');
    const form = el(this.contentEl, 'form', 'tp-task-form');
    const title = input(
      field(form, w.title),
      'text',
      task?.title ?? this.defaults.title ?? '',
      w.quick,
    );
    title.required = true;
    title.maxLength = 1000;
    const snap = this.plugin.repo.snapshot();
    const grid = el(form, 'div', 'tp-form-grid tp-task-fields');
    const project = select(
      field(grid, w.project),
      [
        ['', w.noProject],
        ...snap.projects
          .filter((p) => isActive(p.status) || p.path === (task?.project ?? this.defaults.project))
          .sort((a, b) => this.plugin.compareProjects(a, b))
          .map((p) => [p.path, this.plugin.projectLabel(p)] as [string, string]),
      ],
      task?.project ?? this.defaults.project ?? '',
    );
    if (task?.project && !snap.projects.some((p) => p.path === task.project)) {
      const o = el(project, 'option', '', w.unresolved + ' · ' + task.project);
      o.value = task.project;
      project.value = task.project;
    }
    const dateLabel = field(grid, w.date);
    dateLabel.classList.add('tp-task-date-field');
    const date = dateInput(
      dateLabel,
      task?.scheduled ?? this.defaults.scheduled ?? '',
      this.plugin.settings.dateFormat,
      this.plugin.settings.language,
    );
    const rule = task?.recurrence ?? this.defaults.recurrence ?? '';
    const dueLabel = field(grid, rule ? w.repeatUntil : w.due);
    const due = dateInput(
      dueLabel,
      rule ? recurrenceEnd(rule) : (task?.due ?? this.defaults.due ?? ''),
      this.plugin.settings.dateFormat,
      this.plugin.settings.language,
    );
    const shortcuts = el(form, 'div', 'tp-date-shortcuts');
    const selectedDay = () => parseDate(date.value, this.plugin.settings.dateFormat);
    const today = day();
    const tomorrow = addDays(today, 1);
    const todayChoice = button(shortcuts, w.today, () => writeDate(date, today));
    const tomorrowChoice = button(shortcuts, w.tomorrow, () => writeDate(date, tomorrow));
    const noDateChoice = button(shortcuts, w.noDate, () => {
      if (!repeat.value) {
        writeDate(date, '');
        writeDate(due, '');
      }
    });
    const updateShortcuts = () => {
      const value = selectedDay();
      todayChoice.setAttribute('aria-pressed', String(value === today));
      tomorrowChoice.setAttribute('aria-pressed', String(value === tomorrow));
      noDateChoice.setAttribute('aria-pressed', String(!date.value.trim()));
    };
    date.addEventListener('input', updateShortcuts);
    date.addEventListener('change', updateShortcuts);
    updateShortcuts();
    const opts: [string, string][] = [
      ['', w.never],
      ['FREQ=DAILY', w.daily],
      ['FREQ=WEEKLY', w.weekly],
      ['FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR', w.weekdays],
      ['FREQ=MONTHLY', w.monthly],
      ['FREQ=YEARLY', w.yearly],
      ['builder', w.repeatBuilder],
      ['custom', w.custom],
    ];
    const preset = rule
      .split(';')
      .filter((part) => !part.startsWith('UNTIL='))
      .join(';');
    const repeatField = field(grid, w.repeat);
    repeatField.classList.add('tp-repeat-field');
    const repeat = select(
      repeatField,
      opts,
      opts.some((o) => o[0] === preset) ? preset : simpleSchedule(rule) ? 'builder' : 'custom',
    );
    const customLabel = field(form, w.custom);
    const custom = input(customLabel, 'text', rule, 'FREQ=WEEKLY;BYDAY=MO,TH');
    let updatePreview = () => undefined as void;
    const editor = repeatEditor(form, rule, w, () => updatePreview());
    let repeating = !!repeat.value;
    let taskDue = formatDate(task?.due ?? this.defaults.due ?? '', this.plugin.settings.dateFormat);
    let repeatEnd = formatDate(recurrenceEnd(rule), this.plugin.settings.dateFormat);
    const updateRepeat = () => {
      customLabel.hidden = repeat.value !== 'custom';
      custom.disabled = repeat.value !== 'custom';
      editor.box.hidden = repeat.value !== 'builder';
      for (const control of editor.box.querySelectorAll<HTMLInputElement | HTMLSelectElement>(
        'input, select',
      ))
        control.disabled = repeat.value !== 'builder';
      const next = !!repeat.value;
      if (next !== repeating) {
        if (repeating) repeatEnd = due.value;
        else taskDue = due.value;
        due.value = next ? repeatEnd : taskDue;
        due.setCustomValidity('');
        repeating = next;
      }
      const dueName = next ? w.repeatUntil : w.due;
      dueLabel.querySelector('span')!.textContent = dueName;
      due.setAttribute('aria-label', dueName);
      due.classList.toggle('tp-repeat-until', next);
      noDateChoice.disabled = next;
      if (repeat.value && !date.value) writeDate(date, day());
    };
    repeat.addEventListener('change', () => {
      if (this.item?.recurring && !repeat.value) {
        writeDate(date, this.item.date || task!.scheduled);
        taskDue = '';
      }
      updateRepeat();
    });
    custom.addEventListener('change', () => {
      if (repeat.value === 'custom') writeDate(due, recurrenceEnd(custom.value));
    });
    updateRepeat();
    const recurrenceValue = (end: string) => {
      const raw =
        repeat.value === 'custom'
          ? custom.value.trim()
          : repeat.value === 'builder'
            ? editor.value()
            : repeat.value;
      const base = repeat.value !== 'custom' && repeat.value === preset ? rule : raw;
      return raw ? withRecurrenceEnd(base, end) : '';
    };
    const preview = el(form, 'small', 'tp-muted tp-repeat-preview');
    updatePreview = () => {
      preview.hidden = !repeat.value;
      if (!repeat.value) return;
      try {
        const start = parseDate(date.value, this.plugin.settings.dateFormat);
        const end = parseDate(due.value, this.plugin.settings.dateFormat);
        if (!start || (due.value.trim() && !end)) {
          preview.textContent = w.invalid;
          return;
        }
        const dates = repeatPreview(recurrenceValue(end), start);
        const first = dates[0];
        preview.textContent = first
          ? `${w.firstRepeat}: ${formatDate(first, this.plugin.settings.dateFormat)}${
              dates.length > 1
                ? ` · ${w.repeatNext}: ${dates
                    .slice(1)
                    .map((d) => formatDate(d, this.plugin.settings.dateFormat))
                    .join(', ')}`
                : ''
            }`
          : messageText(
              'The repeat rule has no occurrence within its dates.',
              this.plugin.settings.language,
            );
      } catch (e) {
        preview.textContent = messageText(
          e instanceof Error ? e.message : String(e),
          this.plugin.settings.language,
        );
      }
    };
    repeat.addEventListener('change', updatePreview);
    custom.addEventListener('change', updatePreview);
    date.addEventListener('input', updatePreview);
    date.addEventListener('change', updatePreview);
    due.addEventListener('input', updatePreview);
    due.addEventListener('change', updatePreview);
    updatePreview();
    const appointment = timeInput(
      field(grid, w.appointmentTime),
      task?.scheduledTime ?? this.defaults.scheduledTime ?? '',
      w.appointmentTime,
      this.plugin.settings.language,
    );
    const kind = select(
      field(grid, w.kind),
      (['task', 'meeting', 'contact', 'status'] as Kind[]).map((k) => [k, w[k]]),
      task?.kind ?? this.defaults.kind ?? 'task',
    );
    const priority = select(
      field(grid, w.priority),
      [
        ['low', w.low],
        ['normal', w.normal],
        ['high', w.high],
      ],
      task?.priority ?? this.defaults.priority ?? 'normal',
    );
    const minutes = input(
      field(grid, w.minutes),
      'number',
      String(this.item?.minutes ?? task?.minutes ?? 0),
    );
    minutes.dataset.field = 'minutes';
    minutes.min = '0';
    minutes.step = '1';
    const status = select(
      field(grid, w.status),
      STATUSES.map((s) => [s, w[s]]),
      this.item?.status ?? this.defaults.status ?? defaultTaskStatus(date.value),
    );
    status.setAttribute('aria-label', w.status);
    const initialDescription = task?.description ?? this.defaults.description ?? '';
    const description = el(form, 'textarea', 'tp-description');
    description.setAttribute('aria-label', w.description);
    description.value = initialDescription;
    description.rows = 3;
    description.maxLength = 100000;
    const work = workDaysEditor(
      form,
      task?.workDates ?? this.defaults.workDates ?? [],
      date,
      due,
      repeat,
      w,
      this.plugin.settings.dateFormat,
      this.plugin.settings.language,
    );
    const compact = !task;
    form.classList.toggle('tp-task-create', compact);
    const advanced = compact ? el(form, 'details', 'tp-form-section tp-task-options') : null;
    if (advanced) {
      advanced.dataset.section = 'options';
      el(advanced, 'summary', '', w.taskOptions);
    }
    const optional = advanced ? el(advanced, 'div', 'tp-form-section-body') : form;
    const group = (label: string, name: string, opened: boolean) => {
      if (compact) {
        const section = el(optional, 'section', 'tp-task-option-group');
        section.dataset.section = name;
        el(section, 'h3', '', label);
        return section;
      }
      const details = el(optional, 'details', 'tp-form-section');
      details.dataset.section = name;
      details.open = opened;
      el(details, 'summary', '', label);
      return el(details, 'div', 'tp-form-section-body');
    };
    const projectField = project.closest('.tp-field')!;
    grid.prepend(dateLabel, projectField);
    grid.append(kind.closest('.tp-field')!, status.closest('.tp-field')!);
    if (compact) grid.insertBefore(shortcuts, status.closest('.tp-field'));
    else grid.after(shortcuts);
    const planning = group(w.planningOptions, 'planning', work.value().length > 0);
    const planningGrid = el(planning, 'div', 'tp-form-grid');
    const priorityField = priority.closest('.tp-field')!;
    if (compact) {
      planningGrid.append(
        kind.closest('.tp-field')!,
        appointment.closest('.tp-field')!,
        priorityField,
      );
      status.closest<HTMLElement>('.tp-field')!.classList.add('tp-task-primary-status');
    } else {
      grid.append(appointment.closest('.tp-field')!, priorityField);
    }
    planning.appendChild(work.box);
    const repeatingGroup = group(w.repeatOptions, 'repeat', !!repeat.value);
    const repeatGrid = el(repeatingGroup, 'div', 'tp-form-grid');
    repeatGrid.append(repeatField);
    if (compact) repeatingGroup.querySelector('h3')?.remove();
    const tracking = compact
      ? el(repeatGrid, 'div', 'tp-task-tracking-field')
      : group(w.timeTracking, 'tracking', Number(minutes.value) > 0);
    if (compact) tracking.dataset.section = 'tracking';
    tracking.appendChild(minutes.closest('.tp-field')!);
    repeatingGroup.append(editor.box, customLabel, preview);
    const placeEndDate = () =>
      (repeat.value ? repeatGrid : compact ? planningGrid : grid).insertBefore(
        dueLabel,
        repeat.value
          ? compact
            ? tracking
            : null
          : compact
            ? priorityField
            : appointment.closest('.tp-field'),
      );
    placeEndDate();
    repeat.addEventListener('change', placeEndDate);
    const notes = group(w.description, 'description', !!description.value);
    notes.append(description);
    const subtaskGroup = el(form, 'div', 'tp-task-checklist');
    subtaskGroup.dataset.section = 'checklist';
    if (advanced) advanced.before(subtaskGroup);
    const checklist = this.checklistEditor(subtaskGroup, repeat, !compact, 'checklist');
    const blockerGroup = el(form, 'div', 'tp-task-checklist');
    blockerGroup.dataset.section = 'blockers';
    if (advanced) advanced.before(blockerGroup);
    const blockers = this.checklistEditor(blockerGroup, repeat, !compact, 'blockers');
    const updateStatus = () => {
      const dated = Boolean(
        parseDate(date.value, this.plugin.settings.dateFormat) ||
        parseDate(due.value, this.plugin.settings.dateFormat) ||
        (!repeat.value && work.value().length),
      );
      syncDatedStatus(status, dated);
    };
    for (const control of [date, due]) control.addEventListener('input', updateStatus);
    form.addEventListener('change', (event) => {
      if (event.target !== status) updateStatus();
    });
    updateStatus();
    if (this.item?.recurring && !this.item.key) {
      minutes.disabled = true;
      if (status) status.disabled = true;
    }
    const actions = el(form, 'div', 'tp-modal-actions');
    if (task?.recurrence) {
      const seriesToggle = button(
        actions,
        task.seriesEnd || !isActive(task.status) ? w.resume : w.stop,
        () =>
          void this.run(() =>
            task.seriesEnd || !isActive(task.status)
              ? this.plugin.service.resumeSeries(task.path)
              : this.plugin.service.stopSeries(task.path),
          ),
      );
      seriesToggle.classList.add('tp-task-series-action');
      stabilizeButton(seriesToggle, [w.stop, w.resume]);
    }
    button(actions, w.cancel, () => this.close());
    const save = el(actions, 'button', 'mod-cta', w.save);
    save.type = 'submit';
    save.setAttribute('aria-keyshortcuts', 'Control+Enter Meta+Enter');
    form.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey) || event.isComposing) return;
      event.preventDefault();
      if (!save.disabled) form.requestSubmit(save);
    });
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (save.disabled) return;
      save.disabled = true;
      void this.run(async () => {
        const recurrence = recurrenceValue(repeat.value ? readDate(due) : '');
        const draft: TaskDraft = {
          title: title.value,
          ...(!task || description.value !== initialDescription
            ? { description: description.value }
            : {}),
          checklist: checklist.value(),
          blockers: blockers.value(),
          status: status.value as Status,
          project: project.value,
          scheduled: readDate(date),
          scheduledTime: readTime(appointment),
          workDates: recurrence
            ? []
            : work.value().length || task?.workDates?.length
              ? work.value()
              : undefined,
          ...(!task && this.defaults.plannedMinutes !== undefined
            ? { plannedMinutes: this.defaults.plannedMinutes }
            : {}),
          due: recurrence ? '' : readDate(due),
          recurrence,
          kind: kind.value as Kind,
          minutes: this.item?.recurring ? task!.minutes : Number(minutes.value),
          priority: priority.value as 'low' | 'normal' | 'high',
        };
        if (this.item) {
          await this.plugin.service.saveTask(
            this.item,
            draft,
            Number(minutes.value),
            (status?.value ?? this.item.status) as Status,
            true,
          );
        } else {
          await this.plugin.service.createTask(draft);
          const first = recurrence ? firstRepeatDate(recurrence, draft.scheduled) : '';
          new Notice(
            `${w.taskCreated}${first ? ` · ${w.firstRepeat}: ${formatDate(first, this.plugin.settings.dateFormat)}` : ''}`,
          );
        }
      }).finally(() => {
        save.disabled = false;
      });
    });
    title.focus();
  }
  private checklistEditor(
    parent: HTMLElement,
    repeat: HTMLSelectElement,
    showLabel: boolean,
    kind: ChecklistKind,
  ) {
    const { w, item } = this;
    const blockers = kind === 'blockers';
    const stepLabel = blockers ? w.blocker : w.checklistStep;
    const removeLabel = blockers ? w.removeBlocker : w.removeChecklistStep;
    const section = el(parent, 'fieldset', 'tp-checklist');
    const legend = el(section, 'legend', showLabel ? '' : 'tp-visually-hidden', w[kind]);
    const progress = segmentedProgress(
      section,
      blockers ? w.openBlockers : w.checklist,
      0,
      0,
      blockers ? 'tp-blocker-progress' : '',
    );
    const list = el(section, 'ol', 'tp-checklist-steps');
    const rows = new Map<
      HTMLElement,
      { id: string; title: HTMLTextAreaElement; check: HTMLInputElement }
    >();
    const reorder = (row: HTMLElement, handle: HTMLButtonElement) => {
      let pointer: number | undefined;
      let target: Element | undefined;
      let after = false;
      const clearTarget = () => {
        target?.classList.remove('tp-drop-before', 'tp-drop-after');
        target = undefined;
      };
      const locateTarget = (event: PointerEvent) => {
        clearTarget();
        const hit = list.ownerDocument.elementFromPoint(event.clientX, event.clientY);
        if (hit?.closest('.tp-checklist-steps') !== list) return;
        const hovered =
          hit.closest<HTMLElement>('.tp-checklist-step') ??
          [...list.children].find((step) => step.getBoundingClientRect().bottom >= event.clientY);
        if (!hovered || hovered === row) return;
        const bounds = hovered.getBoundingClientRect();
        after = event.clientY > bounds.top + bounds.height / 2;
        if ((after ? hovered.nextElementSibling : hovered.previousElementSibling) === row) return;
        target = hovered;
        target.classList.add(after ? 'tp-drop-after' : 'tp-drop-before');
      };
      const cancel = () => {
        pointer = undefined;
        clearTarget();
        row.classList.remove('tp-reordering');
      };
      handle.addEventListener('pointerdown', (event) => {
        if (event.button !== 0 || !event.isPrimary || pointer !== undefined) return;
        event.preventDefault();
        pointer = event.pointerId;
        handle.setPointerCapture(pointer);
        row.classList.add('tp-reordering');
      });
      handle.addEventListener('pointermove', (event) => {
        if (event.pointerId === pointer) locateTarget(event);
      });
      handle.addEventListener('pointerup', (event) => {
        if (event.pointerId !== pointer) return;
        locateTarget(event);
        const destination = target;
        cancel();
        if (destination) {
          list.insertBefore(row, after ? destination.nextElementSibling : destination);
          handle.focus({ preventScroll: true });
        }
      });
      handle.addEventListener('lostpointercapture', cancel);
      handle.addEventListener('keydown', (event) => {
        if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
        event.preventDefault();
        const up = event.key === 'ArrowUp';
        const sibling = up ? row.previousElementSibling : row.nextElementSibling;
        if (!sibling) return;
        list.insertBefore(row, up ? sibling : sibling.nextElementSibling);
        handle.focus();
      });
    };
    const canCheck = () => !(item?.recurring && !item.key && repeat.value);
    const addRow = (step: ChecklistStep) => {
      const row = el(list, 'li', 'tp-checklist-step');
      const checkLabel = el(row, 'label', 'tp-checklist-toggle');
      const check = checklistCheckbox(checkLabel, step.done);
      check.disabled = !canCheck();
      row.classList.toggle('tp-checklist-done', check.checked);
      const title = el(row, 'textarea', 'tp-checklist-title');
      title.rows = 1;
      title.value = step.title;
      title.placeholder = stepLabel;
      title.setAttribute('aria-label', stepLabel);
      const remove = iconButton(row, 'x', removeLabel, () => {
        const next = row.nextElementSibling ?? row.previousElementSibling;
        rows.delete(row);
        row.remove();
        refreshProgress();
        (next?.querySelector<HTMLTextAreaElement>('textarea') ?? add).focus();
      });
      const grip = !blockers ? el(row, 'button', 'tp-checklist-grip') : undefined;
      if (grip) {
        grip.type = 'button';
        setIcon(grip, 'grip-vertical');
        setTooltip(grip, w.reorderChecklistStep);
        grip.setAttribute('aria-keyshortcuts', 'ArrowUp ArrowDown');
        reorder(row, grip);
      }
      const labelStep = () => {
        check.setAttribute(
          'aria-label',
          blockers
            ? [w.resolveBlocker, title.value.trim()].filter(Boolean).join(' · ')
            : title.value.trim() || stepLabel,
        );
        remove.setAttribute(
          'aria-label',
          title.value.trim() ? `${removeLabel} · ${title.value.trim()}` : removeLabel,
        );
        grip?.setAttribute(
          'aria-label',
          [w.reorderChecklistStep, title.value.trim()].filter(Boolean).join(' · '),
        );
      };
      title.addEventListener('input', () => {
        labelStep();
        refreshProgress();
      });
      check.addEventListener('change', () => {
        row.classList.toggle('tp-checklist-done', check.checked);
        refreshProgress();
      });
      title.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' || event.isComposing || event.ctrlKey || event.metaKey) return;
        event.preventDefault();
        if (!title.value.trim()) return;
        const next = row.nextElementSibling?.querySelector<HTMLTextAreaElement>('textarea');
        if (next) next.focus();
        else add.focus();
      });
      labelStep();
      rows.set(row, { id: step.id, title, check });
    };
    const composer = el(section, 'div', 'tp-checklist-composer');
    setIcon(el(composer, 'span', 'tp-checklist-composer-icon'), 'plus');
    composer.firstElementChild!.setAttribute('aria-hidden', 'true');
    const addLabel = blockers ? w.addBlocker : w.addChecklistStep;
    const add = input(composer, 'text', '', addLabel);
    add.setAttribute('aria-label', addLabel);
    let draftId = crypto.randomUUID();
    const pending = (): ChecklistStep | undefined => {
      const title = add.value.trim();
      return title ? { id: draftId, title, done: false } : undefined;
    };
    add.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' || event.isComposing || event.ctrlKey || event.metaKey) return;
      event.preventDefault();
      const step = pending();
      if (!step) return;
      addRow(step);
      add.value = '';
      draftId = crypto.randomUUID();
      refreshProgress();
    });
    const initial = item
      ? occurrenceChecklist(item.task, item.recurring, item.key, kind)
      : (this.defaults[kind] ?? []);
    const value = () =>
      [...list.children]
        .map((row) => rows.get(row as HTMLElement)!)
        .map(({ id, title, check }) => ({ id, title: title.value.trim(), done: check.checked }))
        .filter((step) => step.title);
    const refreshProgress = () => {
      const steps = value();
      legend.classList.toggle('tp-visually-hidden', !showLabel && !steps.length);
      updateSegmentedProgress(
        progress,
        steps.filter((step) => step.done !== blockers).length,
        steps.length,
      );
    };
    for (const step of initial) addRow(step);
    refreshProgress();
    repeat.addEventListener('change', () => {
      for (const { check } of rows.values()) check.disabled = !canCheck();
    });
    return {
      value: () => {
        const steps = value();
        const step = pending();
        if (step) steps.push(step);
        return steps;
      },
    };
  }
}
export class MoveModal extends BaseModal {
  constructor(
    plugin: TinyPlanner,
    readonly item: Occurrence,
    private readonly planning = false,
  ) {
    super(plugin);
  }
  onOpen(): void {
    super.onOpen();
    el(this.contentEl, 'h2', '', this.planning ? this.w.planTask : this.w.reschedule);
    el(this.contentEl, 'p', 'tp-move-task-title', this.item.task.title);
    const form = el(this.contentEl, 'form', 'tp-move-form');
    const date = dateInput(
      field(form, this.w.date),
      this.item.date || day(),
      this.plugin.settings.dateFormat,
      this.plugin.settings.language,
    );
    let deadline: HTMLInputElement | undefined;
    if (this.planning && !this.item.task.recurrence) {
      const options = el(form, 'details', 'tp-form-section tp-move-options');
      el(options, 'summary', '', this.w.due);
      const label = field(options, this.w.due);
      label.firstElementChild?.classList.add('tp-visually-hidden');
      deadline = dateInput(
        label,
        '',
        this.plugin.settings.dateFormat,
        this.plugin.settings.language,
      );
      deadline.setAttribute('aria-label', this.w.due);
    }
    const actions = el(form, 'div', 'tp-modal-actions');
    const move = (getDate: () => string) => {
      if (save.disabled) return;
      save.disabled = true;
      void this.run(() =>
        this.plugin.service.move(this.item, getDate(), deadline ? readDate(deadline) : undefined),
      ).finally(() => {
        save.disabled = false;
      });
    };
    button(actions, this.w.today, () => move(day), 'tp-move-shortcut');
    button(actions, this.w.tomorrow, () => move(() => addDays(day(), 1)), 'tp-move-shortcut');
    const save = el(actions, 'button', 'mod-cta', this.planning ? this.w.planTask : this.w.save);
    save.type = 'submit';
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      move(() => readDate(date));
    });
  }
}
export class CalendarJumpModal extends BaseModal {
  constructor(
    plugin: TinyPlanner,
    readonly selected: string,
    readonly choose: (date: string) => void,
  ) {
    super(plugin);
  }
  onOpen(): void {
    super.onOpen();
    el(this.contentEl, 'h2', '', this.w.goToDate);
    const form = el(this.contentEl, 'form', 'tp-calendar-jump-form');
    const fields = el(form, 'div', 'tp-calendar-jump-fields');
    const date = input(field(fields, this.w.calendarDay), 'number', this.selected.slice(8));
    date.min = '1';
    date.max = '31';
    date.required = true;
    date.dataset.jumpDay = 'true';
    const month = select(
      field(fields, this.w.pickerMonth),
      Array.from({ length: 12 }, (_, i) => [
        String(i + 1).padStart(2, '0'),
        new Intl.DateTimeFormat(this.plugin.settings.language === 'ru' ? 'ru-RU' : 'en-US', {
          month: 'long',
          timeZone: 'UTC',
        }).format(new Date(Date.UTC(2026, i, 1))),
      ]),
      this.selected.slice(5, 7),
    );
    month.dataset.jumpMonth = 'true';
    const year = input(field(fields, this.w.pickerYear), 'number', this.selected.slice(0, 4));
    year.min = '1';
    year.max = '9999';
    year.required = true;
    year.dataset.jumpYear = 'true';
    const actions = el(form, 'div', 'tp-modal-actions');
    button(actions, this.w.cancel, () => this.close());
    const apply = button(actions, this.w.goToDate, () => {}, 'mod-cta');
    apply.type = 'submit';
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const key = `${year.value.padStart(4, '0')}-${month.value}-${date.value.padStart(2, '0')}`;
      if (!dateKey(key)) {
        date.setCustomValidity(this.w.invalidCalendarDate);
        date.reportValidity();
        return;
      }
      this.close();
      this.choose(key);
    });
    form.addEventListener('input', () => date.setCustomValidity(''));
    form.addEventListener('change', () => date.setCustomValidity(''));
  }
}
export class DeleteModal extends BaseModal {
  constructor(
    plugin: TinyPlanner,
    readonly item: Occurrence,
  ) {
    super(plugin);
  }
  onOpen(): void {
    super.onOpen();
    el(this.contentEl, 'h2', '', this.w.deleteTitle);
    el(this.contentEl, 'p', '', this.item.task.title);
    el(this.contentEl, 'p', 'tp-muted', this.item.recurring ? this.w.skipText : this.w.deleteText);
    const actions = el(this.contentEl, 'div', 'tp-modal-actions');
    const remove = (action: () => Promise<void>) => {
      const controls = [...actions.querySelectorAll('button')];
      if (controls.some((control) => control.disabled)) return;
      controls.forEach((control) => (control.disabled = true));
      void this.run(action).finally(() =>
        controls.forEach((control) => (control.disabled = false)),
      );
    };
    button(actions, this.w.cancel, () => this.close());
    if (this.item.recurring && this.item.key)
      button(actions, this.w.occurrence, () => remove(() => this.plugin.service.skip(this.item)));
    button(
      actions,
      this.item.recurring ? this.w.series : this.w.remove,
      () => remove(() => this.plugin.service.trash(this.item.task.path, 'task')),
      'mod-warning',
    );
  }
}
export class DeleteEntityModal extends BaseModal {
  constructor(
    plugin: TinyPlanner,
    readonly type: 'area' | 'project',
    readonly entity: Area | Project,
  ) {
    super(plugin);
  }
  onOpen(): void {
    super.onOpen();
    this.contentEl.dataset.deleteEntity = this.type;
    el(this.contentEl, 'h2', '', this.type === 'area' ? this.w.deleteArea : this.w.deleteProject);
    el(this.contentEl, 'p', '', this.entity.title);
    el(this.contentEl, 'p', 'tp-muted', this.w.deleteEntityHelp);
    const actions = el(this.contentEl, 'div', 'tp-modal-actions');
    const cancel = button(actions, this.w.cancel, () => this.close());
    const remove = button(
      actions,
      this.w.remove,
      () => {
        if (remove.disabled) return;
        remove.disabled = true;
        void this.run(() => this.plugin.service.trash(this.entity.path, this.type)).finally(() => {
          remove.disabled = false;
        });
      },
      'mod-warning',
    );
    cancel.focus();
  }
}
export class EntityModal extends BaseModal {
  constructor(
    plugin: TinyPlanner,
    readonly type: 'area' | 'project',
    readonly entity?: Area | Project,
    private readonly focusResult = false,
  ) {
    super(plugin);
  }
  onOpen(): void {
    super.onOpen();
    const project = this.type === 'project' ? (this.entity as Project | undefined) : undefined;
    const isGoal = this.type === 'project';
    if (isGoal) this.modalEl.classList.add('tp-goal-dialog');
    el(
      this.contentEl,
      'h2',
      '',
      isGoal ? (project ? this.w.editGoal : this.w.addProject) : this.w.area,
    );
    const form = el(this.contentEl, 'form', isGoal ? 'tp-goal-form' : '');
    const title = input(field(form, this.w.title), 'text', this.entity?.title || '');
    title.required = true;
    let area: HTMLSelectElement | undefined;
    let status: HTMLSelectElement | undefined;
    let due: HTMLInputElement | undefined;
    let result: HTMLTextAreaElement | undefined;
    const initialResult = project?.result ?? '';
    if (isGoal) {
      const properties = el(form, 'div', 'tp-form-grid tp-goal-properties');
      area = select(
        field(properties, this.w.area),
        [
          ['', this.w.noArea],
          ...this.plugin.repo.snapshot().areas.map((a) => [a.path, a.title] as [string, string]),
        ],
        project?.area || '',
      );
      status = select(
        field(properties, this.w.status),
        STATUSES.map((s) => [s, this.w[s]]),
        project?.status || 'backlog',
      );
      due = dateInput(
        field(properties, this.w.due),
        project?.due || '',
        this.plugin.settings.dateFormat,
        this.plugin.settings.language,
      );
      const outcome = el(form, 'details', 'tp-form-section tp-goal-outcome');
      outcome.open = this.focusResult || Boolean(initialResult.trim());
      el(outcome, 'summary', '', this.w.result);
      result = el(outcome, 'textarea', 'tp-result');
      result.setAttribute('aria-label', this.w.result);
      result.value = initialResult;
      result.rows = 4;
      result.maxLength = 100000;
      result.placeholder = this.w.resultHint;
    }
    const actions = el(form, 'div', 'tp-modal-actions');
    const entity = this.entity;
    const remove = () => {
      if (!entity) return;
      this.close();
      new DeleteEntityModal(this.plugin, this.type, entity).open();
    };
    if (entity && isGoal)
      iconButton(actions, 'trash-2', this.w.deleteProject, remove, 'tp-goal-delete');
    button(actions, this.w.cancel, () => this.close());
    if (entity && !isGoal) button(actions, this.w.remove, remove, 'mod-warning');
    const save = el(actions, 'button', 'mod-cta', this.w.save);
    save.type = 'submit';
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (save.disabled) return;
      save.disabled = true;
      void this.run(async () => {
        const fm = {
          title: title.value.trim(),
          ...(this.type === 'project'
            ? {
                area: area?.value ? `[[${area.value}]]` : '',
                status: status?.value,
                due: due ? readDate(due) || null : null,
              }
            : {}),
        };
        if (!fm.title) throw new Error('A title is required.');
        const outcome = result?.value;
        const changedResult = outcome !== undefined && outcome !== initialResult;
        if (changedResult && outcome.length > 100000)
          throw new Error('Result must be at most 100000 characters.');
        if (this.entity)
          await this.plugin.service.patch(this.entity.path, (current) => {
            if (current.type !== this.type)
              throw new Error('This note is no longer the same planner type.');
            if (changedResult) {
              const live = typeof current.result === 'string' ? current.result : '';
              if (live !== initialResult && live !== outcome)
                throw new Error(
                  'Goal result was changed elsewhere. Reopen the goal and try again.',
                );
              if (outcome.trim()) current.result = outcome;
              else delete current.result;
            }
            Object.assign(current, fm);
          });
        else
          await this.plugin.service.createNote(this.type, title.value, {
            ...fm,
            ...(outcome?.trim() ? { result: outcome } : {}),
          });
      }).finally(() => {
        save.disabled = false;
      });
    });
    (this.focusResult && result ? result : title).focus();
  }
}
export class ImportModal extends BaseModal {
  onOpen(): void {
    super.onOpen();
    el(this.contentEl, 'h2', '', this.w.import);
    el(this.contentEl, 'p', '', this.w.importText);
    const actions = el(this.contentEl, 'div', 'tp-modal-actions');
    const start = button(
      actions,
      this.w.importStart,
      () => {
        start.disabled = true;
        void this.run(async () => {
          const r = await this.plugin.importer.run();
          el(this.contentEl, 'h3', '', this.w.imported);
          el(
            this.contentEl,
            'p',
            '',
            `${this.w.task}: ${r.tasks} · ${this.w.project}: ${r.projects} · ${this.w.area}: ${r.areas} · ${this.w.skipped}: ${r.skipped}`,
          );
          if (r.warnings.length) {
            el(this.contentEl, 'h4', '', this.w.warnings);
            const list = el(this.contentEl, 'ul', 'tp-import-warnings');
            for (const warning of r.warnings)
              el(list, 'li', '', messageText(warning, this.plugin.settings.language));
          }
        }, false).finally(() => {
          start.disabled = false;
        });
      },
      'mod-cta',
    );
  }
}

export class PaymentModal extends BaseModal {
  constructor(
    plugin: TinyPlanner,
    private readonly item?: Occurrence,
    private readonly defaultArea = '',
    private readonly defaultGoal = '',
  ) {
    super(plugin);
  }
  onOpen(): void {
    super.onOpen();
    const { w, item } = this;
    const task = item?.task;
    const { language, dateFormat, expenseCurrency } = this.plugin.settings;
    const snapshot = this.plugin.repo.snapshot();
    const projects = [...snapshot.projects].sort((a, b) => this.plugin.compareProjects(a, b));
    const selectedGoal = task?.project ?? this.defaultGoal;
    const selectedArea = task?.expenseArea ?? this.defaultArea;
    el(this.contentEl, 'h2', '', task ? w.editPayment : w.addPayment);
    const form = el(this.contentEl, 'form', 'tp-payment-form');
    const title = input(field(form, w.paymentName), 'text', task?.title ?? '');
    title.maxLength = 1000;
    title.required = true;
    const grid = el(form, 'div', 'tp-form-grid');
    const areas: [string, string][] = snapshot.areas.map((area) => [area.path, area.title]);
    if (selectedArea && !areas.some(([path]) => path === selectedArea))
      areas.push([selectedArea, selectedArea]);
    const goals: [string, string][] = projects.map((project) => [
      project.path,
      this.plugin.projectLabel(project),
    ]);
    if (selectedGoal && !goals.some(([path]) => path === selectedGoal))
      goals.push([selectedGoal, w.unresolved + ' · ' + selectedGoal]);
    const goal = select(field(grid, w.project), [['', w.noProject], ...goals], selectedGoal);
    const areaField = field(grid, w.area);
    const area = select(areaField, [['', w.noArea], ...areas], selectedArea);
    const updateArea = () => {
      areaField.hidden = projects.some((project) => project.path === goal.value);
      area.disabled = areaField.hidden;
    };
    goal.addEventListener('change', updateArea);
    updateArea();
    const price = item ? expenseValue(item) : { currency: expenseCurrency, amount: null };
    const amount = input(
      field(grid, `${w.paymentAmount} · ${price.currency}`),
      'number',
      price.amount === null ? '' : String(price.amount),
    );
    amount.min = '0';
    amount.max = '1000000000000';
    amount.step = 'any';
    amount.required = !task;
    const state = select(
      field(grid, w.status),
      [
        ['done', w.paymentDone],
        ['todo', w.pendingPayment],
        ['failed', w.paymentFailed],
      ],
      item && item.status !== 'done' && item.status !== 'failed' ? 'todo' : 'done',
    );
    if (item?.status === 'failed') setSelectValue(state, 'failed');
    const planned = dateInput(field(grid, w.date), item?.date ?? day(), dateFormat, language);
    if (item?.recurring) {
      planned.readOnly = true;
      const picker =
        planned.parentElement?.querySelector<HTMLButtonElement>('.tp-date-picker-button');
      if (picker) picker.disabled = true;
    }
    const paid = dateInput(
      field(grid, w.paidOn),
      (item?.status === 'done'
        ? item.recurring
          ? dateKey(
              task?.occurrences[item.key]?.resolvedOn || task?.occurrences[item.key]?.resolvedAt,
            )
          : task?.resolvedOn
        : day()) || '',
      dateFormat,
      language,
    );
    const updateDates = () => {
      paid.disabled = state.value !== 'done';
      paid.closest<HTMLElement>('.tp-field')!.hidden = paid.disabled;
      planned.disabled = state.value === 'done';
      planned.closest<HTMLElement>('.tp-field')!.hidden = planned.disabled;
    };
    state.addEventListener('change', updateDates);
    updateDates();
    const actions = el(form, 'div', 'tp-modal-actions');
    if (item)
      iconButton(actions, 'trash-2', w.remove, () => {
        this.close();
        new DeleteModal(this.plugin, item).open();
      });

    button(actions, w.cancel, () => this.close());
    const save = el(actions, 'button', 'mod-cta', w.save);
    save.type = 'submit';
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      if (save.disabled) return;
      save.disabled = true;
      void this.run(async () => {
        const status = state.value as Status;
        const paidOn = status === 'done' ? readDate(paid) : '';
        const draft: TaskDraft = {
          title: title.value,
          kind: 'payment',
          project: goal.value,
          expenseArea: areaField.hidden ? '' : area.value,
          amount: amount.value === '' ? null : Number(amount.value),
          currency: price.currency,
          scheduled:
            status === 'done' || item?.recurring ? (task?.scheduled ?? paidOn) : readDate(planned),
          due: task?.due ?? '',
          workDates: task?.workDates,
          recurrence: task?.recurrence ?? '',
          priority: task?.priority ?? 'normal',
          minutes: task?.minutes ?? 0,
          status,
          paidOn,
        };
        if (item) await this.plugin.service.saveTask(item, draft, item.minutes, status, true);
        else await this.plugin.service.createTask(draft);
      }).finally(() => {
        save.disabled = false;
      });
    });
    title.focus();
  }
}

export class SubscriptionModal extends BaseModal {
  constructor(
    plugin: TinyPlanner,
    readonly task?: Task,
  ) {
    super(plugin);
  }
  onOpen(): void {
    super.onOpen();
    const w = this.w,
      t = this.task;
    el(this.contentEl, 'h2', '', t ? w.editSubscription : w.addSubscription);
    const form = el(this.contentEl, 'form');
    const title = input(field(form, w.title), 'text', t?.title || '');
    title.required = true;
    title.maxLength = 1000;
    const grid = el(form, 'div', 'tp-form-grid');
    const amount = input(
      field(grid, w.amount),
      'number',
      t?.amount == null ? '' : String(t.amount),
    );
    amount.dataset.field = 'amount';
    amount.min = '0';
    amount.max = '1000000000000';
    amount.step = 'any';
    const currency = input(
      field(grid, w.currency),
      'text',
      t?.currency || this.plugin.settings.expenseCurrency,
    );
    currency.required = true;
    currency.readOnly = true;
    currency.dataset.field = 'expenseCurrency';
    const period = select(
      field(grid, w.billingPeriod),
      [
        ['monthly', w.monthly],
        ['yearly', w.yearly],
      ],
      t?.billingPeriod || 'monthly',
    );
    const date = dateInput(
      field(grid, w.nextPayment),
      t?.scheduled || '',
      this.plugin.settings.dateFormat,
      this.plugin.settings.language,
    );
    const snap = this.plugin.repo.snapshot();
    const options: [string, string][] = [
      ['', w.noProject],
      ...snap.projects
        .filter((p) => isActive(p.status) || p.path === t?.project)
        .sort((a, b) => this.plugin.compareProjects(a, b))
        .map((p) => [p.path, this.plugin.projectLabel(p)] as [string, string]),
    ];
    if (t?.project && !snap.projects.some((p) => p.path === t.project))
      options.push([t.project, w.unresolved + ' · ' + t.project]);
    const project = select(field(grid, w.project), options, t?.project || '');
    const active = select(
      field(grid, w.status),
      [
        ['active', w.activeSubscription],
        ['cancelled', w.cancelledSubscription],
      ],
      t?.subscriptionActive === false ? 'cancelled' : 'active',
    );
    const descriptionField = field(form, w.description);
    descriptionField.firstElementChild!.classList.add('tp-visually-hidden');
    const description = el(descriptionField, 'textarea', 'tp-description');
    description.value = t?.description || '';
    description.rows = 5;
    description.maxLength = 100000;
    const notes = el(form, 'details', 'tp-form-section');
    notes.open = !!description.value;
    el(notes, 'summary', '', w.description);
    const notesBody = el(notes, 'div', 'tp-form-section-body');
    notesBody.append(descriptionField);
    const actions = el(form, 'div', 'tp-modal-actions');
    button(actions, w.cancel, () => this.close());
    const save = el(actions, 'button', 'mod-cta', w.save);
    save.type = 'submit';
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (save.disabled) return;
      save.disabled = true;
      void this.run(() =>
        this.plugin.service.saveSubscription(
          {
            title: title.value,
            description: description.value,
            project: project.value,
            amount: amount.value.trim() ? Number(amount.value) : null,
            currency: currency.value.trim().toUpperCase(),
            billingPeriod: period.value as 'monthly' | 'yearly',
            scheduled: readDate(date),
            active: active.value === 'active',
          },
          t,
        ),
      ).finally(() => {
        save.disabled = false;
      });
    });
    title.focus();
  }
}

export class ChargeModal extends BaseModal {
  constructor(
    plugin: TinyPlanner,
    readonly task: Task,
  ) {
    super(plugin);
  }
  onOpen(): void {
    super.onOpen();
    const w = this.w,
      t = this.task;
    el(this.contentEl, 'h2', '', w.recordCharge + ' · ' + t.title);
    el(this.contentEl, 'p', 'tp-muted', w.chargeHelp);
    const form = el(this.contentEl, 'form'),
      grid = el(form, 'div', 'tp-form-grid');
    const billing = dateInput(
      field(grid, w.billingDate),
      plannedExpenses([t], addDays(day(), -365), day()).at(-1)?.date ||
        nextPaymentDate(t, day()) ||
        day(),
      this.plugin.settings.dateFormat,
      this.plugin.settings.language,
    );
    const paid = dateInput(
      field(grid, w.paidOn),
      day(),
      this.plugin.settings.dateFormat,
      this.plugin.settings.language,
    );
    const amount = input(
      field(grid, w.paymentAmount),
      'number',
      t.amount === null ? '' : String(t.amount),
    );
    amount.dataset.field = 'amount';
    amount.required = true;
    amount.min = '0';
    amount.max = '1000000000000';
    amount.step = 'any';
    const currency = input(field(grid, w.currency), 'text', t.currency);
    currency.required = true;
    currency.readOnly = true;
    currency.dataset.field = 'expenseCurrency';
    const actions = el(form, 'div', 'tp-modal-actions');
    button(actions, w.cancel, () => this.close());
    const save = el(actions, 'button', 'mod-cta', w.save);
    save.type = 'submit';
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (save.disabled) return;
      save.disabled = true;
      void this.run(() =>
        this.plugin.service.charge(
          t,
          readDate(billing),
          Number(amount.value),
          currency.value.trim().toUpperCase(),
          readDate(paid),
        ),
      ).finally(() => (save.disabled = false));
    });
  }
}
