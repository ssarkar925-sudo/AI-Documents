import { createApp } from '../server/dist/app.js';
import { JobManager } from '../server/dist/jobManager.js';

let appPromise = null;

async function getApp() {
  if (!appPromise) {
    appPromise = (async () => {
      const jobManager = new JobManager();
      await jobManager.init(0);
      const { app } = createApp({ jobManager });
      return app;
    })();
  }
  return appPromise;
}

export default async function handler(req, res) {
  const app = await getApp();
  return app(req, res);
}
