# Tiny Planner guide

Tiny Planner keeps tasks, goals, recurring work and subscription forecasts in Markdown notes in your Obsidian vault. The working interface supports English and Russian; this file and the developer documentation are in English. The built-in Guide follows the selected interface language.

## Areas, goals and tasks

An **area** is an ongoing part of life, such as Home or Work. A **goal** groups actions toward an outcome. A **task** is an individual action. Open tasks without a date appear in Inbox. Changing a goal status does not change its tasks.

## Capture and edit

Open **Inbox** to see all open tasks without dates, including tasks assigned to goals. Use **Add task** to capture a title, then choose **Schedule** to assign today, tomorrow or a date. Expand Deadline to set a due date at the same time. Today and Calendar prefill the date for new tasks.

Type a subtask or blocker directly in the task form. Press Enter to add another, or save the task to keep the current entry. Drag the subtask handle to reorder it, or focus the handle and press ↑ or ↓. Check off a blocker when it is resolved. The red bar tracks how many blockers remain, separately from subtask progress. In **Settings → Tiny Planner**, assign task hotkeys by focusing a shortcut field and pressing a combination with Ctrl, Alt or Meta. Add task opens from anywhere in Obsidian. Edit, complete and schedule apply to the task in keyboard focus.

A dated open task starts as To do. The task form includes the status, goal, dates, description, repeat rules and subtasks. Additional settings are collapsed on creation. Goal results are edited in the expanded goal card under **Goals**. Older task outcomes remain in their note metadata.

- In **Inbox** use **Select tasks** to assign a date or goal to several tasks. In **Calendar** use **Weekly review** for overdue work and deadlines over the next seven days.
- Open a progress bar on a card to check off subtasks or resolve blockers. For recurring tasks, changes apply to the selected occurrence.
- In **Settings → Data** select **Export vault to ZIP**. The archive preserves note paths and attachments and excludes Obsidian configuration. The app opens the save picker when available and uses its download behavior otherwise.

## Statuses and Undo

- **Backlog:** deferred work.
- **To do:** planned work.
- **In progress:** started work.
- **Done:** completed work.
- **Failed:** closed without completion.

The checkmark completes or reopens a task; the cross marks failure or reopens it. Boards offers a status selector and drag-and-drop. Done and Failed titles are struck through in both calendar and board cards, with full readable text contrast.

Undo reverses up to 50 changes in the current session. It supports edits, status changes, rescheduling, occurrence deletion, trash restoration and subscription cancellation/resumption. Creation and import are excluded. Restarting clears Undo history. Conflicting external edits are preserved.

## Recurring work

Daily, weekly, weekday, monthly, yearly and custom RRULE schedules are available. Date anchors the series; **Repeat through** is an optional inclusive last date. A weekday series anchored on a weekend begins on Monday. The form previews up to five actual repeats. Set schedule edits the interval, period, weekly days and an optional repeat count. Complex rules keep the advanced RRULE editor. A range without matching dates cannot be saved.

Each occurrence has its own original date key, status, resolution date and spent minutes. Minutes entered when creating a series belong to its first actual occurrence. Future occurrences start independently. Moving a repeat changes its display date while retaining its original identity. Delete can remove one occurrence or the whole series note.

Stop future repeats retains saved history. Resume does not extend a planned end date. Monthly task rules on day 31 skip months without that day. Unsupported or excessive rules display a warning and remain read-only until edited. Series-level minutes from older notes are preserved in statistics details as unallocated time; they are not guessed to belong to a completed occurrence.

## Today and Calendar

Today offers **List** and **Board** for the same day's tasks. Move dated tasks across To do, In progress and Closed on the board, or change their status through the card menu. Overdue tasks are in a separate collapsible section.

Calendar offers Day, Week, 2 weeks, Month and Agenda. Agenda groups work and goal deadlines by date across seven days. The date title opens the date picker. Calendar cards can be moved to another day by dragging or using their reschedule action.

