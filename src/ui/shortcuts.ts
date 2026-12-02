const actions = ['add', 'edit', 'complete', 'schedule'] as const;
export type TaskShortcut = (typeof actions)[number];
export type TaskShortcuts = Partial<Record<TaskShortcut, string>>;
export const taskShortcutActions = actions;

const key = /^(?:(?:Ctrl|Alt|Meta)\+)(?:(?:Ctrl|Alt|Meta|Shift)\+)*(?:[A-Z0-9]|F(?:[1-9]|1[0-2]))$/;

export function taskShortcuts(source: unknown): TaskShortcuts {
  if (!source || typeof source !== 'object') return {};
  const bindings: TaskShortcuts = {};
  for (const action of actions) {
    const value = (source as Record<string, unknown>)[action];
    if (typeof value === 'string' && key.test(value) && !Object.values(bindings).includes(value))
      bindings[action] = value;
  }
  return bindings;
}

export function shortcutKey(event: KeyboardEvent): string {
  if (event.isComposing || event.repeat || event.getModifierState('AltGraph')) return '';
  if (!event.ctrlKey && !event.altKey && !event.metaKey) return '';
  const code = /^(?:Key([A-Z])|Digit([0-9])|(F(?:[1-9]|1[0-2])))$/.exec(event.code);
  if (!code) return '';
  return [
    event.ctrlKey && 'Ctrl',
    event.altKey && 'Alt',
    event.metaKey && 'Meta',
    event.shiftKey && 'Shift',
    code[1] || code[2] || code[3],
  ]
    .filter(Boolean)
    .join('+');
}
