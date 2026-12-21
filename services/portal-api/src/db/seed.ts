/**
 * Seeds demo users (one per role) and the default governance ruleset.
 * Demo password for all users: Portal@12345   (change / disable in non-dev environments!)
 */
import bcrypt from 'bcryptjs';
import { pool, query } from './pool';
import { migrate } from './migrate';
import { RULES } from '../modules/governance/rules';
import { logger } from '../common/logger';

const USERS = [
  { email: 'admin@example.com', name: 'Asha Admin', roles: ['ADMIN'], team: 'API Platform' },
  { email: 'designer@example.com', name: 'Dev Designer', roles: ['DESIGNER'], team: 'Payments' },
  { email: 'approver@example.com', name: 'Gita Governance', roles: ['APPROVER'], team: 'Design Governance' },
  { email: 'security@example.com', name: 'Sam Security', roles: ['SECURITY'], team: 'Security Governance' },
  { email: 'developer@example.com', name: 'Diya Developer', roles: ['DEVELOPER'], team: 'API Platform' },
  { email: 'reviewer@example.com', name: 'Ravi Reviewer', roles: ['REVIEWER'], team: 'API Platform' },
  { email: 'consumer@example.com', name: 'Chris Consumer', roles: ['CONSUMER'], team: 'Partner Inc' },
  { email: 'publisher@example.com', name: 'Priya Publisher', roles: ['PUBLISHER'], team: 'API Platform' },
  { email: 'productowner@example.com', name: 'Pat Product', roles: ['PRODUCT_OWNER'], team: 'Customer Domain' },
  { email: 'architect@example.com', name: 'Arun Architect', roles: ['ARCHITECT'], team: 'APIM CoE' },
  { email: 'ops@example.com', name: 'Olu Ops', roles: ['OPS'], team: 'API Platform Operations' },
  { email: 'data@example.com', name: 'Dara Data', roles: ['DATA'], team: 'Data Governance' },
  { email: 'tester@example.com', name: 'Tara Tester', roles: ['TESTER'], team: 'API Quality' },
];

async function seed() {
  await migrate();
  const hash = await bcrypt.hash('Portal@12345', 12);
  for (const u of USERS)
    await query(
      `INSERT INTO users(email, name, roles, team, password_hash) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (email) DO NOTHING`,
      [u.email, u.name, u.roles, u.team, hash],
    );
  const rules = Object.fromEntries(RULES.map((r) => [r.id, { enabled: true, severity: r.defaultSeverity }]));
  await query(
    `INSERT INTO rulesets(name, version, rules, active) SELECT 'enterprise-default', 1, $1, true
     WHERE NOT EXISTS (SELECT 1 FROM rulesets)`,
    [rules],
  );
  logger.info('seed complete – login with any *@example.com user, password Portal@12345');
}

seed()
  .then(() => pool.end())
  .catch((e) => {
    logger.error(e);
    process.exit(1);
  });
