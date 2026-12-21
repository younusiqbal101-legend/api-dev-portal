import dayjs from 'dayjs';
import relativeTime from 'dayjs/plugin/relativeTime';
import type { JourneyPhase } from '../../api';

dayjs.extend(relativeTime);

export { fmtDate } from '../common';

/** "3 hours ago", "2 days ago" … */
export const ago = (at?: string | null) => (at ? dayjs(at).fromNow() : '');

/** "for 2 days" – how long something has been waiting. */
export const waitingFor = (since?: string | null) => (since ? dayjs(since).fromNow(true) : '');

export const ROLE_LABEL: Record<string, string> = {
  DESIGNER: 'Designer',
  APPROVER: 'Design approver',
  SECURITY: 'Security',
  DATA: 'Data governance',
  TESTER: 'Tester',
  DEVELOPER: 'Developer',
  REVIEWER: 'Development reviewer',
  PUBLISHER: 'Publisher',
  PRODUCT_OWNER: 'Product owner',
  CONSUMER: 'Consumer',
  ADMIN: 'Administrator',
  SYSTEM: 'Automation',
};

export const PHASE: Record<JourneyPhase, { label: string; color: string }> = {
  DESIGN: { label: 'In design', color: 'blue' },
  BUILD: { label: 'Building', color: 'orange' },
  LIVE: { label: 'Live', color: 'green' },
  REJECTED: { label: 'Rejected', color: 'red' },
  DEPRECATED: { label: 'Deprecated', color: 'gold' },
  RETIRED: { label: 'Retired', color: 'default' },
};
