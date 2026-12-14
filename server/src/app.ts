import { execFile } from 'node:child_process';
import fs from 'node:fs';
import fsPromises from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import {
  getConfiguredAiProviders,
  processJobItems,
  splitImageBuffer,
} from './imageProcessor.js';
import { JobManager, SERVER_ROOT } from './jobManager.js';
import { generateCalibrationSheetPdf, renderSheetOutput } from './sheetEngine.js';
import { ShopStore } from './shopStore.js';
import {
  HttpError,
  PrinterProfileSchema,
  ProcessRequestSchema,
  RenderSheetRequestSchema,
} from './types.js';

const execFileAsync = promisify(execFile);

async function probeWindowsWiaScanners(): Promise<{
  available: boolean;
  scanners: Array<{ id: string; name: string }>;
  reason?: string;
}> {
  if (process.platform !== 'win32') {
    return { available: false, scanners: [], reason: 'WIA scanning is only available on Windows' };
  }
  const psScript = `
    try {
      $dm = New-Object -ComObject WIA.DeviceManager
      $list = @()
      foreach ($d in $dm.DeviceInfos) {
        if ($d.Type -eq 1) {
          $name = try { $d.Properties["Name"].Value } catch { "WIA Scanner" }
          $list += [PSCustomObject]@{ id = [string]$d.DeviceID; name = [string]$name }
        }
      }
      if ($list.Count -eq 0) {
        Write-Output '{"available":false,"scanners":[],"reason":"No Windows WIA scanner detected"}'
      } else {
        @{ available = $true; scanners = $list } | ConvertTo-Json -Compress
      }
    } catch {
      Write-Output '{"available":false,"scanners":[],"reason":"WIA service unavailable"}'
    }
  `;
  try {
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', psScript],
      { timeout: 3000 },
    );
    const parsed = JSON.parse((stdout || '').trim()) as {
      available?: boolean;
      scanners?: Array<{ id: string; name: string }>;
      reason?: string;
    };
    return {
      available: Boolean(parsed.available && parsed.scanners && parsed.scanners.length > 0),
      scanners: Array.isArray(parsed.scanners) ? parsed.scanners : [],
      reason: parsed.reason,
    };
  } catch {
    return {
      available: false,
      scanners: [],
      reason: 'No Windows WIA scanner detected (probe timed out or WIA disabled)',
    };
  }
}

async function acquireWindowsWiaScan(): Promise<
  { ok: true; buffer: Buffer; filename: string } | { ok: false; reason: string }
> {
  const probe = await probeWindowsWiaScanners();
  if (!probe.available) {
    return { ok: false, reason: probe.reason ?? 'No Windows WIA scanner detected' };
  }

  const outFile = path.join(os.tmpdir(), `docprint_scan_${Date.now()}.png`);
  const escapedOut = outFile.replace(/'/g, "''");
  const psAcquire = `
    try {
      $dm = New-Object -ComObject WIA.DeviceManager
      $devInfo = $null
      foreach ($d in $dm.DeviceInfos) { if ($d.Type -eq 1) { $devInfo = $d; break } }
      if (-not $devInfo) { throw "No scanner" }
      $dev = $devInfo.Connect()
      $item = $dev.Items[1]
      $img = $item.Transfer("{B96B3CAF-0728-11D3-9D7B-0000F81EF32E}")
      $img.SaveFile('${escapedOut}')
      Write-Output "OK"
    } catch {
      Write-Error $_.Exception.Message
      exit 1
    }
  `;
  try {
    await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', psAcquire],
      { timeout: 15_000 },
    );
    const buffer = await fsPromises.readFile(outFile);
    await fsPromises.rm(outFile, { force: true }).catch(() => undefined);
    return { ok: true, buffer, filename: `wia_scan_${Date.now()}.png` };
  } catch {
    await fsPromises.rm(outFile, { force: true }).catch(() => undefined);
    return {
      ok: false,
      reason: 'No WIA scanner detected on this Windows PC (or scan canceled)',
    };
  }
}

const ALLOWED_EXTENSIONS = new Set([
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.tif',
  '.tiff',
  '.bmp',
  '.pdf',
]);

