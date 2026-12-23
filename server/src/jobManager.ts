import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { del, get, list, put } from '@vercel/blob';
import type { Response } from 'express';
import { PDFDocument, PDFName, PDFRawStream, PDFDict, PDFNumber } from 'pdf-lib';
import QRCode from 'qrcode';
import sharp from 'sharp';
import { HttpError, type DpiStatus, type JobItem, type JobRecord, type PipelineRecipe } from './types.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const SERVER_ROOT = path.resolve(__dirname, '..');
export const DEFAULT_TMP_JOBS_DIR = process.env.VERCEL
  ? path.join(os.tmpdir(), 'docprint-tmp-jobs')
  : path.join(SERVER_ROOT, 'tmp-jobs');

export const DEFAULT_TTL_SECONDS = 30 * 60; // 30 minutes
export const PROXY_MAX_DIMENSION = 2048;
export const JOB_ID_REGEX = /^job_[a-f0-9]{8,32}$/;
const MAX_PDF_INFLATE_BYTES = 64 * 1024 * 1024;
const MAX_DECODED_PIXELS = 64_000_000;
const MAX_DECODED_DIM = 16_384;
const TOUCH_SYNC_DEBOUNCE_MS = 1_500;
const MAX_TOMBSTONES = 5_000;
const ENCRYPTED_PDF_MESSAGE =
  'Password-protected PDFs are not supported — please unlock the PDF first.';

export interface WipeJobResult {
  existed: boolean;
  deletedBlobs: number;
  warnings: string[];
}

export function isValidJobId(jobId: string): boolean {
  return typeof jobId === 'string' && JOB_ID_REGEX.test(jobId);
}

function safeBasename(filePath: string): string {
  const parts = filePath.split(/[\\/]/);
  return parts[parts.length - 1] || '';
}

function isPathWithinDir(candidatePath: string, baseDir: string): boolean {
  const resolvedBase = path.resolve(baseDir);
  const resolvedCandidate = path.resolve(candidatePath);
  const baseWithSep = resolvedBase.endsWith(path.sep) ? resolvedBase : `${resolvedBase}${path.sep}`;
  return resolvedCandidate.startsWith(baseWithSep);
}

