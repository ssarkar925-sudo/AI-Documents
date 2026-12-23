import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import fsPromises from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { z } from 'zod';
import {
  exportPortalOptimizedJpeg,
  getConfiguredAiProviders,
  processJobItems,
  splitImageBuffer,
} from './imageProcessor.js';
import { JobManager, SERVER_ROOT } from './jobManager.js';
import {
  generateCalibrationSheetPdf,
  generateStandeePosterPdf,
  generateThermalReceiptPdf,
  renderSheetOutput,
} from './sheetEngine.js';
import { ShopStore } from './shopStore.js';
import { createSessionSigner } from './sessionSecurity.js';
import { allowedBrowserOrigins, isAllowedBrowserOrigin } from './corsPolicy.js';
import { RateLimiter } from './rateLimiter.js';
import { generateSampleFiles } from './sampleGenerator.js';
import {
  HttpError,
  PortalExportSchema,
  PresetIdSchema,
  PrinterProfileSchema,
  ProcessRequestSchema,
  RenderSheetRequestSchema,
  SampleTypeSchema,
  ShopPricingPatchSchema,
  ShopSettingsPatchSchema,
  SubmitOrderRequestSchema,
  UpdateOrderStatusSchema,
  type PrintOrderConfig,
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

function getLanIpv4Address(): string | null {
  const nets = os.networkInterfaces();
  const candidates: Array<{ ip: string; score: number }> = [];
  for (const [ifaceName, addrs] of Object.entries(nets)) {
    if (!addrs) continue;
    const isVirtual =
      /vethernet|wsl|virtualbox|vbox|vmware|docker|hyper-v|tailscale|zerotier|hamachi|loopback|tun|tap/i.test(
        ifaceName,
      );
    for (const addr of addrs) {
      if (addr.family !== 'IPv4' || addr.internal) continue;
      // Skip link-local APIPA addresses
      if (addr.address.startsWith('169.254.')) continue;
      let score = isVirtual ? -100 : 0;
      if (addr.address.startsWith('192.168.')) score += 30;
      else if (addr.address.startsWith('10.')) score += 20;
      else if (/^172\.(1[6-9]|2\d|3[01])\./.test(addr.address)) score += 10;
      candidates.push({ ip: addr.address, score });
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  return candidates[0]?.ip ?? null;
}

export const JOB_ID_RE = /^job_[a-f0-9]{8,32}$/;
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;

const ReorderItemsSchema = z.object({
  itemIds: z.array(z.string().min(1)).min(1).max(100),
});

function safeDecodeURIComponent(value: string): string | null {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

function getCookieValue(cookieHeader: string | undefined, name: string): string {
  if (!cookieHeader) return '';
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() === name) {
      return safeDecodeURIComponent(part.slice(eq + 1).trim()) ?? '';
    }
  }
  return '';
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

function sanitizeHttpOrigin(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

function matchJobTokenEndpoint(method: string, fullPath: string): string | null {
  const upper = method.toUpperCase();
  const patterns: Array<[string, RegExp]> = [
    ['GET', /^\/api\/jobs\/([^/]+)\/?$/],
    ['POST', /^\/api\/jobs\/([^/]+)\/upload\/?$/],
    ['POST', /^\/api\/jobs\/([^/]+)\/process\/?$/],
    ['PATCH', /^\/api\/jobs\/([^/]+)\/order\/?$/],
    ['PATCH', /^\/api\/jobs\/([^/]+)\/items\/[^/]+\/?$/],
    ['DELETE', /^\/api\/jobs\/([^/]+)\/items\/[^/]+\/?$/],
    ['POST', /^\/api\/jobs\/([^/]+)\/render-sheet\/?$/],
    ['POST', /^\/api\/jobs\/([^/]+)\/submit\/?$/],
    ['GET', /^\/api\/jobs\/([^/]+)\/items\/[^/]+\/(proxy|processed)\/?$/],
    ['POST', /^\/api\/jobs\/([^/]+)\/items\/[^/]+\/portal-export\/?$/],
    ['GET', /^\/api\/jobs\/([^/]+)\/events\/?$/],
    ['GET', /^\/api\/jobs\/([^/]+)\/receipt\.pdf\/?$/],
  ];
  for (const [m, re] of patterns) {
    if (upper === m) {
      const match = re.exec(fullPath);
      if (match) {
        const decoded = safeDecodeURIComponent(match[1]);
        return decoded && JOB_ID_RE.test(decoded) ? decoded : null;
      }
    }
  }
  return null;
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

  app.set('trust proxy', 1);
  const browserOrigins = allowedBrowserOrigins();
  app.use((req, res, next) => {
    const origin = req.get('origin');
    const requestOrigin = `${req.protocol}://${req.get('host')}`;
    if (origin && !isAllowedBrowserOrigin(origin, requestOrigin, browserOrigins)) {
      res.status(403).json({ error: 'Origin not allowed' });
      return;
    }
    next();
  });
  app.use(cors({ origin: true, credentials: true }));
  app.use(express.json({ limit: '50mb' }));

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: 40 * 1024 * 1024, // 40 MB per file
      files: 20,
    },
  });

  // Health endpoint
  app.get('/api/health', async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const configuredProviders = getConfiguredAiProviders();
      const aiProvider = configuredProviders[0] ?? 'cloud-cv-worker';
      await shopStore.getStats();
      const persistenceStatus = shopStore.getPersistenceStatus();
      const pinRequired = await shopStore.isPinRequired();
      res.json({
        ok: true,
        service: 'docprint-studio-server',
        version: '2.1.0',
        aiProvider,
        configuredProviders,
        ttlSeconds: jobManager.ttlSeconds,
        pinRequired,
        pinSource: shopStore.getPinSource(),
        ...persistenceStatus,
      });
    } catch (err) {
      next(err);
    }
  });

  const rateLimiter = new RateLimiter();
  const applyRateLimit = async (
    req: Request,
    res: Response,
    scope: string,
    limit: number,
    seconds = 300,
  ): Promise<boolean> => {
    const ip = req.ip || 'unknown';
    const attempt = await rateLimiter.hit(scope, ip, 'consume', limit, seconds);
    if (!attempt.allowed) {
      res.setHeader('Retry-After', String(attempt.retryAfter));
      res.status(429).json({ error: 'Too many requests. Please wait a moment and try again.' });
      return false;
    }
    return true;
  };
  const pinBlocked = async (ip: string) => !(await rateLimiter.hit('pin', ip, 'check', 10)).allowed;
  const recordPinFailure = (ip: string) => rateLimiter.hit('pin', ip, 'consume', 10);
  const resetPinFailures = (ip: string) => rateLimiter.hit('pin', ip, 'reset', 10);

  // Internal Vercel Cron endpoint for sweeping expired jobs (including Blob prefixes)
  app.get('/api/internal/cron-sweep', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const cronSecret = process.env.CRON_SECRET?.trim() || '';
      const isProd = process.env.NODE_ENV === 'production' || Boolean(process.env.VERCEL);
      if (!cronSecret) {
        if (isProd) {
          res.status(503).json({ error: 'CRON_SECRET is not configured' });
          return;
        }
      } else {
        const authHeader = req.get('authorization') || '';
        const expected = `Bearer ${cronSecret}`;
        const a = Buffer.from(authHeader);
        const b = Buffer.from(expected);
        if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
          res.status(401).json({ error: 'Unauthorized' });
          return;
        }
      }
      const swept = await jobManager.sweepExpiredJobs();
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, swept });
    } catch (err) {
      next(err);
    }
  });

  const resolveBaseUrl = (req: Request, requestedBase?: string): string => {
    const envPublicBaseUrl = process.env.PUBLIC_BASE_URL?.trim().replace(/\/+$/, '');
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin : '';
    const host = req.get('host');
    let baseUrl = envPublicBaseUrl || requestedBase || origin || (host ? `${req.protocol}://${host}` : '');
    if (!envPublicBaseUrl && baseUrl) {
      try {
        const parsedUrl = new URL(baseUrl);
        if (parsedUrl.hostname === 'localhost' || parsedUrl.hostname === '127.0.0.1') {
          const lanIp = getLanIpv4Address();
          if (lanIp) {
            parsedUrl.hostname = lanIp;
          }
        }
        baseUrl = parsedUrl.toString().replace(/\/+$/, '');
      } catch {
        // Keep raw baseUrl if non-URL
      }
    }
    return baseUrl;
  };

  // Public self-service shop info (no PIN required, zero secrets/PIN fields)
  app.get('/api/public/shop-info', async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const [settings, pricing] = await Promise.all([
        shopStore.getSettings(),
        shopStore.getPricing(),
      ]);
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        shopName: settings.shopName,
        receiptSubtitle: settings.receiptSubtitle,
        receiptFooter: settings.receiptFooter,
        receiptWidthMm: settings.receiptWidthMm,
        jobTtlSeconds: settings.jobTtlSeconds,
        upiId: settings.upiId || '',
        pricing,
      });
    } catch (err) {
      next(err);
    }
  });

  // Public UPI payment QR for the shop's configured UPI ID only (no external pa override)
  app.get('/api/public/upi-qr', async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (!(await applyRateLimit(req, res, 'public-upi-qr', 60))) return;
      const settings = await shopStore.getSettings();
      const upiId = (settings.upiId || '').trim();
      if (!upiId) {
        res.status(404).json({ error: 'Shop UPI ID is not configured' });
        return;
      }
      const rawAm = Number(req.query.am ?? 0);
      const amount = Number.isFinite(rawAm) && rawAm > 0 ? Math.min(100000, rawAm).toFixed(2) : '';
      const note = String(req.query.tn ?? 'Print Order').replace(/[^\x20-\x7E]/g, '').slice(0, 40);
      const qs = new URLSearchParams({ pa: upiId, pn: settings.shopName, cu: 'INR', tn: note });
      if (amount) qs.set('am', amount);
      const upiUri = `upi://pay?${qs.toString()}`;
      const QRCode = (await import('qrcode')).default;
      const qrDataUrl = await QRCode.toDataURL(upiUri, { margin: 1, width: 220 });
      res.setHeader('Cache-Control', 'no-store');
      res.json({ upiUri, upiId, qrDataUrl });
    } catch (err) {
      next(err);
    }
  });

  // Public self-service order start (no PIN required, rate-limited 20 / 5min per IP)
  app.post('/api/public/orders/start', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const ip = req.ip || 'unknown';
      const attempt = await rateLimiter.hit('public-order-start', ip, 'consume', 20);
      if (!attempt.allowed) {
        res.setHeader('Retry-After', String(attempt.retryAfter));
        res.status(429).json({ error: 'Too many order sessions started. Please wait a few minutes.' });
        return;
      }

      const [settings, pricing] = await Promise.all([
        shopStore.getSettings(),
        shopStore.getPricing(),
      ]);
      jobManager.setDefaultTtlSeconds(settings.jobTtlSeconds);
      const requestedBase =
        typeof req.body?.baseUrl === 'string' && req.body.baseUrl.trim()
          ? sanitizeHttpOrigin(req.body.baseUrl) ?? undefined
          : undefined;
      const job = await jobManager.createJob(resolveBaseUrl(req, requestedBase));
      res.setHeader('Cache-Control', 'no-store');
      res.status(201).json({
        jobId: job.jobId,
        jobToken: job.jobToken,
        expiresAt: job.expiresAt,
        ttlSeconds: job.ttlSeconds,
        shopName: settings.shopName,
        pricing,
      });
    } catch (err) {
      next(err);
    }
  });

  const { sign: signSessionToken, verify: verifySessionToken } = createSessionSigner();
  const setSessionCookie = (res: Response): string => {
    const sessionToken = signSessionToken(Date.now() + SESSION_TTL_MS, shopStore.getPinVersion());
    res.cookie('docprint_session', sessionToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production' || Boolean(process.env.VERCEL),
      sameSite: 'lax',
      path: '/api',
      maxAge: SESSION_TTL_MS,
    });
    return sessionToken;
  };
  const clearSessionCookie = (res: Response): void => {
    res.clearCookie('docprint_session', {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production' || Boolean(process.env.VERCEL),
      sameSite: 'lax',
      path: '/api',
    });
  };
  const extractSessionToken = (req: Request): string =>
    req.get('x-shop-session')?.trim() ||
    getCookieValue(req.headers.cookie, 'docprint_session') ||
    '';

  // Read current auth session status (never returns 401)
  app.get('/api/auth/session', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const pinRequired = await shopStore.isPinRequired();
      const pinSource = shopStore.getPinSource();
      res.setHeader('Cache-Control', 'no-store');
      if (!pinRequired) {
        res.json({ authenticated: true, pinRequired: false, pinSource });
        return;
      }
      const sessionToken = extractSessionToken(req);
      const authenticated = Boolean(
        sessionToken && verifySessionToken(sessionToken, shopStore.getPinVersion()),
      );
      res.json({ authenticated, pinRequired: true, pinSource });
    } catch (err) {
      next(err);
    }
  });

  // Clear counter HttpOnly session cookie
  app.post('/api/auth/logout', (_req: Request, res: Response) => {
    clearSessionCookie(res);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true });
  });

  // Verify optional Shop PIN (rate-limited, signed session token bound to PIN version)
  app.post('/api/auth/verify-pin', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const pinRequired = await shopStore.isPinRequired();
      if (!pinRequired) {
        res.json({ ok: true, pinRequired: false });
        return;
      }

      const ip = req.ip || 'unknown';
      if (await pinBlocked(ip)) {
        res.status(429).json({ ok: false, error: 'Too many failed PIN attempts. Wait 5 minutes.' });
        return;
      }

      const provided = typeof req.body?.pin === 'string' ? req.body.pin.trim() : '';
      const valid = await shopStore.verifyCounterPin(provided);
      if (valid) {
        await resetPinFailures(ip);
        const sessionToken = setSessionCookie(res);
        res.json({ ok: true, pinRequired: true, sessionToken });
        return;
      }

      await recordPinFailure(ip);
      res.status(401).json({ ok: false, error: 'Invalid Shop PIN' });
    } catch (err) {
      next(err);
    }
  });

  // Reject malformed / invalid jobId early before auth or filesystem operations
  const validateJobIdParam = (req: Request, res: Response, next: NextFunction) => {
    const trimmedPath = req.path.replace(/^\/+/, '');
    if (!trimmedPath) {
      next();
      return;
    }
    const rawSegment = trimmedPath.split('/')[0];
    const decoded = safeDecodeURIComponent(rawSegment);
    if (!decoded || !JOB_ID_RE.test(decoded)) {
      res.status(400).json({ error: 'Invalid job ID format' });
      return;
    }
    next();
  };

  // Optional SHOP_PIN protection for counter & shop endpoints
  const requireShopPin = async (req: Request, res: Response, next: NextFunction) => {
    const pinRequired = await shopStore.isPinRequired();
    if (!pinRequired) {
      next();
      return;
    }

    const sessionToken = extractSessionToken(req);
    if (sessionToken && verifySessionToken(sessionToken, shopStore.getPinVersion())) {
      next();
      return;
    }

    const providedPin = req.get('x-shop-pin')?.trim() || '';
    if (providedPin) {
      const ip = req.ip || 'unknown';
      if (await pinBlocked(ip)) {
        res.status(429).json({ error: 'Too many failed PIN attempts. Wait 5 minutes.' });
        return;
      }
      if (await shopStore.verifyCounterPin(providedPin)) {
        await resetPinFailures(ip);
        next();
        return;
      }
      await recordPinFailure(ip);
    }

    // Strict per-job jobToken access (ONLY for that jobId and allowlisted endpoints, NEVER shop endpoints)
    const fullPath = `${req.baseUrl}${req.path}`;
    const matchedJobId = matchJobTokenEndpoint(req.method, fullPath);
    if (matchedJobId) {
      const token =
        (typeof req.query.token === 'string' && req.query.token.trim()) ||
        (req.get('x-job-token')?.trim() || '') ||
        (req.method === 'POST' && typeof req.body?.token === 'string' && req.body.token.trim()) ||
        '';
      if (token && (await jobManager.verifyUploadTokenAsync(matchedJobId, token))) {
        next();
        return;
      }
    }

    res.status(401).json({ error: 'Shop PIN required or invalid' });
  };

  app.use('/api/jobs', validateJobIdParam, (req, res, next) => void requireShopPin(req, res, next).catch(next));
  app.use('/api/shop', (req, res, next) => void requireShopPin(req, res, next).catch(next));

  // Create ephemeral job
  app.post('/api/jobs', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const requestedBase =
        typeof req.body?.baseUrl === 'string' && req.body.baseUrl.trim()
          ? sanitizeHttpOrigin(req.body.baseUrl) ?? undefined
          : undefined;
      const baseUrl = resolveBaseUrl(req, requestedBase);

      const currentSettings = await shopStore.getSettings();
      jobManager.setDefaultTtlSeconds(currentSettings.jobTtlSeconds);
      const job = await jobManager.createJob(baseUrl);
      res.status(201).json(job);
    } catch (err) {
      next(err);
    }
  });

  // Get job metadata + items + remaining TTL
  app.get('/api/jobs/:jobId', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const job = await jobManager.ensurePublicJob(param(req.params.jobId));
      if (!job) {
        res.status(404).json({ error: 'Job not found or expired' });
        return;
      }
      res.setHeader('Cache-Control', 'no-store');
      res.json(job);
    } catch (err) {
      next(err);
    }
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

  // SSE stream for live updates (QR uploads, processing updates).
  // Disabled on Vercel serverless to avoid 60s timeout storms; clients poll cleanly.
  app.get('/api/jobs/:jobId/events', async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (process.env.VERCEL) {
        res.status(204).end();
        return;
      }
      const jobId = param(req.params.jobId);
      const job = await jobManager.ensurePublicJob(jobId);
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
    } catch (err) {
      next(err);
    }
  });

  // Upload files (multipart 'files'/'file') or JSON { dataUrl, filename, slot, token }
  app.post(
    '/api/jobs/:jobId/upload',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        if (!(await applyRateLimit(req, res, 'job-upload', 60))) return;
        next();
      } catch (err) {
        next(err);
      }
    },
    upload.fields([
      { name: 'files', maxCount: 20 },
      { name: 'file', maxCount: 20 },
    ]),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const jobId = param(req.params.jobId);
        const job = await jobManager.ensureJob(jobId);
        if (!job) {
          res.status(404).json({ error: 'Job not found or expired' });
          return;
        }

        const token =
          (typeof req.query.token === 'string' && req.query.token.trim() ? req.query.token.trim() : undefined) ??
          (req.get('x-job-token')?.trim() || undefined) ??
          (typeof req.body?.token === 'string' && req.body.token.trim() ? req.body.token.trim() : undefined);

        if (token && !(await jobManager.verifyUploadTokenAsync(jobId, token))) {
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

        const updatedJob = await jobManager.ensurePublicJob(jobId);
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

  // Load built-in synthetic sample document / ID pair / passport into job
  app.post('/api/jobs/:jobId/sample', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const jobId = param(req.params.jobId);
      const job = await jobManager.ensureJob(jobId);
      if (!job) {
        res.status(404).json({ error: 'Job not found or expired' });
        return;
      }
      const parsed = SampleTypeSchema.safeParse(req.body?.sampleType);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid sampleType; expected document, id-pair, or passport' });
        return;
      }
      const sampleFiles = await generateSampleFiles(parsed.data);
      const addedItems = [];
      for (const sample of sampleFiles) {
        const item = await jobManager.addFileToJob(jobId, sample);
        addedItems.push(jobManager.toPublicItem(item));
      }
      const updatedJob = await jobManager.ensurePublicJob(jobId);
      res.status(201).json({
        jobId,
        uploaded: addedItems,
        items: updatedJob?.items ?? addedItems,
      });
    } catch (err) {
      next(err);
    }
  });

  // Persist custom item ordering (e.g. collage layout drag-and-drop)
  app.patch('/api/jobs/:jobId/order', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const jobId = param(req.params.jobId);
      const parsed = ReorderItemsSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid itemIds order payload', details: parsed.error.flatten() });
        return;
      }
      const maybeReorder = (jobManager as {
        reorderItems?: (id: string, ids: string[]) => Promise<unknown>;
      }).reorderItems;
      if (typeof maybeReorder === 'function') {
        const updated = await maybeReorder.call(jobManager, jobId, parsed.data.itemIds);
        if (!updated) {
          res.status(404).json({ error: 'Job not found or expired' });
          return;
        }
        res.setHeader('Cache-Control', 'no-store');
        res.json(updated);
        return;
      }
      const job = await jobManager.ensureJob(jobId);
      if (!job) {
        res.status(404).json({ error: 'Job not found or expired' });
        return;
      }
      const byId = new Map(job.items.map((item) => [item.itemId, item]));
      const seen = new Set<string>();
      const reordered = [];
      for (const id of parsed.data.itemIds) {
        const found = byId.get(id);
        if (found && !seen.has(id)) {
          reordered.push(found);
          seen.add(id);
        }
      }
      for (const item of job.items) {
        if (!seen.has(item.itemId)) reordered.push(item);
      }
      job.items = reordered;
      await jobManager.syncJob(job);
      const updated = await jobManager.ensurePublicJob(jobId);
      res.setHeader('Cache-Control', 'no-store');
      res.json(updated);
    } catch (err) {
      next(err);
    }
  });

  // Update item slot (front | back | null)
  app.patch('/api/jobs/:jobId/items/:itemId', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const jobId = param(req.params.jobId);
      const itemId = param(req.params.itemId);
      const rawSlot = req.body?.slot;
      const slot = rawSlot === 'front' || rawSlot === 'back' ? rawSlot : null;
      const item = await jobManager.updateItemSlot(jobId, itemId, slot);
      if (!item) {
        res.status(404).json({ error: 'Job or item not found' });
        return;
      }
      res.json({ item: jobManager.toPublicItem(item) });
    } catch (err) {
      next(err);
    }
  });

  // Split a 2-in-1 capture into front & back items
  app.post('/api/jobs/:jobId/items/:itemId/split', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const jobId = param(req.params.jobId);
      const itemId = param(req.params.itemId);
      const job = await jobManager.ensureJob(jobId);
      const item = job?.items.find((i) => i.itemId === itemId);
      if (!job || !item) {
        res.status(404).json({ error: 'Job or item not found' });
        return;
      }

      const rawDir = req.body?.direction;
      const direction: 'auto' | 'horizontal' | 'vertical' =
        rawDir === 'horizontal' || rawDir === 'vertical' ? rawDir : 'auto';

      await jobManager.ensureFileLocal(jobId, item.originalPath);
      const srcBuffer = await fsPromises.readFile(item.originalPath);
      const [side1Buf, side2Buf] = await splitImageBuffer(srcBuffer, direction);

      if (job.wiped) {
        res.status(404).json({ error: 'Job not found or expired' });
        return;
      }

      const baseName = item.filename.replace(/\.[^.]+$/, '');
      const frontItem = await jobManager.addFileToJob(jobId, {
        buffer: side1Buf,
        filename: `${baseName}_front.png`,
        mimeType: 'image/png',
        slot: 'front',
      });
      let backItem;
      try {
        backItem = await jobManager.addFileToJob(jobId, {
          buffer: side2Buf,
          filename: `${baseName}_back.png`,
          mimeType: 'image/png',
          slot: 'back',
        });
      } catch (err) {
        await jobManager.removeItem(jobId, frontItem.itemId).catch(() => undefined);
        throw err;
      }

      // Only remove original item after both split halves succeeded
      await jobManager.removeItem(jobId, itemId);

      const updatedJob = await jobManager.ensurePublicJob(jobId);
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
  app.get('/api/jobs/:jobId/items/:itemId/proxy', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const jobId = param(req.params.jobId);
      const itemId = param(req.params.itemId);
      const job = await jobManager.ensureJob(jobId);
      const item = job?.items.find((i) => i.itemId === itemId);
      if (!job || !item) {
        res.status(404).json({ error: 'Item not found' });
        return;
      }
      await jobManager.ensureFileLocal(jobId, item.proxyPath);
      res.setHeader('Cache-Control', 'no-store');
      res.sendFile(item.proxyPath);
    } catch (err) {
      next(err);
    }
  });

  // Serve processed proxy image (no-store)
  app.get('/api/jobs/:jobId/items/:itemId/processed', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const jobId = param(req.params.jobId);
      const itemId = param(req.params.itemId);
      const job = await jobManager.ensureJob(jobId);
      const item = job?.items.find((i) => i.itemId === itemId);
      if (!job || !item || !item.processedProxyPath) {
        res.status(404).json({ error: 'Processed item not found' });
        return;
      }
      await jobManager.ensureFileLocal(jobId, item.processedProxyPath);
      res.setHeader('Cache-Control', 'no-store');
      res.sendFile(item.processedProxyPath);
    } catch (err) {
      next(err);
    }
  });

  // Process items through Cloud AI / CV Pipeline
  app.post('/api/jobs/:jobId/process', async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (!(await applyRateLimit(req, res, 'job-process', 60))) return;
      const job = await jobManager.ensureJob(param(req.params.jobId));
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
      await jobManager.ensureItemFilesLocal(job, parsed.data.itemIds);
      const output = await processJobItems(
        job,
        parsed.data.itemIds,
        parsed.data.preset,
        parsed.data.recipe,
        parsed.data.passportSize,
      );

      const touchedPaths = output.processed
        .map((proc) => job.items.find((i) => i.itemId === proc.itemId))
        .filter((item): item is NonNullable<typeof item> => Boolean(item))
        .flatMap((item) => [item.processedPath, item.processedProxyPath].filter((p): p is string => Boolean(p)));
      await jobManager.syncJob(job, touchedPaths);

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
      if (!(await applyRateLimit(req, res, 'job-render-sheet', 60))) return;
      const job = await jobManager.ensureJob(param(req.params.jobId));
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
      const renderInput: typeof parsed.data & { scalePercent?: number } = { ...parsed.data };
      await jobManager.ensureItemFilesLocal(job, renderInput.itemIds);
      if (renderInput.printerProfileId) {
        const profile = await shopStore.getProfileById(renderInput.printerProfileId);
        if (profile) {
          if (req.body?.offsetXmm === undefined) {
            renderInput.offsetXmm = profile.offsetXmm;
          }
          if (req.body?.offsetYmm === undefined) {
            renderInput.offsetYmm = profile.offsetYmm;
          }
          if (profile.scalePercent !== undefined) {
            renderInput.scalePercent = profile.scalePercent;
          }
        }
      }

      const rendered = await renderSheetOutput(job, renderInput);

      if (
        renderInput.format === 'pdf' ||
        renderInput.format === 'batch-pdf' ||
        renderInput.format === 'jpeg'
      ) {
        await shopStore.recordSheetPrinted(job.jobId, rendered.pageCount, renderInput.preset);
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

  // Submit self-service print order into daily counter queue (jobToken OR counter auth)
  app.post('/api/jobs/:jobId/submit', async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (!(await applyRateLimit(req, res, 'job-submit', 30))) return;
      const jobId = param(req.params.jobId);
      const job = await jobManager.ensureJob(jobId);
      if (!job) {
        res.status(404).json({ error: 'Job not found or expired' });
        return;
      }

      const parsed = SubmitOrderRequestSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid order submission', details: parsed.error.flatten() });
        return;
      }

      const selectedItems =
        parsed.data.itemIds && parsed.data.itemIds.length > 0
          ? parsed.data.itemIds
              .map((id) => job.items.find((item) => item.itemId === id))
              .filter((item): item is NonNullable<typeof item> => Boolean(item))
          : job.items;

      if (selectedItems.length === 0) {
        res.status(400).json({ error: 'At least one uploaded item is required to submit an order' });
        return;
      }

      jobManager.touchJob(job.jobId);

      const config: PrintOrderConfig = {
        ...(parsed.data.passportSize ? { passportSize: parsed.data.passportSize } : {}),
        ...(parsed.data.fitMode ? { fitMode: parsed.data.fitMode } : {}),
        ...(parsed.data.cutMarks !== undefined ? { cutMarks: parsed.data.cutMarks } : {}),
        ...(parsed.data.borderless !== undefined ? { borderless: parsed.data.borderless } : {}),
        ...(parsed.data.marginMm !== undefined ? { marginMm: parsed.data.marginMm } : {}),
        ...(parsed.data.collage ? { collage: parsed.data.collage } : {}),
        ...(parsed.data.itemIds && parsed.data.itemIds.length > 0
          ? { itemIds: selectedItems.map((item) => item.itemId) }
          : {}),
      };

      const order = await shopStore.createOrder({
        jobId: job.jobId,
        preset: parsed.data.preset,
        paper: parsed.data.paper,
        copies: parsed.data.copies,
        itemCount: selectedItems.length,
        customerName: parsed.data.customerName,
        note: parsed.data.note,
        config,
      });

      jobManager.emitSse(job.jobId, 'order-submitted', { jobId: job.jobId, order });
      res.setHeader('Cache-Control', 'no-store');
      res.status(201).json({ order });
    } catch (err) {
      next(err);
    }
  });

  // Portal Ready Optimizer: resize & iteratively compress JPEG under strict KB limits
  app.post(
    '/api/jobs/:jobId/items/:itemId/portal-export',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        if (!(await applyRateLimit(req, res, 'job-portal-export', 60))) return;
        const jobId = param(req.params.jobId);
        const itemId = param(req.params.itemId);
        const job = await jobManager.ensureJob(jobId);
        const item = job?.items.find((i) => i.itemId === itemId);
        if (!job || !item) {
          res.status(404).json({ error: 'Job or item not found' });
          return;
        }

        const parsed = PortalExportSchema.safeParse(req.body ?? {});
        if (!parsed.success) {
          res.status(400).json({ error: 'Invalid portal-export payload', details: parsed.error.flatten() });
          return;
        }

        jobManager.touchJob(job.jobId);
        await jobManager.ensureItemFilesLocal(job, [itemId]);
        const result = await exportPortalOptimizedJpeg(item, parsed.data);
        await shopStore.recordPortalExport(job.jobId);

        const safeBase = path.parse(item.filename || 'document').name.replace(/[^a-zA-Z0-9_-]/g, '_');
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('Content-Type', 'image/jpeg');
        res.setHeader(
          'Content-Disposition',
          `inline; filename="${safeBase}-portal-${result.width}x${result.height}.jpg"`,
        );
        res.setHeader('X-Final-Size-Bytes', String(result.sizeBytes));
        res.setHeader('X-Final-Quality', String(result.quality));
        res.setHeader('X-Final-Width', String(result.width));
        res.setHeader('X-Final-Height', String(result.height));
        res.send(result.buffer);
      } catch (err) {
        next(err);
      }
    },
  );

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

  app.get('/api/shop/pricing', async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const pricing = await shopStore.getPricing();
      res.json({ pricing });
    } catch (err) {
      next(err);
    }
  });

  app.put('/api/shop/pricing', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = ShopPricingPatchSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid pricing configuration', details: parsed.error.flatten() });
        return;
      }
      const pricing = await shopStore.updatePricing(parsed.data);
      res.json({ pricing });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/shop/settings', async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const settings = await shopStore.getSettings();
      res.json({ settings });
    } catch (err) {
      next(err);
    }
  });

  app.put('/api/shop/settings', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = ShopSettingsPatchSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid shop settings', details: parsed.error.flatten() });
        return;
      }
      const settings = await shopStore.updateSettings(parsed.data);
      jobManager.setDefaultTtlSeconds(settings.jobTtlSeconds);
      res.json({ settings });
    } catch (err) {
      next(err);
    }
  });

  app.put('/api/shop/pin', async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (process.env.SHOP_PIN?.trim()) {
        res.status(400).json({ error: 'Counter PIN is locked by environment SHOP_PIN' });
        return;
      }
      const rawPin = typeof req.body?.pin === 'string' ? req.body.pin.trim() : '';
      if (rawPin && (rawPin.length < 4 || rawPin.length > 24)) {
        res.status(400).json({ error: 'Counter PIN must be 4-24 characters (or empty to disable)' });
        return;
      }
      const result = await shopStore.setCounterPin(rawPin || null);
      if (result.pinSource !== 'none') {
        const sessionToken = setSessionCookie(res);
        res.json({ ok: true, pinRequired: true, pinSource: result.pinSource, sessionToken });
        return;
      }
      clearSessionCookie(res);
      res.json({ ok: true, pinRequired: false, pinSource: result.pinSource });
    } catch (err) {
      next(err);
    }
  });

  // Self-service order token queue (counter auth required)
  app.get('/api/shop/orders', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const rawLimit = Number(req.query.limit ?? 100);
      const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(200, Math.round(rawLimit))) : 100;
      const orders = await shopStore.listOrders(limit);
      res.setHeader('Cache-Control', 'no-store');
      res.json({ orders });
    } catch (err) {
      next(err);
    }
  });

  app.patch('/api/shop/orders/:orderId', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const orderId = param(req.params.orderId);
      const parsed = UpdateOrderStatusSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid order status', details: parsed.error.flatten() });
        return;
      }
      const order = await shopStore.updateOrderStatus(orderId, parsed.data.status);
      if (!order) {
        res.status(404).json({ error: 'Order not found' });
        return;
      }
      res.setHeader('Cache-Control', 'no-store');
      res.json({ order });
    } catch (err) {
      next(err);
    }
  });

  // Printable A5 Counter Standee Poster PDF pointing to <baseUrl>/order (counter auth required)
  app.get('/api/shop/standee.pdf', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const requestedOrigin =
        typeof req.query.baseUrl === 'string' ? sanitizeHttpOrigin(req.query.baseUrl) : null;
      const resolvedOrigin =
        resolveBaseUrl(req, requestedOrigin ?? undefined) || 'http://localhost:5173';
      const orderUrl = `${resolvedOrigin}/order`;

      const settings = await shopStore.getSettings();
      const pdfBuf = await generateStandeePosterPdf({
        shopName: settings.shopName,
        receiptSubtitle: settings.receiptSubtitle,
        receiptFooter: settings.receiptFooter,
        orderUrl,
        ttlMinutes: Math.max(1, Math.round(settings.jobTtlSeconds / 60)),
      });

      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', 'inline; filename="docprint-standee-A5.pdf"');
      res.send(pdfBuf);
    } catch (err) {
      next(err);
    }
  });

  // Silent Windows Print Bridge (no browser print-margin dialog)
  app.post('/api/shop/print-silent', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const jobId = typeof req.body?.jobId === 'string' ? req.body.jobId : '';
      if (!JOB_ID_RE.test(jobId)) {
        res.status(400).json({ error: 'Invalid job ID format' });
        return;
      }
      const job = await jobManager.ensureJob(jobId);
      if (!job) {
        res.status(404).json({ error: 'Job not found or expired' });
        return;
      }

      const parsedSheet = RenderSheetRequestSchema.safeParse(req.body?.sheetPayload ?? {});
      if (!parsedSheet.success) {
        res.status(400).json({ error: 'Invalid sheetPayload', details: parsedSheet.error.flatten() });
        return;
      }

      if (process.platform !== 'win32') {
        res.status(400).json({
          available: false,
          reason: 'Silent Windows printing is only available on Windows PCs',
        });
        return;
      }

      const printerName = typeof req.body?.printerName === 'string' ? req.body.printerName.trim() : '';
      if (!printerName) {
        res.status(400).json({
          available: false,
          reason: 'printerName is required for silent printing',
        });
        return;
      }

      const bridgeScript = path.resolve(SERVER_ROOT, '..', 'scripts', 'print-bridge.ps1');
      if (!fs.existsSync(bridgeScript)) {
        res.status(400).json({
          available: false,
          reason: 'Windows print bridge script (scripts/print-bridge.ps1) not found',
        });
        return;
      }

      const renderInput: typeof parsedSheet.data & { format: 'pdf'; scalePercent?: number } = {
        ...parsedSheet.data,
        format: 'pdf' as const,
      };
      if (renderInput.printerProfileId) {
        const profile = await shopStore.getProfileById(renderInput.printerProfileId);
        if (profile) {
          if (req.body?.sheetPayload?.offsetXmm === undefined) {
            renderInput.offsetXmm = profile.offsetXmm;
          }
          if (req.body?.sheetPayload?.offsetYmm === undefined) {
            renderInput.offsetYmm = profile.offsetYmm;
          }
          if (profile.scalePercent !== undefined) {
            renderInput.scalePercent = profile.scalePercent;
          }
        }
      }

      const rendered = await renderSheetOutput(job, renderInput);
      const tmpPdf = path.join(
        os.tmpdir(),
        `docprint_silent_${Date.now()}_${crypto.randomBytes(6).toString('hex')}.pdf`,
      );
      await fsPromises.writeFile(tmpPdf, rendered.buffer);

      try {
        await execFileAsync(
          'powershell.exe',
          [
            '-NoProfile',
            '-NonInteractive',
            '-ExecutionPolicy',
            'Bypass',
            '-File',
            bridgeScript,
            '-PdfPath',
            tmpPdf,
            '-PrinterName',
            printerName,
          ],
          { timeout: 25_000 },
        );
        await shopStore.recordSheetPrinted(job.jobId, rendered.pageCount, renderInput.preset);
        res.json({
          ok: true,
          available: true,
          printed: true,
          printerName,
          pageCount: rendered.pageCount,
        });
      } catch (err) {
        const stderr =
          err && typeof err === 'object' && 'stderr' in err && typeof err.stderr === 'string'
            ? err.stderr
                .split(/\r?\n/)
                .map((s) => s.trim())
                .find((s) => s.length > 0 && !/powershell\.exe|print-bridge\.ps1|CategoryInfo|FullyQualifiedErrorId|At\s+.*:\d+/i.test(s))
            : undefined;
        const reason = stderr || `Silent print failed for printer "${printerName}"`;
        res.status(400).json({
          available: false,
          reason,
        });
      } finally {
        await fsPromises.rm(tmpPdf, { force: true }).catch(() => undefined);
      }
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
        if (!JOB_ID_RE.test(jobId)) {
          res.status(400).json({ error: 'Invalid job ID format' });
          return;
        }
        const job = await jobManager.ensureJob(jobId);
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
        const updatedJob = await jobManager.ensurePublicJob(jobId);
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

  // Thermal Receipt PDF (58mm or 80mm roll width)
  app.get('/api/jobs/:jobId/receipt.pdf', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const jobId = param(req.params.jobId);
      const job = await jobManager.ensurePublicJob(jobId);
      if (!job) {
        res.status(404).json({ error: 'Job not found or expired' });
        return;
      }

      const widthMm: 58 | 80 = req.query.widthMm === '58' ? 58 : 80;
      const parsedPreset = PresetIdSchema.safeParse(req.query.preset ?? 'doc-clean-a4');
      if (!parsedPreset.success) {
        res.status(400).json({ error: 'Invalid receipt preset' });
        return;
      }

      const rawCopies = Number(req.query.copies ?? 1);
      const copies = Number.isFinite(rawCopies)
        ? Math.max(1, Math.min(20, Math.round(rawCopies)))
        : 1;

      const [pricing, settings] = await Promise.all([shopStore.getPricing(), shopStore.getSettings()]);
      const pdfBuf = await generateThermalReceiptPdf({
        jobId,
        widthMm,
        preset: parsedPreset.data,
        copies,
        pricing,
        settings,
      });

      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader(
        'Content-Disposition',
        `inline; filename="docprint-receipt-${jobId}-${widthMm}mm.pdf"`,
      );
      res.send(pdfBuf);
    } catch (err) {
      next(err);
    }
  });

  // Serve client/dist statically in production if it exists (Vercel serves static CDN directly)
  const clientDistDir =
    options.clientDistDir ?? path.resolve(SERVER_ROOT, '..', 'client', 'dist');
  if (!process.env.VERCEL && fs.existsSync(clientDistDir)) {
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
    if (err instanceof URIError) {
      res.status(400).json({ error: 'Malformed URL encoding' });
      return;
    }
    if (err instanceof multer.MulterError) {
      res.status(400).json({ error: err.message });
      return;
    }
    const errName = err instanceof Error ? err.name : '';
    if (errName === 'BlobStoreSuspendedError') {
      console.error('[DocPrint API] Vercel Blob store suspended:', err);
      res.status(503).json({
        error: 'Ephemeral file storage is suspended on Vercel Blob. Restore the store or switch storage backend.',
      });
      return;
    }
    console.error('[DocPrint API] Unhandled error:', err);
    res.status(500).json({ error: 'Internal server error' });
  });

  return { app, jobManager };
}
