import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { PDFDict, PDFDocument, PDFName, PDFNumber } from 'pdf-lib';
import QRCode from 'qrcode';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const blobState = {
  store: new Map<string, { data: Buffer; contentType: string; uploadedAt: Date }>(),
  pageSize: 1000,
  failDel: false,
  failList: false,
  putSpy: vi.fn(),
  getSpy: vi.fn(),
  listSpy: vi.fn(),
  delSpy: vi.fn(),
};

vi.mock('@vercel/blob', () => ({
  put: vi.fn(async (pathname: string, body: string | Buffer, opts?: { contentType?: string }) => {
    blobState.putSpy(pathname, body, opts);
    const data = typeof body === 'string' ? Buffer.from(body, 'utf8') : Buffer.from(body);
    blobState.store.set(pathname, {
      data,
      contentType: opts?.contentType ?? 'application/octet-stream',
      uploadedAt: new Date(),
    });
    return { url: `https://blob.test/${pathname}`, pathname };
  }),
  get: vi.fn(async (pathname: string) => {
    blobState.getSpy(pathname);
    const key = pathname.replace(/^https:\/\/blob\.test\//, '');
    const entry = blobState.store.get(key);
    if (!entry) return null;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(entry.data));
        controller.close();
      },
    });
    return {
      statusCode: 200,
      stream,
      headers: new Headers(),
      blob: { pathname: key, size: entry.data.length },
    };
  }),
  list: vi.fn(async (opts?: { prefix?: string; cursor?: string }) => {
    blobState.listSpy(opts);
    if (blobState.failList) {
      throw new Error('Blob list outage');
    }
    const prefix = opts?.prefix ?? '';
    const all = Array.from(blobState.store.entries())
      .filter(([k]) => k.startsWith(prefix))
      .map(([pathname, val]) => ({
        url: `https://blob.test/${pathname}`,
        pathname,
        uploadedAt: val.uploadedAt,
      }));
    const start = opts?.cursor ? Number(opts.cursor) : 0;
    const slice = all.slice(start, start + blobState.pageSize);
    const next = start + slice.length;
    const hasMore = next < all.length;
    return {
      blobs: slice,
      hasMore,
      cursor: hasMore ? String(next) : undefined,
    };
  }),
  del: vi.fn(async (urls: string | string[]) => {
    blobState.delSpy(urls);
    if (blobState.failDel) {
      throw new Error('Blob delete denied');
    }
    const arr = Array.isArray(urls) ? urls : [urls];
    for (const u of arr) {
      const key = u.replace(/^https:\/\/blob\.test\//, '');
      blobState.store.delete(key);
    }
  }),
}));

import { JOB_ID_REGEX, JobManager, isValidJobId } from '../src/jobManager.js';
import {
  CR80_HEIGHT_MM,
  CR80_WIDTH_MM,
  PAPER_SPECS,
  computeSheetLayout,
  generateThermalReceiptPdf,
  mmToPt,
  renderSheetOutput,
} from '../src/sheetEngine.js';
import type { ShopPricing } from '../src/types.js';

const BASE_PRICING: ShopPricing = {
  currency: '₹',
  docClean: 5,
  docColor: 10,
  idCard: 15,
  aadhaarPan: 20,
  passport8up: 40,
  photo4x6: 30,
  collage: 40,
  portalExport: 10,
};

async function makePng(w = 600, h = 400, r = 120, g = 160, b = 220): Promise<Buffer> {
  return sharp({
    create: { width: w, height: h, channels: 3, background: { r, g, b } },
  })
    .png()
    .toBuffer();
}

function make8BitBmpWithShortPalette(width: number, height: number): Buffer {
  // Intentionally omits full 256-color palette to test bounds check
  const rowStride = Math.floor((8 * width + 31) / 32) * 4;
  const pixelOffset = 54 + 4; // only 1 palette entry
  const fileSize = pixelOffset + rowStride * height;
  const buf = Buffer.alloc(fileSize, 0);
  buf.write('BM', 0, 'ascii');
  buf.writeUInt32LE(fileSize, 2);
  buf.writeUInt32LE(pixelOffset, 10);
  buf.writeUInt32LE(40, 14);
  buf.writeInt32LE(width, 18);
  buf.writeInt32LE(height, 22);
  buf.writeUInt16LE(1, 26);
  buf.writeUInt16LE(8, 28);
  // Write index 200 (far past 1-entry palette)
  buf.fill(200, pixelOffset);
  return buf;
}

