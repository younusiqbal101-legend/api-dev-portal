import { createApp } from './app';
import { config } from './config';
import { logger } from './common/logger';
import { migrate } from './db/migrate';
import { pool } from './db/pool';
import { recoverInterruptedRuns } from './modules/provisioning/engine';
import { startNotificationListener, stopNotificationListener } from './modules/notifications/notification.stream';
import { startScheduler, stopScheduler } from './modules/scheduler';

async function main() {
  await migrate();
  const app = createApp();
  const server = app.listen(config.port, config.host, () =>
    logger.info({ port: config.port, integrations: config.mockIntegrations ? 'mock' : 'live' }, 'API Developer Portal backend started'),
  );
  await recoverInterruptedRuns();
  await startNotificationListener();
  startScheduler();

  const shutdown = () => {
    logger.info('shutting down');
    stopScheduler();
    stopNotificationListener(); // ends open notification streams so the server can close
    server.close(() => pool.end().then(() => process.exit(0)));
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

main().catch((e) => {
  logger.error(e, 'startup failed');
  process.exit(1);
});
