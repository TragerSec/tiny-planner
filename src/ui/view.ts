import { ItemView, Notice, WorkspaceLeaf, setIcon, setTooltip } from 'obsidian';
import {
  Occurrence,
  Project,
  Task,
  Status,
  STATUSES,
  isActive,
  taskStatusForDate,
  occurrenceChecklist,
} from '../core/model';
import { addDays, dateKey, day, formatDate, shiftMonth, calendarPeriod, utc } from '../core/dates';
import { inProgressFirst, isOverdue, sortItems, taskItem, todayItems } from '../core/selectors';
import {
  calendarItems,
  calendarContinuations,
  calendarDays,
  calendarLanes,
  CalendarView,
} from '../core/calendar';
import { boardItems } from '../core/board';
import { monthlyCosts, nextPaymentDate } from '../core/subscriptions';
import {
  Expense,
  actualExpenses,
  expenseValue,
  expenseTotals,
  financialAnalytics,
  plannedExpenses,
} from '../core/expenses';
import { financeDashboard, FinanceState, money } from './finance';
import { recurrenceEnd } from '../core/recurrence';
import { analytics, loggedMinutes } from '../core/analytics';
import { manual } from './manual';
import { setSelectValue } from './selection';
import { dashboard, DashboardState, periodHeading } from './dashboard';
import {
  button,
  stabilizeButton,
  populateOnOpen,
  el,
  iconButton,
  input,
  select,
  segmentedProgress,
} from './dom';
import { words, Words, messageText } from './i18n';
import { shortcutKey } from './shortcuts';
import {
  DeleteModal,
  DeleteEntityModal,
  EntityModal,
  MoveModal,
  TaskModal,
  SubscriptionModal,
  PaymentModal,
  ChargeModal,
  CalendarJumpModal,
  ChecklistProgressModal,
  InboxBatchModal,
  WeeklyReviewModal,
} from './modals';
import { plannerState, PlannerState, PlannerTab } from './state';
import type TinyPlanner from '../main';
import type { Snapshot } from '../core/model';
export const VIEW_TYPE = 'tiny-planner-view';
type Tab = PlannerTab;
const CALENDAR_DAY_BATCH_SIZE = 40;
const calendarRank = (status: Status): number =>
  status === 'done' ? 0 : status === 'failed' ? 1 : 2;