## Statistics and Finances

Work shows Completed, Failed and Time spent for the current Week, Month, Quarter or Year. Switch the chart between Tasks and Time. Daily details provides exact numbers. Work is attributed to its planned reporting day or the closure date for undated tasks.

Use the **Payments** tab for upcoming payments and paid expenses. Choose a goal for a purchase to inherit its area. For a purchase without a goal, you can choose an area directly. The **Subscriptions** subtab lists subscriptions and monthly costs. Open a row’s ellipsis for actions. Open **Statistics → Finances** for charts and daily values. Set the three-letter expense currency in plugin settings. Existing payments and subscriptions retain their original currency.

Only recorded payments count as spending. A subscription's billing day identifies the charge; its payment date determines the reporting period. Recording a charge removes that billing day from the forecast. Cancellation, reopening a payment and removing a charge support Undo.

## Storage and import

Defaults are Planner/Areas, Planner/Goals and Planner/Tasks. Settings change the root folder, interface language and date format. Native records use topSchema: 1. Existing bodies and unknown frontmatter fields are preserved; Obsidian may normalize YAML formatting and comments.

Optional Import old TOP notes copies Tasks/ and Projects/ into the configured folders and leaves originals intact. topLegacySource makes repeat imports idempotent. Finished legacy timers become manual minutes; unfinished timers do not run. Dataview and TaskNotes are unnecessary.

The plugin uses Obsidian APIs without an account, telemetry, remote code or runtime network requests. Vault synchronization is whatever you already use. The built-in Guide includes the manifest's author and version.

The calendar toolbar includes **Hide completed** / **Show completed**. It only filters completed task occurrences in the calendar, retains failed tasks, and never changes notes or spending totals. The choice is restored on reopening. **Hide recurring** / **Show recurring** hides all task cards belonging to recurrence series in Day, Week and Month, independently of the completed filter. The choice is restored on reopening. Other tabs and note data are unchanged.

Period behavior, chart grouping, financial accounting rules and subscription estimate explanations are documented in the English/Russian built-in guide rather than shown as long explanatory paragraphs on the work or expense dashboards.

Goal dropdowns in task and subscription forms, filters sort alphabetically by the visible area/goal label, with a stable path tie-breaker. Calendar visibility, subscription cancellation/resumption and series stop/resume controls reserve both state labels’ widths, so pressing them does not resize their buttons.

The calendar displays work days, separate deadlines and goal deadlines. A crowded day starts with up to 40 entries. **Show more** displays the remaining count and reveals the next batch on the same date. Optional Month overview shows three entries and opens the Day view. Each date stacks its cards independently. Continuation markers still link work across dates.

## Work days and deadlines

The task's main **Date** is its primary work day; **Deadline** is the separate final limit. In **Planning**, picking a date adds the work day immediately. For typed dates, press Enter or use the add button. Dates in the note's `workDates` field remain visible in Calendar **Day / Week / Month**. Subtle continuation marks appear between the start and deadline. They open the original task, have no checkbox and do not create work sessions. A work day identical to the deadline creates one card. Each task retains one status and one total of actual minutes. Recurring tasks use their rule instead of extra work days. Work dates after the deadline are rejected. The Today/Tomorrow shortcut changes the primary work day without replacing the deadline.

Dragging a work-day card moves only that day. Dragging a deadline-only card moves only the deadline. Other reschedule actions retain their existing task-range behavior. Existing notes are not migrated or rewritten: their scheduled day and due day become the visible calendar events.

## Time spent

Enter actual minutes in the task editor. Cards show recorded time when it is positive. Repeats show the time recorded for that occurrence.

## Mobile and compact calendar

