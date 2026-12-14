import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PDFDocument } from 'pdf-lib';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { JobManager } from '../src/jobManager.js';

function create24BitBmp(width: number, height: number, r: number, g: number, b: number): Buffer {
  const rowStride = Math.floor((24 * width + 31) / 32) * 4;
  const pixelBytes = rowStride * height;
  const fileSize = 54 + pixelBytes;
  const buf = Buffer.alloc(fileSize, 0);

  buf.write('BM', 0, 'ascii');
  buf.writeUInt32LE(fileSize, 2);
  buf.writeUInt32LE(54, 10);
  buf.writeUInt32LE(40, 14);
  buf.writeInt32LE(width, 18);
  buf.writeInt32LE(height, 22);
  buf.writeUInt16LE(1, 26);
  buf.writeUInt16LE(24, 28);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = 54 + y * rowStride + x * 3;
      buf[idx] = b;
      buf[idx + 1] = g;
      buf[idx + 2] = r;
    }
  }
  return buf;
}

describe('JobManager (Ephemeral Privacy & Intake)', () => {
  let tmpRoot: string;
  let manager: JobManager;

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'docprint-jm-'));
    manager = new JobManager({ tmpJobsDir: tmpRoot, ttlSeconds: 1800 });
    await manager.init(0);
  });

  afterEach(async () => {
    await manager.shutdown();
    await fs.rm(tmpRoot, { recursive: true, force: true });
  });

  it('cleans up orphan directories on startup', async () => {
    const orphanDir = path.join(tmpRoot, 'job_orphan99');
    await fs.mkdir(orphanDir, { recursive: true });
    await fs.writeFile(path.join(orphanDir, 'secret.txt'), 'pii');

    const removed = await manager.cleanupOrphans();
    expect(removed).toBe(1);
    await expect(fs.access(orphanDir)).rejects.toThrow();
  });

  it('creates job with isolated dir, QR upload URL/dataUrl, and wipes completely', async () => {
    const job = await manager.createJob('http://localhost:5173');
    expect(job.jobId).toMatch(/^job_/);
    expect(job.ttlSeconds).toBe(1800);
    expect(job.qrUploadUrl).toContain(`/mobile-upload/${job.jobId}?token=`);
    expect(job.qrDataUrl).toMatch(/^data:image\/png;base64,/);

    const jobDir = path.join(tmpRoot, job.jobId);
    await expect(fs.access(jobDir)).resolves.toBeUndefined();

    const wiped = await manager.wipeJob(job.jobId);
    expect(wiped).toBe(true);
    expect(manager.getPublicJob(job.jobId)).toBeUndefined();
    await expect(fs.access(jobDir)).rejects.toThrow();
  });

  it('sweeps expired jobs automatically via TTL check', async () => {
    const job = await manager.createJob('http://localhost:5173');
    const internal = manager.getJob(job.jobId)!;
    internal.expiresAt = Date.now() - 1000;

    const expired = await manager.sweepExpiredJobs();
    expect(expired).toContain(job.jobId);
    expect(manager.getPublicJob(job.jobId)).toBeUndefined();
    await expect(fs.access(path.join(tmpRoot, job.jobId))).rejects.toThrow();
  });

  it('generates <=2048px proxy for oversized image and handles BMP + PDF uploads', async () => {
    const job = await manager.createJob('http://localhost:5173');

    // Large 2600x1200 image -> proxy capped at 2048px
    const largePng = await sharp({
      create: { width: 2600, height: 1200, channels: 3, background: { r: 240, g: 245, b: 250 } },
    })
      .png()
      .toBuffer();

    const imgItem = await manager.addFileToJob(job.jobId, {
      buffer: largePng,
      filename: 'wide.png',
      mimeType: 'image/png',
      slot: 'front',
    });
    expect(imgItem.width).toBe(2600);
    expect(imgItem.height).toBe(1200);
    expect(imgItem.slot).toBe('front');
    const proxyMeta = await sharp(imgItem.proxyPath).metadata();
    expect(proxyMeta.width).toBe(2048);
    expect(proxyMeta.height).toBeLessThanOrEqual(2048);

    // BMP upload
    const bmpBuf = create24BitBmp(120, 80, 200, 50, 50);
    const bmpItem = await manager.addFileToJob(job.jobId, {
      buffer: bmpBuf,
      filename: 'scan.bmp',
      mimeType: 'image/bmp',
      slot: 'back',
    });
    expect(bmpItem.width).toBe(120);
    expect(bmpItem.height).toBe(80);
    expect(bmpItem.slot).toBe('back');

    // PDF upload
    const pdfDoc = await PDFDocument.create();
    const page = pdfDoc.addPage([595.28, 841.89]);
    page.drawText('Test PDF Intake', { x: 50, y: 700 });
    const pdfBytes = Buffer.from(await pdfDoc.save());

    const pdfItem = await manager.addFileToJob(job.jobId, {
      buffer: pdfBytes,
      filename: 'contract.pdf',
      mimeType: 'application/pdf',
    });
    expect(pdfItem.sourceType).toBe('pdf');
    expect(pdfItem.pageCount).toBe(1);
    expect(pdfItem.width).toBeGreaterThan(2000);
  });

  it('extracts multi-page PDF into separate JobItems up to 20 pages', async () => {
    const job = await manager.createJob('http://localhost:5173');
    const pdfDoc = await PDFDocument.create();
    for (let i = 1; i <= 3; i++) {
      const p = pdfDoc.addPage([595.28, 841.89]);
      p.drawText(`Page ${i}`, { x: 60, y: 700 });
    }
    const pdfBytes = Buffer.from(await pdfDoc.save());

    const items = await manager.addPdfPagesToJob(job.jobId, pdfBytes, 'bundle.pdf', 'front');
    expect(items).toHaveLength(3);
    expect(items[0].filename).toBe('bundle.pdf [p1/3]');
    expect(items[0].slot).toBe('front');
    expect(items[1].filename).toBe('bundle.pdf [p2/3]');
    expect(items[1].slot).toBeNull();
    expect(items[2].filename).toBe('bundle.pdf [p3/3]');
  });
});
