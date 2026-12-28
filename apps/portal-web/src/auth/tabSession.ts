import { TOKEN_KEY } from '../api/client';

/**
 * Sign-in across portal tabs. The token stays in each tab's sessionStorage (it is gone once every portal tab is closed),
 * so each tab can be signed in with its own account. A new tab – "Open link in new tab", Ctrl+click – starts with an
 * empty sessionStorage: it asks the open portal tabs over a BroadcastChannel (same origin only) and takes the account of
 * the tab used last (the one you clicked in) instead of sending you to the sign-in page.
 *
 * Signing out signs out every tab of the SAME account, so a tab that is still open can never hand that session back;
 * tabs signed in with another account stay signed in. "Switch account" signs out only the tab it is used in.
 */
type Message =
  | { type: 'ask' }
  | { type: 'token'; token: string; activeAt: number }
  | { type: 'logout'; userId: string };

const CHANNEL = 'devportal.session';
/** How long a new tab waits for any open tab to answer. */
const ASK_TIMEOUT_MS = 400;
/** After the first answer, how long it waits for the other tabs (each answers within a few milliseconds). */
const MORE_ANSWERS_MS = 80;

const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(CHANNEL) : null;
let onLogout: (() => void) | null = null;
let currentUserId: string | null = null;
let lastActiveAt = typeof document !== 'undefined' && document.hasFocus() ? Date.now() : 0;

if (typeof window !== 'undefined') {
  window.addEventListener('focus', () => { lastActiveAt = Date.now(); });
  window.addEventListener('blur', () => { lastActiveAt = Date.now(); });
}

/** When this tab was last used: now while it has the focus (the tab a link was Ctrl+clicked in keeps it). */
const activeAt = () => (document.hasFocus() ? Date.now() : lastActiveAt);

channel?.addEventListener('message', (e: MessageEvent<Message>) => {
  if (e.data?.type === 'ask') {
    const token = sessionStorage.getItem(TOKEN_KEY);
    if (token) channel.postMessage({ type: 'token', token, activeAt: activeAt() } satisfies Message);
  } else if (e.data?.type === 'logout' && currentUserId && e.data.userId === currentUserId) {
    sessionStorage.removeItem(TOKEN_KEY);
    currentUserId = null;
    onLogout?.();
  }
});

/** The token of the open portal tab used last, or null when none answers (no other tab, or none signed in). */
export function askOpenTabs(): Promise<string | null> {
  const ch = channel;
  if (!ch) return Promise.resolve(null);
  return new Promise((resolve) => {
    let best: { token: string; activeAt: number } | null = null;
    let timer = setTimeout(() => done(), ASK_TIMEOUT_MS);
    const hear = (e: MessageEvent<Message>) => {
      if (e.data?.type !== 'token' || !e.data.token) return;
      if (!best) { clearTimeout(timer); timer = setTimeout(() => done(), MORE_ANSWERS_MS); }
      if (!best || e.data.activeAt > best.activeAt) best = { token: e.data.token, activeAt: e.data.activeAt };
    };
    const done = () => { clearTimeout(timer); ch.removeEventListener('message', hear); resolve(best?.token ?? null); };
    ch.addEventListener('message', hear);
    ch.postMessage({ type: 'ask' } satisfies Message);
  });
}

/** The account this tab is signed in with (null when signed out); a sign-out of that account elsewhere signs it out. */
export function setTabUser(userId: string | null) {
  currentUserId = userId;
}

/** Signs out the other portal tabs signed in with this account; tabs with another account stay signed in. */
export function signOutAccountTabs(userId: string) {
  channel?.postMessage({ type: 'logout', userId } satisfies Message);
}

/** Called when another tab signs out this tab's account. */
export function onSignOutElsewhere(listener: (() => void) | null) {
  onLogout = listener;
}
