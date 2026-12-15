import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const fakeBlobStore = new Map<string, { data: Buffer; contentType: string }>();

vi.mock('@vercel/blob', () => ({
  put: vi.fn(async (pathname: string, body: string | Buffer, opts?: { contentType?: string }) => {
    const data = typeof body === 'string' ? Buffer.from(body, 'utf8') : Buffer.from(body);
    fakeBlobStore.set(pathname, { data, contentType: opts?.contentType ?? 'application/octet-stream' });
    return { url: `https://blob.test/${pathname}`, pathname };
  }),
  get: vi.fn(async (pathname: string) => {
    const entry = fakeBlobStore.get(pathname);
    if (!entry) return null;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(entry.data));
        controller.close();
      },
    });
    return { statusCode: 200, stream, headers: new Headers(), blob: { pathname, size: entry.data.length } };
  }),
  list: vi.fn(async (opts?: { prefix?: string }) => {
    const prefix = opts?.prefix ?? '';
    const blobs = Array.from(fakeBlobStore.keys())
      .filter((k) => k.startsWith(prefix))
      .map((pathname) => ({ url: pathname, pathname }));
    return { blobs };
  }),
  del: vi.fn(async (urls: string | string[]) => {
    const arr = Array.isArray(urls) ? urls : [urls];
    for (const u of arr) {
      const key = u.replace(/^https:\/\/blob\.test\//, '');
      fakeBlobStore.delete(key);
    }
  }),
}));

import { JobManager } from '../src/jobManager.js';

describe('JobManager cross-container Blob sync & hydration', () => {
  let tmpA: string;
  let tmpB: string;
  let managerA: JobManager;
  let managerB: JobManager;
  const prevToken = process.env.BLOB_READ_WRITE_TOKEN;

  beforeEach(async () => {
    fakeBlobStore.clear();
    process.env.BLOB_READ_WRITE_TOKEN = 'vercel_blob_test_token';
    tmpA = await fs.mkdtemp(path.join(os.tmpdir(), 'docprint-blob-a-'));
    tmpB = await fs.mkdtemp(path.join(os.tmpdir(), 'docprint-blob-b-'));
    managerA = new JobManager({ tmpJobsDir: tmpA, useBlob: true });
    managerB = new JobManager({ tmpJobsDir: tmpB, useBlob: true });
    await managerA.init(0);
    await managerB.init(0);
  });

  afterEach(async () => {
    if (prevToken === undefined) delete process.env.BLOB_READ_WRITE_TOKEN;
    else process.env.BLOB_READ_WRITE_TOKEN = prevToken;
    await managerA.shutdown();
    await managerB.shutdown();
    await fs.rm(tmpA, { recursive: true, force: true });
    await fs.rm(tmpB, { recursive: true, force: true });
  });

  it('refreshes stale container meta and hydrates original + proxy files on demand', async () => {
    const job = await managerA.createJob('https://docprint-studio.vercel.app');

    const img1 = await sharp({
      create: { width: 400, height: 300, channels: 3, background: { r: 220, g: 230, b: 240 } },
    })
      .png()
      .toBuffer();
    const img2 = await sharp({
      create: { width: 500, height: 350, channels: 3, background: { r: 240, g: 220, b: 220 } },
    })
      .png()
      .toBuffer();

    // Container A handles upload 1
    await managerA.addFileToJob(job.jobId, {
      buffer: img1,
      filename: 'aadhaar.png',
      mimeType: 'image/png',
      slot: 'front',
    });

    // Container B handles upload 2 (Container A's RAM still only has 1 item!)
    const item2 = await managerB.addFileToJob(job.jobId, {
      buffer: img2,
      filename: 'portrait.png',
      mimeType: 'image/png',
      slot: 'back',
    });

    // Container A handles next request -> ensureJob must refresh from Blob and hydrate item2's original + proxy
    const refreshed = await managerA.ensureJob(job.jobId);
    expect(refreshed?.items).toHaveLength(2);
    await managerA.ensureItemFilesLocal(refreshed!, [item2.itemId]);

    const item2OnA = refreshed!.items.find((i) => i.itemId === item2.itemId)!;
    await expect(fs.access(item2OnA.originalPath)).resolves.toBeUndefined();
    await expect(fs.access(item2OnA.proxyPath)).resolves.toBeUndefined();

    // Container A wipes -> Container B sees wiped job as gone
    const wiped = await managerA.wipeJob(job.jobId);
    expect(wiped).toBe(true);
    expect(await managerB.ensureJob(job.jobId)).toBeUndefined();
  });
});
