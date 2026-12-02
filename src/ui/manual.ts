import { setIcon } from 'obsidian';
import { STATUSES } from '../core/model';
import { el } from './dom';

let manualId = 0;
import { words } from './i18n';

/** A separate reading surface keeps operational pages free of tutorials. */
export function manual(
  parent: HTMLElement,
  language: string,
  author: string,
  version: string,
): void {
  const w = words(language);
  const t = (en: string, ru: string) => (language === 'ru' ? ru : en);
  const root = el(parent, 'article', 'tp-manual');
  root.lang = language === 'ru' ? 'ru' : 'en';
  el(
    root,
    'p',
    'tp-manual-intro',
    t(
      'Tiny Planner is a personal planner for Obsidian: tasks, goals, a calendar and recurring work in one place. It helps you see what to do and when, while keeping completion history in your vault.',
      'Tiny Planner помогает планировать дела в Obsidian: задачи, цели, календарь и повторы собраны в одном месте. Вы видите, что нужно сделать и когда, а история остаётся в вашем хранилище.',
    ),
  );
  const contents = el(root, 'nav', 'tp-manual-contents');
  const prefix = `tp-manual-${++manualId}`;
  const contentsHeading = el(contents, 'h2', '', w.manualContents);
  contentsHeading.id = `${prefix}-contents`;
  contents.setAttribute('aria-labelledby', contentsHeading.id);
  const links = el(contents, 'ol', 'tp-manual-links');
  const section = (title: string, paragraphs: string[]) => {
    const index = links.childElementCount + 1;
    if (index > 1) el(root, 'hr', 'tp-manual-divider');
    const block = el(root, 'section');
    const heading = el(block, 'h2', 'tp-manual-heading');
    el(heading, 'span', 'tp-manual-number', String(index).padStart(2, '0') + ' ');
    el(heading, 'span', '', title);
    heading.id = `${prefix}-chapter-${index}`;
    heading.tabIndex = -1;
    const item = el(links, 'li');
    const link = el(item, 'a', 'tp-manual-link');
    link.href = `#${heading.id}`;
    const number = el(link, 'span', 'tp-manual-link-number', String(index).padStart(2, '0'));
    number.setAttribute('aria-hidden', 'true');
    el(link, 'span', '', title);
    link.addEventListener('click', (event) => {
      event.preventDefault();
      block.scrollIntoView({ block: 'start', behavior: 'auto' });
      heading.focus({ preventScroll: true });
    });
    for (const paragraph of paragraphs) el(block, 'p', '', paragraph);
    return block;
  };
  section(t('Area → goal → task', 'Сфера → цель → задача'), [
    t(
      'Areas group goals; goals group tasks. Open tasks without a date appear in Inbox, including tasks linked to goals. Use Schedule to choose a work date and, optionally, a deadline. Create a task with just a title and add details later.',
      'Сферы объединяют цели, цели — задачи. Все открытые задачи без даты попадают во «Входящие», даже если им назначена цель. Нажмите «Запланировать», чтобы выбрать дату работы и при необходимости дедлайн. Для создания задачи достаточно названия; остальное можно добавить позже.',
    ),
  ]);
  section(t('Filters, deletion and closed work', 'Фильтры, удаление и закрытые задачи'), [
    t(
      'Open Search and filters in the header to narrow the current view by text, area or goal.',
      'Кнопка поиска в заголовке открывает поиск и фильтры по сфере и цели для текущей вкладки.',
    ),
    t(
      'Deleting an area or goal preserves linked notes. Undo restores the deleted note and its links. Failed overdue work stays in history rather than returning to Today.',
      'Удаление сферы или цели сохраняет связанные заметки. Отмена восстанавливает удалённую заметку и связи. Просроченные задачи со статусом «Не выполнено» остаются в истории и не возвращаются в «Сегодня».',
    ),
  ]);
  section(t('Capture, dates and time', 'Добавление задач, даты и время'), [
    t(
      'Choose Add task and enter a title. Today and Calendar prefill the date. Inbox starts without one. Contact means writing or calling someone.',
      'Нажмите «Добавить задачу» и введите название. «Сегодня» и «Календарь» подставляют дату, «Входящие» оставляют поле пустым. Тип «Связаться» подходит для звонка или сообщения.',
    ),
    t(
      'Keep task context in Description. Open a goal on the Goals page and use Add result to record what you achieved. Both fields support multiline text. Date format and language are in settings; task time is optional.',
      'В «Описании» задачи хранится контекст. Откройте цель в разделе «Цели» и нажмите «Добавить результат», чтобы записать, чего удалось достичь. Оба поля многострочные. Язык и формат дат меняются в настройках; время задачи необязательно.',
    ),
    t(
      'Type a subtask or blocker directly in the task form. Press Enter to add another, or save the task to keep the current entry. Each repeat tracks its own progress.',
      'Введите подзадачу или блокер прямо в форме задачи. Нажмите Enter, чтобы добавить следующий пункт, или сохраните задачу. У каждого повтора свои отметки.',
    ),
  ]);
  section(t('Statuses and Undo', 'Статусы и отмена действий'), [
    t(
      'Backlog, To do and In progress are open work; Done and Failed are closed. Click the check to complete or reopen. Undo retains 50 changes in the current session, except creation and import, and refuses conflicting external edits.',
      '«Отложено», «К выполнению» и «В работе» — открытые задачи; «Выполнено» и «Не выполнено» — закрытые. Галочка завершает или переоткрывает задачу. Отмена хранит 50 изменений текущей сессии, кроме создания и импорта, и защищает внешние правки.',
    ),
  ]);
  section(t('Repeats and series end', 'Повторы и завершение серии'), [
    t(
      'Choose a repeat preset or configure intervals, weekdays and a count; preview dates before saving. Advanced RRULE is also available. Repeat through includes its last day. Status, spent time and moves belong to each occurrence separately.',
      'Выберите готовый повтор или настройте интервал, дни недели и количество; проверьте ближайшие даты перед сохранением. Доступно и правило RRULE. «Повторять по» включает последний день. Статус, затраченное время и переносы у каждого выполнения отдельные.',
    ),
    t(
      'Stopping a series preserves recorded history. Deletion offers one occurrence or the whole series.',
      'Завершение серии сохраняет записанную историю. При удалении можно выбрать одно выполнение или всю серию.',
    ),
  ]);
  const legend = section(t('Colors and icons', 'Цвета и значки'), [
    t(
      'Status colors mark the task accents. Closed titles are muted and crossed out. An overdue label marks unfinished work past its deadline; it does not change its status.',
      'Цвет статуса виден на акцентах задачи. Названия закрытых задач приглушены и зачёркнуты. «Просрочено» отмечает незавершённую задачу с истёкшим сроком, не меняя её статус.',
    ),
  ]);
  legend.classList.add('tp-manual-legend');
  const key = el(legend, 'dl', 'tp-manual-key');
  const addKey = (label: string, description: string, icon = '', symbol = '') => {
    const row = el(key, 'div', 'tp-manual-key-entry');
    const term = el(row, 'dt');
    const mark = el(term, 'span', 'tp-manual-symbol', symbol);
    mark.setAttribute('aria-hidden', 'true');
    if (icon) setIcon(mark, icon);
    el(term, 'span', '', label);
    el(row, 'dd', '', description);
    return mark;
  };
  const colors = {
    backlog: t('Gray — postponed work.', 'Серый — отложенная задача.'),
    todo: t(
      'Blue / cyan — planned work awaiting action.',
      'Голубой / синий — задача запланирована и ожидает выполнения.',
    ),
    'in-progress': t(
      'Yellow / amber — work in progress, independently of priority.',
      'Жёлтый / янтарный — задача в работе, независимо от приоритета.',
    ),
    done: t(
      'Green accent — completed work; muted, crossed-out title.',
      'Зелёный акцент — выполнено; название приглушено и зачёркнуто.',
    ),
    failed: t(
      'Red / pink accent — failed work; muted, crossed-out title.',
      'Красный / розовый акцент — не выполнено; название приглушено и зачёркнуто.',
    ),
  };
  for (const status of STATUSES) {
    const mark = addKey(w[status], colors[status]);
    mark.dataset.status = status;
    mark.classList.add('tp-manual-swatch');
    mark.style.backgroundColor = `var(--tp-status-${status})`;
  }
  addKey(
    w.highPriority,
    t(
      'Red outlined exclamation mark — high priority.',
      'Красный восклицательный знак в рамке — высокий приоритет.',
    ),
    '',
    '!',
  ).dataset.priority = 'high';
  addKey(
    w.lowPriority,
    t(
      'White outlined down arrow — low priority.',
      'Белая стрелка вниз в рамке — низкий приоритет.',
    ),
    '',
    '↓',
  ).dataset.priority = 'low';
  addKey(
    t('Task checkbox', 'Чекбокс задачи'),
    t(
      'An empty circle is open work, a check marks completion and an X marks failure. Click to complete or reopen.',
      'Пустой круг — открытая задача, галочка — выполненная, крестик — не выполненная. Нажатие завершает или возвращает задачу в план.',
    ),
    'circle',
  );
  addKey(
    w.meeting,
    t('People icon — Meeting task type.', 'Значок людей — тип задачи «Встреча».'),
    'users-round',
  );
  addKey(
    w.contact,
    t(
      'Message icon — write or call someone.',
      'Значок сообщения — написать или позвонить человеку.',
    ),
    'message-circle',
  );
  addKey(
    t('Status task type', 'Тип «Статус»'),
    t(
      'Flag — the task type, separate from its workflow status.',
      'Флажок — тип задачи, отдельно от её статуса выполнения.',
    ),
    'flag',
  );
  addKey(
    w.deadline,
    t(
      'Calendar with a clock — the final deadline card.',
      'Календарь с часами — конечная карточка дедлайна.',
    ),
    'calendar-clock',
  );
  addKey(
    w.repeat,
    t('Circular arrows — a recurring task.', 'Круговые стрелки — повторяющаяся задача.'),
    'repeat',
  );
  addKey(
    w.description,
    t(
      'Document beside the title — a saved description; open the title to read or edit it.',
      'Документ рядом с названием — у задачи есть описание; нажмите название, чтобы прочитать или изменить его.',
    ),
    'file-text',
  );
  addKey(
    t('Recorded time', 'Затраченное время'),
    t(
      'Check beside minutes — recorded spent time, separate from task completion.',
      'Галочка рядом с минутами — записанное фактическое время, отдельно от отметки выполнения задачи.',
    ),
    '',
    '✓',
  );
  addKey(
    w.taskDetails,
    t(
      'Vertical ellipsis — reveal context and actions in Minimal view.',
      'Вертикальное многоточие — раскрыть подробности и действия в минималистичном виде.',
    ),
    'ellipsis-vertical',
  );
  addKey(
    w.fail,
    t(
      'Crossed circle in the action row — mark failure or return the task to the plan.',
      'Круг с крестиком в действиях — отметить невыполнение или вернуть задачу в план.',
    ),
    'circle-x',
  );
  addKey(
    w.reschedule,
    t('Calendar in the action row — reschedule.', 'Календарь в действиях — перенести задачу.'),
    'calendar-days',
  );
  addKey(
    w.note,
    t(
      'Document button in the action row — open the Markdown note.',
      'Кнопка документа в действиях — открыть Markdown-заметку.',
    ),
    'file-text',
  );
  addKey(
    w.remove,
    t(
      'Trash — delete using the plugin deletion dialog.',
      'Корзина — удалить через диалог плагина.',
    ),
    'trash-2',
  );
  section(t('Lists, calendar and boards', 'Списки, календарь и доски'), [
    t(
      'Day, Week, 2 weeks and Month show work dates and deadlines. Dragging a work card moves that session; dragging the final deadline card moves the deadline. Add work days in Planning. Agenda shows the next seven days. On Today, List and Board show the same tasks. Overdue work has its own disclosure.',
      '«День», «Неделя», «2 недели» и «Месяц» показывают рабочие даты и дедлайны. Перенос рабочей карточки меняет этот день, конечной карточки — дедлайн. Добавляйте рабочие дни в «Планировании». «Повестка» показывает ближайшие семь дней. На странице «Сегодня» список и доска показывают одни и те же задачи. Просроченные доступны в отдельном блоке.',
    ),
    t(
      'Hover over a multi-day task to highlight its other work days. Display controls details, task visibility and the optional three-entry Month overview; Show more opens the full day.',
      'Наведите указатель на многодневную задачу, чтобы подсветить другие дни работы над ней. «Отображение» управляет подробностями, видимостью задач и лимитом в три записи на день месяца. «Показать ещё» открывает весь день.',
    ),
    t(
      'In Month, a small underline marks the current week. Weekends use only a subtle text color; today has its own marker. Click the period title to jump to a date.',
      'В месяце текущая неделя отмечена короткой линией под датами. Выходные отличаются только оттенком текста, у сегодняшнего дня свой маркер. Нажмите название периода для перехода к дате.',
    ),
  ]);
  section(t('Statistics', 'Статистика'), [
    t(
      'Week, Month, Quarter and Year cover the current calendar period. Switch between the work and time charts. Exact values are in Daily details. Closing old work credits its planned reporting date. Payments and subscriptions are excluded from work metrics.',
      '«Неделя», «Месяц», «Квартал» и «Год» — текущие календарные периоды. Переключайтесь между графиками задач и времени. Точные значения доступны в подробностях по дням. Закрытие старой задачи учитывается по её плановой отчётной дате. Платежи и подписки не входят в показатели дел.',
    ),
    t(
      'Financial reports use actual payment dates. Each currency stays separate; currencies are never converted or summed.',
      'Финансовые отчёты используют фактические даты оплаты. Каждая валюта показана отдельно, без конвертации и сложения разных валют.',
    ),
  ]);
  section(w.payments, [
    t(
      'Use Payments for purchases and subscriptions. A purchase inherits its goal’s area. For a purchase without a goal, choose an area directly. To see paid and upcoming amounts in the calendar, turn on Payments under Display.',
      'Покупки и подписки ведутся во вкладке «Платежи». Покупка наследует сферу цели. Для покупки без цели сферу можно выбрать отдельно. Чтобы видеть оплаченные и предстоящие платежи в календаре, включите «Платежи» в меню отображения.',
    ),
    t(
      'Cancelled or undated subscriptions are excluded from upcoming payments.',
      'Отменённые подписки и подписки без даты исключены из предстоящих платежей.',
    ),
  ]);
  section(t('Data and legacy import', 'Данные и импорт'), [
    t(
      'Notes stay in your vault; new notes default to Planner. Settings choose the folder and language. The plugin works offline without accounts or telemetry. Legacy import copies supported notes without changing originals; vault sync is managed by Obsidian.',
      'Заметки остаются в хранилище; новые по умолчанию создаются в Planner. Папка и язык меняются в настройках. Плагин работает офлайн, без аккаунта и телеметрии. Импорт копирует поддерживаемые старые заметки, сохраняя оригиналы; синхронизацией хранилища управляет Obsidian.',
    ),
  ]);
  section(t('About', 'О плагине'), [
    `${t('Author', 'Автор')}: ${author}.`,
    ...(version ? [`${t('Version', 'Версия')}: ${version}.`] : []),
    t(
      'MIT license. The source archive includes code, tests and a detailed guide.',
      'Лицензия MIT. Архив исходников содержит код, тесты и подробное руководство.',
    ),
  ]);
}
