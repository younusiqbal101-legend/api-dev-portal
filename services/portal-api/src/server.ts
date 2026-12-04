import { createApp } from './app';
import { config } from './config';
import { logger } from './common/logger';
import { migrate } from './db/migrate';
import { pool } from './db/pool';
import { recoverInterruptedRuns } from './modules/provisioning/engine';

async function main() {
  await migrate();
  const app = createApp();
  const server = app.listen(config.port, config.host, () =>
    logger.info({ port: config.port, integrations: config.mockIntegrations ? 'mock' : 'live' }, 'API Developer Portal backend started'),
  );
  await recoverInterruptedRuns();

  const shutdown = () => {
    logger.info('shutting down');
    server.close(() => pool.end().then(() => process.exit(0)));
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

main().catch((e) => {
  logger.error(e, 'startup failed');
  process.exit(1);
});
