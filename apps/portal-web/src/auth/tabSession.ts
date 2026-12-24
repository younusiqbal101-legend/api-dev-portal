import { TOKEN_KEY } from '../api/client';

/**
 * One sign-in for all portal tabs. The token stays in each tab's sessionStorage (it is gone once every portal tab is closed),
 * but a new tab – "Open link in new tab", Ctrl+click – starts with an empty sessionStorage. It asks the open portal tabs for
 * the token over a BroadcastChannel (same origin only) instead of sending you to the sign-in page. Signing out signs out
 * every tab, so a tab that is still open can never hand the session back.
 */
type Message = { type: 'ask' } | { type: 'token'; token: string } | { type: 'logout' };

const CHANNEL = 'devportal.session';
const ASK_TIMEOUT_MS = 400;

const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(CHANNEL) : null;
let onLogout: (() => void) | null = null;

channel?.addEventListener('message', (e: MessageEvent<Message>) => {
  if (e.data?.type === 'ask') {
    const token = sessionStorage.getItem(TOKEN_KEY);
    if (token) channel.postMessage({ type: 'token', token } satisfies Message);
  } else if (e.data?.type === 'logout') {
    sessionStorage.removeItem(TOKEN_KEY);
    onLogout?.();
  }
});

/** The token of an open portal tab, or null when none answers (no other tab, or none signed in). */
export function askOpenTabs(): Promise<string | null> {
  const ch = channel;
  if (!ch) return Promise.resolve(null);
  return new Promise((resolve) => {
    const hear = (e: MessageEvent<Message>) => { if (e.data?.type === 'token' && e.data.token) done(e.data.token); };
    const done = (token: string | null) => { clearTimeout(timer); ch.removeEventListener('message', hear); resolve(token); };
    const timer = setTimeout(() => done(null), ASK_TIMEOUT_MS);
    ch.addEventListener('message', hear);
    ch.postMessage({ type: 'ask' } satisfies Message);
  });
}

/** Signs out the other portal tabs too. */
export function signOutOpenTabs() {
  channel?.postMessage({ type: 'logout' } satisfies Message);
}

/** Called when another tab signs out. */
export function onSignOutElsewhere(listener: (() => void) | null) {
  onLogout = listener;
}