Small panes (up to 1100 px) show Week and Month as a dated agenda, retaining work and deadlines. Larger panes retain the seven-column calendar. Phone navigation wraps and forms use a single column. Only the planner page scrolls; calendar days, navigation and statistics have no internal scroll areas. Compact cards show the status checkbox, full wrapping titles and consistent icons. Titles are readable with task details off; goal names appear when details are expanded. The ellipsis reveals goal, time and actions inline; the area is shown beside the goal from calendar cards. Subtle intermediate-day marks connect start and deadline without checkboxes. Escape, outside click or focus leaving the disclosure closes it.

All choice fields use theme-owned controls. Long catalogs offer search and pages; they never introduce a nested scrollbar. Keyboard users can open a field with Enter or an arrow key, move with arrows, choose with Enter, and close with Escape.

The Display icon contains independent **Completed**, **Failed** and **Recurring** checkboxes. Checked means visible. They apply across Day, Week and Month without changing notes.

Priority offers **Low / Normal / High**. High has a red outlined ! marker; Low has a white outlined downward arrow with a transparent background. Normal has no extra marker. Lists, calendar and boards show the priority.

Use **Expenses → Subscriptions → Edit subscription** to change subscription fields. Untouched fields retain outside edits. Independent edits merge; a conflict in the same field rejects the whole save and leaves the form open. Reopen it to resolve the conflict. Charge history, unknown metadata and note bodies are preserved. Undo restores only fields changed by the operation.

Calendar work and deadline cards grow to show their complete titles, without line limits. Intermediate continuation strips also wrap the complete title and use a direction arrow; their leading text edge matches ordinary cards. In narrow panes they retain at least a 44 px tap target. The vertical ellipsis expands metadata; opening a task also shows its full name. Continuations inherit all five statuses and their colors; Done and Failed titles are struck through. Filters and Undo keep these marks synchronized.

**Task details** shows area, goal, deadline and recorded time where available. Open a card’s ellipsis for actions. The display choice stays active across views. Calendar cards are separated by 7 px on desktop and 8 px in the narrow agenda.

Calendar polish: expanded card context and four equal action buttons align with the title after the checkbox. Goal and overdue/deadline labels wrap on their own rows. Period, appearance and visibility controls use consistent button sizing, borders, selected states and keyboard focus, with symmetric responsive groups.

Calendar controls distinguish their roles: a segmented period switch and one display icon. Secondary choices use checkboxes in two separated groups; keyboard focus and touch targets remain visible.

Choice menus float above the page and never resize forms or calendar pickers. Search and viewport-adaptive pagination avoid internal scrollbars. Status-type tasks retain a flag; final task deadlines use a calendar-clock icon. Yellow task accents mean In progress, including continuation marks, independently of priority.

The built-in bilingual guide has a Colors and icons chapter with five status swatches, priority markers and the actual task/action icons. Continuation titles reserve the same checkbox gutter as ordinary cards, with a small direction arrow instead of a checkbox. Display checkboxes have fixed captions and labels with a touch target of at least 44 px.

Assigned task time (HH:mm) stays visible before the title in both Minimal and Detailed calendar views, including work, deadline and continuation cards. Untimed tasks show no placeholder. This is the optional local appointment time, not the estimated duration.

### Aligned deadline rows and calendar navigation

In wide Week, 2 weeks and Month views, occurrences of the same recurring or multi-day task share a row within the week. Tasks on different days can reuse a row. A day without shared cards starts its list directly under its date. Shared cards show up to two title lines. Hover over the title or open the task to read it in full. Day and narrow panes keep their own daily lists.

Hover or keyboard focus highlights the related start, continuation and deadline. The final date carries the distinct calendar-clock icon, including a work day that coincides with its deadline. Clicking the period title opens day/month/year navigation, validates real dates and accepts leap days. Dragging shows the destination date; dropping or cancelling removes the preview. These display controls do not change notes.

### Display controls

**Display** expands independent visibility filters, task details and the three-entry monthly limit. It starts collapsed; Enter/Space opens it and Escape closes it with focus restored. Choices remain in the open planner view. Continuations use quieter regular text and stronger time; status accents, closed-title tint/strikethrough and linked highlights remain. Straight status rails mark the start on the left and the deadline on the right, with square edges and no protruding caps. Day grid lines are faint and week boundaries stronger. Empty phone days are shorter with a full-width date button at least 44 px high. All these controls are presentation only, with no vault writes or nested scrolling.

