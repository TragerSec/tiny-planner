import { addDays } from './dates';
import { isActive, type Occurrence, type Task } from './model';
import { isOverdue, sortItems, taskItem } from './selectors';

export function reviewTasks(tasks: readonly Task[], today: string) {
  const end = addDays(today, 6);
  const overdue: Occurrence[] = [];
  const upcoming: Occurrence[] = [];
  for (const task of tasks) {
    if (task.kind === 'payment' || task.kind === 'subscription') continue;
    const representative = taskItem(task, today);
    if (isOverdue(representative, today)) overdue.push(representative);
    if (!task.recurrence && isActive(task.status) && task.due >= today && task.due <= end) {
      upcoming.push({
        ...representative,
        date: task.due,
        end: task.due,
        calendarRole: 'deadline',
      });
    }
  }
  return { overdue: sortItems(overdue), upcoming: sortItems(upcoming) };
}