describe('JobManager Hardening (Privacy, Validation, PDF & Blob)', () => {
  let tmpRoot: string;
  let manager: JobManager;

  beforeEach(async () => {
    blobState.store.clear();
    blobState.pageSize = 1000;
    blobState.failDel = false;
    blobState.failList = false;
    blobState.putSpy.mockClear();
    blobState.getSpy.mockClear();
    blobState.listSpy.mockClear();
    blobState.delSpy.mockClear();
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'docprint-hard-'));
    manager = new JobManager({ tmpJobsDir: tmpRoot, ttlSeconds: 1800 });
    await manager.init(0);
  });

  afterEach(async () => {
    await manager.shutdown();
    await fs.rm(tmpRoot, { recursive: true, force: true });
  });

  it('validates jobId format, rejects traversal, and generates 16-hex-char jobIds', async () => {
    const job = await manager.createJob();
    expect(job.jobId).toMatch(JOB_ID_REGEX);
    expect(job.jobId).toMatch(/^job_[a-f0-9]{16}$/);

    expect(isValidJobId(job.jobId)).toBe(true);
    expect(isValidJobId('job_1234abcd')).toBe(true);
    expect(isValidJobId('job_../etc/passwd')).toBe(false);
    expect(isValidJobId('job_SHORT')).toBe(false);
    expect(isValidJobId('../job_12345678')).toBe(false);
    expect(isValidJobId('')).toBe(false);

    expect(() => manager.getJobDir('../escape')).toThrow();
    expect(() => manager.getJobDir('job_zzzzzzzz')).toThrow();
    await expect(manager.wipeJob('job_../../evil')).rejects.toMatchObject({ status: 400 });
    expect(await manager.ensureJob('job_../../evil')).toBeUndefined();
    expect(manager.verifyUploadToken('job_../../evil', 'abc')).toBe(false);
  });

  it('returns false in verifyUploadToken when token is empty or omitted', async () => {
    const job = await manager.createJob();
    expect(manager.verifyUploadToken(job.jobId)).toBe(false);
    expect(manager.verifyUploadToken(job.jobId, '')).toBe(false);
    expect(manager.verifyUploadToken(job.jobId, 'wrong')).toBe(false);
    expect(manager.verifyUploadToken(job.jobId, job.jobToken)).toBe(true);
  });

  it('removes orphan orig_* files on removeItem and never leaves duplicate raster orig_*.png', async () => {
    const job = await manager.createJob();
    const pdfDoc = await PDFDocument.create();
    pdfDoc.addPage([595.28, 841.89]).drawText('Secret ID PDF', { x: 50, y: 700 });
    const pdfBytes = Buffer.from(await pdfDoc.save());

    const item = await manager.addFileToJob(job.jobId, {
      buffer: pdfBytes,
      filename: 'secret\x00\x07doc.pdf',
      mimeType: 'application/pdf',
    });

    const jobDir = manager.getJobDir(job.jobId);
    const filesBefore = await fs.readdir(jobDir);
    expect(filesBefore).toContain(`orig_${item.itemId}.pdf`);
    expect(filesBefore).toContain(`src_${item.itemId}.png`);
    expect(filesBefore).not.toContain(`orig_${item.itemId}.png`);

    const removed = await manager.removeItem(job.jobId, item.itemId);
    expect(removed).toBe(true);
    const filesAfter = await fs.readdir(jobDir);
    expect(filesAfter.filter((f) => f.includes(item.itemId))).toHaveLength(0);
  });

  it('supports .avif/.gif extensions and bounds-checks 8-bit BMP palettes', async () => {
    const job = await manager.createJob();

    const gifBuf = await makePng(80, 60).then((b) => sharp(b).gif().toBuffer());
    const gifItem = await manager.addFileToJob(job.jobId, {
      buffer: gifBuf,
      filename: 'anim.gif',
      mimeType: 'image/gif',
    });
    expect(path.extname(gifItem.originalPath)).toBe('.gif');

    const avifBuf = await makePng(80, 60).then((b) => sharp(b).avif().toBuffer());
    const avifItem = await manager.addFileToJob(job.jobId, {
      buffer: avifBuf,
      filename: 'photo.avif',
      mimeType: 'image/avif',
    });
    expect(path.extname(avifItem.originalPath)).toBe('.avif');

    // Short-palette 8-bit BMP must decode cleanly without OOM or crash
    const bmpBuf = make8BitBmpWithShortPalette(16, 16);
    const bmpItem = await manager.addFileToJob(job.jobId, {
      buffer: bmpBuf,
      filename: 'short.bmp',
      mimeType: 'image/bmp',
    });
    expect(bmpItem.width).toBe(16);
    expect(bmpItem.height).toBe(16);
  });

  it('rejects encrypted PDFs with HTTP 400 and caps FlateDecode inflate against zip bombs', async () => {
    const job = await manager.createJob();

    // 1. Mock isEncrypted via PDFDocument.load spy to verify exact HTTP 400 rejection
    const origLoad = PDFDocument.load.bind(PDFDocument);
    const encDoc = await PDFDocument.create();
    encDoc.addPage([200, 200]);
    const validBytes = Buffer.from(await encDoc.save());

    const loadSpy = vi.spyOn(PDFDocument, 'load').mockImplementationOnce(async (data, opts) => {
      const doc = await origLoad(data, opts);
      Object.defineProperty(doc, 'isEncrypted', { value: true, configurable: true });
      return doc;
    });

    await expect(
      manager.addFileToJob(job.jobId, {
        buffer: validBytes,
        filename: 'locked.pdf',
        mimeType: 'application/pdf',
      }),
    ).rejects.toMatchObject({
      status: 400,
      message: expect.stringContaining('Password-protected PDFs are not supported'),
    });
    loadSpy.mockRestore();

    // 2. Single-page PDF in addPdfPagesToJob parses PDFDocument.load ONLY once
    const parseSpy = vi.spyOn(PDFDocument, 'load');
    const items = await manager.addPdfPagesToJob(job.jobId, validBytes, 'single.pdf');
    expect(items).toHaveLength(1);
    expect(parseSpy).toHaveBeenCalledTimes(1);
    parseSpy.mockRestore();

    // 3. FlateDecode zip-bomb > 64 MB is aborted safely by maxOutputLength and falls back without OOM
    const bombPdf = await PDFDocument.create();
    const bombPage = bombPdf.addPage([200, 200]);
    const hugeRaw = Buffer.alloc(65 * 1024 * 1024, 0xaa);
    const compressed = zlib.deflateSync(hugeRaw, { level: 1 });
    const stream = bombPdf.context.flateStream(compressed);
    stream.dict.set(PDFName.of('Type'), PDFName.of('XObject'));
    stream.dict.set(PDFName.of('Subtype'), PDFName.of('Image'));
    stream.dict.set(PDFName.of('Width'), PDFNumber.of(4000));
    stream.dict.set(PDFName.of('Height'), PDFNumber.of(4000));
    stream.dict.set(PDFName.of('ColorSpace'), PDFName.of('DeviceRGB'));
    stream.dict.set(PDFName.of('BitsPerComponent'), PDFNumber.of(8));
    // Override raw contents with already-deflated zip-bomb bytes
    const rawStream = bombPdf.context.stream(compressed, {
      Type: PDFName.of('XObject'),
      Subtype: PDFName.of('Image'),
      Filter: PDFName.of('FlateDecode'),
      Width: PDFNumber.of(4000),
      Height: PDFNumber.of(4000),
      ColorSpace: PDFName.of('DeviceRGB'),
      BitsPerComponent: PDFNumber.of(8),
    });
    const xobjRef = bombPdf.context.register(rawStream);
    const xobjs = bombPdf.context.obj({ Im1: xobjRef }) as PDFDict;
    bombPage.node.set(
      PDFName.of('Resources'),
      bombPdf.context.obj({ XObject: xobjs }),
    );
    const bombBytes = Buffer.from(await bombPdf.save());

    const inflateSpy = vi.spyOn(zlib, 'inflateSync');
    const bombItem = await manager.addFileToJob(job.jobId, {
      buffer: bombBytes,
      filename: 'bomb.pdf',
      mimeType: 'application/pdf',
    });
    expect(bombItem.sourceType).toBe('pdf');
    expect(inflateSpy).toHaveBeenCalledWith(
      expect.any(Buffer),
      expect.objectContaining({ maxOutputLength: 64 * 1024 * 1024 }),
    );
    inflateSpy.mockRestore();
  });

  it('reorders items without losing omitted items', async () => {
    const job = await manager.createJob();
    const buf = await makePng(100, 100);
    const a = await manager.addFileToJob(job.jobId, { buffer: buf, filename: 'a.png', mimeType: 'image/png' });
    const b = await manager.addFileToJob(job.jobId, { buffer: buf, filename: 'b.png', mimeType: 'image/png' });
    const c = await manager.addFileToJob(job.jobId, { buffer: buf, filename: 'c.png', mimeType: 'image/png' });

    const view = await manager.reorderItems(job.jobId, [c.itemId, 'nonexistent', c.itemId, a.itemId]);
    expect(view.items.map((i) => i.itemId)).toEqual([c.itemId, a.itemId, b.itemId]);
  });

  it('paginates Blob wipe, sweeps expired Blob jobs, writes tombstone, and propagates errors', async () => {
    const prevToken = process.env.BLOB_READ_WRITE_TOKEN;
    process.env.BLOB_READ_WRITE_TOKEN = 'test_blob_token';
    const blobTmp = await fs.mkdtemp(path.join(os.tmpdir(), 'docprint-blob-hard-'));
    const blobMgr = new JobManager({ tmpJobsDir: blobTmp, useBlob: true, ttlSeconds: 300 });
    await blobMgr.init(0);

    try {
      const job = await blobMgr.createJob();
      const expiredJobId = 'job_deadbeef12345678';
      const activeJobId = 'job_cafebabe12345678';

      // Seed expired + active jobs directly in Blob (simulating another cold-started container)
      blobState.store.set(`jobs/${expiredJobId}/meta.json`, {
        data: Buffer.from(
          JSON.stringify({
            jobId: expiredJobId,
            token: 't',
            createdAt: Date.now() - 10_000,
            expiresAt: Date.now() - 1_000,
            ttlSeconds: 300,
            qrUploadUrl: '',
            qrDataUrl: '',
            items: [],
            dirPath: '/tmp/x',
          }),
        ),
        contentType: 'application/json',
        uploadedAt: new Date(Date.now() - 10_000),
      });
      blobState.store.set(`jobs/${expiredJobId}/orig_1.png`, {
        data: Buffer.from('secret'),
        contentType: 'image/png',
        uploadedAt: new Date(Date.now() - 10_000),
      });
      blobState.store.set(`jobs/${activeJobId}/meta.json`, {
        data: Buffer.from(
          JSON.stringify({
            jobId: activeJobId,
            token: 't',
            createdAt: Date.now(),
            expiresAt: Date.now() + 60_000,
            ttlSeconds: 300,
            qrUploadUrl: '',
            qrDataUrl: '',
            items: [],
            dirPath: '/tmp/y',
          }),
        ),
        contentType: 'application/json',
        uploadedAt: new Date(),
      });

      blobState.pageSize = 1; // force multi-page cursor pagination
      const swept = await blobMgr.sweepExpiredJobs();
      expect(swept).toContain(expiredJobId);
      expect(swept).not.toContain(activeJobId);
      expect(blobState.store.has(`jobs/${expiredJobId}/meta.json`)).toBe(false);
      expect(blobState.store.has(`jobs/${expiredJobId}/orig_1.png`)).toBe(false);
      expect(blobState.store.has(`jobs/${activeJobId}/meta.json`)).toBe(true);
      expect(blobState.store.has(`tombstones/${expiredJobId}`)).toBe(true);

      // Tombstone prevents concurrent syncJob from resurrecting wiped job
      const staleRecord = {
        jobId: expiredJobId,
        token: 't',
        createdAt: Date.now(),
        expiresAt: Date.now() + 60_000,
        ttlSeconds: 300,
        qrUploadUrl: '',
        qrDataUrl: '',
        items: [],
        dirPath: blobMgr.getJobDir(expiredJobId),
      };
      await blobMgr.syncJob(staleRecord);
      expect(blobState.store.has(`jobs/${expiredJobId}/meta.json`)).toBe(false);

      // Missing blob in ensureItemFilesLocal must throw 404 (not silently swallowed!)
      const img = await makePng(64, 64);
      const item = await blobMgr.addFileToJob(job.jobId, {
        buffer: img,
        filename: 'missing.png',
        mimeType: 'image/png',
      });
      await fs.rm(item.originalPath, { force: true });
      blobState.store.delete(`jobs/${job.jobId}/${path.basename(item.originalPath)}`);
      const rec = blobMgr.getJob(job.jobId)!;
      await expect(blobMgr.ensureItemFilesLocal(rec, [item.itemId])).rejects.toMatchObject({
        status: 404,
      });

      // Blob delete failure is accurately reported via wipeJobDetailed and throws in wipeJob
      blobState.failDel = true;
      const detailed = await blobMgr.wipeJobDetailed(job.jobId);
      expect(detailed.warnings.length).toBeGreaterThan(0);
      expect(detailed.deletedBlobs).toBe(0);
      await expect(blobMgr.wipeJob(job.jobId)).rejects.toMatchObject({ status: 502 });
    } finally {
      await blobMgr.shutdown();
      await fs.rm(blobTmp, { recursive: true, force: true });
      if (prevToken === undefined) delete process.env.BLOB_READ_WRITE_TOKEN;
      else process.env.BLOB_READ_WRITE_TOKEN = prevToken;
    }
  });

  it('emits SSE item-added only AFTER syncJob uploads blobs for multi-page PDFs', async () => {
    const prevToken = process.env.BLOB_READ_WRITE_TOKEN;
    process.env.BLOB_READ_WRITE_TOKEN = 'test_blob_token';
    const blobTmp = await fs.mkdtemp(path.join(os.tmpdir(), 'docprint-blob-sse-'));
    const blobMgr = new JobManager({ tmpJobsDir: blobTmp, useBlob: true });
    await blobMgr.init(0);

    try {
      const job = await blobMgr.createJob();
      const events: string[] = [];
      blobState.putSpy.mockImplementation((pathname: string) => {
        if (pathname.endsWith('/meta.json')) events.push('blob-meta-synced');
      });
      const emitSpy = vi.spyOn(blobMgr, 'emitSse').mockImplementation((_j, ev) => {
        if (ev === 'item-added') events.push('sse-item-added');
      });

      const pdfDoc = await PDFDocument.create();
      pdfDoc.addPage([400, 500]).drawText('P1', { x: 20, y: 400 });
      pdfDoc.addPage([400, 500]).drawText('P2', { x: 20, y: 400 });
      const pdfBytes = Buffer.from(await pdfDoc.save());

      await blobMgr.addPdfPagesToJob(job.jobId, pdfBytes, 'two.pdf');
      const syncIdx = events.indexOf('blob-meta-synced');
      const firstSseIdx = events.indexOf('sse-item-added');
      expect(syncIdx).toBeGreaterThanOrEqual(0);
      expect(firstSseIdx).toBeGreaterThan(syncIdx);
      emitSpy.mockRestore();
    } finally {
      await blobMgr.shutdown();
      await fs.rm(blobTmp, { recursive: true, force: true });
      if (prevToken === undefined) delete process.env.BLOB_READ_WRITE_TOKEN;
      else process.env.BLOB_READ_WRITE_TOKEN = prevToken;
    }
  });
});