### Simplified calendar controls

The calendar offers Day, Week, 2 weeks and Month. The two-week view opens on the current Monday and includes the following Sunday. Use the arrows to move in 14-day steps. Open **Display** for visibility and card options. **Show in calendar** includes Completed, Failed, Recurring and Payments. Payments are off by default. Turn them on to see paid expenses on their payment date and upcoming payments on their planned date. **Cards**: Task details, Up to 3 entries per day (Month). Their labels stay fixed. Clearing Task details restores minimal cards; the monthly limit can be toggled in every view, including Day and Week, and only limits the Month view. Escape closes settings and restores focus. The last task card has its status stripe only on the right; a transparent leading border preserves title alignment. Overdue closing cards retain the red accent. No note data or task status changes when adjusting display.

### Filters and entity deletion

Open the search icon in the header to find tasks or filter the current screen by area or goal. Clear resets the search and selection.

Area headers and expanded goal tools provide trash buttons, also available in entity edit forms. Confirmation deletes only the selected note, preserves linked tasks/goals and supports Undo. Deleting a goal leaves its tasks accessible in Inbox; deleting an area retains its goals under the missing-area group. Undo reconnects their existing links.

Failing an overdue task or recurring occurrence no longer brings it into Today or the Today board. Calendar history and the All board retain it. Current-day failures remain available for reopening, while late completed work retains its completion-day history.

When task start and deadline share one day, the single calendar card has straight status rails on both sides. Multi-day closing cards retain only the right rail.

### Calendar reading rhythm

Task icons stack below the checkbox. The checklist count stays at the end of the title area. Empty dates and grid separators recede; today has a stronger date marker and an accented top edge.


## Usability preview · 23 October 2026

**Contact / Связаться** is a normal work task for a message or phone call, marked by a message icon. It supports dates, recorded time, recurrence, priorities and task statuses.

The task editor initially shows title, goal, type and dates. Planning, Repeat, Time tracking and Description are disclosures; saved values expand their sections automatically. Subscription descriptions use disclosures too. Invalid inputs open their containing section. Active area/goal/search filters appear as removable labels below quick entry. Empty sections distinguish an empty plan from no search matches.

New tasks require a title. Date and goal are visible with the title. More options opens planning, repeat, notes and the checklist together. Closing the form discards unsaved input. If saving fails, the open form keeps your input and shows the error. An editor opened before an external change will not overwrite the changed task.

The selected section, calendar mode/display, board scope, expense/statistics mode, sidebar and filters restore on reopening. An old calendar date is deliberately not restored: the current day/week/month is used. Unsaved quick-entry text continues to survive navigation within the open view. The commands **Open today**, **Open calendar** and **Open inbox** can be assigned Obsidian hotkeys.

For reproducible source archives run `npm run package:source` after the checks. It packages approved source roots, including newly added modules/tests, generates SHA-256 checksums and excludes dependencies, vaults, logs and private diagnostics. The source release is 1.1.0; run GitHub checks and an Obsidian preview scan on the final commit before tagging.

### Minimal reading surfaces

Task names use a neutral reading color; closed tasks are muted and struck through. Checkboxes, thin status rails and overdue labels carry status colors. Goals and reports use open sections with quiet dividers. On a desktop, hover a task row or focus it with the keyboard to reveal secondary actions; touch layouts keep those actions visible. Metadata wraps naturally without a separate repeated workflow line. Earlier references to colored task names are superseded by this presentation.

Saturday and Sunday headings and date numbers use a subtle theme-derived text color; their cells have the same background as weekdays. In Month, the current Monday–Sunday week has a small underline under the date numbers, without a week background fill. Today retains its own marker. Closed continuation cards keep muted text even when hovered or focused.
