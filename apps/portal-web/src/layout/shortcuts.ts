import { useEffect, useRef } from 'react';

/**
 * Keyboard shortcuts, in the style of the Google Cloud console: single keys ("/", ".", "?") and "G then X" sequences.
 * Each can be turned off under Settings and utilities → Keyboard shortcuts (remembered per browser).
 * Shortcuts never fire while the user is typing in a field or holds Ctrl / Cmd / Alt.
 */
export type ShortcutId = 'help' | 'nav' | 'search' | 'up' | 'home' | 'catalog' | 'lifecycle' | 'notifications' | 'utilities' | 'account';

export interface ShortcutDef {
  id: ShortcutId;
  action: string;
  keys: string[];
}

export const SHORTCUTS: ShortcutDef[] = [
  { id: 'help', action: 'Configure keyboard shortcuts', keys: ['?'] },
  { id: 'nav', action: 'Open navigation menu', keys: ['.'] },
  { id: 'search', action: 'Search pages, APIs, designs and requests', keys: ['/'] },
  { id: 'up', action: 'Go up one page', keys: ['u'] },
  { id: 'home', action: 'Go to the dashboard', keys: ['g', 'h'] },
  { id: 'catalog', action: 'Go to the API catalog', keys: ['g', 'c'] },
  { id: 'lifecycle', action: 'Go to API lifecycle', keys: ['g', 'l'] },
  { id: 'notifications', action: 'Open notifications panel', keys: ['g', 'n'] },
  { id: 'utilities', action: 'Open settings and utilities menu', keys: ['g', 'm'] },
  { id: 'account', action: 'Open account menu', keys: ['g', 'a'] },
];

const OFF_KEY = 'portal.shortcutsOff';

export function readDisabledShortcuts(): ShortcutId[] {
  try {
    const v = JSON.parse(localStorage.getItem(OFF_KEY) ?? '[]');
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}
export function writeDisabledShortcuts(ids: ShortcutId[]) {
  try {
    localStorage.setItem(OFF_KEY, JSON.stringify(ids));
  } catch {
    /* storage unavailable */
  }
}

/** "G then N", "/", "?" … */
export const keyLabel = (keys: string[]) => keys.map((k) => (k.length === 1 && /[a-z]/.test(k) ? k.toUpperCase() : k)).join(' then ');

/** " (G then N)" for tooltips, or "" when the shortcut is off. */
export function hint(id: ShortcutId, disabled: ShortcutId[]) {
  const def = SHORTCUTS.find((s) => s.id === id);
  return def && !disabled.includes(id) ? ` (${keyLabel(def.keys)})` : '';
}

const isTyping = (t: EventTarget | null) => {
  const el = t as HTMLElement | null;
  if (!el) return false;
  return el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || !!el.closest?.('.monaco-editor, [role="dialog"]');
};

/** Listens for the enabled shortcuts and calls the matching handler. */
export function useKeyboardShortcuts(handlers: Partial<Record<ShortcutId, () => void>>, disabled: ShortcutId[]) {
  const ref = useRef({ handlers, disabled });
  ref.current = { handlers, disabled };

  useEffect(() => {
    let pendingG = 0;
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented || isTyping(e.target)) return;
      const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      const { handlers: h, disabled: off } = ref.current;
      const run = (seq: string[]) => {
        const def = SHORTCUTS.find((s) => s.keys.join(' ') === seq.join(' ') && !off.includes(s.id) && h[s.id]);
        if (!def) return false;
        e.preventDefault();
        h[def.id]!();
        return true;
      };
      if (pendingG && Date.now() - pendingG < 1500) {
        pendingG = 0;
        run(['g', key]);
        return;
      }
      pendingG = 0;
      if (key === 'g' && !e.shiftKey) {
        pendingG = Date.now();
        return;
      }
      run([e.key === '?' ? '?' : key]);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}
