import nodemailer from 'nodemailer';
import { config, isMock } from '../../config';
import { query, queryOne } from '../../db/pool';
import { logger } from '../../common/logger';
import type { Role } from '../../types/domain';
import { signalUser } from './notification.stream';

const transporter = config.mail.host
  ? nodemailer.createTransport({
      host: config.mail.host,
      port: config.mail.port,
      secure: config.mail.port === 465,
      auth: config.mail.user ? { user: config.mail.user, pass: config.mail.password } : undefined,
    })
  : null;

/** SMTP connectivity + authentication check (integration health). */
export async function verifyMail() {
  if (!transporter) throw new Error('SMTP_HOST is not configured');
  await transporter.verify();
  return { host: config.mail.host, from: config.mail.from };
}

async function sendMail(to: string, subject: string, text: string) {
  if (!transporter || isMock('mail')) {
    logger.info({ to, subject }, '[mail:mock] notification');
    return;
  }
  try {
    await transporter.sendMail({ from: config.mail.from, to, subject, text });
  } catch (e) {
    logger.warn({ e, to }, 'email send failed');
  }
}

/** In-app + email notification to a single user. */
export async function notify(userId: string, title: string, body: string, link?: string) {
  await query('INSERT INTO notifications(user_id, title, body, link) VALUES ($1,$2,$3,$4)', [userId, title, body, link ?? null]);
  await signalUser(userId);
  const u = await queryOne<{ email: string }>('SELECT email FROM users WHERE id=$1', [userId]);
  if (u) await sendMail(u.email, `[Tech Marvaly API Portal] ${title}`, `${body}\n\n${link ? config.portalBaseUrl + link : ''}`);
}

/** Notify every active user holding the role (e.g. all design-governance approvers). */
export async function notifyRole(role: Role, title: string, body: string, link?: string) {
  const users = await query<{ id: string }>('SELECT id FROM users WHERE active AND $1 = ANY(roles)', [role]);
  await Promise.all(users.map((u) => notify(u.id, title, body, link)));
}

export const notificationsRepo = {
  list: (userId: string) => query('SELECT * FROM notifications WHERE user_id=$1 ORDER BY created_at DESC LIMIT 100', [userId]),
  markRead: async (userId: string, id?: string) => {
    await query('UPDATE notifications SET read=true WHERE user_id=$1 AND ($2::uuid IS NULL OR id=$2)', [userId, id ?? null]);
    await signalUser(userId); // other open tabs update their unread count
  },
  unreadCount: async (userId: string) =>
    Number((await queryOne<{ c: string }>('SELECT count(*) AS c FROM notifications WHERE user_id=$1 AND NOT read', [userId]))?.c ?? 0),
};
