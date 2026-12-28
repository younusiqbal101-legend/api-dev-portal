import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { TOKEN_KEY } from '../api/client';

const LOCK = 'portal-notification-stream';
const CHANNEL = 'portal-notifications';
// Lock and channel are per account: tabs signed in with different accounts each get their own stream

/**
 * Live notifications: keeps a Server-Sent Events stream open (fetch, so the Bearer token goes in a header, never in
 * the URL) and refreshes the bell as soon as something changes.
 *
 * Only ONE tab per browser and account holds the stream. A browser allows about 6 open HTTP/1.1 connections per host, so a stream
 * in every tab would use them up and every other request (login, page loads) would hang. One tab is elected with
 * the Web Locks API and forwards events to the other tabs over a BroadcastChannel; when it closes, another tab takes
 * over. Without Web Locks the stream is only kept open while the tab is visible. The bell's slower polling stays as a
 * fallback.
 */
export function useNotificationStream(userId: string | null) {
  const qc = useQueryClient();

  useEffect(() => {
    if (!userId) return;
    const stop = new AbortController();
    const refresh = () => {
      qc.invalidateQueries({ queryKey: ['notifications'] });
      qc.invalidateQueries({ queryKey: ['journey'] }); // a notification means a workflow moved: redraw open journeys
    };
    const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(`${CHANNEL}:${userId}`) : null;
    if (channel) channel.onmessage = refresh;

    /** Runs the stream until `signal` aborts. */
    const stream = async (signal: AbortSignal) => {
      let delay = 2000;
      while (!signal.aborted) {
        try {
          const token = sessionStorage.getItem(TOKEN_KEY);
          if (!token) return;
          const res = await fetch('/api/v1/notifications/stream', {
            headers: { Authorization: `Bearer ${token}`, Accept: 'text/event-stream' },
            signal,
            cache: 'no-store',
          });
          if (res.status === 401) return; // signed out, expired or account disabled: the next API call goes to the login page
          if (!res.ok || !res.body) throw new Error(`stream ${res.status}`);
          delay = 2000;
          const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
          let buffer = '';
          for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer += value;
            let end: number;
            while ((end = buffer.indexOf('\n\n')) >= 0) {
              const message = buffer.slice(0, end);
              buffer = buffer.slice(end + 2);
              if (/^event: notifications$/m.test(message)) {
                refresh();
                channel?.postMessage('notifications');
              }
            }
          }
        } catch {
          if (signal.aborted) return;
        }
        await new Promise((r) => setTimeout(r, delay));
        delay = Math.min(delay * 2, 60000);
      }
    };

    if (navigator.locks) {
      // Waits until no other tab holds the stream; the lock is released when this tab closes or signs out.
      navigator.locks
        .request(`${LOCK}:${userId}`, { signal: stop.signal }, () => stream(stop.signal))
        .catch(() => undefined); // AbortError when this tab unmounts while still waiting
    } else {
      // No Web Locks (e.g. plain http on a non-localhost host): stream only while the tab is visible.
      let current: AbortController | null = null;
      const onVisibility = () => {
        if (document.visibilityState === 'visible' && !current) {
          current = new AbortController();
          void stream(current.signal);
        } else if (document.visibilityState === 'hidden' && current) {
          current.abort();
          current = null;
          refresh();
        }
      };
      onVisibility();
      document.addEventListener('visibilitychange', onVisibility);
      stop.signal.addEventListener('abort', () => {
        document.removeEventListener('visibilitychange', onVisibility);
        current?.abort();
      });
    }

    return () => {
      stop.abort();
      channel?.close();
    };
  }, [userId, qc]);
}
