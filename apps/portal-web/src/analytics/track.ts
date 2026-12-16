import { api, type PortalEvent } from '../api';

/**
 * Portal usage analytics (admin → Portal analytics). Events are queued and sent in small batches so tracking never
 * slows the page down; failures are dropped silently (analytics must never break the portal).
 */
const queue: PortalEvent[] = [];
let timer: ReturnType<typeof setTimeout> | undefined;
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

function flush() {
  clearTimeout(timer);
  timer = undefined;
  while (queue.length) {
    api.analytics.send(queue.splice(0, 20)).catch(() => undefined);
  }
}

function enqueue(e: PortalEvent) {
  queue.push(e);
  if (queue.length >= 20) flush();
  else if (!timer) timer = setTimeout(flush, 5000);
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && flush());
}

export const track = {
  pageView: (path: string) => enqueue({ kind: 'PAGE_VIEW', path: path.replace(UUID, ':id') }),
  apiView: (catalogId: string) => enqueue({ kind: 'API_VIEW', ref: catalogId }),
  search: (term: string, results: number) => {
    const t = term.trim();
    if (t.length >= 2) enqueue({ kind: 'SEARCH', ref: t.slice(0, 100), meta: { results } });
  },
};
