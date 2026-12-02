import {
  Plugin,
  PluginSettingTab,
  Setting,
  type SettingDefinitionItem,
  Notice,
  TFile,
  TFolder,
  normalizePath,
  requireApiVersion,
} from 'obsidian';
import { Repository } from './services/repository';
import { TaskService } from './services/tasks';
import { saveVaultBackup } from './services/backup';
import { el } from './ui/dom';
import { LegacyImporter } from './services/importer';
import { PlannerView, VIEW_TYPE } from './ui/view';
import { TaskModal, ImportModal, SubscriptionModal } from './ui/modals';
import { DateFormat, day } from './core/dates';
import { safeCurrency } from './core/normalize';
import { Project } from './core/model';
import { words, messageText } from './ui/i18n';
import { plannerState, PlannerState, PlannerTab } from './ui/state';
import { enhanceSelect } from './ui/selection';
import {
  shortcutKey,
  taskShortcutActions,
  taskShortcuts,
  type TaskShortcuts,
} from './ui/shortcuts';
function themedDropdown<T extends { selectEl: HTMLSelectElement }>(dropdown: T): T {
  enhanceSelect(dropdown.selectEl);
  return dropdown;
}
export interface PlannerSettings {
  uiState?: PlannerState;
  folder: string;
  language: 'ru' | 'en';
  dateFormat: DateFormat;
  expenseCurrency: string;
  uiScalePercent?: number;
  taskShortcuts?: TaskShortcuts;
}
export default class TinyPlanner extends Plugin {
  settings: PlannerSettings = {
    folder: 'Planner',
    language: 'ru',
    dateFormat: 'dmy',
    expenseCurrency: 'USD',
    uiScalePercent: 100,
  };
  repo!: Repository;
  service!: TaskService;
  importer!: LegacyImporter;
  async onload(): Promise<void> {
    const raw: unknown = await this.loadData();
    const saved: Record<string, unknown> =
      raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
    this.settings = {
      uiState: plannerState(saved.uiState),
      folder: typeof saved.folder === 'string' ? saved.folder : 'Planner',
      language: saved.language === 'en' ? 'en' : 'ru',
      expenseCurrency: safeCurrency(saved.expenseCurrency),
      dateFormat:
        saved.dateFormat === 'dmy' || saved.dateFormat === 'mdy' || saved.dateFormat === 'iso'
          ? saved.dateFormat
          : 'dmy',
      uiScalePercent: this.normalizeUiScale(saved.uiScalePercent),
      taskShortcuts: taskShortcuts(saved.taskShortcuts),
    };
    if (Object.hasOwn(saved, 'formDrafts')) this.scheduleSettings();
    this.applyAppearance();
    this.repo = new Repository(this.app);
    this.service = new TaskService(this.app, this.repo, () => this.settings.folder);
    this.importer = new LegacyImporter(this.app, this.repo, this.service);
    this.registerView(VIEW_TYPE, (leaf) => new PlannerView(leaf, this));
    this.addRibbonIcon('calendar-check', 'Tiny Planner', () => void this.open());
    this.registerCommands();
    this.registerTaskCreationShortcut();
    this.addSettingTab(new PlannerSettingsTab(this));

    this.registerEvent(
      this.app.vault.on('modify', (file) => {
        if (file instanceof TFile && file.extension === 'md')
          void this.repo.refresh(file).catch((e) => this.error(e));
      }),
    );
    this.registerEvent(
      this.app.vault.on('create', (file) => {
        if (file instanceof TFile && file.extension === 'md')
          void this.repo.refresh(file).catch((e) => this.error(e));
      }),
    );
    this.registerEvent(
      this.app.vault.on('delete', (file) =>
        this.repo.remove(file.path, true, file instanceof TFolder),
      ),
    );
    this.registerEvent(
      this.app.vault.on('rename', (file, old) => {
        this.repo.remove(old, true, file instanceof TFolder);
        if (file instanceof TFile && file.extension === 'md')
          void this.repo.refresh(file).catch((e) => this.error(e));
        else if (file instanceof TFolder) void this.repo.load().catch((e) => this.error(e));
      }),
    );
    this.app.workspace.onLayoutReady(() => void this.repo.load().catch((e) => this.error(e)));
    // Midnight and resume-from-sleep refresh without task trackers or timers in data.
    let today = new Date().toDateString();
    this.registerInterval(
      window.setInterval(() => {
        const now = new Date().toDateString();
        if (now !== today) {
          today = now;
          this.repo.emit();
        }
      }, 30000),
    );
  }
  private registerTaskCreationShortcut(): void {
    const workspace = this.app.workspace;
    const documents = new Set<Document>();
    const keydown = (event: KeyboardEvent) => {
      const binding = this.settings.taskShortcuts?.add;
      if (!binding || event.defaultPrevented || shortcutKey(event) !== binding) return;
      const target = event.target as HTMLElement | null;
      if (
        target?.closest?.('.tp-settings') ||
        (event.currentTarget as Document).querySelector('.modal-container')
      )
        return;
      event.preventDefault();
      new TaskModal(this).open();
    };
    const attach = (doc: Document) => {
      if (documents.has(doc)) return;
      documents.add(doc);
      doc.addEventListener('keydown', keydown);
    };
    attach(workspace.containerEl?.ownerDocument ?? activeDocument);
    workspace.iterateAllLeaves?.((leaf) => attach(leaf.view.containerEl.ownerDocument));
    this.registerEvent(
      workspace.on('window-open', (_workspaceWindow, win) => attach(win.document)),
    );
    this.registerEvent(
      workspace.on('window-close', (_workspaceWindow, win) => {
        win.document.removeEventListener('keydown', keydown);
        documents.delete(win.document);
      }),
    );
    this.register(() => {
      for (const doc of documents) doc.removeEventListener('keydown', keydown);
      documents.clear();
    });
  }
  private commandsRegistered = false;
  private stateTimer?: number;
  private saveQueue: Promise<void> = Promise.resolve();
  /** Serialize writes so older preferences cannot overwrite newer ones. */
  saveSettings(): Promise<void> {
    if (this.stateTimer) window.clearTimeout(this.stateTimer);
    this.stateTimer = undefined;
    this.saveQueue = this.saveQueue.catch(() => undefined).then(() => this.saveData(this.settings));
    return this.saveQueue;
  }
  scheduleSettings(): void {
    if (this.stateTimer) window.clearTimeout(this.stateTimer);
    this.stateTimer = window.setTimeout(() => {
      void this.saveSettings().catch((error) => this.error(error));
    }, 350);
  }
  onunload(): void {
    if (this.stateTimer) {
      window.clearTimeout(this.stateTimer);
      void this.saveSettings().catch((error) => this.error(error));
    }
  }
  normalizeUiScale(value: unknown): number {
    if (value == null || value === '') return 100;
    const n = Number(value);
    return Number.isFinite(n) ? Math.min(115, Math.max(85, Math.round(n))) : 100;
  }
  applyAppearance(): void {
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE))
      if (leaf.view instanceof PlannerView)
        leaf.view.contentEl.style.setProperty(
          '--tp-ui-scale',
          String(this.normalizeUiScale(this.settings.uiScalePercent) / 100),
        );
  }
  private exportingVault = false;
  async exportVault(doc: Document): Promise<void> {
    if (this.exportingVault) return;
    this.exportingVault = true;
    try {
      if (await saveVaultBackup(this.app.vault, doc, `Tiny-Planner-vault-${day()}.zip`))
        new Notice(words(this.settings.language).backupSaved);
    } catch (error) {
      this.error(error);
    } finally {
      this.exportingVault = false;
    }
  }
  registerCommands(): void {
    const w = words(this.settings.language);
    const commands = [
      { id: 'open-planner', name: w.openPlanner, callback: () => void this.open() },
      ...(
        [
          ['today', w.openToday],
          ['calendar', w.openCalendar],
          ['inbox', w.openInbox],
          ['manualTab', w.manualTab],
        ] as const
      ).map(([tab, name]) => ({
        id: `open-${tab}`,
        name,
        callback: () => void this.open(tab),
      })),
      { id: 'quick-add-task', name: w.add, callback: () => new TaskModal(this).open() },
      {
        id: 'export-vault',
        name: w.backupTitle,
        callback: () => void this.exportVault(activeDocument),
      },
      {
        id: 'add-subscription',
        name: w.addSubscription,
        callback: () => new SubscriptionModal(this).open(),
      },
      { id: 'import-legacy', name: w.import, callback: () => new ImportModal(this).open() },
      {
        id: 'undo-last-change',
        name: w.undoCommand,
        callback: () => void this.service.undo().catch((e) => this.error(e)),
      },
    ];
    for (const command of commands) {
      if (this.commandsRegistered) this.removeCommand(command.id);
      this.addCommand(command);
    }
    this.commandsRegistered = true;
  }
  error(e: unknown): void {
    new Notice(messageText(e instanceof Error ? e.message : String(e), this.settings.language));
  }
  async open(tab?: PlannerTab): Promise<void> {
    let leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE)[0];
    if (!leaf) {
      leaf = this.app.workspace.getLeaf('tab');
      await leaf.setViewState({ type: VIEW_TYPE, active: true });
    }
    if (tab && leaf.view instanceof PlannerView) leaf.view.navigate(tab);
    await this.app.workspace.revealLeaf(leaf);
  }
  openNote(path: string): void {
    void this.app.workspace.openLinkText(path, '', false).catch((e) => this.error(e));
  }
  compareProjects(a: Project, b: Project): number {
    return (
      this.projectLabel(a).localeCompare(this.projectLabel(b), this.settings.language, {
        numeric: true,
        sensitivity: 'base',
      }) || a.path.localeCompare(b.path)
    );
  }
  projectLabel(p: Project): string {
    const area = this.repo.areaTitle(p.area);
    return area ? `${area} / ${p.title}` : p.title;
  }
}
interface PlannerSetting {
  name: string;
  desc?: string;
  render(setting: Setting): void;
}
class PlannerSettingsTab extends PluginSettingTab {
  constructor(readonly planner: TinyPlanner) {
    super(planner.app, planner);
  }
  /** Searchable settings for Obsidian 1.13+, while display() remains for 1.7.2–1.12. */
  getSettingDefinitions(): SettingDefinitionItem[] {
    return this.settingGroups().map(({ heading, items }) => ({
      type: 'group',
      heading,
      items,
      cls: 'tp-settings-group',
    }));
  }
  private settingGroups(): { heading: string; items: PlannerSetting[] }[] {
    this.containerEl.lang = this.planner.settings.language;
    this.containerEl.classList.add('tp-settings');
    const w = words(this.planner.settings.language);
    const shortcutLabels = {
      add: w.add,
      edit: w.edit,
      complete: w.shortcutComplete,
      schedule: w.planTask,
    };
    const refreshViews = (): void => {
      for (const leaf of this.planner.app.workspace.getLeavesOfType(VIEW_TYPE))
        if (leaf.view instanceof PlannerView) leaf.view.rebuild();
    };
    const general: PlannerSetting[] = [
      {
        name: w.folder,
        desc: w.folderHelp,
        render: (setting) => {
          setting.addText((field) => {
            field.inputEl.setAttribute('aria-label', w.folder);
            field.setValue(this.planner.settings.folder).onChange(async (value) => {
              const path = normalizePath(value.trim());
              if (
                !path ||
                path.startsWith('/') ||
                path.split('/').some((part) => part === '..' || part.startsWith('.'))
              )
                return;
              this.planner.settings.folder = path;
              await this.planner.saveSettings();
            });
          });
        },
      },
      {
        name: w.language,
        render: (setting) => {
          setting.addDropdown((dropdown) =>
            themedDropdown(dropdown)
              .addOptions({ ru: 'Русский', en: 'English' })
              .setValue(this.planner.settings.language)
              .onChange(async (value) => {
                this.planner.settings.language = value === 'en' ? 'en' : 'ru';
                this.planner.registerCommands();
                await this.planner.saveSettings();
                refreshViews();
                if (requireApiVersion('1.13.0')) this.update();
                else this.renderLegacySettings();
              }),
          );
        },
      },
      {
        name: w.dateFormat,
        desc: w.dateFormatHelp,
        render: (setting) => {
          setting.addDropdown((dropdown) =>
            themedDropdown(dropdown)
              .addOptions({ dmy: 'DD.MM.YYYY', mdy: 'MM/DD/YYYY', iso: 'YYYY-MM-DD' })
              .setValue(this.planner.settings.dateFormat)
              .onChange(async (value) => {
                if (value !== 'dmy' && value !== 'mdy' && value !== 'iso') return;
                this.planner.settings.dateFormat = value;
                await this.planner.saveSettings();
                refreshViews();
              }),
          );
        },
      },
      {
        name: w.expenseCurrency,
        render: (setting) => {
          setting.addText((field) => {
            field.inputEl.maxLength = 3;
            field.inputEl.pattern = '[A-Za-z]{3}';
            field.inputEl.setAttribute('aria-label', w.expenseCurrency);
            field.setValue(this.planner.settings.expenseCurrency).onChange(async (value) => {
              if (!/^[A-Za-z]{3}$/.test(value)) return;
              this.planner.settings.expenseCurrency = safeCurrency(value.toUpperCase());
              field.setValue(this.planner.settings.expenseCurrency);
              await this.planner.saveSettings();
              refreshViews();
            });
          });
        },
      },
      {
        name: w.uiScale,
        desc: w.uiScaleHelp,
        render: (setting) => {
          setting.addDropdown((dropdown) =>
            themedDropdown(dropdown)
              .addOptions({
                '85': '85%',
                '90': '90%',
                '95': '95%',
                '100': '100%',
                '105': '105%',
                '110': '110%',
                '115': '115%',
              })
              .setValue(String(this.planner.settings.uiScalePercent ?? 100))
              .onChange(async (value) => {
                this.planner.settings.uiScalePercent = this.planner.normalizeUiScale(value);
                this.planner.applyAppearance();
                await this.planner.saveSettings();
                refreshViews();
              }),
          );
        },
      },
    ];
    const data: PlannerSetting[] = [
      {
        name: w.backupTitle,
        desc: w.backupHelp,
        render: (setting) => {
          setting.addButton((button) =>
            button.setButtonText('ZIP').onClick(async () => {
              button.buttonEl.disabled = true;
              try {
                await this.planner.exportVault(button.buttonEl.ownerDocument);
              } finally {
                button.buttonEl.disabled = false;
              }
            }),
          );
        },
      },
      {
        name: w.import,
        desc: w.importText,
        render: (setting) => {
          setting.addButton((button) =>
            button.setButtonText(w.importStart).onClick(() => new ImportModal(this.planner).open()),
          );
        },
      },
    ];
    const shortcuts: PlannerSetting[] = taskShortcutActions.map((action) => ({
      name: shortcutLabels[action],
      render: (setting: Setting) => {
        let bindingField: HTMLInputElement;
        let clear: HTMLButtonElement;
        const bindings = (this.planner.settings.taskShortcuts ??= {});
        const persist = (value: string) => {
          if (value) bindings[action] = value;
          else delete bindings[action];
          bindingField.value = value;
          clear.disabled = !value;
          void this.planner.saveSettings().catch((error) => this.planner.error(error));
        };
        setting.addText((field) => {
          bindingField = field.inputEl;
          bindingField.readOnly = true;
          bindingField.placeholder = w.taskHotkeyUnset;
          bindingField.classList.add('tp-hotkey-field');
          bindingField.setAttribute('aria-label', `${w.taskHotkeys} · ${shortcutLabels[action]}`);
          field.setValue(bindings[action] ?? '');
          bindingField.addEventListener('keydown', (event) => {
            const value = shortcutKey(event);
            if (!value) return;
            event.preventDefault();
            event.stopPropagation();
            if (Object.entries(bindings).some(([id, key]) => id !== action && key === value)) {
              new Notice(w.taskHotkeyConflict);
              return;
            }
            persist(value);
          });
        });
        setting.addButton((button) => {
          clear = button.buttonEl;
          clear.classList.add('tp-shortcut-clear');
          clear.title = w.clearShortcut;
          clear.setAttribute('aria-label', w.clearShortcut);
          clear.disabled = !bindings[action];
          button.setButtonText('×').onClick(() => persist(''));
        });
      },
    }));
    return [
      { heading: w.settingsGeneral, items: general },
      { heading: w.taskHotkeys, items: shortcuts },
      { heading: w.settingsData, items: data },
    ];
  }
  display(): void {
    this.renderLegacySettings();
  }
  private renderLegacySettings(): void {
    this.containerEl.replaceChildren();
    for (const { heading, items } of this.settingGroups()) {
      const group = el(this.containerEl, 'section', 'tp-settings-group');
      el(group, 'h3', 'tp-settings-heading', heading);
      for (const definition of items) {
        const setting = new Setting(group).setName(definition.name);
        if (definition.desc) setting.setDesc(definition.desc);
        definition.render(setting);
      }
    }
  }
}
