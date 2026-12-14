import fs from 'node:fs';
import path from 'node:path';
import { createApp } from './app.js';
import { JobManager, SERVER_ROOT } from './jobManager.js';

try {
  const envPath = path.join(SERVER_ROOT, '.env');
  if (fs.existsSync(envPath) && typeof process.loadEnvFile === 'function') {
    process.loadEnvFile(envPath);
  }
} catch {
  // Missing or unreadable .env should never fail startup (e.g. CI/tests)
}

const PORT = Number(process.env.PORT ?? 3001);
const HOST = process.env.HOST ?? '0.0.0.0';

async function main() {
  const jobManager = new JobManager();
  await jobManager.init();

  const { app } = createApp({ jobManager });

  const server = app.listen(PORT, HOST, () => {
    console.log(`[DocPrint Studio Server] listening on http://${HOST}:${PORT}`);
  });

  const shutdown = async () => {
    await jobManager.shutdown();
    server.close(() => process.exit(0));
  };

  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

main().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