interface Drag {
  item: Occurrence;
  source: HTMLElement;
}
const statusIcons: Record<Status, string> = {
  backlog: 'inbox',
  todo: 'circle',
  'in-progress': 'circle-play',
  done: 'circle-check',
  failed: 'circle-x',
};
export class PlannerView extends ItemView {
  private static nextLabelId = 0;
  private readonly navLabelId = `tp-navigation-${PlannerView.nextLabelId++}`;
  private tab: Tab = 'today';
  private selectingInbox = false;
  private readonly inboxSelection = new Set<string>();
  private todayMode: 'list' | 'board' = 'list';
  private overdueOpen = false;
  private expenseMode: 'payments' | 'subscriptions' = 'payments';
  private subscriptionScope = 'active';
  private hideCalendarDone = false;
  private hideCalendarFailed = false;
  private hideCalendarRecurring = false;
  private showCalendarPayments = false;
  private sidebarCollapsed = false;
  private filtersExpanded = false;
  private statsMode: 'business' | 'finance' = 'business';
  private financeState: FinanceState = { days: 30, limit: 40 };
  private paymentArchiveOpen = false;
  private query = '';
  private searchSnapshot?: Snapshot;
  private readonly searchText = new Map<string, string>();
  private area = '';
  private project = '';
  private month = day().slice(0, 7) + '-01';
  private calendarView: CalendarView = 'month';
  private calendarDetailed = false;
  private calendarDisplayOpen = false;
  private calendarOverview = false;
  private calendarFocus = day();
  private w: Words;
  private main!: HTMLElement;
  private shell!: HTMLElement;
  private stash!: HTMLElement;
  private undoButton!: HTMLButtonElement;
  private projectFilter!: HTMLSelectElement;
  private areaFilter!: HTMLSelectElement;
  private unsubscribe?: () => void;
  private limits = new Map<string, number>();
  private readonly closedAreas = new Set<string>();
  private projectOpen = new Map<string, boolean>();
  private dashboardState: DashboardState = { days: 30, chart: 'tasks', details: false };
  private drag?: Drag;
  private monthTimer?: number;
  private dragPreview?: HTMLElement;
  private opened = false;
  private resizeObserver?: ResizeObserver;
  private cardDetails = new WeakMap<HTMLDetailsElement, () => void>();
  private readonly taskTargets = new WeakMap<HTMLElement, Occurrence>();
  private readonly handleTaskShortcut = (event: KeyboardEvent): void => {
    const bindings = this.plugin.settings.taskShortcuts;
    if (!bindings || event.defaultPrevented) return;
    const key = shortcutKey(event);
    if (!key || (key !== bindings.edit && key !== bindings.complete && key !== bindings.schedule))
      return;
    const target = event.target as HTMLElement | null;
    const row = target?.closest<HTMLElement>('.tp-task, .tp-board-card');
    const item = row && this.taskTargets.get(row);
    if (!item) return;
    if (key === bindings.edit) new TaskModal(this.plugin, item).open();
    else {
      if (item.recurring && !item.key) return;
      if (key === bindings.complete) {
        if (!isActive(item.status)) return;
        this.perform(() => this.plugin.service.status(item, 'done'));
      } else new MoveModal(this.plugin, item, this.tab === 'inbox').open();
    }
    event.preventDefault();
    event.stopPropagation();
  };
  private readonly dismissCardMenus = (event: Event): void => {
    for (const menu of this.contentEl.querySelectorAll<HTMLDetailsElement>(
      '.tp-inbox-menu[open], .tp-subscription-menu[open]',
    ))
      if (!menu.contains(event.target as Node | null)) menu.open = false;
    for (const menu of this.contentEl.querySelectorAll<HTMLDetailsElement>('.tp-card-menu[open]'))
      if (!menu.contains(event.target as Node | null)) this.setCardMenu(menu, false);
  };
  private setCardMenu(menu: HTMLDetailsElement, open: boolean): void {
    if (open)
      for (const other of this.main.querySelectorAll<HTMLDetailsElement>('.tp-card-menu[open]'))
        if (other !== menu) {
          other.open = false;
          other.closest('.tp-task-compact')?.classList.remove('tp-card-expanded');
        }
    if (open) {
      this.cardDetails.get(menu)?.();
      this.cardDetails.delete(menu);
    }
    if (menu.open !== open) menu.open = open;
    menu.closest('.tp-task-compact')?.classList.toggle('tp-card-expanded', open);
  }
  constructor(
    leaf: WorkspaceLeaf,
    readonly plugin: TinyPlanner,
  ) {
    super(leaf);
    this.w = words(plugin.settings.language);
    Object.assign(this, plannerState(plugin.settings.uiState));
  }
  getState(): PlannerState {
    return plannerState({
      tab: this.tab,
      calendarView: this.calendarView,
      calendarDetailed: this.calendarDetailed,
      calendarOverview: this.calendarOverview,
      hideCalendarDone: this.hideCalendarDone,
      hideCalendarFailed: this.hideCalendarFailed,
      hideCalendarRecurring: this.hideCalendarRecurring,
      showCalendarPayments: this.showCalendarPayments,
      sidebarCollapsed: this.sidebarCollapsed,
      query: this.query,
      area: this.area,
      project: this.project,
      todayMode: this.todayMode,
      expenseMode: this.expenseMode,
      statsMode: this.statsMode,
    });
  }
  async setState(state: unknown): Promise<void> {
    Object.assign(
      this,
      plannerState({
        ...this.plugin.settings.uiState,
        ...(state && typeof state === 'object' ? state : {}),
      }),
    );
    if (this.opened) this.build();
  }
  navigate(tab: PlannerTab | 'subscriptions' | 'kanban' | 'upcoming'): void {
    const next =
      tab === 'subscriptions'
        ? 'payments'
        : tab === 'kanban'
          ? 'today'
          : tab === 'upcoming'
            ? 'calendar'
            : tab;
    if (this.tab !== next) {
      this.query = this.area = this.project = '';
      this.filtersExpanded = false;
      this.selectingInbox = false;
      this.inboxSelection.clear();
    }
    this.tab = next;
    if (tab === 'subscriptions') this.expenseMode = 'subscriptions';
    if (tab === 'kanban') this.todayMode = 'board';
    if (tab === 'upcoming') this.calendarView = 'agenda';
    this.limits.clear();
    if (this.opened) this.build();
  }
  private rememberState(): void {
    const state = this.getState();
    if (JSON.stringify(state) !== JSON.stringify(this.plugin.settings.uiState)) {
      this.plugin.settings.uiState = state;
      this.plugin.scheduleSettings();
      this.app.workspace.requestSaveLayout?.();
    }
  }
  getViewType(): string {
    return VIEW_TYPE;
  }
  getDisplayText(): string {
    return 'Tiny Planner';
  }
  getIcon(): string {
    return 'calendar-check';
  }
  async onOpen(): Promise<void> {
    this.opened = true;
    this.contentEl.addEventListener('keydown', this.handleTaskShortcut);
    this.contentEl.ownerDocument.addEventListener('pointerdown', this.dismissCardMenus);
    this.contentEl.ownerDocument.addEventListener('focusin', this.dismissCardMenus);
    const Observer = this.contentEl.ownerDocument.defaultView?.ResizeObserver;
    if (Observer) {
      let previousWidth = 0;
      this.resizeObserver = new Observer((entries) => {
        const width = entries[0]?.contentRect.width;
        if (!width) return;
        this.contentEl.classList.toggle('tp-narrow', width <= 1050);
        this.contentEl.classList.toggle('tp-mobile', width <= 600);
        const agendaChanged = this.contentEl.classList.contains('tp-agenda') !== width <= 1100;
        this.contentEl.classList.toggle('tp-agenda', width <= 1100);
        if (Math.abs(width - previousWidth) > 1) {
          previousWidth = width;
          if (this.tab === 'statistics' || (this.tab === 'calendar' && agendaChanged))
            this.render();
        }
      });
      this.resizeObserver.observe(this.contentEl);
    }
    this.build();
    let snapshot = this.plugin.repo.snapshot();
    this.unsubscribe = this.plugin.repo.subscribe(() => {
      if (!this.opened) return;
      const next = this.plugin.repo.snapshot();
      if (snapshot === next) {
        this.undoButton.disabled = !this.plugin.service.canUndo;
        return;
      }
      snapshot = next;
      this.updateOptions();
      this.render();
    });
  }
  async onClose(): Promise<void> {
    this.rememberState();
    this.opened = false;
    this.contentEl.removeEventListener('keydown', this.handleTaskShortcut);
    this.contentEl.ownerDocument.removeEventListener('pointerdown', this.dismissCardMenus);
    this.contentEl.ownerDocument.removeEventListener('focusin', this.dismissCardMenus);
    this.unsubscribe?.();
    this.resizeObserver?.disconnect();
    this.cancelMonth();
    this.dragPreview?.remove();
    this.searchSnapshot = undefined;
    this.searchText.clear();
    this.contentEl.replaceChildren();
  }
  rebuild(): void {
    if (this.opened) this.build();
  }
  private pretty(key: string): string {
    return formatDate(key, this.plugin.settings.dateFormat);
  }
  private duration(minutes: number): string {
    const hours = Math.floor(minutes / 60),
      rest = minutes % 60;
    return hours
      ? `${hours} ${this.w.hourUnit}${rest ? ` ${rest} ${this.w.minuteUnit}` : ''}`
      : `${rest} ${this.w.minuteUnit}`;
  }
  private taskTimes(parent: HTMLElement, item: Occurrence, compact = false): void {
    const value = (cls: string, label: string, duration: string) => {
      const span = el(parent, 'span', cls);
      span.title = `${label}: ${duration}`;
      el(span, 'span', compact ? 'tp-visually-hidden' : '', `${label}: `);
      el(span, 'span', '', duration);
    };
    if (item.minutes)
      if (item.status === 'done')
        value('tp-actual-minutes', this.w.taskSpent, this.duration(item.minutes));
      else el(parent, 'span', 'tp-actual-minutes', `${item.minutes} ${this.w.minuteUnit}`);
  }
  private locale(): string {
    return this.plugin.settings.language === 'ru' ? 'ru-RU' : 'en-US';
  }
  private perform(fn: () => Promise<unknown>): void {
    void fn().catch(
      (e) =>
        new Notice(
          messageText(e instanceof Error ? e.message : String(e), this.plugin.settings.language),
        ),
    );
  }
  private captureDate(): string {
    return this.tab === 'calendar' ? this.calendarFocus : this.tab === 'today' ? day() : '';
  }
  private build(): void {
    this.w = words(this.plugin.settings.language);
    this.contentEl.replaceChildren();
    this.contentEl.classList.add('tp-host');
    this.contentEl.lang = this.plugin.settings.language;
    this.contentEl.style.setProperty(
      '--tp-ui-scale',
      String(this.plugin.normalizeUiScale(this.plugin.settings.uiScalePercent) / 100),
    );
    this.shell = el(this.contentEl, 'div', 'tp-shell');
    this.shell.classList.toggle('tp-sidebar-collapsed', this.sidebarCollapsed);
    const sidebar = el(this.shell, 'aside', 'tp-sidebar');
    sidebar.id = `${this.navLabelId}-sidebar`;
    const sidebarHead = el(sidebar, 'div', 'tp-sidebar-heading');
    const brand = el(sidebarHead, 'div', 'tp-brand', 'Tiny Planner');
    brand.id = this.navLabelId;
    const nav = el(sidebar, 'nav', 'tp-nav');
    nav.setAttribute('aria-labelledby', this.navLabelId);
    const buttons = [
      ['inbox', this.w.inbox, 'inbox'],
      ['today', this.w.today, 'sun'],
      ['calendar', this.w.calendar, 'calendar-days'],
      ['projects', this.w.goalsNav, 'folders'],
      ['payments', this.w.payments, 'wallet'],
      ['statistics', this.w.statistics, 'chart-no-axes-combined'],
    ] as const;
    for (const [tab, label, glyph] of buttons) {
      const b = button(nav, '', () => this.navigate(tab), 'tp-nav-button');
      const icon = el(b, 'span', 'tp-nav-icon');
      icon.setAttribute('aria-hidden', 'true');
      setIcon(icon, glyph);
      el(b, 'span', '', label);
      b.dataset.tab = tab;
      b.setAttribute('aria-current', String(this.tab === tab));
    }
    const content = el(this.shell, 'div', 'tp-content');
    content.dataset.page = this.tab;
    content.classList.toggle('tp-statistics-page', ['statistics', 'payments'].includes(this.tab));
    const header = el(content, 'header', 'tp-header');
    const menuToggle = iconButton(
      sidebarHead,
      'chevron-left',
      this.w.collapseMenu,
      () => {
        const focused = menuToggle.ownerDocument.activeElement === menuToggle;
        this.sidebarCollapsed = !this.sidebarCollapsed;
        this.shell.classList.toggle('tp-sidebar-collapsed', this.sidebarCollapsed);
        updateSidebar();
        updateMenuToggle();
        this.rememberState();
        if (focused) menuToggle.focus();
        if (this.tab === 'statistics') this.render();
      },
      'tp-menu-toggle',
    );
    menuToggle.dataset.menuToggle = 'true';
    nav.id = `${sidebar.id}-navigation`;
    menuToggle.setAttribute('aria-controls', nav.id);
    const updateSidebar = () => {
      brand.hidden = this.sidebarCollapsed;
      nav.hidden = this.sidebarCollapsed;
      // Keep one toggle, but never reserve a full-height rail for it.
      if (this.sidebarCollapsed) header.prepend(menuToggle);
      else sidebarHead.appendChild(menuToggle);
      sidebar.hidden = this.sidebarCollapsed;
    };
    updateSidebar();
    const updateMenuToggle = () => {
      const label = this.sidebarCollapsed ? this.w.expandMenu : this.w.collapseMenu;
      menuToggle.setAttribute('aria-label', label);
      menuToggle.setAttribute('aria-expanded', String(!this.sidebarCollapsed));
      menuToggle.title = label;
      menuToggle.replaceChildren();
      setIcon(menuToggle, this.sidebarCollapsed ? 'chevron-right' : 'chevron-left');
    };
    updateMenuToggle();
    const headings = el(header, 'div', 'tp-page-heading');
    el(headings, 'h1', '', this.tab === 'projects' ? this.w.goalsNav : this.w[this.tab]);
    const tools = el(header, 'div', 'tp-header-tools');
    tools.hidden = this.tab === 'manualTab';
    if (this.tab === 'today') {
      const date = el(tools, 'time', 'tp-header-date', this.pretty(day()));
      date.dateTime = day();
      date.setAttribute('aria-label', `${this.w.today}: ${this.pretty(day())}`);
      const icon = el(date, 'span');
      icon.setAttribute('aria-hidden', 'true');
      setIcon(icon, 'calendar-days');
      date.prepend(icon);
    }

    const utilities = el(tools, 'div', 'tp-header-utilities');
    this.undoButton = iconButton(utilities, 'undo-2', this.w.undo, () =>
      this.perform(() => this.plugin.service.undo()),
    );
    if (this.tab !== 'manualTab')
      iconButton(
        utilities,
        'search',
        this.w.filters,
        () => {
          this.filtersExpanded = !this.filtersExpanded;
          filterPanel.hidden = !this.filtersExpanded;
          filterToggle?.setAttribute('aria-expanded', String(this.filtersExpanded));
          if (this.filtersExpanded) search.focus();
        },
        'tp-filters-toggle',
      );
    if (this.tab === 'calendar') {
      iconButton(utilities, 'list-checks', this.w.weekReview, () =>
        new WeeklyReviewModal(this.plugin, this.filtered()).open(),
      );
    }
    const filterToggle = tools.querySelector<HTMLButtonElement>('.tp-filters-toggle');
    if (this.tab === 'projects') {
      button(tools, this.w.addArea, () => new EntityModal(this.plugin, 'area').open());
      button(
        tools,
        this.w.addProject,
        () => new EntityModal(this.plugin, 'project').open(),
        'mod-cta',
      );
    } else if (['today', 'calendar', 'inbox'].includes(this.tab)) {
      const addTask = button(
        tools,
        this.w.add,
        () =>
          new TaskModal(this.plugin, undefined, {
            scheduled: this.captureDate(),
            project: this.project,
          }).open(),
        'mod-cta',
      );
      const plus = el(addTask, 'span', 'tp-header-add-icon');
      plus.setAttribute('aria-hidden', 'true');
      setIcon(plus, 'plus');
      addTask.prepend(plus);
    }
    const searchLabel = ['statistics', 'payments'].includes(this.tab)
      ? this.w.searchAll
      : this.w.search;
    const filterPanel = el(content, 'div', 'tp-filter-panel');
    filterPanel.id = `${this.navLabelId}-filters`;
    filterPanel.hidden = this.tab === 'manualTab' || !this.filtersExpanded;
    const search = input(filterPanel, 'search', this.query, searchLabel);
    search.setAttribute('aria-label', searchLabel);
    search.addEventListener('input', () => {
      this.query = search.value;
      this.limits.clear();
      this.render();
    });
    filterToggle?.setAttribute('aria-controls', filterPanel.id);
    filterToggle?.setAttribute('aria-expanded', String(this.filtersExpanded));
    filterPanel.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      this.filtersExpanded = false;
      filterPanel.hidden = true;
      filterToggle?.setAttribute('aria-expanded', 'false');
      filterToggle?.focus();
    });
    this.areaFilter = select(filterPanel, [['', this.w.all]], this.area);
    this.areaFilter.setAttribute('aria-label', this.w.area);
    this.areaFilter.addEventListener('change', () => {
      this.area = this.areaFilter.value;
      if (this.area) this.closedAreas.delete(this.area);
      this.limits.clear();
      this.project = '';
      this.updateOptions();
      this.render();
    });
    this.projectFilter = select(filterPanel, [['', this.w.allProjects]], this.project);
    this.projectFilter.setAttribute('aria-label', this.w.project);
    this.projectFilter.addEventListener('change', () => {
      this.project = this.projectFilter.value;
      if (this.project) {
        const project = this.plugin.repo.project(this.project);
        if (project) this.closedAreas.delete(project.area);
        this.projectOpen.set(this.project, true);
        for (const card of this.main.querySelectorAll<HTMLDetailsElement>('.tp-project'))
          if (card.dataset.path === this.project) card.open = true;
      }
      this.limits.clear();
      this.updateOptions();
      this.render();
    });
    button(
      filterPanel,
      this.w.clear,
      () => {
        this.area = '';
        this.project = '';
        this.query = '';
        this.build();
      },
      'tp-text-button tp-filter-clear',
    );
    const chips = el(content, 'div', 'tp-filter-chips');
    chips.setAttribute('aria-label', this.w.filters);
    chips.hidden = true;
    this.main = el(content, 'main', 'tp-main');
    this.stash = el(content, 'div', 'tp-drag-stash');
    this.stash.setAttribute('aria-hidden', 'true');
    this.updateOptions();
    this.render();
  }
  private fill(s: HTMLSelectElement, options: [string, string][], value: string): void {
    const selected = options.some(([key]) => key === value) ? value : '';
    if (
      s.options.length === options.length &&
      options.every(([key, label], index) => {
        const option = s.options[index]!;
        return option.value === key && option.textContent === label;
      })
    ) {
      if (s.value !== selected) setSelectValue(s, selected);
      return;
    }
    s.replaceChildren();
    for (const [v, t] of options) {
      const o = el(s, 'option', '', t);
      o.value = v;
    }
    setSelectValue(s, selected);
  }
  private updateOptions(): void {
    const snap = this.plugin.repo.snapshot();
    if (this.plugin.repo.loaded && this.area && !snap.areas.some((a) => a.path === this.area))
      this.area = '';
    if (
      this.plugin.repo.loaded &&
      this.project &&
      !snap.projects.some((p) => p.path === this.project && (!this.area || p.area === this.area))
    )
      this.project = '';
    const projects = snap.projects
      .filter((p) => !this.area || p.area === this.area)
      .sort((a, b) => this.plugin.compareProjects(a, b));
    this.fill(
      this.areaFilter,
      [['', this.w.all], ...snap.areas.map((a) => [a.path, a.title] as [string, string])],
      this.area,
    );
    this.fill(
      this.projectFilter,
      [
        ['', this.w.allProjects],
        ...projects.map((p) => [p.path, this.plugin.projectLabel(p)] as [string, string]),
      ],
      this.project,
    );
  }
  private renderFilterChips(): void {
    const chips = this.contentEl.querySelector<HTMLElement>('.tp-filter-chips');
    if (!chips) return;
    chips.replaceChildren();
    const snap = this.plugin.repo.snapshot();
    const chip = (label: string, clear: () => void) => {
      const control = button(
        chips,
        label,
        () => {
          clear();
          this.limits.clear();
          this.build();
        },
        'tp-filter-chip',
      );
      el(control, 'span', '', '×').setAttribute('aria-hidden', 'true');
      control.setAttribute('aria-label', `${this.w.clear}: ${label}`);
    };
    if (this.area)
      chip(snap.areas.find((a) => a.path === this.area)?.title || this.area, () => {
        this.area = '';
        this.project = '';
      });
    if (this.project)
      chip(snap.projects.find((p) => p.path === this.project)?.title || this.project, () => {
        this.project = '';
      });
    if (this.query.trim())
      chip(this.query, () => {
        this.query = '';
      });
    chips.hidden = !chips.childElementCount || this.tab === 'manualTab';
  }
  private clearFilters(): void {
    this.query = '';
    this.area = '';
    this.project = '';
    this.build();
  }
  private filtered(): Task[] {
    const snap = this.plugin.repo.snapshot();
    if (this.searchSnapshot !== snap) {
      this.searchSnapshot = snap;
      this.searchText.clear();
    }
    const projects = new Map(snap.projects.map((p) => [p.path, p]));
    const areas = new Map(snap.areas.map((a) => [a.path, a.title]));
    const q = this.query.trim().toLocaleLowerCase();
    return snap.tasks.filter((task) => {
      const project = projects.get(task.project);
      if (this.project && task.project !== this.project) return false;
      const area = project?.area || task.expenseArea;
      if (this.area && area !== this.area) return false;
      if (!q) return true;
      let text = this.searchText.get(task.path);
      if (text === undefined) {
        text = [
          task.title,
          task.description,
          ...(task.blockers ?? []).map((blocker) => blocker.title),
          task.result,
          ...Object.values(task.occurrences).map((item) => item.result),
          project?.title,
          areas.get(area || ''),
        ]
          .filter(Boolean)
          .join(' ')
          .toLocaleLowerCase();
        this.searchText.set(task.path, text);
      }
      return text.includes(q);
    });
  }
  private render(): void {
    if (!this.main) return;
    const scrollPositions: { node: HTMLElement; top: number; left: number }[] = [];
    for (let node: HTMLElement | null = this.main; node; node = node.parentElement)
      scrollPositions.push({ node, top: node.scrollTop, left: node.scrollLeft });
    // Retain the actual source node while switching month during an HTML drag.
    const retained = this.drag?.source.isConnected && this.main.contains(this.drag.source);
    if (retained) {
      for (const child of [...this.main.children]) {
        if (child.contains(this.drag!.source)) {
          // Keep only the source grid alive; period controls are rebuilt below.
          child.querySelector('.tp-calendar-toolbar')?.remove();
          child.classList.add('tp-calendar-retained');
          child.setAttribute('aria-hidden', 'true');
        } else child.remove();
      }
    }
    const focused = this.contentEl.ownerDocument.activeElement as HTMLElement | null;
    const focusedBoardPage = focused?.dataset.boardPage;
    const focusedCard = focused?.closest<HTMLElement>('.tp-board-card');
    const focusedRow = focused?.closest<HTMLElement>('.tp-task');
    const focusedLabel = focused?.getAttribute('aria-label');
    const focusedPeriod = this.main.contains(focused) ? focused?.dataset.period : undefined;
    const focusedDetails = focused?.matches('.tp-activity-details > summary');
    const activityDetails = this.main.querySelector<HTMLDetailsElement>(
      '.tp-activity .tp-activity-details',
    );
    if (activityDetails) this.dashboardState.details = activityDetails.open;
    const financeDetails = this.main.querySelector<HTMLDetailsElement>('.tp-finance-daily');
    if (financeDetails && !financeDetails.closest<HTMLElement>('.tp-finance-activity')?.hidden)
      this.financeState.details = financeDetails.open;
    const paymentArchive = this.main.querySelector<HTMLDetailsElement>('.tp-payment-issues');
    if (paymentArchive) this.paymentArchiveOpen = paymentArchive.open;
    for (const details of this.main.querySelectorAll<HTMLDetailsElement>('.tp-project'))
      this.projectOpen.set(details.dataset.path!, details.open);
    if (!retained) this.main.replaceChildren();
    this.undoButton.disabled = !this.plugin.service.canUndo;
    const filterToggle = this.contentEl.querySelector<HTMLElement>('.tp-filters-toggle');
    filterToggle?.classList.toggle(
      'tp-filter-active',
      Boolean(this.query || this.area || this.project),
    );

    this.renderFilterChips();
    this.rememberState();
    const records = this.filtered();
    const tasks = records.filter((t) => t.kind !== 'subscription' && t.kind !== 'payment');
    const today = day();
    const headerDate = this.contentEl.querySelector<HTMLTimeElement>('.tp-header-date');
    if (headerDate && headerDate.dateTime !== today) {
      headerDate.dateTime = today;
      headerDate.setAttribute('aria-label', `${this.w.today}: ${this.pretty(today)}`);
      headerDate.lastChild!.textContent = this.pretty(today);
    }
    if (this.tab === 'manualTab')
      manual(
        this.main,
        this.plugin.settings.language,
        this.plugin.manifest?.author || 'Tiny Planner contributors',
        this.plugin.manifest?.version || '',
      );
    if (this.tab === 'today') this.renderToday(tasks, today);
    if (this.tab === 'inbox') {
      const unassigned: Occurrence[] = [];
      const assigned: Occurrence[] = [];
      for (const task of tasks) {
        if (task.status !== 'backlog' || task.scheduled || task.due || task.workDates?.length)
          continue;
        const group =
          task.project && this.plugin.repo.project(task.project) ? assigned : unassigned;
        group.push(taskItem(task, today));
      }
      this.inboxTools([...unassigned, ...assigned]);
      this.section(this.w.noProject, sortItems(unassigned), 'inbox-unassigned');
      this.section(this.w.inGoals, sortItems(assigned), 'inbox-assigned');
      if (!unassigned.length && !assigned.length) this.empty();
    }
    if (this.tab === 'calendar') this.calendar(tasks, this.showCalendarPayments ? records : []);
    if (this.tab === 'projects') this.projects(tasks);
    if (this.tab === 'payments') this.expenses(records, today);
    if (this.tab === 'statistics') {
      const modes = el(this.main, 'div', 'tp-stat-modes');
      modes.setAttribute('role', 'group');
      modes.setAttribute('aria-label', this.w.statistics);
      for (const mode of ['business', 'finance'] as const) {
        const b = button(
          modes,
          mode === 'business' ? this.w.businessStats : this.w.financialStats,
          () => {
            this.statsMode = mode;
            this.render();
            this.main
              .querySelector<HTMLElement>(`[data-stats-mode=${mode}]`)
              ?.focus({ preventScroll: true });
          },
        );
        const icon = el(b, 'span', 'tp-stat-mode-icon');
        icon.setAttribute('aria-hidden', 'true');
        setIcon(icon, mode === 'business' ? 'chart-no-axes-combined' : 'wallet');
        b.prepend(icon);
        b.dataset.statsMode = mode;
        b.setAttribute('aria-pressed', String(this.statsMode === mode));
      }
      if (this.statsMode === 'finance') {
        const data = financialAnalytics(records, today, this.financeState.days);
        periodHeading(
          this.main,
          `${this.pretty(data.from)} — ${this.pretty(data.to)}`,
          this.financeState,
          this.w,
          () => this.refreshPeriod(this.financeState),
          this.main,
        );
        financeDashboard(
          this.main,
          data,
          this.financeState,
          this.w,
          this.locale(),
          this.plugin.settings.dateFormat,
          () => this.refreshPeriod(this.financeState),
          (task) => this.expenseProject(task),
        );
      }
      if (this.statsMode === 'business') {
        dashboard(
          this.main,
          analytics(tasks, [], today, this.dashboardState.days),
          this.dashboardState,
          this.w,
          this.locale(),
          () => this.refreshPeriod(this.dashboardState),
          this.plugin.settings.dateFormat,
        );
      }
    }
    if (focusedRow && focusedLabel) {
      const replacement = [...this.main.querySelectorAll<HTMLElement>('.tp-task')].find(
        (r) =>
          r.dataset.path === focusedRow.dataset.path && r.dataset.key === focusedRow.dataset.key,
      );
      const target = [...(replacement?.querySelectorAll<HTMLButtonElement>('button') || [])].find(
        (b) => b.getAttribute('aria-label') === focusedLabel,
      );
      target?.focus({ preventScroll: true });
    }
    if (this.tab === 'today' && this.todayMode === 'board' && focusedBoardPage) {
      const pager = [...this.main.querySelectorAll<HTMLElement>('.tp-board-pager')].find(
        (n) => n.dataset.status === focusedBoardPage,
      );
      pager
        ?.querySelector<HTMLButtonElement>('button:not(:disabled)')
        ?.focus({ preventScroll: true });
    }
    if (this.tab === 'today' && this.todayMode === 'board' && focusedCard) {
      const card = [...this.main.querySelectorAll<HTMLElement>('.tp-board-card')].find(
        (n) =>
          n.dataset.path === focusedCard.dataset.path && n.dataset.key === focusedCard.dataset.key,
      );
      card
        ?.querySelector<HTMLElement>(focused?.tagName === 'SELECT' ? 'select' : 'button')
        ?.focus({ preventScroll: true });
    }
    if (this.tab === 'statistics') {
      let target: HTMLElement | null = null;
      if (focusedPeriod) target = this.main.querySelector(`[data-period="${focusedPeriod}"]`);
      if (focusedDetails) target = this.main.querySelector('.tp-activity-details > summary');
      if (
        target instanceof this.contentEl.ownerDocument.defaultView!.HTMLButtonElement &&
        target.disabled
      )
        target = this.main.querySelector('.tp-stats-pager button:not(:disabled)');
      target?.focus({ preventScroll: true });
    }
    const unsupported = tasks.filter((t) => t.unsupportedRepeat);
    if (unsupported.length) {
      const warning = el(this.main, 'div', 'tp-warning');
      el(warning, 'p', '', `${this.w.warnings}: ${unsupported.length}`);
      const key = 'unsupported';
      const limit = this.limits.get(key) || 12;
      for (const t of unsupported.slice(0, limit))
        button(
          warning,
          `${t.title}: ${messageText(t.unsupportedRepeat, this.plugin.settings.language)}`,
          () => this.plugin.openNote(t.path),
          'tp-text-button',
        );
      if (unsupported.length > limit)
        button(
          warning,
          `${this.w.showMore} (${unsupported.length - limit})`,
          () => {
            this.limits.set(key, limit + 12);
            this.render();
          },
          'tp-show-more',
        );
    }
    for (const { node, top, left } of scrollPositions) {
      node.scrollTop = top;
      node.scrollLeft = left;
    }
  }
  private expenseProject(task: Task): string {
    const project = this.plugin.repo.project(task.project);
    return project
      ? this.plugin.projectLabel(project)
      : task.project
        ? this.w.unresolved + ' · ' + task.project
        : this.plugin.repo.areaTitle(task.expenseArea || '') || this.w.noProject;
  }
  private editExpense(entry: Expense): void {
    if (entry.task.kind === 'subscription') new SubscriptionModal(this.plugin, entry.task).open();
    else new PaymentModal(this.plugin, entry.item || taskItem(entry.task, day())).open();
  }
  private undoExpense(entry: Expense): void {
    if (entry.task.kind === 'subscription')
      this.perform(() => this.plugin.service.removeCharge(entry.task, entry.key));
    else if (entry.item) this.perform(() => this.plugin.service.status(entry.item!, 'todo'));
  }
  private refreshPeriod(state: { days: FinanceState['days'] }): void {
    this.dashboardState.days = this.financeState.days = state.days;
    this.render();
  }
  private expenses(records: Task[], today: string): void {
    const toolbar = el(this.main, 'div', 'tp-finance-toolbar');
    const workspace = el(this.main, 'div', 'tp-expenses-workspace');
    const sections = el(toolbar, 'div', 'tp-expense-modes tp-stat-modes');
    const actions = el(toolbar, 'div', 'tp-finance-actions');
    const subscriptions = this.expenseMode === 'subscriptions';
    button(
      actions,
      subscriptions ? this.w.addSubscription : this.w.addPayment,
      () => {
        if (subscriptions) new SubscriptionModal(this.plugin).open();
        else new PaymentModal(this.plugin, undefined, this.area, this.project).open();
      },
      'mod-cta',
    );
    sections.setAttribute('role', 'group');
    sections.setAttribute('aria-label', this.w.expenseSections);
    for (const mode of ['payments', 'subscriptions'] as const) {
      const choice = button(
        sections,
        mode === 'payments' ? this.w.payments : this.w.subscriptionsSection,
        () => {
          this.expenseMode = mode;
          this.render();
          this.main
            .querySelector<HTMLElement>(`[data-expense-mode=${mode}]`)
            ?.focus({ preventScroll: true });
        },
      );
      choice.dataset.expenseMode = mode;
      choice.setAttribute('aria-pressed', String(this.expenseMode === mode));
    }
    if (subscriptions) {
      this.subscriptions(
        workspace,
        records.filter((t) => t.kind === 'subscription'),
      );
      return;
    }
    const { from, to } = calendarPeriod(today, this.financeState.days);
    const actual = actualExpenses(records);
    const history = actual.filter((entry) => entry.date >= from && entry.date <= to);
    const planned = plannedExpenses(records, from, to);
    periodHeading(
      workspace,
      `${this.pretty(from)} — ${this.pretty(to)}`,
      this.financeState,
      this.w,
      () => this.refreshPeriod(this.financeState),
      this.main,
    );
    const ledger = el(workspace, 'div', 'tp-expense-ledger');
    const payments = records.filter((t) => t.kind === 'payment');
    const historyLimit = this.limits.get('expense-history') ?? 40;
    this.paymentSection(ledger, planned, false, this.financeState.limit, () => {
      this.financeState.limit += 40;
      this.render();
    });
    this.paymentSection(ledger, history, true, historyLimit, () => {
      this.limits.set('expense-history', historyLimit + 40);
      this.render();
    });
    if (!history.length && !planned.length) {
      ledger.replaceChildren();
      const empty = el(ledger, 'div', 'tp-expense-empty');
      const icon = el(empty, 'span', 'tp-expense-empty-icon');
      icon.setAttribute('aria-hidden', 'true');
      setIcon(icon, 'wallet');
      const filtered = Boolean(this.query.trim() || this.area || this.project);
      el(empty, 'p', '', filtered ? this.w.emptyFiltered : this.w.paymentsEmpty);
    }
    const outside = boardItems(payments, today, 'all');
    const unresolved = outside.filter((item) => isActive(item.status));
    const overdue = unresolved.filter((item) => item.date && item.date < from);
    const later = unresolved.filter((item) => item.date > to);
    const undated = unresolved.filter((item) => !item.date);
    const failed = outside.filter((item) => item.status === 'failed');
    const otherHistory = actual.filter((entry) => entry.date < from || entry.date > to);
    if (!(overdue.length || later.length || undated.length || failed.length || otherHistory.length))
      return;
    const issues = el(workspace, 'details', 'tp-stats-disclosure tp-payment-issues');
    issues.open = this.paymentArchiveOpen;
    el(issues, 'summary', '', this.w.otherPayments);
    populateOnOpen(issues, () => {
      for (const [label, items] of [
        [this.w.overduePayments, sortItems(overdue)],
        [this.w.laterPayments, later],
        [this.w.undatedPayments, undated],
        [this.w.paymentFailed, failed],
      ] as const) {
        if (!items.length) continue;
        const section = el(issues, 'section', 'tp-payment-issue-group');
        el(section, 'h3', '', label);
        for (const item of items.slice(0, this.financeState.limit))
          this.paymentRecord(section, {
            task: item.task,
            item,
            date: item.date,
            key: item.key,
            ...expenseValue(item),
          });
        if (items.length > this.financeState.limit)
          button(section, this.w.showMore, () => {
            this.financeState.limit += 40;
            this.render();
          });
      }
      this.paymentSection(issues, otherHistory, true, this.financeState.limit, () => {
        this.financeState.limit += 40;
        this.render();
      });
    });
  }
  private paymentSection(
    parent: HTMLElement,
    entries: Expense[],
    paid: boolean,
    limit: number,
    more: () => void,
  ): void {
    if (!entries.length) return;
    const section = el(parent, 'section', paid ? 'tp-expense-history' : 'tp-finance-plan');
    const heading = el(section, 'div', 'tp-payment-section-heading');
    el(heading, 'h2', '', paid ? this.w.expenseHistory : this.w.forecast);
    if (entries.length > 1) {
      const amounts = expenseTotals(entries);
      if (amounts.size) {
        const totals = el(heading, 'div', 'tp-payment-totals');
        for (const [currency, amount] of amounts)
          el(totals, 'span', '', money(amount, currency, this.locale()));
      }
    }
    for (const entry of entries.slice(0, limit)) this.paymentRecord(section, entry, paid);
    if (entries.length > limit) button(section, this.w.showMore, more);
  }
  private paymentRecord(parent: HTMLElement, entry: Expense, paid = false): void {
    const row = el(parent, 'div', 'tp-expense-record tp-payment-row');
    row.dataset.path = entry.task.path;
    row.dataset.key = entry.key;
    row.dataset.paymentStatus = paid
      ? 'paid'
      : entry.item?.status === 'failed'
        ? 'failed'
        : 'planned';
    const mark = el(row, 'span', 'tp-payment-mark');
    mark.setAttribute('aria-hidden', 'true');
    setIcon(
      mark,
      paid ? 'circle-check' : entry.task.kind === 'subscription' ? 'repeat' : 'calendar-clock',
    );
    const body = el(row, 'div', 'tp-payment-row-body');
    button(body, entry.task.title, () => this.editExpense(entry), 'tp-payment-title');
    const project = this.expenseProject(entry.task);
    const context = el(body, 'div', 'tp-payment-context');
    el(context, 'span', '', entry.date ? this.pretty(entry.date) : this.w.noDate);
    if (project !== this.w.noProject) el(context, 'span', '', project);
    const price = el(
      row,
      'strong',
      'tp-payment-price',
      entry.amount === null ? '—' : money(entry.amount, entry.currency, this.locale()),
    );
    if (entry.amount === null) {
      price.classList.add('tp-muted');
      price.title = this.w.unpriced;
      price.setAttribute('aria-label', this.w.unpriced);
    }
    const item = entry.item;
    if (paid) {
      iconButton(
        row,
        'undo-2',
        this.w.removeCharge,
        () => this.undoExpense(entry),
        'tp-payment-action',
      );
    } else if (item && (!item.recurring || item.key)) {
      const failed = item.status === 'failed';
      iconButton(
        row,
        failed ? 'rotate-ccw' : 'check',
        failed ? this.w.returnToPlan : this.w.recordCharge,
        () => this.perform(() => this.plugin.service.status(item, failed ? 'todo' : 'done')),
        'tp-payment-action',
      );
    }
  }
  private subscriptions(parent: HTMLElement, tasks: Task[]): void {
    const totals = monthlyCosts(tasks);
    const summary = el(parent, 'section', 'tp-subscription-summary');
    const summaryHeading = el(summary, 'div', 'tp-subscription-summary-heading');
    el(summaryHeading, 'h2', '', this.w.monthlyEstimate);
    const totalList = el(summary, 'div', 'tp-subscription-totals');
    for (const [currency, amount] of totals)
      el(
        el(totalList, 'div', 'tp-subscription-cost'),
        'strong',
        'tp-cost-total',
        money(amount, currency, this.locale()),
      );
    if (!totals.size) el(totalList, 'p', 'tp-muted', '—');
    const unpriced = tasks.filter((t) => t.subscriptionActive && t.amount === null).length;
    if (unpriced) el(summary, 'small', 'tp-muted', `${this.w.unpriced}: ${unpriced}`);
    const scope = select(
      summaryHeading,
      [
        ['active', this.w.activeSubscription],
        ['cancelled', this.w.cancelledSubscription],
        ['all', this.w.allSubscriptions],
      ],
      this.subscriptionScope,
    );
    scope.setAttribute('aria-label', this.w.subscriptions);
    scope.addEventListener('change', () => {
      this.subscriptionScope = scope.value;
      this.limits.delete('subscriptions');
      this.render();
      this.main
        .querySelector<HTMLElement>('.tp-subscription-summary select')
        ?.focus({ preventScroll: true });
    });
    const matching = tasks
      .filter(
        (t) =>
          this.subscriptionScope === 'all' ||
          t.subscriptionActive === (this.subscriptionScope === 'active'),
      )
      .sort((a, b) => a.title.localeCompare(b.title));
    const size = 20,
      pages = Math.max(1, Math.ceil(matching.length / size));
    const page = Math.min(this.limits.get('subscriptions') || 0, pages - 1);
    this.limits.set('subscriptions', page);
    if (!matching.length)
      el(
        parent,
        'p',
        'tp-empty',
        tasks.length ? this.w.subscriptionsNoMatch : this.w.subscriptionsEmpty,
      );
    const list = el(parent, 'div', 'tp-subscription-list');
    for (const t of matching.slice(page * size, (page + 1) * size)) {
      const row = el(list, 'article', 'tp-subscription');
      row.dataset.active = String(t.subscriptionActive);
      row.dataset.path = t.path;
      const body = el(row, 'div', 'tp-task-body');
      const heading = el(body, 'div', 'tp-subscription-heading');
      button(heading, t.title, () => new SubscriptionModal(this.plugin, t).open(), 'tp-task-title');
      el(
        heading,
        'span',
        'tp-subscription-status',
        t.subscriptionActive ? this.w.activeSubscription : this.w.cancelledSubscription,
      );
      const meta = el(body, 'div', 'tp-task-meta');
      const nextPayment = nextPaymentDate(t, day());
      if (nextPayment) el(meta, 'span', '', this.w.paymentDate + ': ' + this.pretty(nextPayment));
      const project = this.plugin.repo.project(t.project);
      if (project) el(meta, 'span', '', this.plugin.projectLabel(project));
      const price = el(row, 'div', 'tp-subscription-price');
      el(
        price,
        'strong',
        '',
        t.amount === null ? this.w.unpriced : money(t.amount, t.currency, this.locale()),
      );
      if (t.amount !== null)
        el(
          price,
          'span',
          'tp-muted',
          '/ ' +
            (t.billingPeriod === 'yearly'
              ? this.w.billingYear
              : this.w.billingMonth
            ).toLocaleLowerCase(),
        );
      const menu = el(row, 'details', 'tp-subscription-menu');
      const summary = el(menu, 'summary', 'tp-board-menu-toggle');
      summary.setAttribute('aria-label', `${this.w.taskDetails}: ${t.title}`);
      setIcon(summary, 'ellipsis-vertical');
      menu.addEventListener('keydown', (event) => {
        if (event.key !== 'Escape' || !menu.open) return;
        event.preventDefault();
        menu.open = false;
        summary.focus();
      });
      const actions = el(menu, 'div', 'tp-subscription-actions');
      const action = (label: string, run: () => void, className = '') =>
        button(
          actions,
          label,
          () => {
            menu.open = false;
            summary.focus({ preventScroll: true });
            run();
          },
          className,
        );
      action(
        this.w.editSubscription,
        () => new SubscriptionModal(this.plugin, t).open(),
        'tp-subscription-edit',
      );
      action(this.w.recordCharge, () => new ChargeModal(this.plugin, t).open());
      action(
        t.subscriptionActive ? this.w.cancelSubscription : this.w.resumeSubscription,
        () => this.perform(() => this.plugin.service.subscriptionActive(t, !t.subscriptionActive)),
        'tp-subscription-toggle',
      );
      action(this.w.note, () => this.plugin.openNote(t.path));
      action(this.w.remove, () => new DeleteModal(this.plugin, taskItem(t, day())).open());
    }
    if (pages > 1) {
      const pager = el(parent, 'div', 'tp-board-pager');
      const prev = button(pager, '←', () => {
        this.limits.set('subscriptions', page - 1);
        this.render();
      });
      prev.disabled = page === 0;
      prev.setAttribute('aria-label', this.w.previousPage);
      el(pager, 'span', '', `${page + 1} / ${pages}`);
      const next = button(pager, '→', () => {
        this.limits.set('subscriptions', page + 1);
        this.render();
      });
      next.disabled = page === pages - 1;
      next.setAttribute('aria-label', this.w.nextPage);
    }
  }
  private renderToday(tasks: Task[], today: string): void {
    const modes = el(this.main, 'div', 'tp-today-modes tp-stat-modes');
    modes.setAttribute('role', 'group');
    modes.setAttribute('aria-label', this.w.today);
    for (const [mode, label] of [
      ['list', this.w.listView],
      ['board', this.w.boardView],
    ] as const) {
      const choice = button(modes, label, () => {
        this.todayMode = mode;
        this.render();
        this.main.querySelector<HTMLElement>(`[data-today-mode=${mode}]`)?.focus();
      });
      choice.dataset.todayMode = mode;
      choice.setAttribute('aria-pressed', String(this.todayMode === mode));
    }
    const sections = todayItems(
      tasks,
      today,
      this.todayMode === 'board'
        ? undefined
        : {
            overdue: this.limits.get('overdue') || 60,
            today: this.limits.get('today') || 60,
          },
      true,
    );
    if (sections.overdue.length) {
      const overdue = el(this.main, 'details', 'tp-today-overdue');
      overdue.open = this.overdueOpen;
      el(overdue, 'summary', '', `${this.w.overdue} · ${sections.counts.overdue}`);
      overdue.addEventListener('toggle', () => {
        if (overdue.isConnected) this.overdueOpen = overdue.open;
      });
      populateOnOpen(overdue, () =>
        this.section('', sections.overdue, 'overdue', false, overdue, sections.counts.overdue),
      );
    }
    if (this.todayMode === 'board') this.board(sections.today);
    else if (sections.today.length)
      this.section('', sections.today, 'today', false, this.main, sections.counts.today);
    else this.empty();
  }
  private board(itemsInScope: Occurrence[]): void {
    const board = el(this.main, 'div', 'tp-board');
    const columns = ['todo', 'in-progress', 'done'] as const;
    const groups = new Map<Status, Occurrence[]>(columns.map((s) => [s, []]));
    for (const item of itemsInScope)
      groups.get(isActive(item.status) ? item.status : 'done')?.push(item);
    let dragged: Occurrence | undefined;
    const permits = (item: Occurrence, status: Status) =>
      taskStatusForDate(
        status,
        Boolean(item.date || item.task.workDates?.length || item.recurring),
      ) === status;
    const pageSize = 12;
    for (const status of columns) {
      const items = groups.get(status)!;
      const column = el(board, 'section', 'tp-board-column');
      column.dataset.status = status;
      const heading = el(column, 'div', 'tp-board-heading');
      el(heading, 'h2', '', status === 'done' ? this.w.closedColumn : this.w[status]);
      el(heading, 'span', 'tp-board-count', String(items.length));
      const key = 'board:' + status;
      const pages = Math.max(1, Math.ceil(items.length / pageSize));
      const page = Math.min(this.limits.get(key) || 0, pages - 1);
      this.limits.set(key, page);
      for (const item of items.slice(page * pageSize, (page + 1) * pageSize)) {
        const card = el(column, 'article', 'tp-board-card tp-' + item.status);
        this.taskTargets.set(card, item);
        card.dataset.path = item.task.path;
        card.dataset.key = item.key;
        card.dataset.status = item.status;
        if (item.task.priority !== 'normal')
          card.classList.add(`tp-${item.task.priority}-priority`);
        const heading = el(card, 'div', 'tp-task-heading');
        button(
          heading,
          item.task.title,
          () => new TaskModal(this.plugin, item).open(),
          'tp-board-title',
        );
        if (item.task.scheduledTime)
          el(card, 'strong', 'tp-appointment-time', item.task.scheduledTime);
        this.kindBadge(heading, item.task.kind);
        this.taskProgress(heading, item);
        if (item.task.priority !== 'normal') this.priorityBadge(heading, item.task.priority);
        const project = this.plugin.repo.project(item.task.project);
        if (project) el(card, 'small', 'tp-muted', this.plugin.projectLabel(project));
        if (item.status === 'done' && item.minutes) {
          const times = el(card, 'div', 'tp-task-meta tp-board-times');
          this.taskTimes(times, item);
        }
        if (item.date)
          el(
            card,
            'small',
            isOverdue(item, day()) ? 'tp-overdue-label' : 'tp-muted',
            this.pretty(item.date) +
              (item.recurring ? ' · ↻' : '') +
              (isOverdue(item, day()) ? ' · ' + this.w.overdue : ''),
          );
        const until = recurrenceEnd(item.task.recurrence);
        if (until) el(card, 'small', 'tp-muted', `${this.w.repeatUntil}: ${this.pretty(until)}`);
        const exhausted = item.recurring && !item.key;
        if (exhausted) el(card, 'small', 'tp-muted', this.w.noOccurrence);
        const actions = el(card, 'details', 'tp-board-menu');
        const summary = el(actions, 'summary', 'tp-board-menu-toggle');
        summary.setAttribute('aria-label', `${this.w.taskDetails}: ${item.task.title}`);
        setIcon(summary, 'ellipsis-vertical');
        const panel = el(actions, 'div', 'tp-board-menu-actions');
        for (const next of STATUSES) {
          if (next === item.status || exhausted || !permits(item, next)) continue;
          button(panel, this.w[next], () =>
            this.perform(() => this.plugin.service.status(item, next)),
          );
        }
        if (!exhausted)
          button(panel, this.w.reschedule, () => new MoveModal(this.plugin, item).open());
        button(panel, this.w.note, () => this.plugin.openNote(item.task.path));
        button(panel, this.w.remove, () => new DeleteModal(this.plugin, item).open());
        actions.addEventListener('keydown', (event) => {
          if (event.key === 'Escape' && actions.open) {
            event.preventDefault();
            actions.open = false;
            summary.focus();
          }
        });
        card.draggable = !exhausted;
        card.addEventListener('dragstart', (e) => {
          dragged = item;
          card.classList.add('tp-dragging');
          e.dataTransfer?.setData('text/plain', item.task.path);
          if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
        });
        card.addEventListener('dragend', () => {
          dragged = undefined;
          card.classList.remove('tp-dragging');
          board
            .querySelectorAll('.tp-board-drop')
            .forEach((n) => n.classList.remove('tp-board-drop'));
        });
      }
      column.addEventListener('dragover', (e) => {
        if (!dragged || !permits(dragged, status)) return;
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
        column.classList.add('tp-board-drop');
      });
      column.addEventListener('dragleave', (e) => {
        if (
          !(e.relatedTarget instanceof column.ownerDocument.defaultView!.Node) ||
          !column.contains(e.relatedTarget)
        )
          column.classList.remove('tp-board-drop');
      });
      column.addEventListener('drop', (e) => {
        if (!dragged || !permits(dragged, status)) return;
        e.preventDefault();
        const item = dragged;
        dragged = undefined;
        column.classList.remove('tp-board-drop');
        if (item.status !== status) this.perform(() => this.plugin.service.status(item, status));
      });
      if (pages > 1) {
        const pager = el(column, 'div', 'tp-board-pager');
        pager.dataset.status = status;
        const prev = button(pager, '←', () => {
          this.limits.set(key, page - 1);
          this.render();
        });
        prev.dataset.boardPage = status;
        prev.disabled = page === 0;
        prev.setAttribute('aria-label', `${this.w.boardPrev} · ${this.w[status]}`);
        el(pager, 'small', 'tp-muted', `${page + 1} / ${pages}`);
        const next = button(pager, '→', () => {
          this.limits.set(key, page + 1);
          this.render();
        });
        next.dataset.boardPage = status;
        next.disabled = page === pages - 1;
        next.setAttribute('aria-label', `${this.w.boardNext} · ${this.w[status]}`);
      }
    }
  }
  private kindBadge(parent: HTMLElement, kind: Task['kind']): void {
    if (!['meeting', 'contact', 'status'].includes(kind)) return;
    const badge = el(parent, 'span', 'tp-kind-badge');
    badge.dataset.kind = kind;
    badge.title = this.w[kind];
    badge.setAttribute('role', 'img');
    badge.setAttribute('aria-label', this.w[kind]);
    setIcon(
      badge,
      kind === 'meeting' ? 'users-round' : kind === 'contact' ? 'message-circle' : 'flag',
    );
  }
  private priorityBadge(parent: HTMLElement, priority: 'low' | 'high'): void {
    const label = priority === 'high' ? this.w.highPriority : this.w.lowPriority;
    const badge = el(parent, 'span', 'tp-priority', priority === 'high' ? '!' : '↓');
    badge.title = label;
    badge.setAttribute('role', 'img');
    badge.setAttribute('aria-label', label);
  }
  private empty(parent = this.main): void {
    const filtered = !!(this.query.trim() || this.area || this.project);
    const message = filtered
      ? this.w.emptyFiltered
      : this.tab === 'today'
        ? this.w.emptyToday
        : this.tab === 'inbox'
          ? this.w.emptyInbox
          : this.tab === 'projects'
            ? parent === this.main
              ? this.w.emptyProjects
              : this.w.emptyProject
            : this.w.empty;
    const box = el(parent, 'div', 'tp-empty');
    el(box, 'p', '', message);
    if (filtered) button(box, this.w.clear, () => this.clearFilters(), 'tp-text-button');
  }
  private section(
    label: string,
    items: Occurrence[],
    key: string,
    showEmpty = false,
    parent = this.main,
    total = items.length,
  ): void {
    if (!items.length) {
      if (showEmpty) this.empty(parent);
      return;
    }
    const section = el(parent, 'section', 'tp-section');
    const inbox = key === 'inbox-unassigned' || key === 'inbox-assigned';
    if (inbox) section.classList.add('tp-inbox-group');
    if (key === 'overdue') section.classList.add('tp-section-overdue');
    if (label) {
      const head = el(section, 'div', 'tp-section-heading');
      if (inbox) {
        const icon = el(head, 'span', 'tp-inbox-group-icon');
        icon.setAttribute('aria-hidden', 'true');
        setIcon(icon, key === 'inbox-assigned' ? 'target' : 'inbox');
      }
      el(head, 'h2', '', label);
      el(head, 'span', 'tp-count', String(total));
    }
    const limit = this.limits.get(key) || 60;
    const list = el(section, 'div', 'tp-task-list');
    const ordered =
      this.tab === 'projects'
        ? [...items].sort((a, b) => inProgressFirst(a.status, b.status))
        : items;
    for (const item of ordered.slice(0, limit)) this.row(list, item);
    if (total > limit)
      button(
        section,
        `${this.w.showMore} (${total - limit})`,
        () => {
          this.limits.set(key, limit + 60);
          this.render();
        },
        'tp-show-more',
      );
  }
  private inboxTools(items: Occurrence[]): void {
    const eligible = items.filter((item) => !item.recurring);
    const paths = new Set(eligible.map((item) => item.task.path));
    for (const path of this.inboxSelection) if (!paths.has(path)) this.inboxSelection.delete(path);
    if (!eligible.length) return;
    const tools = el(this.main, 'div', 'tp-inbox-tools');
    const selectTasks = iconButton(tools, 'list-checks', this.w.selectTasks, () => {
      this.selectingInbox = !this.selectingInbox;
      this.inboxSelection.clear();
      this.render();
      this.main.querySelector<HTMLElement>('[data-inbox-select]')?.focus({ preventScroll: true });
    });
    selectTasks.dataset.inboxSelect = 'true';
    selectTasks.setAttribute('aria-pressed', String(this.selectingInbox));
    if (this.selectingInbox) {
      const edit = button(tools, `${this.w.editSelected} (${this.inboxSelection.size})`, () =>
        new InboxBatchModal(
          this.plugin,
          eligible
            .filter((item) => this.inboxSelection.has(item.task.path))
            .map((item) => item.task),
          (applied) => {
            for (const path of applied) this.inboxSelection.delete(path);
            this.render();
          },
        ).open(),
      );
      edit.disabled = this.inboxSelection.size === 0;
    }
  }

  private taskProgress(heading: HTMLElement, item: Occurrence): HTMLElement | undefined {
    if (item.recurring && !item.key) return;
    const progress = el(heading, 'span', 'tp-task-progress');
    for (const kind of ['checklist', 'blockers'] as const) {
      const steps = occurrenceChecklist(item.task, item.recurring, item.key, kind);
      if (!steps.length) continue;
      const blockers = kind === 'blockers';
      const label = blockers ? this.w.openBlockers : this.w.checklist;
      const value = steps.filter((step) => step.done !== blockers).length;
      const action = button(
        progress,
        '',
        () => new ChecklistProgressModal(this.plugin, item, kind).open(),
        'tp-progress-action',
      );
      action.setAttribute('aria-label', `${label} · ${value}/${steps.length}`);
      segmentedProgress(
        action,
        label,
        value,
        steps.length,
        blockers ? 'tp-blocker-progress' : 'tp-checklist-progress',
      );
    }
    if (progress.childElementCount) return progress;
    progress.remove();
    return undefined;
  }
  private row(parent: HTMLElement, item: Occurrence, compact = false, today = day()): HTMLElement {
    const overdue = isOverdue(item, today);
    const row = el(
      parent,
      'div',
      `tp-task tp-${item.status}${overdue ? ' tp-overdue' : ''}${compact ? ' tp-task-compact' : ''}`,
    );
    this.taskTargets.set(row, item);
    row.dataset.path = item.task.path;
    row.dataset.key = item.key;
    row.dataset.status = item.status;
    row.dataset.date = item.date;
    if (item.task.priority !== 'normal') row.classList.add(`tp-${item.task.priority}-priority`);
    const selecting = this.tab === 'inbox' && this.selectingInbox && !item.recurring;
    const selected = this.inboxSelection.has(item.task.path);
    const completeLabel = selecting
      ? `${this.w.selectTasks} · ${item.task.title}`
      : this.w.complete;
    const statusLabel = this.w[item.status];
    const check = iconButton(
      row,
      selecting
        ? selected
          ? 'square-check'
          : 'square'
        : item.status === 'done'
          ? 'check'
          : item.status === 'failed'
            ? 'x'
            : 'circle',
      completeLabel,
      () => {
        if (selecting) {
          if (selected) this.inboxSelection.delete(item.task.path);
          else this.inboxSelection.add(item.task.path);
          this.render();
        } else
          this.perform(() =>
            this.plugin.service.status(item, isActive(item.status) ? 'done' : 'todo'),
          );
      },
      'tp-check',
    );
    check.setAttribute('role', 'checkbox');
    check.setAttribute('aria-checked', String(selecting ? selected : item.status === 'done'));
    const exhausted = item.recurring && !item.key;
    check.disabled = exhausted;
    const body = el(row, 'div', 'tp-task-body');
    const heading = el(body, 'div', 'tp-task-heading');
    const title = button(
      heading,
      item.task.title,
      () => new TaskModal(this.plugin, item).open(),
      'tp-task-title',
    );
    title.title = item.task.title;
    if (compact && item.task.scheduledTime) {
      title.dataset.scheduledTime = item.task.scheduledTime;
      title.title = `${item.task.scheduledTime} · ${item.task.title}`;
      title.setAttribute('aria-label', title.title);
    }
    this.kindBadge(heading, item.task.kind);
    if (item.task.priority !== 'normal') this.priorityBadge(heading, item.task.priority);
    if (item.task.description) {
      const details = el(heading, 'span', 'tp-description-icon');
      setIcon(details, 'file-text');
      details.title = this.w.description;
      details.setAttribute('role', 'img');
      details.setAttribute('aria-label', this.w.description);
    }
    const progress = this.taskProgress(heading, item);
    if (compact && (item.recurring || (item.task.due && item.task.due === item.date))) {
      const badge = el(heading, 'span', 'tp-calendar-role-icon');
      const label = item.recurring ? this.w.repeat : this.w.deadline;
      badge.title = label;
      badge.setAttribute('role', 'img');
      badge.setAttribute('aria-label', label);
      setIcon(badge, item.recurring ? 'repeat' : 'calendar-clock');
    }
    if (compact && heading.childElementCount > 1) {
      const icons = [...heading.children].filter((node) => node !== title && node !== progress);
      if (icons.length) {
        const rail = el(row, 'div', 'tp-calendar-card-rail');
        check.before(rail);
        rail.append(check, ...icons);
      }
    }
    if (compact && !item.recurring && item.task.due && item.task.due === item.date) {
      row.classList.add('tp-calendar-ends');
      title.setAttribute(
        'aria-label',
        `${this.w.deadline} · ${item.task.scheduledTime ? item.task.scheduledTime + ' · ' : ''}${item.task.title}`,
      );
    }
    if (
      compact &&
      !item.recurring &&
      item.task.scheduled <= item.task.due &&
      item.date === item.task.scheduled
    )
      row.classList.add('tp-calendar-starts');
    const renderMeta = (parent: HTMLElement) => {
      const meta = el(parent, 'div', 'tp-task-meta');
      if (item.task.scheduledTime && !compact)
        el(meta, 'strong', 'tp-appointment-time', item.task.scheduledTime);
      const project = this.plugin.repo.project(item.task.project);
      if (project) el(meta, 'span', 'tp-project-label', this.plugin.projectLabel(project));
      else if (item.task.project) el(meta, 'span', '', this.w.unresolved);
      if (project && !compact) title.title += '\n' + this.plugin.projectLabel(project);
      if (overdue) el(meta, 'span', 'tp-overdue-label', this.w.overdue);
      if (!compact && item.date)
        el(
          meta,
          'span',
          '',
          this.pretty(item.date) +
            (item.end && item.end !== item.date ? ' → ' + this.pretty(item.end) : ''),
        );
      if (item.calendarRole === 'work' && item.task.due && item.date !== item.task.due)
        el(meta, 'span', 'tp-deadline-label', `${this.w.deadline}: ${this.pretty(item.task.due)}`);
      this.taskTimes(meta, item, compact);
      if (item.recurring && (item.task.seriesEnd || !isActive(item.task.status)))
        el(meta, 'span', '', this.w.stopped);
      if (!compact) {
        const until = recurrenceEnd(item.task.recurrence);
        if (until)
          el(meta, 'span', 'tp-repeat-end-label', `${this.w.repeatUntil}: ${this.pretty(until)}`);
      }
      if (exhausted) el(meta, 'span', '', this.w.noOccurrence);
      if (!compact) el(meta, 'span', 'tp-workflow-label', statusLabel);
      if (!meta.hasChildNodes()) meta.remove();
    };
    const renderActions = (actionParent: HTMLElement) => {
      let actionHost = actionParent;
      if (!compact) {
        const menu = el(actionParent, 'details', 'tp-row-menu');
        if (this.tab === 'inbox') menu.classList.add('tp-inbox-menu');
        const toggle = el(menu, 'summary', 'tp-board-menu-toggle');
        toggle.setAttribute('aria-label', `${this.w.taskDetails}: ${item.task.title}`);
        setIcon(toggle, 'ellipsis-vertical');
        menu.addEventListener('keydown', (event) => {
          if (event.key === 'Escape' && menu.open) {
            event.preventDefault();
            menu.open = false;
            toggle.focus();
          }
        });
        actionHost = menu;
      }
      const actions = el(actionHost, 'div', 'tp-task-actions');
      const fail = iconButton(
        actions,
        'circle-x',
        this.w.fail,
        () =>
          this.perform(() =>
            this.plugin.service.status(item, item.status === 'failed' ? 'todo' : 'failed'),
          ),
        'tp-fail-button',
      );
      fail.disabled = exhausted;
      if (this.tab !== 'inbox') {
        const move = iconButton(actions, 'calendar-days', this.w.reschedule, () =>
          new MoveModal(this.plugin, item).open(),
        );
        move.disabled = exhausted;
      }
      iconButton(actions, 'file-text', this.w.note, () => this.plugin.openNote(item.task.path));
      iconButton(
        actions,
        'trash-2',
        this.w.remove,
        () => new DeleteModal(this.plugin, item).open(),
        'tp-delete-button',
      );
    };
    if (compact) {
      check.title = `${statusLabel} · ${completeLabel}`;
      check.setAttribute('aria-description', statusLabel);
    }
    if (compact) {
      if (this.calendarDetailed) renderMeta(body);
      const menu = el(row, 'details', 'tp-card-menu');
      const summary = el(menu, 'summary', 'tp-card-menu-toggle');
      summary.title = this.w.taskDetails;
      summary.setAttribute('aria-label', `${this.w.taskDetails}: ${item.task.title}`);
      setIcon(summary, 'ellipsis-vertical');
      summary.addEventListener('click', (event) => {
        // Keep the native details state and its styling in the same interaction.
        event.preventDefault();
        this.setCardMenu(menu, !menu.open);
      });
      menu.addEventListener('toggle', () => {
        if (menu.isConnected) this.setCardMenu(menu, menu.open);
      });
      menu.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          this.setCardMenu(menu, false);
          summary.focus();
        }
      });
      this.cardDetails.set(menu, () => {
        if (!this.calendarDetailed) renderMeta(menu);
        renderActions(menu);
      });
    } else {
      const controls = el(row, 'div', 'tp-row-controls');
      if (this.tab === 'inbox') {
        if (progress) controls.append(progress);
        const plan = iconButton(
          controls,
          'calendar-plus',
          this.w.planTask,
          () => new MoveModal(this.plugin, item, true).open(),
          'tp-plan-task',
        );
        plan.setAttribute('aria-label', `${this.w.planTask}: ${item.task.title}`);
      }
      renderMeta(body);
      renderActions(controls);
    }
    row.draggable = !exhausted;
    row.addEventListener('dragstart', (e) => {
      this.drag = { item, source: row };
      e.dataTransfer?.setData(
        'application/x-tiny-planner',
        JSON.stringify({ path: item.task.path, key: item.key, date: item.date }),
      );
      if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
      row.classList.add('tp-dragging');
    });
    row.addEventListener('dragend', () => this.endDrag());
    return row;
  }
  private cancelMonth(): void {
    if (this.monthTimer) {
      this.contentEl.ownerDocument.defaultView?.clearTimeout(this.monthTimer);
      this.monthTimer = undefined;
    }
  }
  private endDrag(): void {
    this.cancelMonth();
    this.drag?.source.classList.remove('tp-dragging');
    this.drag = undefined;
    this.dragPreview?.remove();
    this.dragPreview = undefined;
    this.stash.replaceChildren();
    this.main.querySelectorAll('.tp-calendar-retained').forEach((n) => n.remove());
    this.main
      .querySelectorAll('.tp-drop-target')
      .forEach((n) => n.classList.remove('tp-drop-target'));
  }
  private calendarExpense(parent: HTMLElement, entry: Expense, paid: boolean): HTMLButtonElement {
    const card = button(parent, '', () => this.editExpense(entry), 'tp-calendar-expense');
    const icon = el(card, 'span', 'tp-calendar-expense-icon');
    setIcon(icon, paid ? 'wallet' : 'calendar-clock');
    icon.setAttribute('aria-hidden', 'true');
    el(card, 'span', 'tp-calendar-expense-title', entry.task.title);
    const amount =
      entry.amount === null ? this.w.unpriced : money(entry.amount, entry.currency, this.locale());
    el(card, 'strong', 'tp-calendar-expense-amount', entry.amount === null ? '—' : amount);
    card.setAttribute(
      'aria-label',
      `${paid ? this.w.paymentDone : this.w.pendingPayment} · ${entry.task.title} · ${amount}`,
    );
    return card;
  }
  private calendar(tasks: Task[], financialRecords: Task[]): void {
    this.main.classList.add('tp-has-calendar');
    const pageContent = this.main.closest('.tp-content');
    pageContent?.classList.toggle('tp-calendar-mode-day', this.calendarView === 'day');
    const surface = el(this.main, 'section', 'tp-calendar-surface');
    surface.classList.toggle('tp-calendar-mode-day', this.calendarView === 'day');
    const toolbar = el(surface, 'div', 'tp-calendar-toolbar');
    const shiftFocus = (amount: number) =>
      this.calendarView === 'month'
        ? shiftMonth(this.month, amount)
        : addDays(
            this.calendarFocus,
            amount *
              (this.calendarView === 'two-weeks'
                ? 14
                : ['week', 'agenda'].includes(this.calendarView)
                  ? 7
                  : 1),
          );
    const change = (amount: number) => {
      const focus = shiftFocus(amount);
      if (!dateKey(focus)) return;
      this.calendarFocus = focus;
      this.month = focus.slice(0, 7) + '-01';
      this.render();
    };
    const navigation = el(toolbar, 'div', 'tp-calendar-navigation');
    const previous = iconButton(navigation, 'chevron-left', this.w.previous, () => change(-1));
    previous.disabled = !dateKey(shiftFocus(-1));
    const dates = calendarDays(this.calendarView, this.calendarFocus, this.month);
    const from = dates[0]!,
      to = dates.at(-1)!;
    const title =
      this.calendarView === 'month'
        ? new Intl.DateTimeFormat(this.locale(), {
            month: 'long',
            year: 'numeric',
            timeZone: 'UTC',
          }).format(utc(this.month))
        : this.calendarView === 'day'
          ? this.pretty(this.calendarFocus)
          : `${this.pretty(dates[0]!)} — ${this.pretty(dates.at(-1)!)}`;
    const periodTitle = el(navigation, 'h2');
    const jump = button(
      periodTitle,
      title,
      () => {
        new CalendarJumpModal(
          this.plugin,
          this.calendarView === 'month' ? this.month : this.calendarFocus,
          (date) => {
            this.calendarFocus = date;
            this.month = date.slice(0, 7) + '-01';
            this.render();
            this.main
              .querySelector<HTMLElement>('[data-calendar-jump]')
              ?.focus({ preventScroll: true });
          },
        ).open();
      },
      'tp-calendar-jump',
    );
    jump.dataset.calendarJump = 'true';
    jump.setAttribute('aria-label', `${this.w.goToDate} · ${title}`);
    jump.title = this.w.goToDate;
    const next = iconButton(navigation, 'chevron-right', this.w.next, () => change(1));
    next.disabled = !dateKey(shiftFocus(1));
    const current = button(
      toolbar,
      this.calendarView === 'month' ? this.w.thisMonth : this.w.currentPeriod,
      () => {
        this.calendarFocus = day();
        this.month = day().slice(0, 7) + '-01';
        this.render();
      },
    );
    stabilizeButton(current, [this.w.thisMonth, this.w.currentPeriod]);
    const controls = el(this.main, 'div', 'tp-calendar-controls');
    const views = el(controls, 'div', 'tp-calendar-views');
    views.setAttribute('role', 'group');
    views.setAttribute('aria-label', this.w.calendar);
    for (const [view, label] of [
      ['day', this.w.calendarDay],
      ['week', this.w.calendarWeek],
      ['two-weeks', this.w.calendarTwoWeeks],
      ['month', this.w.calendarMonth],
      ['agenda', this.w.agendaView],
    ] as const) {
      const b = button(views, label, () => {
        if (this.calendarFocus.slice(0, 7) !== this.month.slice(0, 7))
          this.calendarFocus = this.month;
        if (view === 'two-weeks') {
          this.calendarFocus = day();
          this.month = this.calendarFocus.slice(0, 7) + '-01';
        }
        this.calendarView = view;
        this.render();
        this.main
          .querySelector<HTMLElement>(`[data-calendar-view=${view}]`)
          ?.focus({ preventScroll: true });
      });
      b.dataset.calendarView = view;
      b.setAttribute('aria-pressed', String(this.calendarView === view));
    }
    const display = iconButton(
      controls,
      'sliders-horizontal',
      this.w.calendarDisplay,
      () => {
        this.calendarDisplayOpen = !this.calendarDisplayOpen;
        panel.hidden = !this.calendarDisplayOpen;
        display.setAttribute('aria-expanded', String(this.calendarDisplayOpen));
      },
      'tp-calendar-display-button',
    );
    display.dataset.calendarDisplay = 'true';
    display.setAttribute('aria-expanded', String(this.calendarDisplayOpen));
    display.classList.toggle(
      'tp-display-filtered',
      this.hideCalendarDone ||
        this.hideCalendarFailed ||
        this.hideCalendarRecurring ||
        this.showCalendarPayments,
    );
    const panel = el(controls, 'div', 'tp-calendar-display-panel');
    panel.id = `${this.navLabelId}-display`;
    display.setAttribute('aria-controls', panel.id);
    panel.hidden = !this.calendarDisplayOpen;
    controls.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && this.calendarDisplayOpen) {
        event.preventDefault();
        this.calendarDisplayOpen = false;
        panel.hidden = true;
        display.setAttribute('aria-expanded', 'false');
        display.focus({ preventScroll: true });
      }
    });
    const option = (
      parent: HTMLElement,
      label: string,
      checked: boolean,
      attribute: string,
      change: (value: boolean) => void,
    ) => {
      const row = el(parent, 'label', 'tp-calendar-option');
      const toggle = input(row, 'checkbox');
      toggle.checked = checked;
      toggle.setAttribute(attribute, 'true');
      el(row, 'span', '', label);
      toggle.addEventListener('change', () => {
        change(toggle.checked);
        this.render();
        this.main.querySelector<HTMLElement>(`[${attribute}]`)?.focus({ preventScroll: true });
      });
      return toggle;
    };
    const visibility = el(panel, 'section', 'tp-calendar-visibility');
    visibility.setAttribute('aria-label', this.w.calendarShow);
    el(visibility, 'h3', '', this.w.calendarShow);
    option(
      visibility,
      this.w.calendarCompleted,
      !this.hideCalendarDone,
      'data-calendar-hide-done',
      (show) => {
        this.hideCalendarDone = !show;
      },
    );
    option(
      visibility,
      this.w.calendarFailed,
      !this.hideCalendarFailed,
      'data-calendar-hide-failed',
      (show) => {
        this.hideCalendarFailed = !show;
      },
    );
    option(
      visibility,
      this.w.calendarRecurring,
      !this.hideCalendarRecurring,
      'data-calendar-hide-recurring',
      (show) => {
        this.hideCalendarRecurring = !show;
      },
    );
    option(
      visibility,
      this.w.calendarPayments,
      this.showCalendarPayments,
      'data-calendar-payments',
      (show) => {
        this.showCalendarPayments = show;
      },
    );
    const appearance = el(panel, 'section', 'tp-calendar-appearance');
    appearance.setAttribute('aria-label', this.w.calendarCards);
    el(appearance, 'h3', '', this.w.calendarCards);
    option(
      appearance,
      this.w.calendarDetails,
      this.calendarDetailed,
      'data-calendar-details',
      (value) => {
        this.calendarDetailed = value;
      },
    );
    const overview = option(
      appearance,
      this.w.calendarLimit,
      this.calendarOverview,
      'data-calendar-overview',
      (value) => {
        this.calendarOverview = value;
      },
    );
    overview.title = this.w.monthOverviewHelp;
    for (const [target, amount] of [
      [previous, -1],
      [next, 1],
    ] as [HTMLElement, number][]) {
      target.addEventListener('dragover', (e) => {
        if (this.drag) {
          e.preventDefault();
          if (!this.monthTimer)
            this.monthTimer = this.contentEl.ownerDocument.defaultView?.setTimeout(() => {
              this.monthTimer = undefined;
              change(amount);
            }, 650);
        }
      });
      target.addEventListener('dragleave', () => this.cancelMonth());
    }
    const grouped = new Map(dates.map((d) => [d, [] as Occurrence[]]));
    const continuations = new Map(dates.map((date) => [date, [] as Task[]]));
    for (const task of tasks) {
      if (this.hideCalendarDone && task.status === 'done') continue;
      if (this.hideCalendarFailed && task.status === 'failed') continue;
      for (const date of calendarContinuations(task, dates)) continuations.get(date)!.push(task);
    }
    for (const task of tasks) {
      if (this.hideCalendarRecurring && task.recurrence) continue;
      for (const item of calendarItems(task, from, to)) {
        if (this.hideCalendarDone && item.status === 'done') continue;
        if (this.hideCalendarFailed && item.status === 'failed') continue;
        grouped.get(item.date)?.push(item);
      }
    }
    const expenses = new Map(
      dates.map((date) => [date, [] as { entry: Expense; paid: boolean }[]]),
    );
    for (const entry of actualExpenses(financialRecords))
      expenses.get(entry.date)?.push({ entry, paid: true });
    for (const entry of plannedExpenses(financialRecords, from, to))
      expenses.get(entry.date)?.push({ entry, paid: false });
    if (this.calendarView === 'agenda') {
      const agenda = el(surface, 'div', 'tp-calendar-agenda');
      const projects = this.plugin.repo
        .snapshot()
        .projects.filter(
          (project) =>
            project.due >= from &&
            project.due <= to &&
            (!this.project || this.project === project.path) &&
            (!this.area || this.area === project.area) &&
            (!this.query.trim() ||
              this.plugin
                .projectLabel(project)
                .toLocaleLowerCase()
                .includes(this.query.trim().toLocaleLowerCase())),
        );
      for (const date of dates) {
        const items = sortItems(grouped.get(date)!, true);
        const deadlines = projects.filter((project) => project.due === date);
        const payments = expenses.get(date)!;
        if (!items.length && !deadlines.length && !payments.length) continue;
        const row = el(agenda, 'div', 'tp-agenda-group');
        row.dataset.day = date;
        this.section(this.pretty(date), items, 'agenda:' + date, false, row);
        if (!items.length) el(row, 'h2', '', this.pretty(date));
        for (const project of deadlines)
          button(
            row,
            project.title,
            () => new EntityModal(this.plugin, 'project', project).open(),
            'tp-calendar-project',
          );
        for (const payment of payments) this.calendarExpense(row, payment.entry, payment.paid);
      }
      if (!agenda.childElementCount) this.empty(agenda);
      this.main.appendChild(surface);
      return;
    }
    const grid = el(this.main, 'div', `tp-calendar-grid tp-calendar-${this.calendarView}-view`);
    grid.classList.toggle('tp-calendar-detailed', this.calendarDetailed);
    // Keep period navigation and its grid in one outlined calendar surface.
    surface.appendChild(grid);
    this.main.appendChild(surface);
    grid.setAttribute('role', 'group');
    grid.setAttribute('aria-label', this.w.calendar);
    const locale = this.locale();
    if (this.calendarView !== 'day') {
      const weekday = new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' });
      for (let index = 0; index < 7; index++)
        el(grid, 'div', 'tp-weekday', weekday.format(utc(addDays(from, index))));
    }
    const dayLabel = new Intl.DateTimeFormat(locale, {
      weekday: this.calendarView === 'day' ? 'long' : 'short',
      day: 'numeric',
      month: 'long',
      timeZone: 'UTC',
    });
    const projects = this.plugin.repo
      .snapshot()
      .projects.filter(
        (p) =>
          isActive(p.status) &&
          (!this.area || p.area === this.area) &&
          (!this.project || p.path === this.project) &&
          (!this.query ||
            this.plugin
              .projectLabel(p)
              .toLocaleLowerCase()
              .includes(this.query.toLocaleLowerCase())),
      );
    const dayPlans = dates.map((date) => {
      const items = sortItems(grouped.get(date)!, true).sort(
        (a, b) => calendarRank(a.status) - calendarRank(b.status),
      );
      const key = 'calendar-day:' + date;
      const limit = this.limits.get(key) ?? CALENDAR_DAY_BATCH_SIZE;
      let total = 0;
      const take = <T>(entries: T[]): T[] => {
        const visible = entries.slice(0, Math.max(0, limit - total));
        total += entries.length;
        return visible;
      };
      const goals = take(projects.filter((project) => project.due === date));
      const work = take(items.filter((item) => item.calendarRole !== 'deadline'));
      const ranges = take(continuations.get(date)!);
      const deadlines = take(items.filter((item) => item.calendarRole === 'deadline'));
      const payments = take(expenses.get(date)!);
      return { key, limit, total, goals, work, ranges, deadlines, payments };
    });
    const today = day();
    const currentWeek = calendarPeriod(today, 7);
    for (const [dateIndex, date] of dates.entries()) {
      const parsedDate = utc(date);
      const cell = el(
        grid,
        'div',
        'tp-day' +
          (date.slice(0, 7) !== this.month.slice(0, 7) ? ' tp-outside' : '') +
          ([0, 6].includes(parsedDate.getUTCDay()) ? ' tp-day-weekend' : '') +
          (date === today ? ' tp-day-today' : ''),
      );
      cell.dataset.day = date;
      cell.classList.toggle(
        'tp-current-week',
        this.calendarView === 'month' && date >= currentWeek.from && date <= currentWeek.to,
      );
      cell.classList.toggle('tp-week-boundary', dateIndex >= 7);
      cell.setAttribute('role', 'group');
      cell.setAttribute('aria-label', date);
      const dayHeading = el(cell, 'div', 'tp-day-heading');
      const dateButton = button(
        dayHeading,
        this.calendarView === 'day' ? dayLabel.format(parsedDate) : String(Number(date.slice(8))),
        () =>
          new TaskModal(this.plugin, undefined, { scheduled: date, project: this.project }).open(),
        'tp-day-number',
      );
      if (this.calendarView !== 'day') {
        const number = dateButton.textContent || '';
        dateButton.replaceChildren();
        el(dateButton, 'span', 'tp-date-number', number);
        el(dateButton, 'span', 'tp-agenda-date', dayLabel.format(parsedDate));
      }
      if (date === today) dateButton.setAttribute('aria-current', 'date');
      dateButton.title = this.w.add + ' · ' + date;
      dateButton.setAttribute('aria-label', dateButton.title);
      const plan = dayPlans[dateIndex]!;
      let rendered = 0;
      const entry = (node: HTMLElement): void => {
        if (
          plan.limit > CALENDAR_DAY_BATCH_SIZE &&
          rendered === plan.limit - CALENDAR_DAY_BATCH_SIZE
        )
          node.dataset.calendarRevealed = 'true';
        rendered++;
      };
      for (const project of plan.goals)
        entry(
          button(
            cell,
            project.title,
            () => new EntityModal(this.plugin, 'project', project).open(),
            'tp-calendar-project',
          ),
        );
      for (const item of plan.work) {
        const card = this.row(cell, item, true, today);
        if (!item.recurring && item.task.scheduled && item.task.due > item.task.scheduled)
          card.dataset.calendarRange = 'true';
        entry(card);
      }
      for (const task of plan.ranges) {
        const mark = button(
          cell,
          '',
          () => new TaskModal(this.plugin, taskItem(task, day())).open(),
          `tp-calendar-continuation tp-${task.status}`,
        );
        mark.dataset.path = task.path;
        mark.dataset.status = task.status;
        mark.dataset.date = date;
        mark.dataset.calendarRange = 'true';
        const continuation = el(mark, 'span', 'tp-continuation-symbol');
        setIcon(continuation, 'move-right');
        continuation.setAttribute('aria-hidden', 'true');
        const heading = el(mark, 'span', 'tp-task-heading');
        const title = el(heading, 'span', 'tp-continuation-title', task.title);
        if (task.scheduledTime) title.dataset.scheduledTime = task.scheduledTime;
        this.kindBadge(heading, task.kind);
        if (task.priority !== 'normal') {
          mark.classList.add(`tp-${task.priority}-priority`);
          this.priorityBadge(heading, task.priority);
        }
        mark.title = `${task.scheduledTime ? task.scheduledTime + ' · ' : ''}${task.title} · ${this.w.continues} · ${this.w[task.status]} · ${this.pretty(task.scheduled)} → ${this.pretty(task.due)}`;
        mark.setAttribute('aria-label', mark.title);
        entry(mark);
      }
      cell.addEventListener('dragover', (e) => {
        if (this.drag) {
          e.preventDefault();
          this.cancelMonth();
          cell.classList.add('tp-drop-target');
          if (!this.dragPreview) {
            this.dragPreview = el(this.contentEl, 'div', 'tp-drag-preview');
            this.dragPreview.setAttribute('role', 'status');
          }
          const label =
            this.drag.item.calendarRole === 'deadline' ? this.w.deadline : this.w.reschedule;
          const previewText = `${label} · ${this.pretty(date)}`;
          if (this.dragPreview.textContent !== previewText)
            this.dragPreview.textContent = previewText;
          const win = this.contentEl.ownerDocument.defaultView!;
          const box = this.dragPreview.getBoundingClientRect();
          this.dragPreview.setCssStyles({
            left: `${Math.max(8, Math.min(e.clientX + 14, win.innerWidth - box.width - 8))}px`,
            top: `${Math.max(8, Math.min(e.clientY + 18, win.innerHeight - box.height - 8))}px`,
          });
          if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
        }
      });
      cell.addEventListener('dragleave', (e) => {
        if (!cell.contains(e.relatedTarget as Node | null)) {
          cell.classList.remove('tp-drop-target');
          this.dragPreview?.remove();
          this.dragPreview = undefined;
        }
      });
      cell.addEventListener('drop', (e) => {
        e.preventDefault();
        const item = this.drag?.item;
        this.endDrag();
        if (item) this.perform(() => this.plugin.service.move(item, date));
      });
      for (const item of plan.deadlines) {
        const row = this.row(cell, item, true, today);
        row.classList.add('tp-calendar-deadline');
        row.dataset.calendarRange = 'true';
        row.dataset.from = item.date;
        row.dataset.to = item.end;
        const range = `${this.w.deadline}: ${this.pretty(item.task.due)}`;
        row.title = `${item.task.title} · ${range}`;
        row.querySelector<HTMLElement>('.tp-task-title')!.title = row.title;
        entry(row);
      }
      for (const payment of plan.payments)
        entry(this.calendarExpense(cell, payment.entry, payment.paid));
      const overview = this.calendarOverview && this.calendarView === 'month';
      if (overview) {
        const entries = cell.querySelectorAll<HTMLElement>(
          '.tp-task, .tp-calendar-continuation, .tp-calendar-project, .tp-calendar-expense',
        );
        for (const hidden of [...entries].slice(3)) hidden.classList.add('tp-overview-hidden');
      }
      const remaining = plan.total - (overview ? 3 : plan.limit);
      if (remaining > 0) {
        const more = button(
          cell,
          `${this.w.showMore} · ${remaining}`,
          () => {
            if (overview) {
              this.calendarFocus = date;
              this.calendarView = 'day';
              this.render();
              this.main
                .querySelector<HTMLElement>('[data-calendar-view=day]')
                ?.focus({ preventScroll: true });
            } else {
              this.limits.set(plan.key, plan.limit + CALENDAR_DAY_BATCH_SIZE);
              this.render();
              const revealed = this.main.querySelector<HTMLElement>(
                `[data-day="${date}"] [data-calendar-revealed]`,
              );
              const target = revealed?.matches('button')
                ? revealed
                : revealed?.querySelector<HTMLElement>('.tp-task-title');
              target?.focus();
            }
          },
          'tp-calendar-more',
        );
        more.dataset.calendarMore = date;
        more.setAttribute('aria-label', `${this.pretty(date)} · ${this.w.showMore} · ${remaining}`);
      }
      cell.classList.toggle('tp-day-empty', !plan.total);
    }
    if (
      this.calendarView !== 'day' &&
      !this.contentEl.classList.contains('tp-agenda') &&
      this.contentEl.ownerDocument.defaultView?.CSS?.supports('grid-template-rows', 'subgrid')
    )
      this.alignCalendarWeeks(grid);
    const linked = new Map<string, HTMLElement[]>();
    for (const entry of grid.querySelectorAll<HTMLElement>('[data-calendar-range]')) {
      const group = linked.get(entry.dataset.path!) || [];
      group.push(entry);
      linked.set(entry.dataset.path!, group);
    }
    let highlighted = '';
    const highlight = (target: EventTarget | null) => {
      const node = target as HTMLElement | null;
      const path = node?.closest<HTMLElement>('[data-calendar-range]')?.dataset.path || '';
      if (path === highlighted) return;
      for (const entry of linked.get(highlighted) || []) entry.classList.remove('tp-linked');
      for (const entry of linked.get(path) || []) entry.classList.add('tp-linked');
      highlighted = path;
    };
    grid.addEventListener('pointerover', (event) => highlight(event.target));
    grid.addEventListener('pointerleave', () => highlight(grid.ownerDocument.activeElement));
    grid.addEventListener('focusin', (event) => highlight(event.target));
    grid.addEventListener('focusout', (event) => highlight(event.relatedTarget));
  }
  private alignCalendarWeeks(grid: HTMLElement): void {
    const days = [...grid.querySelectorAll<HTMLElement>(':scope > .tp-day')];
    for (let first = 0; first < days.length; first += 7) {
      const week = days.slice(first, first + 7);
      const candidates = week.map((cell) => {
        const entries = new Map<string, HTMLElement>();
        for (const node of cell.querySelectorAll<HTMLElement>(
          ':scope > :is([data-calendar-range], .tp-task[data-key]:not([data-key=""])):not(.tp-overview-hidden)',
        )) {
          const path = node.dataset.path!;
          if (!entries.has(path)) entries.set(path, node);
        }
        return entries;
      });
      const lanes = calendarLanes(candidates.map((entries) => new Set(entries.keys())));
      if (!lanes.size) continue;
      const count = Math.max(...lanes.values()) + 1;
      const tracks = el(grid, 'div', 'tp-calendar-week');
      week[0]!.before(tracks);
      tracks.style.setProperty('--tp-week-rows', `auto repeat(${count}, max-content)`);
      for (const [index, cell] of week.entries()) {
        tracks.append(cell);
        const heading = cell.firstElementChild!;
        const placed = new Map<HTMLElement, number>();
        for (const [path, node] of candidates[index]!) {
          const lane = lanes.get(path);
          if (lane !== undefined) placed.set(node, lane + 2);
        }
        const unaligned = [...cell.children].filter(
          (node) => node !== heading && !placed.has(node as HTMLElement),
        );
        const body = el(cell, 'div', 'tp-calendar-day-content');
        body.style.setProperty('--tp-day-content-row', String(Math.max(1, ...placed.values()) + 1));
        body.append(...unaligned);
        for (const [node, row] of [...placed].sort((a, b) => a[1] - b[1])) {
          node.classList.add('tp-calendar-lane');
          node.style.setProperty('--tp-calendar-lane-row', String(row));
          body.before(node);
        }
      }
    }
  }
  private projects(tasks: Task[]): void {
    const snap = this.plugin.repo.snapshot();
    const groups = new Map<string, Project[]>();
    const byProject = new Map<string, Task[]>();
    for (const task of tasks) {
      const group = byProject.get(task.project) || [];
      group.push(task);
      byProject.set(task.project, group);
    }
    for (const project of snap.projects) {
      if (
        (this.area && project.area !== this.area) ||
        (this.project && project.path !== this.project)
      )
        continue;
      if (
        this.query &&
        !byProject.has(project.path) &&
        !this.plugin
          .projectLabel(project)
          .toLocaleLowerCase()
          .includes(this.query.toLocaleLowerCase())
      )
        continue;
      const g = groups.get(project.area) || [];
      g.push(project);
      groups.set(project.area, g);
    }
    const areas = new Map(snap.areas.map((area) => [area.path, area]));
    for (const area of snap.areas) {
      if (
        (!this.area || area.path === this.area) &&
        !groups.has(area.path) &&
        !this.query &&
        !this.project
      )
        groups.set(area.path, []);
    }
    let areaIndex = 0;
    for (const [area, projects] of groups) {
      const areaSection = el(this.main, 'section', 'tp-area');
      const heading = el(areaSection, 'div', 'tp-section-heading tp-area-heading');
      const title = el(heading, 'h2');
      const entity = areas.get(area);
      const label = entity?.title || this.w.noArea;
      const goals = el(areaSection, 'div', 'tp-area-goals');
      goals.id = `${this.navLabelId}-goals-${++areaIndex}`;
      if (projects.length) {
        const toggle = button(
          title,
          '',
          () => {
            const open = goals.hidden;
            goals.hidden = !open;
            toggle.setAttribute('aria-expanded', String(open));
            if (open) this.closedAreas.delete(area);
            else this.closedAreas.add(area);
          },
          'tp-area-toggle',
        );
        const chevron = el(toggle, 'span', 'tp-tree-chevron');
        chevron.setAttribute('aria-hidden', 'true');
        setIcon(chevron, 'chevron-right');
        el(toggle, 'span', '', label);
        goals.hidden = this.closedAreas.has(area);
        toggle.setAttribute('aria-expanded', String(!goals.hidden));
        toggle.setAttribute('aria-controls', goals.id);
      } else {
        title.classList.add('tp-area-empty-title');
        title.textContent = label;
        goals.hidden = true;
      }
      if (entity) {
        iconButton(heading, 'pencil', this.w.editEntity, () =>
          new EntityModal(this.plugin, 'area', entity).open(),
        );
        iconButton(
          heading,
          'trash-2',
          this.w.deleteArea,
          () => new DeleteEntityModal(this.plugin, 'area', entity).open(),
          'tp-delete-area',
        );
      }
      const sorted = projects.sort(
        (a, b) => inProgressFirst(a.status, b.status) || a.title.localeCompare(b.title),
      );
      const groupKey = 'area:' + area;
      const groupLimit = this.limits.get(groupKey) || 30;
      for (const project of sorted.slice(0, groupLimit)) {
        const own = byProject.get(project.path) || [];
        const failed = own.filter((t) => t.status === 'failed').length;
        const card = el(goals, 'details', 'tp-project');
        card.dataset.path = project.path;
        card.open = this.projectOpen.get(project.path) ?? this.project === project.path;
        const summary = el(card, 'summary', 'tp-project-summary');
        const chevron = el(summary, 'span', 'tp-tree-chevron');
        chevron.setAttribute('aria-hidden', 'true');
        setIcon(chevron, 'chevron-right');
        const summaryLabel = el(summary, 'span', 'tp-project-summary-label');
        el(summaryLabel, 'strong', '', project.title);
        const status = el(summaryLabel, 'span', 'tp-goal-status');
        status.dataset.status = project.status;
        const statusLabel = this.w[project.status];
        status.setAttribute('role', 'img');
        status.setAttribute('aria-label', statusLabel);
        setTooltip(status, statusLabel);
        setIcon(status, statusIcons[project.status]);
        if (failed) el(summaryLabel, 'span', 'tp-muted', `${this.w.failed}: ${failed}`);
        if (own.length)
          segmentedProgress(
            summary,
            this.w.activity,
            own.filter((task) => task.status === 'done').length,
            own.length,
            'tp-goal-progress',
          );
        const content = el(card, 'div', 'tp-project-content');
        const populate = () => {
          content.replaceChildren();
          if (!card.open) return;
          const tools = el(content, 'div', 'tp-project-tools');
          button(tools, this.w.add, () =>
            new TaskModal(this.plugin, undefined, { project: project.path }).open(),
          );
          iconButton(tools, 'pencil', this.w.editEntity, () =>
            new EntityModal(this.plugin, 'project', project).open(),
          );
          iconButton(
            tools,
            'trash-2',
            this.w.deleteProject,
            () => new DeleteEntityModal(this.plugin, 'project', project).open(),
            'tp-delete-project',
          );
          const editResult = () => new EntityModal(this.plugin, 'project', project, true).open();
          if (!project.result?.trim()) button(tools, this.w.addResult, editResult);
          const minutes = own.reduce(
            (n, t) => Math.min(Number.MAX_SAFE_INTEGER, n + loggedMinutes(t)),
            0,
          );
          if (minutes) el(tools, 'small', 'tp-muted', `${minutes} ${this.w.minuteUnit}`);
          if (project.result?.trim()) {
            const result = el(content, 'section', 'tp-goal-result');
            const heading = el(result, 'div', 'tp-goal-result-heading');
            el(heading, 'h3', '', this.w.result);
            iconButton(heading, 'pencil', this.w.editResult, editResult);
            el(result, 'p', '', project.result);
          }
          this.section(
            '',
            sortItems(own.map((t) => taskItem(t, day()))),
            project.path,
            true,
            content,
          );
        };
        populate();
        card.addEventListener('toggle', () => {
          if (!card.isConnected) return;
          this.projectOpen.set(project.path, card.open);
          populate();
        });
      }
      if (sorted.length > groupLimit)
        button(
          goals,
          `${this.w.showMore} (${sorted.length - groupLimit})`,
          () => {
            this.limits.set(groupKey, groupLimit + 30);
            this.render();
          },
          'tp-show-more',
        );
    }
    if (!this.main.childElementCount) this.empty();
  }
}