function sanitizeSvgText(text: string): string {
  return text.replace(/[\x00-\x1F\x7F<>&"']/g, '');
}

export interface JobManagerOptions {
  tmpJobsDir?: string;
  ttlSeconds?: number;
  sweepIntervalMs?: number;
  useBlob?: boolean;
}

export interface PublicJobItem {
  itemId: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  width: number;
  height: number;
  slot: 'front' | 'back' | null;
  sourceType: 'image' | 'pdf';
  pageCount?: number;
  uploadedAt: string;
  proxyUrl: string;
  processedProxyUrl?: string;
  detectedQuad?: JobItem['detectedQuad'];
  detectedType?: JobItem['detectedType'];
  detectedRotate90?: JobItem['detectedRotate90'];
  effectiveDpi?: number;
  dpiStatus?: DpiStatus;
  aiNotes?: string[];
  lastRecipe?: PipelineRecipe;
  status: JobItem['status'];
}

export interface PublicJobView {
  jobId: string;
  jobToken: string;
  createdAt: string;
  expiresAt: string;
  ttlSeconds: number;
  ttlSecondsRemaining: number;
  qrUploadUrl: string;
  qrDataUrl: string;
  items: PublicJobItem[];
}

export function computeDpiStatus(effectiveDpi: number): DpiStatus {
  if (effectiveDpi >= 250) return 'ok';
  if (effectiveDpi >= 150) return 'warn';
  return 'low';
}

/**
 * Computes effective DPI given image pixel dimensions and target physical dimensions in inches.
 */
export function calculateEffectiveDpi(
  widthPx: number,
  heightPx: number,
  targetWidthIn = 8.27,
  targetHeightIn = 11.69,
): { effectiveDpi: number; dpiStatus: DpiStatus } {
  // Match orientation so landscape images against portrait paper aren't unfairly penalized
  const imgLong = Math.max(widthPx, heightPx);
  const imgShort = Math.min(widthPx, heightPx);
  const targetLong = Math.max(targetWidthIn, targetHeightIn);
  const targetShort = Math.min(targetWidthIn, targetHeightIn);

  const dpi = Math.round(Math.min(imgLong / targetLong, imgShort / targetShort));
  return {
    effectiveDpi: dpi,
    dpiStatus: computeDpiStatus(dpi),
  };
}

/**
 * Minimal pure-TS decoder for uncompressed 24-bit / 32-bit / 8-bit BMP buffers
 * in case libvips/sharp on Windows lacks BMP loader support.
 */
function decodeBmpToRaw(buffer: Buffer): { data: Buffer; width: number; height: number; channels: 3 | 4 } {
  if (buffer.length < 54 || buffer.toString('ascii', 0, 2) !== 'BM') {
    throw new Error('Invalid BMP header');
  }
  const pixelOffset = buffer.readUInt32LE(10);
  const dibSize = buffer.readUInt32LE(14);
  if (dibSize < 40) throw new Error('Unsupported BMP DIB header');

  const width = buffer.readInt32LE(18);
  const rawHeight = buffer.readInt32LE(22);
  const topDown = rawHeight < 0;
  const height = Math.abs(rawHeight);
  const bpp = buffer.readUInt16LE(28);
  const compression = buffer.readUInt32LE(30);

  if (
    width <= 0 ||
    height <= 0 ||
    width > MAX_DECODED_DIM ||
    height > MAX_DECODED_DIM ||
    width * height > MAX_DECODED_PIXELS ||
    (compression !== 0 && compression !== 3)
  ) {
    throw new Error(`Unsupported BMP format (bpp=${bpp}, compression=${compression})`);
  }
  if (bpp !== 24 && bpp !== 32 && bpp !== 8) {
    throw new Error(`Unsupported BMP bit depth: ${bpp}`);
  }

  const channels: 3 | 4 = bpp === 32 ? 4 : 3;
  const rowStride = Math.floor((bpp * width + 31) / 32) * 4;
  const out = Buffer.alloc(width * height * channels);

  // Palette for 8-bit BMP
  let paletteOffset = 14 + dibSize;
  if (compression === 3 && dibSize === 40) paletteOffset += 12;

  for (let y = 0; y < height; y++) {
    const srcY = topDown ? y : height - 1 - y;
    const rowStart = pixelOffset + srcY * rowStride;
    if (rowStart < 0 || rowStart + Math.ceil((width * bpp) / 8) > buffer.length) break;

    for (let x = 0; x < width; x++) {
      const dstIdx = (y * width + x) * channels;
      if (bpp === 24) {
        const srcIdx = rowStart + x * 3;
        if (srcIdx + 2 >= buffer.length) break;
        out[dstIdx] = buffer[srcIdx + 2]; // R
        out[dstIdx + 1] = buffer[srcIdx + 1]; // G
        out[dstIdx + 2] = buffer[srcIdx]; // B
      } else if (bpp === 32) {
        const srcIdx = rowStart + x * 4;
        if (srcIdx + 3 >= buffer.length) break;
        out[dstIdx] = buffer[srcIdx + 2];
        out[dstIdx + 1] = buffer[srcIdx + 1];
        out[dstIdx + 2] = buffer[srcIdx];
        out[dstIdx + 3] = buffer[srcIdx + 3] || 255;
      } else {
        const idx = buffer[rowStart + x];
        const palIdx = paletteOffset + idx * 4;
        if (palIdx >= 0 && palIdx + 2 < buffer.length) {
          out[dstIdx] = buffer[palIdx + 2];
          out[dstIdx + 1] = buffer[palIdx + 1];
          out[dstIdx + 2] = buffer[palIdx];
        } else {
          out[dstIdx] = idx;
          out[dstIdx + 1] = idx;
          out[dstIdx + 2] = idx;
        }
      }
    }
  }

  return { data: out, width, height, channels };
}

async function extractBestRasterFromXObjects(
  pdfDoc: PDFDocument,
  xobjDict: PDFDict | undefined,
): Promise<{ buffer: Buffer; width: number; height: number } | null> {
  if (!xobjDict) return null;
  let bestRaster: { buffer: Buffer; area: number; width: number; height: number } | null = null;

  for (const [, ref] of xobjDict.entries()) {
    const obj = pdfDoc.context.lookup(ref);
    if (!(obj instanceof PDFRawStream)) continue;
    const dict = obj.dict;
    const subtype = dict.get(PDFName.of('Subtype'));
    if (subtype !== PDFName.of('Image')) continue;

    const filter = dict.get(PDFName.of('Filter'));
    const wObj = dict.get(PDFName.of('Width'));
    const hObj = dict.get(PDFName.of('Height'));
    const imgW = wObj instanceof PDFNumber ? wObj.asNumber() : 0;
    const imgH = hObj instanceof PDFNumber ? hObj.asNumber() : 0;
    const area = imgW * imgH;
    if (imgW > MAX_DECODED_DIM || imgH > MAX_DECODED_DIM || area > MAX_DECODED_PIXELS) continue;

    if (filter === PDFName.of('DCTDecode')) {
      const rawBytes = Buffer.from(obj.contents);
      if (!bestRaster || area > bestRaster.area) {
        try {
          const { data, info } = await sharp(rawBytes, { limitInputPixels: MAX_DECODED_PIXELS })
            .png()
            .toBuffer({ resolveWithObject: true });
          bestRaster = {
            buffer: data,
            area: area || rawBytes.length,
            width: info.width,
            height: info.height,
          };
        } catch {
          // ignore malformed stream
        }
      }
    } else if (filter === PDFName.of('FlateDecode') && imgW > 0 && imgH > 0) {
      const decodeParms = dict.lookupMaybe(PDFName.of('DecodeParms'), PDFDict);
      const predictorObj = decodeParms?.get(PDFName.of('Predictor'));
      const predictor = predictorObj instanceof PDFNumber ? predictorObj.asNumber() : 1;
      if (predictor > 1) continue;

      try {
        const inflated = zlib.inflateSync(Buffer.from(obj.contents), {
          maxOutputLength: MAX_PDF_INFLATE_BYTES,
        });
        const cs = dict.get(PDFName.of('ColorSpace'));
        const isGray = cs === PDFName.of('DeviceGray');
        const channels = isGray ? 1 : 3;
        if (inflated.length >= imgW * imgH * channels) {
          const slice = inflated.subarray(0, imgW * imgH * channels);
          const pngBuf = await sharp(slice, {
            raw: { width: imgW, height: imgH, channels: channels as 1 | 3 },
            limitInputPixels: MAX_DECODED_PIXELS,
          })
            .png()
            .toBuffer();
          if (!bestRaster || area > bestRaster.area) {
            bestRaster = { buffer: pngBuf, area, width: imgW, height: imgH };
          }
        }
      } catch {
        // ignore unsupported predictors/colorspaces or zip-bomb payloads exceeding maxOutputLength
      }
    }
  }

  return bestRaster
    ? { buffer: bestRaster.buffer, width: bestRaster.width, height: bestRaster.height }
    : null;
}

async function rasterizePdfPage(
  pdfDoc: PDFDocument,
  pageIndex: number,
  pdfBuffer: Buffer,
  filename: string,
): Promise<{ pngBuffer: Buffer; width: number; height: number; pageCount: number }> {
  const pages = pdfDoc.getPages();
  const pageCount = pages.length || 1;
  const page = pages[pageIndex] ?? pages[0];
  const { width: ptW, height: ptH } = page
    ? page.getSize()
    : { width: 595.28, height: 841.89 };

  const targetW = Math.max(600, Math.min(3508, Math.round((ptW / 72) * 300)));
  const targetH = Math.max(600, Math.min(3508, Math.round((ptH / 72) * 300)));

  // Try page-scoped XObject image first
  const resources = page?.node.Resources();
  const xobjDict = resources?.lookupMaybe(PDFName.of('XObject'), PDFDict);
  let bestRaster = await extractBestRasterFromXObjects(pdfDoc, xobjDict);

  // If page 1 and no page-scoped image, fallback to document-wide image scan
  if (!bestRaster && pageIndex === 0) {
    let bestDocRaster: { buffer: Buffer; area: number; width: number; height: number } | null = null;
    for (const [, obj] of pdfDoc.context.enumerateIndirectObjects()) {
      if (obj instanceof PDFRawStream && obj.dict.get(PDFName.of('Subtype')) === PDFName.of('Image')) {
        const filter = obj.dict.get(PDFName.of('Filter'));
        const wObj = obj.dict.get(PDFName.of('Width'));
        const hObj = obj.dict.get(PDFName.of('Height'));
        const imgW = wObj instanceof PDFNumber ? wObj.asNumber() : 0;
        const imgH = hObj instanceof PDFNumber ? hObj.asNumber() : 0;
        const area = imgW * imgH;
        if (filter === PDFName.of('DCTDecode') && (!bestDocRaster || area > bestDocRaster.area)) {
          try {
            const { data, info } = await sharp(Buffer.from(obj.contents))
              .png()
              .toBuffer({ resolveWithObject: true });
            bestDocRaster = { buffer: data, area: area || obj.contents.length, width: info.width, height: info.height };
          } catch {
            // ignore
          }
        }
      }
    }
    if (bestDocRaster) {
      bestRaster = { buffer: bestDocRaster.buffer, width: bestDocRaster.width, height: bestDocRaster.height };
    }
  }

  if (bestRaster) {
    return {
      pngBuffer: bestRaster.buffer,
      width: bestRaster.width,
      height: bestRaster.height,
      pageCount,
    };
  }

  // Fallback for vector/text-only PDFs: render a crisp 300-DPI paper-white document raster
  const rawText = pdfBuffer.toString('latin1');
  const matches = Array.from(rawText.matchAll(/\(([^()]{2,80})\)\s*Tj/g))
    .map((m) => m[1].replace(/[^\x20-\x7E]/g, ' ').trim())
    .filter((t) => t.length >= 2)
    .slice(0, 18);

  const escapedName = sanitizeSvgText(filename);
  const linesXml = (matches.length > 0
    ? matches
    : [
        `Document: ${escapedName}`,
        `Page ${pageIndex + 1} of ${pageCount} | Size: ${Math.round((ptW / 72) * 25.4)} x ${Math.round((ptH / 72) * 25.4)} mm`,
        'Normalized at 300 DPI for DocPrint Studio Imposition',
      ]
  )
    .map(
      (line, idx) =>
        `<text x="160" y="${260 + idx * 84}" font-family="Arial, sans-serif" font-size="44" fill="#0f172a">${sanitizeSvgText(
          line,
        )}</text>`,
    )
    .join('\n');

  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="${targetW}" height="${targetH}" viewBox="0 0 ${targetW} ${targetH}">
      <rect width="100%" height="100%" fill="#ffffff"/>
      <rect x="72" y="72" width="${targetW - 144}" height="${targetH - 144}" fill="none" stroke="#e2e8f0" stroke-width="4"/>
      <text x="160" y="160" font-family="Arial, sans-serif" font-size="36" font-weight="bold" fill="#2563eb">PDF Page ${pageIndex + 1} of ${pageCount} (${escapedName})</text>
      ${linesXml}
    </svg>
  `;
  const pngBuffer = await sharp(Buffer.from(svg)).png().toBuffer();
  return { pngBuffer, width: targetW, height: targetH, pageCount };
}

async function loadSupportedPdfDocument(pdfBuffer: Buffer): Promise<PDFDocument> {
  let pdfDoc: PDFDocument;
  try {
    pdfDoc = await PDFDocument.load(pdfBuffer, { ignoreEncryption: true });
  } catch (err) {
    throw new HttpError(
      400,
      `Invalid or unreadable PDF file: ${err instanceof Error ? err.message : 'decode error'}`,
    );
  }
  if (pdfDoc.isEncrypted) {
    throw new HttpError(400, ENCRYPTED_PDF_MESSAGE);
  }
  return pdfDoc;
}

/**
 * Handles single-page PDF upload using pdf-lib.
 */
async function rasterizePdfUpload(
  pdfBuffer: Buffer,
  filename: string,
  preloadedPdfDoc?: PDFDocument,
): Promise<{ pngBuffer: Buffer; width: number; height: number; pageCount: number }> {
  const pdfDoc = preloadedPdfDoc ?? (await loadSupportedPdfDocument(pdfBuffer));
  if (pdfDoc.isEncrypted) {
    throw new HttpError(400, ENCRYPTED_PDF_MESSAGE);
  }
  return rasterizePdfPage(pdfDoc, 0, pdfBuffer, filename);
}

export class JobManager {
  private readonly jobs = new Map<string, JobRecord>();
  private readonly sseClients = new Map<string, Set<Response>>();
  private readonly wipedJobs = new Set<string>();
  private readonly touchSyncTimers = new Map<string, NodeJS.Timeout>();
  private readonly explicitUseBlob?: boolean;
  public readonly tmpJobsDir: string;
  public ttlSeconds: number;
  private sweepTimer: NodeJS.Timeout | null = null;

  constructor(options: JobManagerOptions = {}) {
    this.tmpJobsDir = options.tmpJobsDir ?? DEFAULT_TMP_JOBS_DIR;
    this.ttlSeconds = options.ttlSeconds ?? DEFAULT_TTL_SECONDS;
    this.explicitUseBlob = options.useBlob;
  }

  setDefaultTtlSeconds(ttlSeconds: number): void {
    this.ttlSeconds = Math.max(300, Math.min(7200, Math.round(ttlSeconds)));
  }

  private assertValidJobId(jobId: string): string {
    if (!isValidJobId(jobId)) {
      throw new HttpError(400, 'Invalid job ID');
    }
    return jobId;
  }

  getJobDir(jobId: string): string {
    this.assertValidJobId(jobId);
    const resolvedDir = path.resolve(this.tmpJobsDir, jobId);
    if (!isPathWithinDir(resolvedDir, this.tmpJobsDir)) {
      throw new HttpError(400, 'Invalid job ID');
    }
    return resolvedDir;
  }

  private markWiped(jobId: string): void {
    if (this.wipedJobs.size >= MAX_TOMBSTONES) {
      const oldest = this.wipedJobs.values().next().value;
      if (oldest) this.wipedJobs.delete(oldest);
    }
    this.wipedJobs.add(jobId);
  }

  private clearTouchSyncTimer(jobId: string): void {
    const existing = this.touchSyncTimers.get(jobId);
    if (existing) {
      clearTimeout(existing);
      this.touchSyncTimers.delete(jobId);
    }
  }

  private isBlobEnabled(): boolean {
    if (this.explicitUseBlob === false) return false;
    if (this.explicitUseBlob === true) return Boolean(process.env.BLOB_READ_WRITE_TOKEN);
    return Boolean(process.env.BLOB_READ_WRITE_TOKEN && process.env.VITEST !== 'true');
  }

  private blobKey(jobId: string, filename: string): string {
    this.assertValidJobId(jobId);
    const base = safeBasename(filename);
    if (!base || base === '.' || base === '..') {
      throw new HttpError(400, 'Invalid blob filename');
    }
    return `jobs/${jobId}/${base}`;
  }

  private tombstoneKey(jobId: string): string {
    this.assertValidJobId(jobId);
    return `tombstones/${jobId}`;
  }

  private async isBlobTombstoned(jobId: string): Promise<boolean> {
    if (!this.isBlobEnabled()) return false;
    if (this.wipedJobs.has(jobId)) return true;
    try {
      const res = await get(this.tombstoneKey(jobId), {
        access: 'private',
        useCache: false,
      });
      if (res && res.statusCode === 200) {
        this.markWiped(jobId);
        return true;
      }
    } catch {
      // treat missing/unreadable tombstone as not tombstoned
    }
    return false;
  }

  private async listAllBlobs(prefix: string): Promise<Array<{ url: string; pathname: string; uploadedAt?: Date }>> {
    const all: Array<{ url: string; pathname: string; uploadedAt?: Date }> = [];
    let cursor: string | undefined;
    for (let page = 0; page < 1000; page++) {
      const listed = await list(cursor ? { prefix, cursor } : { prefix });
      if (Array.isArray(listed.blobs)) {
        for (const b of listed.blobs) {
          all.push({
            url: b.url,
            pathname: (b as { pathname?: string }).pathname ?? b.url,
            uploadedAt: (b as { uploadedAt?: Date }).uploadedAt,
          });
        }
      }
      const hasMore = Boolean((listed as { hasMore?: boolean }).hasMore);
      const nextCursor = (listed as { cursor?: string }).cursor;
      if (!hasMore || !nextCursor || nextCursor === cursor) break;
      cursor = nextCursor;
    }
    return all;
  }

  private async syncFileToBlob(jobId: string, filePath: string): Promise<string> {
    const key = this.blobKey(jobId, safeBasename(filePath));
    if (!this.isBlobEnabled()) return key;
    const buffer = await fs.readFile(filePath);
    await put(key, buffer, {
      access: 'private',
      addRandomSuffix: false,
      allowOverwrite: true,
    });
    return key;
  }

  async syncJob(job: JobRecord, touchedPaths: string[] = []): Promise<void> {
    if (!this.isBlobEnabled() || job.wiped || this.wipedJobs.has(job.jobId)) return;
    if (await this.isBlobTombstoned(job.jobId)) {
      job.wiped = true;
      this.jobs.delete(job.jobId);
      return;
    }

    const uniquePaths = Array.from(new Set(touchedPaths.filter(Boolean)));
    let uploadedKeys: string[] = [];
    if (uniquePaths.length > 0) {
      uploadedKeys = await Promise.all(
        uniquePaths.map((filePath) => this.syncFileToBlob(job.jobId, filePath)),
      );
    }

    // Re-check tombstone before committing meta.json so a concurrent wipeJob cannot be resurrected
    if (job.wiped || this.wipedJobs.has(job.jobId) || (await this.isBlobTombstoned(job.jobId))) {
      job.wiped = true;
      this.jobs.delete(job.jobId);
      if (uploadedKeys.length > 0) {
        await del(uploadedKeys).catch(() => undefined);
      }
      return;
    }

    await put(this.blobKey(job.jobId, 'meta.json'), JSON.stringify(job), {
      access: 'private',
      addRandomSuffix: false,
      allowOverwrite: true,
      contentType: 'application/json',
    });
  }

  async ensureFileLocal(jobId: string, filePath: string): Promise<void> {
    const jobDir = this.getJobDir(jobId);
    const base = safeBasename(filePath);
    const resolvedPath = path.resolve(jobDir, base);
    if (!isPathWithinDir(resolvedPath, jobDir)) {
      throw new HttpError(400, 'Invalid file path');
    }
    try {
      await fs.access(resolvedPath);
      return;
    } catch {
      // Missing in this container's /tmp; hydrate from private Blob if enabled
    }
    if (!this.isBlobEnabled()) {
      throw new HttpError(404, 'File not found');
    }
    let result: Awaited<ReturnType<typeof get>>;
    try {
      result = await get(this.blobKey(jobId, base), {
        access: 'private',
        useCache: false,
      });
    } catch (err) {
      throw new HttpError(
        503,
        `Temporary storage error while retrieving file: ${err instanceof Error ? err.message : 'storage error'}`,
      );
    }
    if (!result || result.statusCode !== 200 || !result.stream) {
      throw new HttpError(404, 'File not found or expired');
    }
    const buf = Buffer.from(await new Response(result.stream).arrayBuffer());
    await fs.mkdir(jobDir, { recursive: true });
    await fs.writeFile(resolvedPath, buf);
  }

  async ensureItemFilesLocal(job: JobRecord, itemIds?: string[]): Promise<void> {
    if (!this.isBlobEnabled()) return;
    const jobDir = this.getJobDir(job.jobId);
    await fs.mkdir(jobDir, { recursive: true });
    const targets =
      itemIds && itemIds.length > 0
        ? job.items.filter((i) => itemIds.includes(i.itemId))
        : job.items;
    const paths = targets.flatMap((i) =>
      [i.originalPath, i.proxyPath, i.processedPath, i.processedProxyPath].filter(
        (p): p is string => Boolean(p),
      ),
    );
    await Promise.all(paths.map((p) => this.ensureFileLocal(job.jobId, p)));
  }

  async ensureJob(jobId: string): Promise<JobRecord | undefined> {
    if (!isValidJobId(jobId)) {
      return undefined;
    }
    if (this.wipedJobs.has(jobId)) {
      return undefined;
    }
    if (!this.isBlobEnabled()) {
      return this.getJob(jobId);
    }

    const cached = this.jobs.get(jobId);
    if (cached?.wiped) return undefined;

    if (await this.isBlobTombstoned(jobId)) {
      this.jobs.delete(jobId);
      return undefined;
    }

    let result: Awaited<ReturnType<typeof get>>;
    try {
      result = await get(this.blobKey(jobId, 'meta.json'), {
        access: 'private',
        useCache: false,
      });
    } catch {
      return undefined;
    }
    if (!result || result.statusCode !== 200 || !result.stream) {
      this.jobs.delete(jobId);
      return undefined;
    }

    const raw = await new Response(result.stream).text();
    const record = JSON.parse(raw) as JobRecord;
    if (!record || record.wiped || Date.now() >= record.expiresAt) {
      void this.wipeJob(jobId).catch(() => undefined);
      return undefined;
    }

    const dirPath = this.getJobDir(jobId);
    record.dirPath = dirPath;
    for (const item of record.items) {
      if (item.originalPath) item.originalPath = path.join(dirPath, safeBasename(item.originalPath));
      if (item.proxyPath) item.proxyPath = path.join(dirPath, safeBasename(item.proxyPath));
      if (item.processedPath) item.processedPath = path.join(dirPath, safeBasename(item.processedPath));
      if (item.processedProxyPath) {
        item.processedProxyPath = path.join(dirPath, safeBasename(item.processedProxyPath));
      }
    }
    await fs.mkdir(dirPath, { recursive: true });
    this.jobs.set(jobId, record);
    return record;
  }

  async ensurePublicJob(jobId: string): Promise<PublicJobView | undefined> {
    const job = await this.ensureJob(jobId);
    return job ? this.toPublicView(job) : undefined;
  }

  async verifyUploadTokenAsync(jobId: string, token?: string): Promise<boolean> {
    await this.ensureJob(jobId);
    return this.verifyUploadToken(jobId, token);
  }

  async init(sweepIntervalMs = 60_000): Promise<void> {
    await fs.mkdir(this.tmpJobsDir, { recursive: true });
    await this.cleanupOrphans();
    if (sweepIntervalMs > 0) {
      this.sweepTimer = setInterval(() => {
        void this.sweepExpiredJobs();
      }, sweepIntervalMs);
      this.sweepTimer.unref();
    }
  }

  async shutdown(): Promise<void> {
    if (this.sweepTimer) {
      clearInterval(this.sweepTimer);
      this.sweepTimer = null;
    }
    for (const timer of this.touchSyncTimers.values()) {
      clearTimeout(timer);
    }
    this.touchSyncTimers.clear();
    for (const clients of this.sseClients.values()) {
      for (const res of clients) {
        try {
          res.end();
        } catch {
          // ignore
        }
      }
    }
    this.sseClients.clear();
  }

  /**
   * Startup orphan cleanup: removes any leftover temp job directories from previous runs.
   */
  async cleanupOrphans(): Promise<number> {
    let removed = 0;
    try {
      const entries = await fs.readdir(this.tmpJobsDir, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.isDirectory()) {
          const fullPath = path.join(this.tmpJobsDir, entry.name);
          if (!this.jobs.has(entry.name)) {
            await fs.rm(fullPath, { recursive: true, force: true });
            removed++;
          }
        }
      }
    } catch {
      // ignore if dir does not exist yet
    }
    return removed;
  }

  async sweepExpiredJobs(now = Date.now()): Promise<string[]> {
    const expiredSet = new Set<string>();
    for (const [jobId, job] of this.jobs.entries()) {
      if (now >= job.expiresAt) {
        expiredSet.add(jobId);
      }
    }

    for (const jobId of expiredSet) {
      try {
        await this.wipeJobDetailed(jobId);
      } catch {
        // continue sweeping other expired jobs
      }
    }

    if (this.isBlobEnabled()) {
      try {
        const blobs = await this.listAllBlobs('jobs/');
        const metaKeys = new Map<string, string>();
        const jobNewestUpload = new Map<string, number>();

        for (const blob of blobs) {
          const match = /^jobs\/(job_[a-f0-9]{8,32})\/([^/]+)$/.exec(blob.pathname);
          if (!match) continue;
          const [, blobJobId, filename] = match;
          if (expiredSet.has(blobJobId)) continue;
          const uploadedMs = blob.uploadedAt ? new Date(blob.uploadedAt).getTime() : 0;
          const prevNewest = jobNewestUpload.get(blobJobId) ?? 0;
          if (uploadedMs > prevNewest) jobNewestUpload.set(blobJobId, uploadedMs);
          if (filename === 'meta.json') {
            metaKeys.set(blobJobId, blob.pathname);
          }
        }

        for (const [blobJobId, metaKey] of metaKeys.entries()) {
          try {
            const res = await get(metaKey, { access: 'private', useCache: false });
            if (!res || res.statusCode !== 200 || !res.stream) continue;
            const raw = await new Response(res.stream).text();
            const record = JSON.parse(raw) as JobRecord;
            if (!record || record.wiped || now >= record.expiresAt) {
              expiredSet.add(blobJobId);
              await this.wipeJobDetailed(blobJobId);
            }
          } catch {
            // skip unreadable meta entry so sweep continues
          }
        }

        // Sweep orphan blob job prefixes that have no meta.json and are older than TTL
        for (const [blobJobId, newestMs] of jobNewestUpload.entries()) {
          if (metaKeys.has(blobJobId) || expiredSet.has(blobJobId)) continue;
          if (newestMs > 0 && now - newestMs >= this.ttlSeconds * 1000) {
            expiredSet.add(blobJobId);
            await this.wipeJobDetailed(blobJobId).catch(() => undefined);
          }
        }
      } catch {
        // tolerate list failures during periodic sweep
      }
    }

    return Array.from(expiredSet);
  }

  async createJob(baseUrl = ''): Promise<PublicJobView> {
    const jobId = `job_${crypto.randomBytes(8).toString('hex')}`;
    const token = crypto.randomBytes(16).toString('hex');
    const createdAt = Date.now();
    const expiresAt = createdAt + this.ttlSeconds * 1000;
    const dirPath = this.getJobDir(jobId);

    await fs.mkdir(dirPath, { recursive: true });

    const normalizedBase = baseUrl.replace(/\/+$/, '');
    const relativePath = `/mobile-upload/${jobId}?token=${token}`;
    const qrUploadUrl = normalizedBase ? `${normalizedBase}${relativePath}` : relativePath;
    const qrDataUrl = await QRCode.toDataURL(qrUploadUrl, {
      width: 280,
      margin: 2,
      color: { dark: '#0f172a', light: '#ffffff' },
    });

    const record: JobRecord = {
      jobId,
      token,
      createdAt,
      expiresAt,
      ttlSeconds: this.ttlSeconds,
      qrUploadUrl,
      qrDataUrl,
      items: [],
      dirPath,
    };

    this.jobs.set(jobId, record);
    await this.syncJob(record);
    return this.toPublicView(record);
  }

  getJob(jobId: string): JobRecord | undefined {
    if (!isValidJobId(jobId) || this.wipedJobs.has(jobId)) return undefined;
    const job = this.jobs.get(jobId);
    if (!job || job.wiped) return undefined;
    if (Date.now() >= job.expiresAt) {
      void this.wipeJob(jobId).catch(() => undefined);
      return undefined;
    }
    return job;
  }

  getPublicJob(jobId: string): PublicJobView | undefined {
    const job = this.getJob(jobId);
    if (!job) return undefined;
    return this.toPublicView(job);
  }

  verifyUploadToken(jobId: string, token?: string): boolean {
    if (!isValidJobId(jobId) || !token) return false;
    const job = this.getJob(jobId);
    if (!job) return false;
    const expected = Buffer.from(job.token);
    const actual = Buffer.from(token);
    if (expected.length !== actual.length) return false;
    return crypto.timingSafeEqual(expected, actual);
  }

  touchJob(jobId: string): void {
    if (!isValidJobId(jobId) || this.wipedJobs.has(jobId)) return;
    const job = this.jobs.get(jobId);
    if (!job || job.wiped) return;
    job.expiresAt = Date.now() + job.ttlSeconds * 1000;
    if (this.isBlobEnabled()) {
      this.clearTouchSyncTimer(jobId);
      const timer = setTimeout(() => {
        this.touchSyncTimers.delete(jobId);
        if (!job.wiped && !this.wipedJobs.has(jobId)) {
          void this.syncJob(job).catch(() => undefined);
        }
      }, TOUCH_SYNC_DEBOUNCE_MS);
      timer.unref();
      this.touchSyncTimers.set(jobId, timer);
    }
  }

  async addFileToJob(
    jobId: string,
    input: {
      buffer: Buffer;
      filename: string;
      mimeType: string;
      slot?: 'front' | 'back' | null;
    },
  ): Promise<JobItem> {
    return this.addFileToJobInternal(jobId, input);
  }

  private async addFileToJobInternal(
    jobId: string,
    input: {
      buffer: Buffer;
      filename: string;
      mimeType: string;
      slot?: 'front' | 'back' | null;
    },
    preloadedPdfDoc?: PDFDocument,
  ): Promise<JobItem> {
    const job = await this.ensureJob(jobId);
    if (!job) {
      throw new HttpError(404, 'Job not found or expired');
    }

    this.touchJob(jobId);
    const itemId = `itm_${crypto.randomBytes(4).toString('hex')}`;
    const ext = path.extname(input.filename || '').toLowerCase() || '.bin';
    const isPdf = input.mimeType === 'application/pdf' || ext === '.pdf';
    const isBmp = input.mimeType === 'image/bmp' || input.mimeType === 'image/x-ms-bmp' || ext === '.bmp';

    const safeExt = isPdf
      ? '.pdf'
      : ['.jpg', '.jpeg', '.png', '.webp', '.avif', '.gif', '.tif', '.tiff', '.bmp'].includes(ext)
        ? ext
        : '.png';
    const originalPath = path.join(job.dirPath, `orig_${itemId}${safeExt}`);
    if (job.wiped || this.wipedJobs.has(jobId)) {
      throw new HttpError(404, 'Job was wiped');
    }
    try {
      await fs.writeFile(originalPath, input.buffer);
    } catch {
      if (job.wiped || this.wipedJobs.has(jobId)) throw new HttpError(404, 'Job was wiped');
      throw new HttpError(500, 'Failed to write uploaded file');
    }

    let normalizedPngBuffer: Buffer;
    let width: number;
    let height: number;
    let pageCount: number | undefined;
    let sourceType: 'image' | 'pdf' = 'image';

    if (isPdf) {
      sourceType = 'pdf';
      try {
        const pdfResult = await rasterizePdfUpload(input.buffer, input.filename, preloadedPdfDoc);
        normalizedPngBuffer = pdfResult.pngBuffer;
        width = pdfResult.width;
        height = pdfResult.height;
        pageCount = pdfResult.pageCount;
      } catch (err) {
        await fs.rm(originalPath, { force: true }).catch(() => undefined);
        if (err instanceof HttpError) throw err;
        throw new HttpError(
          400,
          `Invalid or unreadable PDF file: ${err instanceof Error ? err.message : 'decode error'}`,
        );
      }
      // Remove any intermediate orig_*.png; normalized raster is written directly to src_${itemId}.png
      const rasterOrigPath = path.join(job.dirPath, `orig_${itemId}.png`);
      await fs.rm(rasterOrigPath, { force: true }).catch(() => undefined);
    } else {
      let workingBuffer = input.buffer;
      if (isBmp) {
        try {
          await sharp(workingBuffer).metadata();
        } catch {
          try {
            const decoded = decodeBmpToRaw(workingBuffer);
            workingBuffer = await sharp(decoded.data, {
              raw: { width: decoded.width, height: decoded.height, channels: decoded.channels },
            })
              .png()
              .toBuffer();
          } catch (err) {
            await fs.rm(originalPath, { force: true }).catch(() => undefined);
            throw new HttpError(
              400,
              `Corrupt or unsupported BMP image: ${err instanceof Error ? err.message : 'decode error'}`,
            );
          }
        }
      }

      try {
        const rotated = sharp(workingBuffer).rotate().toColorspace('srgb');
        const { data, info } = await rotated.png().toBuffer({ resolveWithObject: true });
        normalizedPngBuffer = data;
        width = info.width;
        height = info.height;
      } catch (err) {
        await fs.rm(originalPath, { force: true }).catch(() => undefined);
        throw new HttpError(
          400,
          `Corrupt or unsupported image file: ${err instanceof Error ? err.message : 'decode error'}`,
        );
      }
    }

    if (job.wiped) {
      await fs.rm(job.dirPath, { recursive: true, force: true }).catch(() => undefined);
      throw new HttpError(404, 'Job was wiped');
    }

    // Generate <= 2048px proxy
    const proxyPath = path.join(job.dirPath, `proxy_${itemId}.jpg`);
    try {
      await sharp(normalizedPngBuffer)
        .resize({
          width: PROXY_MAX_DIMENSION,
          height: PROXY_MAX_DIMENSION,
          fit: 'inside',
          withoutEnlargement: true,
        })
        .flatten({ background: '#ffffff' })
        .jpeg({ quality: 92 })
        .toFile(proxyPath);

      // If PDF or BMP, store normalized source path for fast processing
      const processSourcePath =
        isPdf || isBmp ? path.join(job.dirPath, `src_${itemId}.png`) : originalPath;
      if (isPdf || isBmp) {
        await fs.writeFile(processSourcePath, normalizedPngBuffer);
      }

      if (job.wiped) {
        await fs.rm(job.dirPath, { recursive: true, force: true }).catch(() => undefined);
        throw new HttpError(404, 'Job was wiped');
      }

      const { effectiveDpi, dpiStatus } = calculateEffectiveDpi(width, height);

      const item: JobItem = {
        itemId,
        filename: input.filename || `${itemId}${safeExt}`,
        mimeType: input.mimeType || 'application/octet-stream',
        sizeBytes: input.buffer.length,
        width,
        height,
        slot: input.slot ?? null,
        sourceType,
        pageCount,
        uploadedAt: new Date().toISOString(),
        originalPath: processSourcePath,
        proxyPath,
        proxyUrl: `/api/jobs/${jobId}/items/${itemId}/proxy`,
        effectiveDpi,
        dpiStatus,
        status: 'ready',
      };

      // If slot is assigned ('front' or 'back'), clear same slot on previous item if desired or keep explicit
      if (item.slot) {
        for (const existing of job.items) {
          if (existing.slot === item.slot) {
            existing.slot = null;
          }
        }
      }

      job.items.push(item);
      await this.syncJob(job, [item.originalPath, item.proxyPath]);
      this.emitSse(jobId, 'item-added', {
        jobId,
        item: this.toPublicItem(item),
      });

      return item;
    } catch (err) {
      if (job.wiped) {
        await fs.rm(job.dirPath, { recursive: true, force: true }).catch(() => undefined);
        throw new HttpError(404, 'Job was wiped');
      }
      throw err;
    }
  }

  /**
   * Extracts up to 20 pages of an uploaded PDF into separate JobItems (`<name> [p1/N]`, etc.).
   */
  async addPdfPagesToJob(
    jobId: string,
    pdfBuffer: Buffer,
    filename: string,
    slot?: 'front' | 'back' | null,
  ): Promise<JobItem[]> {
    const job = await this.ensureJob(jobId);
    if (!job) {
      throw new HttpError(404, 'Job not found or expired');
    }

    const pdfDoc = await loadSupportedPdfDocument(pdfBuffer);

    const totalPages = Math.max(1, pdfDoc.getPages().length);
    const pagesToExtract = Math.min(20, totalPages);

    if (pagesToExtract === 1) {
      const single = await this.addFileToJobInternal(
        jobId,
        {
          buffer: pdfBuffer,
          filename,
          mimeType: 'application/pdf',
          slot,
        },
        pdfDoc,
      );
      return [single];
    }

    this.touchJob(jobId);
    const created: JobItem[] = [];
    for (let i = 0; i < pagesToExtract; i++) {
      if (job.wiped || this.wipedJobs.has(jobId)) {
        throw new HttpError(404, 'Job was wiped');
      }
      const { pngBuffer, width, height } = await rasterizePdfPage(
        pdfDoc,
        i,
        pdfBuffer,
        filename,
      );
      if (job.wiped || this.wipedJobs.has(jobId)) {
        throw new HttpError(404, 'Job was wiped');
      }
      const itemId = `itm_${crypto.randomBytes(4).toString('hex')}`;
      const pageLabel = `${filename} [p${i + 1}/${totalPages}]`;
      const srcPath = path.join(job.dirPath, `src_${itemId}.png`);
      const proxyPath = path.join(job.dirPath, `proxy_${itemId}.jpg`);
      try {
        await fs.writeFile(srcPath, pngBuffer);
        await sharp(pngBuffer)
          .resize({
            width: PROXY_MAX_DIMENSION,
            height: PROXY_MAX_DIMENSION,
            fit: 'inside',
            withoutEnlargement: true,
          })
          .flatten({ background: '#ffffff' })
          .jpeg({ quality: 92 })
          .toFile(proxyPath);
      } catch (err) {
        if (job.wiped || this.wipedJobs.has(jobId)) {
          await fs.rm(job.dirPath, { recursive: true, force: true }).catch(() => undefined);
          throw new HttpError(404, 'Job was wiped');
        }
        throw err;
      }
      if (job.wiped || this.wipedJobs.has(jobId)) {
        await fs.rm(job.dirPath, { recursive: true, force: true }).catch(() => undefined);
        throw new HttpError(404, 'Job was wiped');
      }

      const { effectiveDpi, dpiStatus } = calculateEffectiveDpi(width, height);
      const itemSlot = i === 0 ? (slot ?? null) : null;
      if (itemSlot) {
        for (const existing of job.items) {
          if (existing.slot === itemSlot) existing.slot = null;
        }
      }

      const item: JobItem = {
        itemId,
        filename: pageLabel,
        mimeType: 'application/pdf',
        sizeBytes: pngBuffer.length,
        width,
        height,
        slot: itemSlot,
        sourceType: 'pdf',
        pageCount: totalPages,
        uploadedAt: new Date().toISOString(),
        originalPath: srcPath,
        proxyPath,
        proxyUrl: `/api/jobs/${jobId}/items/${itemId}/proxy`,
        effectiveDpi,
        dpiStatus,
        status: 'ready',
      };

      job.items.push(item);
      created.push(item);
    }

    if (created.length > 0) {
      const touched = created.flatMap((i) => [i.originalPath, i.proxyPath]);
      await this.syncJob(job, touched);
      for (const item of created) {
        this.emitSse(jobId, 'item-added', { jobId, item: this.toPublicItem(item) });
      }
    }
    return created;
  }

  async reorderItems(jobId: string, itemIds: string[]): Promise<PublicJobView> {
    const job = await this.ensureJob(jobId);
    if (!job) {
      throw new HttpError(404, 'Job not found or expired');
    }

    const byId = new Map(job.items.map((item) => [item.itemId, item]));
    const seen = new Set<string>();
    const reordered: JobItem[] = [];

    for (const id of itemIds) {
      if (seen.has(id)) continue;
      const item = byId.get(id);
      if (item) {
        seen.add(id);
        reordered.push(item);
      }
    }
    for (const item of job.items) {
      if (!seen.has(item.itemId)) {
        reordered.push(item);
      }
    }

    job.items = reordered;
    this.touchJob(jobId);
    await this.syncJob(job);
    this.emitSse(jobId, 'items-reordered', {
      jobId,
      itemIds: job.items.map((i) => i.itemId),
    });
    return this.toPublicView(job);
  }

  async updateItemSlot(jobId: string, itemId: string, slot: 'front' | 'back' | null): Promise<JobItem | undefined> {
    const job = await this.ensureJob(jobId);
    if (!job) return undefined;
    const item = job.items.find((i) => i.itemId === itemId);
    if (!item) return undefined;

    if (slot) {
      for (const existing of job.items) {
        if (existing.itemId !== itemId && existing.slot === slot) {
          existing.slot = null;
        }
      }
    }
    item.slot = slot;
    this.touchJob(jobId);
    await this.syncJob(job);
    this.emitSse(jobId, 'item-updated', { jobId, item: this.toPublicItem(item) });
    return item;
  }

  async removeItem(jobId: string, itemId: string): Promise<boolean> {
    const job = await this.ensureJob(jobId);
    if (!job) return false;
    const idx = job.items.findIndex((i) => i.itemId === itemId);
    if (idx === -1) return false;
    const [removed] = job.items.splice(idx, 1);

    const trackedPaths = [
      removed.originalPath,
      removed.proxyPath,
      removed.processedPath,
      removed.processedProxyPath,
    ].filter((p): p is string => Boolean(p));

    const pathSet = new Set<string>(trackedPaths);
    const origPrefix = `orig_${itemId}.`;
    try {
      const entries = await fs.readdir(job.dirPath);
      for (const entry of entries) {
        if (entry.startsWith(origPrefix)) {
          pathSet.add(path.join(job.dirPath, entry));
        }
      }
    } catch {
      // ignore if dir missing
    }

    const allPaths = Array.from(pathSet);
    await Promise.all(allPaths.map((p) => fs.rm(p, { force: true }).catch(() => undefined)));
    if (this.isBlobEnabled()) {
      const keysToDelete = new Set(allPaths.map((p) => this.blobKey(jobId, safeBasename(p))));
      try {
        const origBlobs = await this.listAllBlobs(`jobs/${jobId}/${origPrefix}`);
        for (const b of origBlobs) keysToDelete.add(b.url);
      } catch {
        // continue with tracked keys
      }
      await del(Array.from(keysToDelete)).catch(() => undefined);
      await this.syncJob(job);
    }
    this.emitSse(jobId, 'item-removed', { jobId, itemId });
    return true;
  }

  async wipeJobDetailed(jobId: string): Promise<WipeJobResult> {
    this.assertValidJobId(jobId);
    this.clearTouchSyncTimer(jobId);
    const job = this.jobs.get(jobId);
    if (job) {
      job.wiped = true;
    }
    this.markWiped(jobId);
    const dirPath = job?.dirPath ?? this.getJobDir(jobId);
    this.jobs.delete(jobId);

    this.emitSse(jobId, 'job-wiped', { jobId });
    const clients = this.sseClients.get(jobId);
    if (clients) {
      for (const res of clients) {
        try {
          res.end();
        } catch {
          // ignore
        }
      }
      this.sseClients.delete(jobId);
    }

    let existed = Boolean(job);
    try {
      await fs.access(dirPath);
      existed = true;
    } catch {
      // dir doesn't exist
    }

    await fs.rm(dirPath, { recursive: true, force: true });

    let deletedBlobs = 0;
    const warnings: string[] = [];

    if (this.isBlobEnabled()) {
      // Write tombstone first so concurrent syncJob calls on other containers abort immediately
      try {
        await put(this.tombstoneKey(jobId), JSON.stringify({ jobId, wipedAt: Date.now() }), {
          access: 'private',
          addRandomSuffix: false,
          allowOverwrite: true,
          contentType: 'application/json',
        });
      } catch (err) {
        warnings.push(
          `Failed to write wipe tombstone: ${err instanceof Error ? err.message : 'blob error'}`,
        );
      }

      try {
        const listed = await this.listAllBlobs(`jobs/${jobId}/`);
        if (listed.length > 0) {
          existed = true;
          const urls = listed.map((b) => b.url);
          const chunkSize = 100;
          for (let i = 0; i < urls.length; i += chunkSize) {
            const chunk = urls.slice(i, i + chunkSize);
            try {
              await del(chunk);
              deletedBlobs += chunk.length;
            } catch (err) {
              warnings.push(
                `Failed to delete ${chunk.length} blob(s): ${err instanceof Error ? err.message : 'blob error'}`,
              );
            }
          }
        }
      } catch (err) {
        warnings.push(
          `Failed to list job blobs: ${err instanceof Error ? err.message : 'blob error'}`,
        );
      }
    }

    return { existed, deletedBlobs, warnings };
  }

  async wipeJob(jobId: string): Promise<boolean> {
    const result = await this.wipeJobDetailed(jobId);
    if (result.warnings.length > 0) {
      throw new HttpError(502, `Job wipe incomplete: ${result.warnings.join('; ')}`);
    }
    return result.existed;
  }

  registerSseClient(jobId: string, res: Response): () => void {
    let set = this.sseClients.get(jobId);
    if (!set) {
      set = new Set();
      this.sseClients.set(jobId, set);
    }
    set.add(res);

    return () => {
      const clients = this.sseClients.get(jobId);
      if (clients) {
        clients.delete(res);
        if (clients.size === 0) {
          this.sseClients.delete(jobId);
        }
      }
    };
  }

  emitSse(jobId: string, event: string, payload: unknown): void {
    const clients = this.sseClients.get(jobId);
    if (!clients || clients.size === 0) return;
    const data = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const res of clients) {
      try {
        res.write(data);
      } catch {
        clients.delete(res);
      }
    }
  }

  toPublicItem(item: JobItem): PublicJobItem {
    return {
      itemId: item.itemId,
      filename: item.filename,
      mimeType: item.mimeType,
      sizeBytes: item.sizeBytes,
      width: item.width,
      height: item.height,
      slot: item.slot ?? null,
      sourceType: item.sourceType,
      pageCount: item.pageCount,
      uploadedAt: item.uploadedAt,
      proxyUrl: item.proxyUrl,
      processedProxyUrl: item.processedProxyUrl,
      detectedQuad: item.detectedQuad,
      detectedType: item.detectedType,
      detectedRotate90: item.detectedRotate90,
      effectiveDpi: item.effectiveDpi,
      dpiStatus: item.dpiStatus,
      aiNotes: item.aiNotes,
      lastRecipe: item.lastRecipe,
      status: item.status,
    };
  }

  toPublicView(job: JobRecord): PublicJobView {
    const ttlSecondsRemaining = Math.max(0, Math.round((job.expiresAt - Date.now()) / 1000));
    return {
      jobId: job.jobId,
      jobToken: job.token,
      createdAt: new Date(job.createdAt).toISOString(),
      expiresAt: new Date(job.expiresAt).toISOString(),
      ttlSeconds: job.ttlSeconds,
      ttlSecondsRemaining,
      qrUploadUrl: job.qrUploadUrl,
      qrDataUrl: job.qrDataUrl,
      items: job.items.map((i) => this.toPublicItem(i)),
    };
  }
}