describe('SheetEngine Hardening (1:1 CR80, scalePercent, fold line, batch-pdf & receipts)', () => {
  let tmpRoot: string;
  let manager: JobManager;

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'docprint-se-hard-'));
    manager = new JobManager({ tmpJobsDir: tmpRoot });
    await manager.init(0);
  });

  afterEach(async () => {
    await manager.shutdown();
    await fs.rm(tmpRoot, { recursive: true, force: true });
  });

  it('locks id-fb-4x6 side-by-side to exact CR80 stacked portrait and aadhaar-pan-a4 to 85.60mm', async () => {
    const job = await manager.createJob();
    const card = await makePng(856, 540);
    const f = await manager.addFileToJob(job.jobId, { buffer: card, filename: 'f.png', mimeType: 'image/png', slot: 'front' });
    const b = await manager.addFileToJob(job.jobId, { buffer: card, filename: 'b.png', mimeType: 'image/png', slot: 'back' });

    const plan4x6 = computeSheetLayout(
      { preset: 'id-fb-4x6', paper: '4x6', format: 'pdf', pageLayout: 'side-by-side' },
      [f, b],
    );
    expect(plan4x6.orientation).toBe('portrait');
    expect(plan4x6.cells[0].wMm).toBeCloseTo(CR80_WIDTH_MM, 2);
    expect(plan4x6.cells[0].hMm).toBeCloseTo(CR80_HEIGHT_MM, 2);
    expect(plan4x6.cells[1].wMm).toBeCloseTo(CR80_WIDTH_MM, 2);
    expect(plan4x6.warnings?.[0]).toContain('85.60');

    const aadhaarA4 = computeSheetLayout(
      { preset: 'aadhaar-pan-a4', paper: 'A4', format: 'pdf' },
      [f, b],
    );
    expect(aadhaarA4.cells[0].wMm).toBeCloseTo(CR80_WIDTH_MM, 2);
    expect(aadhaarA4.cells[1].wMm).toBeCloseTo(CR80_WIDTH_MM, 2);

    // Narrow 4x6 aadhaar-pan-a4 must NOT clamp cell height up to 45mm past natural aspect
    const aadhaar4x6 = computeSheetLayout(
      { preset: 'aadhaar-pan-a4', paper: '4x6', format: 'pdf' },
      [f, b],
    );
    const naturalH = aadhaar4x6.cells[0].wMm * (540 / 856);
    expect(aadhaar4x6.cells[0].hMm).toBeCloseTo(naturalH, 2);
    expect(aadhaar4x6.cells[0].hMm).toBeLessThan(35);
  });

  it('applies scalePercent around sheet center and fixes PDF fold-line Y-sign flip', async () => {
    const job = await manager.createJob();
    const img = await makePng(800, 1000);
    const a = await manager.addFileToJob(job.jobId, { buffer: img, filename: 'a.png', mimeType: 'image/png' });
    const b = await manager.addFileToJob(job.jobId, { buffer: img, filename: 'b.png', mimeType: 'image/png' });

    const base = computeSheetLayout({ preset: 'id-fb-a4', format: 'pdf', scalePercent: 100 }, [a]);
    const scaled = computeSheetLayout({ preset: 'id-fb-a4', format: 'pdf', scalePercent: 105 }, [a]);
    expect(scaled.scalePercent).toBe(105);
    expect(scaled.cells[0].wMm).toBeCloseTo(base.cells[0].wMm * 1.05, 3);
    expect(scaled.cells[0].hMm).toBeCloseTo(base.cells[0].hMm * 1.05, 3);

    // Verify fold line Y coordinate in PDF content stream matches sheetHeightPt/2 - mmToPt(offsetYmm)
    const offsetYmm = 10;
    const jobRec = manager.getJob(job.jobId)!;
    const rendered = await renderSheetOutput(jobRec, {
      preset: 'doc-clean-a4',
      format: 'pdf',
      pageLayout: 'up-down',
      cutMarks: true,
      offsetYmm,
    });
    const pdfStr = rendered.buffer.toString('latin1');
    const loaded = await PDFDocument.load(rendered.buffer);
    const pageH = loaded.getPage(0).getSize().height;
    const expectedMidY = pageH / 2 - mmToPt(offsetYmm);
    const wrongMidY = pageH / 2 + mmToPt(offsetYmm);
    // Decode flate content stream to inspect actual vector dashed fold line Y coords
    const streamMatches = Array.from(pdfStr.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g));
    let decoded = '';
    for (const m of streamMatches) {
      try {
        decoded += zlib.inflateSync(Buffer.from(m[1], 'latin1')).toString('latin1');
      } catch {
        // skip non-flate streams (e.g. JPEG image stream)
      }
    }
    const dashLineMatch = /\[4 4\] 0 d\s+([\d.-]+)\s+([\d.-]+)\s+m\s+(?:[\d.-]+\s+[\d.-]+\s+m\s+)?([\d.-]+)\s+([\d.-]+)\s+l/.exec(decoded);
    expect(dashLineMatch).not.toBeNull();
    const actualMidY = Number(dashLineMatch![2]);
    expect(actualMidY).toBeCloseTo(expectedMidY, 2);
    expect(Math.abs(actualMidY - wrongMidY)).toBeGreaterThan(20);
    expect(b.itemId).toBeTruthy();
  });

  it('chunks collage batch-pdf by slot capacity, embeds JPEG q92, and preserves 4x6/5x7 on pack2UpPerSheet', async () => {
    const job = await manager.createJob();
    const imgs: Buffer[] = [];
    for (let i = 0; i < 6; i++) {
      // Noisy texture makes PNG huge vs JPEG q92 compact
      const raw = Buffer.alloc(600 * 400 * 3);
      for (let p = 0; p < raw.length; p++) raw[p] = (p * 37 + i * 53) & 0xff;
      const noisyPng = await sharp(raw, { raw: { width: 600, height: 400, channels: 3 } }).png().toBuffer();
      imgs.push(noisyPng);
      await manager.addFileToJob(job.jobId, {
        buffer: noisyPng,
        filename: `p${i}.png`,
        mimeType: 'image/png',
      });
    }
    const rec = manager.getJob(job.jobId)!;

    // 6 items into 4-grid collage -> 2 pages (4 + 2)
    const collageBatch = await renderSheetOutput(rec, {
      preset: 'collage',
      paper: '4x6',
      format: 'batch-pdf',
      collage: { template: '4-grid', orientation: 'portrait', gapMm: 3, bgColor: '#FFFFFF', fitMode: 'fill' },
    });
    expect(collageBatch.pageCount).toBe(2);
    expect(collageBatch.buffer.toString('latin1')).toContain('/DCTDecode');

    // pack2UpPerSheet preserves 4x6 and 5x7 paper sizes
    const pack4x6 = await renderSheetOutput(rec, {
      preset: 'doc-clean-a4',
      paper: '4x6',
      format: 'batch-pdf',
      pack2UpPerSheet: true,
    });
    expect(pack4x6.pageCount).toBe(3);
    expect(pack4x6.plan.paper).toBe('4x6');
    const doc4x6 = await PDFDocument.load(pack4x6.buffer);
    expect(doc4x6.getPage(0).getSize().width).toBeCloseTo(PAPER_SPECS['4x6'].heightPt, 1);
    expect(doc4x6.getPage(0).getSize().height).toBeCloseTo(PAPER_SPECS['4x6'].widthPt, 1);

    const pack5x7 = await renderSheetOutput(rec, {
      preset: 'doc-clean-a4',
      paper: '5x7',
      format: 'batch-pdf',
      pack2UpPerSheet: true,
    });
    expect(pack5x7.plan.paper).toBe('5x7');
    const doc5x7 = await PDFDocument.load(pack5x7.buffer);
    expect(doc5x7.getPage(0).getSize().width).toBeCloseTo(PAPER_SPECS['5x7'].heightPt, 1);
  }, 60_000);

  it('supports copies up to 50, wraps long 58mm receipt text, and maps currency to ISO 4217 in UPI URI', async () => {
    const qrSpy = vi.spyOn(QRCode, 'toBuffer');
    const pdfBuf = await generateThermalReceiptPdf({
      jobId: 'job_0123456789abcdef',
      widthMm: 58,
      preset: 'doc-clean-a4',
      copies: 35,
      pricing: { ...BASE_PRICING, currency: '$', docClean: 2 },
      settings: {
        shopName: 'Super Long Document Printing & Laminating Counter Express Shop',
        receiptSubtitle: 'Fast Laser Prints, Passport Photos & Scanning Services Daily',
        receiptFooter: 'Please verify copies before leaving the counter — auto-wiped',
        upiId: 'superlongmerchantbusinessaccountidentifier@okicicibank',
      },
    });
    expect(qrSpy).toHaveBeenCalledWith(expect.stringContaining('cu=USD'), expect.anything());
    qrSpy.mockRestore();
    const doc = await PDFDocument.load(pdfBuf);
    const size = doc.getPage(0).getSize();
    expect(size.width).toBeCloseTo(mmToPt(58), 1);
    // Dynamic height expanded to fit wrapped lines without clipping
    expect(size.height).toBeGreaterThan(mmToPt(148));

    // Verify billed total for 35 copies (35 * 2 = 70.00, NOT clamped to 20 -> 40.00)
    // pdf-lib encodes WinAnsi text operators as hex strings <...> Tj
    const raw = pdfBuf.toString('latin1');
    const matches = Array.from(raw.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g));
    let decoded = '';
    for (const m of matches) {
      try {
        decoded += zlib.inflateSync(Buffer.from(m[1], 'latin1')).toString('latin1');
      } catch {
        // skip binary image stream
      }
    }
    const decodedStrings = Array.from(decoded.matchAll(/<([0-9A-Fa-f]+)>\s*Tj/g))
      .map((m) => Buffer.from(m[1], 'hex').toString('latin1'))
      .join('\n');
    expect(decodedStrings).toContain('70.00');
    expect(decodedStrings).toContain('Qty 35');
    // Check that no drawn text line overflows past the right margin on 58mm roll
    expect(decodedStrings).toContain('...');
  });
});
