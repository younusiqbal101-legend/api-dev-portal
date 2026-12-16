import { query } from '../../db/pool';
import { logger } from '../../common/logger';
import { notify } from '../notifications/notification.service';
import { currentCertificate } from './credentials.service';

/**
 * US-908: reminds partners to renew their client certificate 30, 14 and 7 days before it expires, and once when it
 * has expired. Each reminder is recorded (cert_expiry_reminders), so it is sent once per certificate and threshold
 * however often the job runs. Renewing the certificate changes the fingerprint, which starts a fresh set.
 */
export const THRESHOLDS = [30, 14, 7, 0] as const;
const DAY_MS = 24 * 60 * 60 * 1000;

/** The tightest threshold the certificate has reached, or null when it expires in more than 30 days. */
export function reminderThreshold(notAfter: Date, now: Date = new Date()): (typeof THRESHOLDS)[number] | null {
  const daysLeft = (notAfter.getTime() - now.getTime()) / DAY_MS;
  if (daysLeft <= 0) return 0;
  const reached = THRESHOLDS.filter((t) => t > 0 && daysLeft <= t);
  return reached.length ? reached[reached.length - 1]! : null;
}

export function reminderText(app: string, env: string, notAfter: Date, threshold: number) {
  const date = notAfter.toISOString().slice(0, 10);
  return threshold === 0
    ? { title: `Client certificate expired: ${app}`, body: `The client certificate of ${app} (${env}) expired on ${date}. Calls with it are rejected. Upload a new certificate now: My apps & sandbox → Manage → Renew client certificate.` }
    : { title: `Client certificate expires in ${threshold} days or less: ${app}`, body: `The client certificate of ${app} (${env}) expires on ${date}. Renew it before then: My apps & sandbox → Manage → Renew client certificate. Old and new certificates both work during the switch-over.` };
}

export async function sendCertificateReminders(now: Date = new Date()): Promise<number> {
  const creds = await query(
    `SELECT id, source, source_id, app_name, environment, owner_user_id FROM consumer_credentials
     WHERE status = 'ACTIVE' AND owner_user_id IS NOT NULL`,
  );
  let sent = 0;
  for (const c of creds) {
    const cert = await currentCertificate(c as any);
    if (!cert?.cert_not_after || !cert.cert_fingerprint) continue;
    const notAfter = new Date(cert.cert_not_after);
    const threshold = reminderThreshold(notAfter, now);
    if (threshold === null) continue;
    const inserted = await query(
      `INSERT INTO cert_expiry_reminders(credential_id, fingerprint, threshold_days) VALUES ($1,$2,$3)
       ON CONFLICT DO NOTHING RETURNING credential_id`,
      [c.id, cert.cert_fingerprint, threshold],
    );
    if (!inserted.length) continue;
    const { title, body } = reminderText(c.app_name, c.environment, notAfter, threshold);
    await notify(c.owner_user_id, title, body, '/my-apps');
    sent++;
  }
  if (sent) logger.info({ sent }, 'certificate expiry reminders sent');
  return sent;
}