function param(v: string | string[] | undefined): string {
  return Array.isArray(v) ? (v[0] ?? '') : (v ?? '');
}

function parseDataUrl(dataUrl: string): { mimeType: string; buffer: Buffer } {
  const match = /^data:([^;]+);base64,(.+)$/i.exec(dataUrl.trim());
  if (!match) {
    throw new HttpError(400, 'Invalid dataUrl format; expected data:<mime>;base64,<payload>');
  }
  return {
    mimeType: match[1].toLowerCase(),
    buffer: Buffer.from(match[2], 'base64'),
  };
}

export interface CreateAppOptions {
  jobManager?: JobManager;
  shopStore?: ShopStore;
  clientDistDir?: string;
}

export function createApp(options: CreateAppOptions = {}) {
  const jobManager = options.jobManager ?? new JobManager();
  const shopStore = options.shopStore ?? new ShopStore();
  const app = express();

  app.use(cors());
  app.use(express.json({ limit: '50mb' }));

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: 40 * 1024 * 1024, // 40 MB per file
      files: 20,
    },
  });

  // Health endpoint
  app.get('/api/health', (_req: Request, res: Response) => {
    const configuredProviders = getConfiguredAiProviders();
    const aiProvider = configuredProviders[0] ?? 'cloud-cv-worker';
    res.json({
      ok: true,
      service: 'docprint-studio-server',
      version: '1.0.0',
      aiProvider,
      configuredProviders,
      ttlSeconds: jobManager.ttlSeconds,
    });
  });

  // Create ephemeral job
  app.post('/api/jobs', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const origin = typeof req.headers.origin === 'string' ? req.headers.origin : '';
      const host = req.get('host');
      const baseUrl =
        typeof req.body?.baseUrl === 'string' && req.body.baseUrl
          ? req.body.baseUrl
          : origin || (host ? `${req.protocol}://${host}` : '');

      const job = await jobManager.createJob(baseUrl);
      res.status(201).json(job);
    } catch (err) {
      next(err);
    }
  });

  // Get job metadata + items + remaining TTL
  app.get('/api/jobs/:jobId', (req: Request, res: Response) => {
    const job = jobManager.getPublicJob(param(req.params.jobId));
    if (!job) {
      res.status(404).json({ error: 'Job not found or expired' });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json(job);
  });

  // End & Wipe job immediately
  app.delete('/api/jobs/:jobId', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const jobId = param(req.params.jobId);
      const wiped = await jobManager.wipeJob(jobId);
      res.status(200).json({ ok: true, wiped, jobId });
    } catch (err) {
      next(err);
    }
  });

  // SSE stream for live updates (QR uploads, processing updates)
  app.get('/api/jobs/:jobId/events', (req: Request, res: Response) => {
    const jobId = param(req.params.jobId);
    const job = jobManager.getPublicJob(jobId);
    if (!job) {
      res.status(404).json({ error: 'Job not found or expired' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const unregister = jobManager.registerSseClient(jobId, res);
    res.write(`event: connected\ndata: ${JSON.stringify({ jobId: job.jobId, items: job.items })}\n\n`);

    const heartbeat = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        clearInterval(heartbeat);
      }
    }, 15_000);

    req.on('close', () => {
      clearInterval(heartbeat);
      unregister();
    });
  });

  // Upload files (multipart 'files'/'file') or JSON { dataUrl, filename, slot, token }
  app.post(
    '/api/jobs/:jobId/upload',
    upload.fields([
      { name: 'files', maxCount: 20 },
      { name: 'file', maxCount: 20 },
    ]),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const jobId = param(req.params.jobId);
        const job = jobManager.getJob(jobId);
        if (!job) {
          res.status(404).json({ error: 'Job not found or expired' });
          return;
        }

        const token =
          (typeof req.query.token === 'string' ? req.query.token : undefined) ??
          (typeof req.body?.token === 'string' ? req.body.token : undefined);

        if (token && !jobManager.verifyUploadToken(jobId, token)) {
          res.status(403).json({ error: 'Invalid upload token' });
          return;
        }

        const rawSlot =
          (typeof req.query.slot === 'string' ? req.query.slot : undefined) ??
          (typeof req.body?.slot === 'string' ? req.body.slot : undefined);
        const slot =
          rawSlot === 'front' || rawSlot === 'back' ? rawSlot : null;

        const filesMap = req.files as Record<string, Express.Multer.File[]> | undefined;
        const multipartFiles = [
          ...(filesMap?.files ?? []),
          ...(filesMap?.file ?? []),
        ];

        const addedItems = [];

        if (multipartFiles.length > 0) {
          for (const f of multipartFiles) {
            const ext = path.extname(f.originalname || '').toLowerCase();
            if (ext && !ALLOWED_EXTENSIONS.has(ext) && !f.mimetype.startsWith('image/') && f.mimetype !== 'application/pdf') {
              res.status(400).json({ error: `Unsupported file type: ${f.originalname}` });
              return;
            }
            const isPdf = f.mimetype === 'application/pdf' || ext === '.pdf';
            if (isPdf) {
              const pdfItems = await jobManager.addPdfPagesToJob(
                jobId,
                f.buffer,
                f.originalname,
                slot,
              );
              for (const item of pdfItems) {
                addedItems.push(jobManager.toPublicItem(item));
              }
            } else {
              const item = await jobManager.addFileToJob(jobId, {
                buffer: f.buffer,
                filename: f.originalname,
                mimeType: f.mimetype,
                slot,
              });
              addedItems.push(jobManager.toPublicItem(item));
            }
          }
        } else if (typeof req.body?.dataUrl === 'string') {
          const { mimeType, buffer } = parseDataUrl(req.body.dataUrl);
          const filename =
            typeof req.body.filename === 'string' && req.body.filename
              ? req.body.filename
              : `upload.${mimeType.split('/')[1] || 'png'}`;
          const isPdf = mimeType === 'application/pdf' || path.extname(filename).toLowerCase() === '.pdf';
          if (isPdf) {
            const pdfItems = await jobManager.addPdfPagesToJob(jobId, buffer, filename, slot);
            for (const item of pdfItems) {
              addedItems.push(jobManager.toPublicItem(item));
            }
          } else {
            const item = await jobManager.addFileToJob(jobId, {
              buffer,
              filename,
              mimeType,
              slot,
            });
            addedItems.push(jobManager.toPublicItem(item));
          }
        } else {
          res.status(400).json({ error: 'No files or dataUrl provided' });
          return;
        }

        const updatedJob = jobManager.getPublicJob(jobId);
        res.status(201).json({
          jobId,
          uploaded: addedItems,
          items: updatedJob?.items ?? addedItems,
        });
      } catch (err) {
        next(err);
      }
    },
  );

  // Update item slot (front | back | null)
  app.patch('/api/jobs/:jobId/items/:itemId', (req: Request, res: Response) => {
    const jobId = param(req.params.jobId);
    const itemId = param(req.params.itemId);
    const rawSlot = req.body?.slot;
    const slot = rawSlot === 'front' || rawSlot === 'back' ? rawSlot : null;
    const item = jobManager.updateItemSlot(jobId, itemId, slot);
    if (!item) {
      res.status(404).json({ error: 'Job or item not found' });
      return;
    }
    res.json({ item: jobManager.toPublicItem(item) });
  });

  // Split a 2-in-1 capture into front & back items
  app.post('/api/jobs/:jobId/items/:itemId/split', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const jobId = param(req.params.jobId);
      const itemId = param(req.params.itemId);
      const job = jobManager.getJob(jobId);
      const item = job?.items.find((i) => i.itemId === itemId);
      if (!job || !item) {
        res.status(404).json({ error: 'Job or item not found' });
        return;
      }

      const rawDir = req.body?.direction;
      const direction: 'auto' | 'horizontal' | 'vertical' =
        rawDir === 'horizontal' || rawDir === 'vertical' ? rawDir : 'auto';

      const srcBuffer = await fsPromises.readFile(item.originalPath);
      const [side1Buf, side2Buf] = await splitImageBuffer(srcBuffer, direction);

      const baseName = item.filename.replace(/\.[^.]+$/, '');
      await jobManager.removeItem(jobId, itemId);

      const frontItem = await jobManager.addFileToJob(jobId, {
        buffer: side1Buf,
        filename: `${baseName}_front.png`,
        mimeType: 'image/png',
        slot: 'front',
      });
      const backItem = await jobManager.addFileToJob(jobId, {
        buffer: side2Buf,
        filename: `${baseName}_back.png`,
        mimeType: 'image/png',
        slot: 'back',
      });

      const updatedJob = jobManager.getPublicJob(jobId);
      res.status(201).json({
        items: [jobManager.toPublicItem(frontItem), jobManager.toPublicItem(backItem)],
        allItems: updatedJob?.items ?? [],
      });
    } catch (err) {
      next(err);
    }
  });

  // Delete single item from job
  app.delete('/api/jobs/:jobId/items/:itemId', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const jobId = param(req.params.jobId);
      const itemId = param(req.params.itemId);
      const ok = await jobManager.removeItem(jobId, itemId);
      if (!ok) {
        res.status(404).json({ error: 'Job or item not found' });
        return;
      }
      res.json({ ok: true, itemId });
    } catch (err) {
      next(err);
    }
  });

  // Serve item proxy image (no-store)
  app.get('/api/jobs/:jobId/items/:itemId/proxy', (req: Request, res: Response) => {
    const jobId = param(req.params.jobId);
    const itemId = param(req.params.itemId);
    const job = jobManager.getJob(jobId);
    const item = job?.items.find((i) => i.itemId === itemId);
    if (!job || !item) {
      res.status(404).json({ error: 'Item not found' });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(item.proxyPath);
  });

  // Serve processed proxy image (no-store)
  app.get('/api/jobs/:jobId/items/:itemId/processed', (req: Request, res: Response) => {
    const jobId = param(req.params.jobId);
    const itemId = param(req.params.itemId);
    const job = jobManager.getJob(jobId);
    const item = job?.items.find((i) => i.itemId === itemId);
    if (!job || !item || !item.processedProxyPath) {
      res.status(404).json({ error: 'Processed item not found' });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(item.processedProxyPath);
  });

  // Process items through Cloud AI / CV Pipeline
  app.post('/api/jobs/:jobId/process', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const job = jobManager.getJob(param(req.params.jobId));
      if (!job) {
        res.status(404).json({ error: 'Job not found or expired' });
        return;
      }

      const parsed = ProcessRequestSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid process payload', details: parsed.error.flatten() });
        return;
      }

      jobManager.touchJob(job.jobId);
      const output = await processJobItems(
        job,
        parsed.data.itemIds,
        parsed.data.preset,
        parsed.data.recipe,
        parsed.data.passportSize,
      );

      for (const proc of output.processed) {
        const item = job.items.find((i) => i.itemId === proc.itemId);
        if (item) {
          jobManager.emitSse(job.jobId, 'item-updated', {
            jobId: job.jobId,
            item: jobManager.toPublicItem(item),
          });
        }
      }

      res.json(output);
    } catch (err) {
      next(err);
    }
  });

  // Render 300 DPI print sheet (PDF, JPEG, or preview-png)
  app.post('/api/jobs/:jobId/render-sheet', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const job = jobManager.getJob(param(req.params.jobId));
      if (!job) {
        res.status(404).json({ error: 'Job not found or expired' });
        return;
      }

      const parsed = RenderSheetRequestSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid render-sheet payload', details: parsed.error.flatten() });
        return;
      }

      jobManager.touchJob(job.jobId);
      const renderInput = { ...parsed.data };
      if (renderInput.printerProfileId) {
        const profile = await shopStore.getProfileById(renderInput.printerProfileId);
        if (profile) {
          if (req.body?.offsetXmm === undefined) {
            renderInput.offsetXmm = profile.offsetXmm;
          }
          if (req.body?.offsetYmm === undefined) {
            renderInput.offsetYmm = profile.offsetYmm;
          }
        }
      }

      const rendered = await renderSheetOutput(job, renderInput);

      if (
        renderInput.format === 'pdf' ||
        renderInput.format === 'batch-pdf' ||
        renderInput.format === 'jpeg'
      ) {
        await shopStore.recordSheetPrinted(job.jobId, rendered.pageCount);
      }

      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Content-Type', rendered.contentType);
      res.setHeader('Content-Disposition', `inline; filename="${rendered.filename}"`);
      res.setHeader('X-Sheet-Paper', rendered.plan.paper);
      res.setHeader('X-Sheet-Orientation', rendered.plan.orientation);
      res.setHeader('X-Sheet-Cells', String(rendered.plan.cells.length));
      res.setHeader('X-Sheet-Pages', String(rendered.pageCount));
      res.send(rendered.buffer);
    } catch (err) {
      next(err);
    }
  });

  // Shop Printer Profiles & Daily Stats
  app.get('/api/shop/profiles', async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const profiles = await shopStore.getProfiles();
      res.json({ profiles });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/shop/profiles', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = PrinterProfileSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid printer profile', details: parsed.error.flatten() });
        return;
      }
      const profile = await shopStore.upsertProfile(parsed.data);
      const profiles = await shopStore.getProfiles();
      res.status(201).json({ profile, profiles });
    } catch (err) {
      next(err);
    }
  });

  app.delete('/api/shop/profiles/:id', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = param(req.params.id);
      const ok = await shopStore.deleteProfile(id);
      if (!ok) {
        res.status(404).json({ error: 'Printer profile not found' });
        return;
      }
      const profiles = await shopStore.getProfiles();
      res.json({ ok: true, id, profiles });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/shop/stats', async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const stats = await shopStore.getStats();
      res.json(stats);
    } catch (err) {
      next(err);
    }
  });

  // Windows WIA Scanner Probe & Acquire
  app.get('/api/shop/scanners', async (_req: Request, res: Response) => {
    const result = await probeWindowsWiaScanners();
    res.json(result);
  });

  app.post('/api/shop/scan', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const jobId = typeof req.body?.jobId === 'string' ? req.body.jobId : undefined;
      const rawSlot = req.body?.slot;
      const slot = rawSlot === 'front' || rawSlot === 'back' ? rawSlot : null;

      const scan = await acquireWindowsWiaScan();
      if (!scan.ok) {
        res.status(400).json({ available: false, reason: scan.reason });
        return;
      }

      if (jobId) {
        const job = jobManager.getJob(jobId);
        if (!job) {
          res.status(404).json({ error: 'Job not found or expired' });
          return;
        }
        const item = await jobManager.addFileToJob(jobId, {
          buffer: scan.buffer,
          filename: scan.filename,
          mimeType: 'image/png',
          slot,
        });
        const updatedJob = jobManager.getPublicJob(jobId);
        res.status(201).json({
          available: true,
          item: jobManager.toPublicItem(item),
          items: updatedJob?.items ?? [],
        });
        return;
      }

      res.status(200).json({
        available: true,
        filename: scan.filename,
        dataUrl: `data:image/png;base64,${scan.buffer.toString('base64')}`,
      });
    } catch (err) {
      next(err);
    }
  });

  // 1:1 Scale Calibration Test Sheet PDF
  app.get('/api/calibration-sheet.pdf', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const paper = req.query.paper === 'Letter' ? 'Letter' : 'A4';
      const pdfBuf = await generateCalibrationSheetPdf(paper);
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `inline; filename="docprint-calibration-${paper}.pdf"`);
      res.send(pdfBuf);
    } catch (err) {
      next(err);
    }
  });

  // Serve client/dist statically in production if it exists
  const clientDistDir =
    options.clientDistDir ?? path.resolve(SERVER_ROOT, '..', 'client', 'dist');
  if (fs.existsSync(clientDistDir)) {
    app.use(express.static(clientDistDir));
    app.get('*', (req: Request, res: Response, next: NextFunction) => {
      if (req.path.startsWith('/api/')) {
        next();
        return;
      }
      const indexPath = path.join(clientDistDir, 'index.html');
      if (fs.existsSync(indexPath)) {
        res.sendFile(indexPath);
      } else {
        next();
      }
    });
  }

  // Error handler
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof HttpError) {
      res.status(err.status).json({ error: err.message });
      return;
    }
    if (err instanceof multer.MulterError) {
      res.status(400).json({ error: err.message });
      return;
    }
    const message = err instanceof Error ? err.message : 'Internal server error';
    res.status(500).json({ error: message });
  });

  return { app, jobManager };
}
