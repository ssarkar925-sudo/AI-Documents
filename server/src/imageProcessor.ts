import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { calculateEffectiveDpi, PROXY_MAX_DIMENSION } from './jobManager.js';

// Serverless OOM protection: disable libvips op cache and cap per-op threads.
sharp.cache(false);
sharp.concurrency(1);
import {
  HttpError,
  type CropRect,
  type JobItem,
  type JobRecord,
  type NormalizedPoint,
  type PipelineRecipe,
  type PortalExportRequestInput,
  type PresetId,
  type ProcessedItemResult,
} from './types.js';

export type AiProviderName =
  | 'cloud-ai-endpoint'
  | 'gemini-vision'
  | 'openai-vision'
  | 'openrouter-vision'
  | 'nvidia-nim-vision'
  | 'groq-vision'
  | 'cloud-cv-worker';

export function getConfiguredAiProviders(): AiProviderName[] {
  const providers: AiProviderName[] = [];
  if (process.env.CLOUD_AI_ENDPOINT?.trim()) providers.push('cloud-ai-endpoint');
  if (process.env.GEMINI_API_KEY?.trim()) providers.push('gemini-vision');
  if (process.env.OPENAI_API_KEY?.trim()) providers.push('openai-vision');
  if (process.env.OPENROUTER_API_KEY?.trim()) providers.push('openrouter-vision');
  if (process.env.NVIDIA_API_KEY?.trim()) providers.push('nvidia-nim-vision');
  if (process.env.GROQ_API_KEY?.trim()) providers.push('groq-vision');
  providers.push('cloud-cv-worker');
  return providers;
}

export function getDefaultRecipeForPreset(
  preset: PresetId,
  existing?: Partial<PipelineRecipe>,
): PipelineRecipe {
  const base: PipelineRecipe = {
    mode: 'doc',
    rotate90: 0,
    straightenDeg: 0,
    flipH: false,
    brightness: 0,
    contrast: 0,
    exposure: 0,
    saturation: 0,
    warmth: 0,
    sharpen: 0,
    deshadow: 0,
    docMode: 'color-preserve',
    aiEnhance: false,
    aiUpscale: false,
    aiBgReplace: 'none',
    formalAttire: 'none',
    autoQuad: false,
    autoOrient: true,
    aadhaarCutoutOnly: false,
    watermark: 'none',
    redactions: [],
  };

  let presetDefaults: Partial<PipelineRecipe> = {};
  switch (preset) {
    case 'doc-clean-a4':
      presetDefaults = {
        mode: 'doc',
        deshadow: 75,
        contrast: 20,
        sharpen: 35,
        docMode: 'grayscale',
        aiEnhance: true,
        autoQuad: true,
      };
      break;
    case 'doc-color-a4':
      presetDefaults = {
        mode: 'doc',
        deshadow: 75,
        contrast: 18,
        sharpen: 35,
        docMode: 'color-preserve',
        aiEnhance: true,
        autoQuad: true,
      };
      break;
    case 'id-fb-a4':
    case 'id-fb-4x6':
      presetDefaults = {
        mode: 'id',
        deshadow: 22,
        contrast: 12,
        sharpen: 30,
        docMode: 'color-preserve',
        aiEnhance: true,
        autoQuad: true,
      };
      break;
    case 'aadhaar-pan-a4':
      presetDefaults = {
        mode: 'id',
        deshadow: 22,
        contrast: 12,
        sharpen: 30,
        docMode: 'color-preserve',
        aiEnhance: true,
        autoQuad: true,
        autoOrient: true,
      };
      break;
    case 'passport-8up-4x6':
    case 'passport-bg-4x6':
      presetDefaults = {
        mode: 'photo',
        exposure: 8,
        contrast: 8,
        sharpen: 20,
        aiEnhance: true,
        aiBgReplace: 'white',
      };
      break;
    case 'photo-4x6':
      presetDefaults = {
        mode: 'photo',
        exposure: 6,
        contrast: 10,
        saturation: 12,
        sharpen: 20,
        aiEnhance: true,
      };
      break;
    case 'custom':
    default:
      presetDefaults = {};
      break;
  }

  return {
    ...base,
    ...presetDefaults,
    ...existing,
  };
}

function getTargetInchesForPreset(
  preset: PresetId,
  passportSize: '35x45mm' | '2x2in' = '35x45mm',
): { wIn: number; hIn: number } {
  switch (preset) {
    case 'id-fb-a4':
    case 'id-fb-4x6':
    case 'aadhaar-pan-a4':
      return { wIn: 85.6 / 25.4, hIn: 53.98 / 25.4 };
    case 'passport-8up-4x6':
    case 'passport-bg-4x6':
      return passportSize === '2x2in'
        ? { wIn: 2.0, hIn: 2.0 }
        : { wIn: 35 / 25.4, hIn: 45 / 25.4 };
    case 'photo-4x6':
      return { wIn: 4.0, hIn: 6.0 };
    case 'doc-clean-a4':
    case 'doc-color-a4':
    case 'custom':
    default:
      return { wIn: 210 / 25.4, hIn: 297 / 25.4 };
  }
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

interface ExternalAiAnalysisResult {
  provider: AiProviderName;
  quad?: [NormalizedPoint, NormalizedPoint, NormalizedPoint, NormalizedPoint];
  crop?: CropRect;
  faceBox?: CropRect;
  detectedType?: 'doc' | 'id' | 'photo';
  rotate90?: 0 | 90 | 180 | 270;
  notes: string[];
}

function sanitizeLogMessage(err: unknown): string {
  const raw =
    err instanceof Error
      ? err.name === 'AbortError'
        ? 'timeout'
        : err.message
      : String(err);
  return raw
    .replace(/([?&]key=)[^&\s]+/gi, '$1[REDACTED]')
    .replace(/(Bearer\s+)[A-Za-z0-9._-]+/gi, '$1[REDACTED]')
    .slice(0, 120);
}

export function validateNormalizedQuad(
  quad: unknown,
): [NormalizedPoint, NormalizedPoint, NormalizedPoint, NormalizedPoint] | undefined {
  if (!Array.isArray(quad) || quad.length !== 4) return undefined;
  const rawPts = quad.map((p) => ({
    x: p && typeof p === 'object' ? Number((p as NormalizedPoint).x) : NaN,
    y: p && typeof p === 'object' ? Number((p as NormalizedPoint).y) : NaN,
  }));
  if (rawPts.some((p) => !Number.isFinite(p.x) || !Number.isFinite(p.y) || p.x < 0 || p.y < 0)) {
    return undefined;
  }

  // Gemini frequently returns [0..1000] scale even when [0..1] is requested.
  // Require max coord > 2 so a single hallucinated coord like 1.6 is clamped instead of /1000.
  const maxCoord = Math.max(...rawPts.map((p) => Math.max(p.x, p.y)));
  const usesThousandScale = maxCoord > 2;
  if (usesThousandScale && maxCoord > 1000.5) {
    return undefined;
  }
  const scale = usesThousandScale ? 1000 : 1;

  return rawPts.map((p) => ({
    x: clamp(p.x / scale, 0, 1),
    y: clamp(p.y / scale, 0, 1),
  })) as [NormalizedPoint, NormalizedPoint, NormalizedPoint, NormalizedPoint];
}

export function validateNormalizedRect(rect: unknown): CropRect | undefined {
  if (!rect || typeof rect !== 'object') return undefined;
  const r = rect as Partial<CropRect>;
  let x = Number(r.x);
  let y = Number(r.y);
  let w = Number(r.w);
  let h = Number(r.h);
  if (![x, y, w, h].every((v) => Number.isFinite(v) && v >= 0)) {
    return undefined;
  }

  // Require max coord > 2 so a single coord slightly > 1 (e.g. 1.6) is clamped instead of /1000.
  const maxCoord = Math.max(x, y, w, h);
  const usesThousandScale = maxCoord > 2;
  if (usesThousandScale) {
    if (maxCoord > 1000.5) return undefined;
    x /= 1000;
    y /= 1000;
    w /= 1000;
    h /= 1000;
  }

  x = clamp(x, 0, 0.96);
  y = clamp(y, 0, 0.96);
  w = clamp(w, 0, 1 - x);
  h = clamp(h, 0, 1 - y);
  if (w < 0.04 || h < 0.04) return undefined;
  return { x, y, w, h };
}

function parseVisionJsonText(
  rawText: string,
  provider: AiProviderName,
  fallbackNote: string,
): ExternalAiAnalysisResult | null {
  try {
    const cleaned = rawText
      .trim()
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();
    let jsonText = cleaned;
    let parsed: {
      quad?: unknown;
      crop?: unknown;
      faceBox?: unknown;
      detectedType?: unknown;
      topEdge?: unknown;
      rotate90?: unknown;
      notes?: unknown;
    };
    try {
      parsed = JSON.parse(jsonText);
    } catch {
      const start = cleaned.indexOf('{');
      const end = cleaned.lastIndexOf('}');
      if (start === -1 || end <= start) {
        return null;
      }
      jsonText = cleaned.slice(start, end + 1);
      parsed = JSON.parse(jsonText);
    }
    if (!parsed || typeof parsed !== 'object') {
      return null;
    }

    const validQuad = validateNormalizedQuad(parsed.quad);
    const validCrop = validateNormalizedRect(parsed.crop);
    const validFaceBox = validateNormalizedRect(parsed.faceBox);
    const detectedType =
      parsed.detectedType === 'doc' ||
      parsed.detectedType === 'id' ||
      parsed.detectedType === 'photo'
        ? parsed.detectedType
        : undefined;

    let rotate90: 0 | 90 | 180 | 270 | undefined;
    if (parsed.topEdge === 'top') rotate90 = 0;
    else if (parsed.topEdge === 'left') rotate90 = 90;
    else if (parsed.topEdge === 'bottom') rotate90 = 180;
    else if (parsed.topEdge === 'right') rotate90 = 270;
    else if (
      parsed.rotate90 === 0 ||
      parsed.rotate90 === 90 ||
      parsed.rotate90 === 180 ||
      parsed.rotate90 === 270
    ) {
      rotate90 = parsed.rotate90;
    }

    // Require at least one actionable field so empty/invalid responses continue the fallback chain
    if (!validQuad && !validCrop && !validFaceBox && !detectedType && rotate90 === undefined) {
      return null;
    }

    const notes =
      Array.isArray(parsed.notes) && parsed.notes.length > 0
        ? parsed.notes.filter((n): n is string => typeof n === 'string' && n.trim().length > 0)
        : [fallbackNote];

    return {
      provider,
      quad: validQuad,
      crop: validCrop,
      faceBox: validFaceBox,
      detectedType,
      rotate90,
      notes: notes.length > 0 ? notes : [fallbackNote],
    };
  } catch {
    return null;
  }
}

async function callOpenAiCompatibleVision(params: {
  provider: AiProviderName;
  endpoint: string;
  apiKey: string;
  model: string;
  base64: string;
  prompt: string;
  timeoutMs?: number;
}): Promise<ExternalAiAnalysisResult | null> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), params.timeoutMs ?? 4500);
  try {
    const res = await fetch(params.endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${params.apiKey}`,
      },
      body: JSON.stringify({
        model: params.model,
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: params.prompt },
              {
                type: 'image_url',
                image_url: { url: `data:image/jpeg;base64,${params.base64}` },
              },
            ],
          },
        ],
        temperature: 0.1,
        max_tokens: 300,
      }),
      signal: controller.signal,
    });
    if (!res.ok) {
      console.warn(`[vision] ${params.provider} failed: HTTP ${res.status}`);
      return null;
    }

    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const text = data.choices?.[0]?.message?.content;
    if (!text) return null;

    return parseVisionJsonText(text, params.provider, `${params.provider} analysis applied`);
  } catch (err) {
    console.warn(`[vision] ${params.provider} error: ${sanitizeLogMessage(err)}`);
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Optional external Cloud AI Adapter with resilient fallback chain:
 * CLOUD_AI_ENDPOINT -> GEMINI_API_KEY -> OPENAI_API_KEY -> OPENROUTER_API_KEY -> NVIDIA_API_KEY -> GROQ_API_KEY.
 * Returns null if none succeed, allowing seamless fallback to built-in cloud-cv-worker.
 */
async function tryExternalCloudAiAnalysis(
  proxyBuffer: Buffer,
  mode: PipelineRecipe['mode'],
): Promise<ExternalAiAnalysisResult | null> {
  const configured = getConfiguredAiProviders().filter((p) => p !== 'cloud-cv-worker');
  if (configured.length === 0) {
    return null;
  }

  const deadline = Date.now() + 11000;
  const remainingMs = () => deadline - Date.now();

  // Downscale proxy to <= 768px JPEG (q=75) for fast external vision transfer
  const visionJpeg = await sharp(proxyBuffer)
    .resize({ width: 768, height: 768, fit: 'inside', withoutEnlargement: true })
    .flatten({ background: '#ffffff' })
    .jpeg({ quality: 75 })
    .toBuffer();

  const base64 = visionJpeg.toString('base64');
  const prompt =
    mode === 'photo'
      ? 'Analyze this photo for 35:45 passport printing. If it is a small photo sitting on a blank scanner bed, return "crop" bounding ONLY the photo. Otherwise, if it is a portrait/selfie, frame a tight 35:45 head-and-shoulders "crop" including ~8-10% clean background headroom ABOVE the top of the hair so the head is not clipped at the top edge, and exclude any bottom date/timestamp (keep crop bottom y+h <= 0.93 if timestamp exists), plus "faceBox" around the face. Use [0..1] normalized coordinates (top-left origin). Respond strictly in JSON: {"crop":{"x":0,"y":0,"w":1,"h":1},"faceBox":{"x":0.3,"y":0.2,"w":0.4,"h":0.4},"topEdge":"top","detectedType":"photo","notes":["short note"]}.'
      : mode === 'id'
        ? 'Detect the 4 corners [TL,TR,BR,BL] in [0..1] normalized coords tightly INSIDE the primary foreground ID card edges (if a smaller laminated/plastic ID card sits on top of a larger printed letter or form, crop ONLY the smaller foreground card and ignore the underlying letter), excluding any surrounding leather or desk. Also answer "topEdge": which edge of the raw photo currently holds the TOP of that foreground card ("top"|"left"|"bottom"|"right")? Respond strictly in JSON: {"quad":[{"x":0,"y":0},{"x":1,"y":0},{"x":1,"y":1},{"x":0,"y":1}],"topEdge":"top","detectedType":"id","notes":["short note"]}.'
        : 'Detect the 4 corners [TL,TR,BR,BL] in [0..1] normalized coords tightly INSIDE the foreground page edges, excluding any surrounding leather, desk, or underlying sheets. Also answer "topEdge": which edge of the raw photo currently holds the TOP of the page/text ("top"|"left"|"bottom"|"right")? And "detectedType" ("doc"|"id"). Respond strictly in JSON: {"quad":[{"x":0,"y":0},{"x":1,"y":0},{"x":1,"y":1},{"x":0,"y":1}],"topEdge":"top","detectedType":"doc","notes":["short note"]}.';

  const customEndpoint = process.env.CLOUD_AI_ENDPOINT?.trim();
  if (customEndpoint) {
    const rem = remainingMs();
    if (rem < 1800) return null;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), Math.min(4800, rem));
    try {
      const res = await fetch(customEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ imageBase64: base64, mode }),
        signal: controller.signal,
      });
      if (res.ok) {
        const json = (await res.json()) as { quad?: unknown; notes?: unknown };
        const notes =
          Array.isArray(json.notes) && json.notes.length > 0
            ? json.notes.filter((n): n is string => typeof n === 'string')
            : ['Cloud AI endpoint analysis applied'];
        return {
          provider: 'cloud-ai-endpoint',
          quad: validateNormalizedQuad(json.quad),
          notes,
        };
      }
      console.warn(`[vision] cloud-ai-endpoint failed: HTTP ${res.status}`);
    } catch (err) {
      console.warn(`[vision] cloud-ai-endpoint error: ${sanitizeLogMessage(err)}`);
    } finally {
      clearTimeout(timeout);
    }
  }

  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  if (geminiKey) {
    const rem = remainingMs();
    if (rem < 1800) return null;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), Math.min(4800, rem));
    const geminiModel = process.env.GEMINI_VISION_MODEL?.trim() || 'gemini-3.5-flash-lite';
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        geminiModel,
      )}:generateContent?key=${encodeURIComponent(geminiKey)}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                { text: prompt },
                { inline_data: { mime_type: 'image/jpeg', data: base64 } },
              ],
            },
          ],
          generationConfig: { responseMimeType: 'application/json', temperature: 0 },
        }),
        signal: controller.signal,
      });
      if (res.ok) {
        const data = (await res.json()) as {
          candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        };
        const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
        if (text) {
          const parsed = parseVisionJsonText(
            text,
            'gemini-vision',
            'Gemini Vision document analysis applied',
          );
          if (parsed) return parsed;
        }
      } else {
        console.warn(`[vision] gemini-vision failed: HTTP ${res.status}`);
      }
    } catch (err) {
      console.warn(`[vision] gemini-vision error: ${sanitizeLogMessage(err)}`);
    } finally {
      clearTimeout(timeout);
    }
  }

  const openAiCompatibleChain: Array<{
    provider: AiProviderName;
    apiKey: string | undefined;
    endpoint: string;
    model: string;
  }> = [
    {
      provider: 'openai-vision',
      apiKey: process.env.OPENAI_API_KEY?.trim(),
      endpoint: 'https://api.openai.com/v1/chat/completions',
      model: process.env.OPENAI_VISION_MODEL?.trim() || 'gpt-4o-mini',
    },
    {
      provider: 'openrouter-vision',
      apiKey: process.env.OPENROUTER_API_KEY?.trim(),
      endpoint: 'https://openrouter.ai/api/v1/chat/completions',
      model: process.env.OPENROUTER_VISION_MODEL?.trim() || 'openai/gpt-4o-mini',
    },
    {
      provider: 'nvidia-nim-vision',
      apiKey: process.env.NVIDIA_API_KEY?.trim(),
      endpoint: 'https://integrate.api.nvidia.com/v1/chat/completions',
      model:
        process.env.NVIDIA_VISION_MODEL?.trim() || 'nvidia/nemotron-3.5-super-vl-120b-a12b',
    },
    {
      provider: 'groq-vision',
      apiKey: process.env.GROQ_API_KEY?.trim(),
      endpoint: 'https://api.groq.com/openai/v1/chat/completions',
      model:
        process.env.GROQ_VISION_MODEL?.trim() || 'meta-llama/llama-4-scout-17b-16e-instruct',
    },
  ];

  for (const candidate of openAiCompatibleChain) {
    if (!candidate.apiKey) continue;
    const rem = remainingMs();
    if (rem < 1800) break;
    const result = await callOpenAiCompatibleVision({
      provider: candidate.provider,
      endpoint: candidate.endpoint,
      apiKey: candidate.apiKey,
      model: candidate.model,
      base64,
      prompt,
      timeoutMs: Math.min(4600, rem),
    });
    if (result) return result;
  }

  return null;
}

/**
 * Built-in intelligent CV document/card boundary detector.
 * Samples border color & gradient energy on a 256px-max grid to detect a document/card
 * sitting on a contrasting surface and locates its 4 extreme corners (TL, TR, BR, BL).
 */
export async function detectDocumentQuad(
  imageBuffer: Buffer,
): Promise<{
  quad: [NormalizedPoint, NormalizedPoint, NormalizedPoint, NormalizedPoint];
  detectedNonFullFrame: boolean;
}> {
  const { data, info } = await sharp(imageBuffer)
    .resize({ width: 240, height: 240, fit: 'inside', withoutEnlargement: true })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const w = info.width;
  const h = info.height;
  if (w < 16 || h < 16) {
    return {
      quad: [
        { x: 0, y: 0 },
        { x: 1, y: 0 },
        { x: 1, y: 1 },
        { x: 0, y: 1 },
      ],
      detectedNonFullFrame: false,
    };
  }

  // Estimate outer border background color (median-like average of outer 3px ring)
  let bgR = 0;
  let bgG = 0;
  let bgB = 0;
  let bgCount = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (x < 3 || x >= w - 3 || y < 3 || y >= h - 3) {
        const idx = (y * w + x) * 3;
        bgR += data[idx];
        bgG += data[idx + 1];
        bgB += data[idx + 2];
        bgCount++;
      }
    }
  }
  bgR /= bgCount;
  bgG /= bgCount;
  bgB /= bgCount;
  const bgLum = 0.299 * bgR + 0.587 * bgG + 0.114 * bgB;

  // Grayscale + color distance from outer border
  const lum = new Float32Array(w * h);
  const diffFromBg = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const r = data[i * 3];
    const g = data[i * 3 + 1];
    const b = data[i * 3 + 2];
    lum[i] = 0.299 * r + 0.587 * g + 0.114 * b;
    diffFromBg[i] = Math.hypot(r - bgR, g - bgG, b - bgB);
  }

  // Foreground mask: pixels significantly brighter or color-distinct from border,
  // or strong Sobel edge responses
  const fgPoints: Array<{ x: number; y: number }> = [];
  let borderFgCount = 0;
  for (let y = 2; y < h - 2; y++) {
    for (let x = 2; x < w - 2; x++) {
      const idx = y * w + x;
      const gx =
        -lum[(y - 1) * w + (x - 1)] +
        lum[(y - 1) * w + (x + 1)] -
        2 * lum[y * w + (x - 1)] +
        2 * lum[y * w + (x + 1)] -
        lum[(y + 1) * w + (x - 1)] +
        lum[(y + 1) * w + (x + 1)];
      const gy =
        -lum[(y - 1) * w + (x - 1)] -
        2 * lum[(y - 1) * w + x] -
        lum[(y - 1) * w + (x + 1)] +
        lum[(y + 1) * w + (x - 1)] +
        2 * lum[(y + 1) * w + x] +
        lum[(y + 1) * w + (x + 1)];
      const edge = Math.hypot(gx, gy);

      const isDistinctFromBorder =
        diffFromBg[idx] > 38 && (bgLum < 170 ? lum[idx] > bgLum + 22 : true);
      if (isDistinctFromBorder || edge > 110) {
        fgPoints.push({ x, y });
        if (x < 6 || x >= w - 6 || y < 6 || y >= h - 6) {
          borderFgCount++;
        }
      }
    }
  }

  const areaFrac = fgPoints.length / (w * h);
  // If foreground fills < 10% or border already has strong foreground (full-frame scan), keep full frame
  if (areaFrac < 0.1 || areaFrac > 0.94 || borderFgCount > (w + h) * 0.45) {
    return {
      quad: [
        { x: 0, y: 0 },
        { x: 1, y: 0 },
        { x: 1, y: 1 },
        { x: 0, y: 1 },
      ],
      detectedNonFullFrame: false,
    };
  }

  // Locate extreme corners via sum/diff projections
  let tl = fgPoints[0];
  let tr = fgPoints[0];
  let br = fgPoints[0];
  let bl = fgPoints[0];
  let minSum = Infinity;
  let maxSum = -Infinity;
  let minDiff = Infinity;
  let maxDiff = -Infinity;

  for (const p of fgPoints) {
    const s = p.x + p.y;
    const d = p.x - p.y;
    if (s < minSum) {
      minSum = s;
      tl = p;
    }
    if (s > maxSum) {
      maxSum = s;
      br = p;
    }
    if (d > maxDiff) {
      maxDiff = d;
      tr = p;
    }
    if (d < minDiff) {
      minDiff = d;
      bl = p;
    }
  }

  const quad: [NormalizedPoint, NormalizedPoint, NormalizedPoint, NormalizedPoint] = [
    { x: clamp(tl.x / (w - 1), 0, 1), y: clamp(tl.y / (h - 1), 0, 1) },
    { x: clamp(tr.x / (w - 1), 0, 1), y: clamp(tr.y / (h - 1), 0, 1) },
    { x: clamp(br.x / (w - 1), 0, 1), y: clamp(br.y / (h - 1), 0, 1) },
    { x: clamp(bl.x / (w - 1), 0, 1), y: clamp(bl.y / (h - 1), 0, 1) },
  ];

  // Validate quad is sensible (positive area, spans at least 25% width & height)
  const quadW = Math.max(quad[1].x - quad[0].x, quad[2].x - quad[3].x);
  const quadH = Math.max(quad[3].y - quad[0].y, quad[2].y - quad[1].y);
  if (quadW < 0.25 || quadH < 0.25) {
    return {
      quad: [
        { x: 0, y: 0 },
        { x: 1, y: 0 },
        { x: 1, y: 1 },
        { x: 0, y: 1 },
      ],
      detectedNonFullFrame: false,
    };
  }

  return { quad, detectedNonFullFrame: true };
}

function isFullFrameQuad(
  quad: [NormalizedPoint, NormalizedPoint, NormalizedPoint, NormalizedPoint],
): boolean {
  const eps = 0.005;
  return (
    Math.abs(quad[0].x) < eps &&
    Math.abs(quad[0].y) < eps &&
    Math.abs(quad[1].x - 1) < eps &&
    Math.abs(quad[1].y) < eps &&
    Math.abs(quad[2].x - 1) < eps &&
    Math.abs(quad[2].y - 1) < eps &&
    Math.abs(quad[3].x) < eps &&
    Math.abs(quad[3].y - 1) < eps
  );
}

function isValidConvexQuad(pts: Array<{ x: number; y: number }>): boolean {
  if (pts.length !== 4) return false;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let area2 = 0;

  for (let i = 0; i < 4; i++) {
    const p = pts[i];
    const q = pts[(i + 1) % 4];
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return false;
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
    area2 += p.x * q.y - q.x * p.y;
  }

  // Require positive non-degenerate area and bounding box
  if (maxX - minX < 8 || maxY - minY < 8 || Math.abs(area2) * 0.5 < 64) {
    return false;
  }

  // Check consistent winding (convexity, no self-intersections or collinear triplets)
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % 4];
    const c = pts[(i + 2) % 4];
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (Math.abs(cross) < 1e-3) return false;
    const curSign = cross > 0 ? 1 : -1;
    if (sign === 0) sign = curSign;
    else if (sign !== curSign) return false;
  }
  return true;
}

/**
 * Solves 8x8 linear system Ax = b via Gaussian elimination with partial pivoting
 * to compute 3x3 projective homography from destination rectangle -> source quad.
 */
function computeHomography(
  dstPts: Array<{ x: number; y: number }>,
  srcPts: Array<{ x: number; y: number }>,
): Float64Array | null {
  const A: number[][] = [];
  const b: number[] = [];

  for (let i = 0; i < 4; i++) {
    const u = dstPts[i].x;
    const v = dstPts[i].y;
    const x = srcPts[i].x;
    const y = srcPts[i].y;
    A.push([u, v, 1, 0, 0, 0, -x * u, -x * v]);
    b.push(x);
    A.push([0, 0, 0, u, v, 1, -y * u, -y * v]);
    b.push(y);
  }

  const n = 8;
  for (let col = 0; col < n; col++) {
    let pivot = col;
    let maxVal = Math.abs(A[col][col]);
    for (let row = col + 1; row < n; row++) {
      const val = Math.abs(A[row][col]);
      if (val > maxVal) {
        maxVal = val;
        pivot = row;
      }
    }
    if (maxVal < 1e-10) {
      return null;
    }
    if (pivot !== col) {
      [A[col], A[pivot]] = [A[pivot], A[col]];
      [b[col], b[pivot]] = [b[pivot], b[col]];
    }
    const diag = A[col][col];
    for (let row = col + 1; row < n; row++) {
      const factor = A[row][col] / diag;
      for (let j = col; j < n; j++) {
        A[row][j] -= factor * A[col][j];
      }
      b[row] -= factor * b[col];
    }
  }

  const h = new Float64Array(9);
  for (let row = n - 1; row >= 0; row--) {
    let sum = b[row];
    for (let col = row + 1; col < n; col++) {
      sum -= A[row][col] * h[col];
    }
    const diag = A[row][row];
    if (Math.abs(diag) < 1e-10) return null;
    h[row] = sum / diag;
  }
  h[8] = 1;
  return h;
}

/**
 * Applies projective perspective warp from a 4-corner normalized quad to a flat rectangle
 * using inverse homography + bilinear interpolation.
 */
export async function warpPerspectiveQuad(
  imageBuffer: Buffer,
  quad: [NormalizedPoint, NormalizedPoint, NormalizedPoint, NormalizedPoint],
): Promise<Buffer> {
  if (isFullFrameQuad(quad)) {
    return imageBuffer;
  }

  const { data, info } = await sharp(imageBuffer)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const srcW = info.width;
  const srcH = info.height;
  const ch = 4;

  const srcPts = quad.map((p) => ({
    x: clamp(p.x, 0, 1) * (srcW - 1),
    y: clamp(p.y, 0, 1) * (srcH - 1),
  }));

  if (!isValidConvexQuad(srcPts)) {
    return imageBuffer;
  }

  const topW = Math.hypot(srcPts[1].x - srcPts[0].x, srcPts[1].y - srcPts[0].y);
  const botW = Math.hypot(srcPts[2].x - srcPts[3].x, srcPts[2].y - srcPts[3].y);
  const leftH = Math.hypot(srcPts[3].x - srcPts[0].x, srcPts[3].y - srcPts[0].y);
  const rightH = Math.hypot(srcPts[2].x - srcPts[1].x, srcPts[2].y - srcPts[1].y);

  const outW = Math.max(32, Math.min(3600, srcW * 2, Math.round((topW + botW) / 2)));
  const outH = Math.max(32, Math.min(3600, srcH * 2, Math.round((leftH + rightH) / 2)));

  const dstPts = [
    { x: 0, y: 0 },
    { x: outW - 1, y: 0 },
    { x: outW - 1, y: outH - 1 },
    { x: 0, y: outH - 1 },
  ];

  const H = computeHomography(dstPts, srcPts);
  if (!H) {
    return imageBuffer;
  }
  const out = Buffer.allocUnsafe(outW * outH * ch);

  for (let v = 0; v < outH; v++) {
    const h0v = H[1] * v + H[2];
    const h3v = H[4] * v + H[5];
    const h6v = H[7] * v + H[8];
    const rowOffset = v * outW * ch;

    for (let u = 0; u < outW; u++) {
      const denom = H[6] * u + h6v;
      if (Math.abs(denom) < 1e-8) {
        return imageBuffer;
      }
      const sx = (H[0] * u + h0v) / denom;
      const sy = (H[3] * u + h3v) / denom;
      if (!Number.isFinite(sx) || !Number.isFinite(sy)) {
        return imageBuffer;
      }

      const x0 = Math.floor(sx);
      const y0 = Math.floor(sy);
      const fx = sx - x0;
      const fy = sy - y0;

      const cx0 = x0 < 0 ? 0 : x0 >= srcW ? srcW - 1 : x0;
      const cx1 = x0 + 1 < 0 ? 0 : x0 + 1 >= srcW ? srcW - 1 : x0 + 1;
      const cy0 = y0 < 0 ? 0 : y0 >= srcH ? srcH - 1 : y0;
      const cy1 = y0 + 1 < 0 ? 0 : y0 + 1 >= srcH ? srcH - 1 : y0 + 1;

      const i00 = (cy0 * srcW + cx0) * ch;
      const i10 = (cy0 * srcW + cx1) * ch;
      const i01 = (cy1 * srcW + cx0) * ch;
      const i11 = (cy1 * srcW + cx1) * ch;

      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;

      const dstIdx = rowOffset + u * ch;
      out[dstIdx] = Math.round(
        data[i00] * w00 + data[i10] * w10 + data[i01] * w01 + data[i11] * w11,
      );
      out[dstIdx + 1] = Math.round(
        data[i00 + 1] * w00 + data[i10 + 1] * w10 + data[i01 + 1] * w01 + data[i11 + 1] * w11,
      );
      out[dstIdx + 2] = Math.round(
        data[i00 + 2] * w00 + data[i10 + 2] * w10 + data[i01 + 2] * w01 + data[i11 + 2] * w11,
      );
      out[dstIdx + 3] = Math.round(
        data[i00 + 3] * w00 + data[i10 + 3] * w10 + data[i01 + 3] * w01 + data[i11 + 3] * w11,
      );
    }
  }

  return sharp(out, { raw: { width: outW, height: outH, channels: 4 } })
    .png()
    .toBuffer();
}

/**
 * Detects a small photo sitting inside a predominantly blank white scanner bed (>65% white).
 */
export async function detectPhotoInBlankScan(
  imageBuffer: Buffer,
): Promise<CropRect | null> {
  const { data, info } = await sharp(imageBuffer)
    .resize({ width: 240, height: 240, fit: 'inside', withoutEnlargement: true })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const w = info.width;
  const h = info.height;
  if (w < 20 || h < 20) return null;

  const total = w * h;
  let whiteCount = 0;
  const rowFg = new Uint16Array(h);
  const colFg = new Uint16Array(w);

  for (let y = 2; y < h - 2; y++) {
    for (let x = 2; x < w - 2; x++) {
      const idx = (y * w + x) * 3;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const minC = Math.min(r, g, b);
      const maxC = Math.max(r, g, b);
      if (r > 235 && g > 235 && b > 235) {
        whiteCount++;
      }
      if (minC < 224 || maxC - minC > 18) {
        rowFg[y]++;
        colFg[x]++;
      }
    }
  }

  if (whiteCount / total <= 0.6) {
    return null;
  }

  let minX = w;
  let maxX = -1;
  let minY = h;
  let maxY = -1;
  for (let x = 2; x < w - 2; x++) {
    if (colFg[x] >= 4) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
    }
  }
  for (let y = 2; y < h - 2; y++) {
    if (rowFg[y] >= 4) {
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }

  if (maxX <= minX || maxY <= minY) return null;

  const cw = (maxX - minX + 1) / w;
  const ch = (maxY - minY + 1) / h;
  const area = cw * ch;
  if (cw < 0.08 || ch < 0.08 || area < 0.025 || area > 0.8) {
    return null;
  }

  return {
    x: clamp(minX / w, 0, 0.95),
    y: clamp(minY / h, 0, 0.95),
    w: clamp(cw, 0.05, 1 - minX / w),
    h: clamp(ch, 0.05, 1 - minY / h),
  };
}

/**
 * Uneven illumination / shadow removal + document mode rendering (color-preserve, grayscale, bw-binarized).
 * Uses a multi-scale morphological background surface estimate + illumination division so shadows disappear
 * and white paper lifts cleanly to #FFFFFF while ink, stamps, and signatures stay sharp and vivid.
 */
async function applyDocumentEnhancement(
  imageBuffer: Buffer,
  deshadow: number,
  docMode: PipelineRecipe['docMode'],
  disableWhiteSnap = false,
): Promise<Buffer> {
  const { data, info } = await sharp(imageBuffer)
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const w = info.width;
  const h = info.height;

  // Step 1: Estimate local background illumination on a compact grid
  const bgScale = Math.max(1, Math.floor(Math.max(w, h) / 160));
  const gw = Math.max(8, Math.round(w / bgScale));
  const gh = Math.max(8, Math.round(h / bgScale));

  const smallBuf = await sharp(data, { raw: { width: w, height: h, channels: 3 } })
    .resize(gw, gh, { fit: 'fill', kernel: 'cubic' })
    .raw()
    .toBuffer();

  // Separable morphological dilation (max filter) with radius 6 removes dark text strokes
  // in O(gw*gh*rad) instead of O(gw*gh*rad^2) while keeping smooth lighting/shadow gradients.
  const rad = 6;
  const hDilated = new Uint8Array(gw * gh * 3);
  for (let y = 0; y < gh; y++) {
    for (let x = 0; x < gw; x++) {
      let maxR = 0;
      let maxG = 0;
      let maxB = 0;
      const x0 = Math.max(0, x - rad);
      const x1 = Math.min(gw - 1, x + rad);
      for (let xx = x0; xx <= x1; xx++) {
        const idx = (y * gw + xx) * 3;
        if (smallBuf[idx] > maxR) maxR = smallBuf[idx];
        if (smallBuf[idx + 1] > maxG) maxG = smallBuf[idx + 1];
        if (smallBuf[idx + 2] > maxB) maxB = smallBuf[idx + 2];
      }
      const outIdx = (y * gw + x) * 3;
      hDilated[outIdx] = maxR;
      hDilated[outIdx + 1] = maxG;
      hDilated[outIdx + 2] = maxB;
    }
  }
  const dilated = new Uint8Array(gw * gh * 3);
  for (let y = 0; y < gh; y++) {
    const y0 = Math.max(0, y - rad);
    const y1 = Math.min(gh - 1, y + rad);
    for (let x = 0; x < gw; x++) {
      let maxR = 0;
      let maxG = 0;
      let maxB = 0;
      for (let yy = y0; yy <= y1; yy++) {
        const idx = (yy * gw + x) * 3;
        if (hDilated[idx] > maxR) maxR = hDilated[idx];
        if (hDilated[idx + 1] > maxG) maxG = hDilated[idx + 1];
        if (hDilated[idx + 2] > maxB) maxB = hDilated[idx + 2];
      }
      const outIdx = (y * gw + x) * 3;
      dilated[outIdx] = maxR;
      dilated[outIdx + 1] = maxG;
      dilated[outIdx + 2] = maxB;
    }
  }

  // Smooth the dilated background surface and upsample smoothly back to W x H
  const bgSurface = await sharp(Buffer.from(dilated), {
    raw: { width: gw, height: gh, channels: 3 },
  })
    .blur(2.8)
    .resize(w, h, { fit: 'fill', kernel: 'cubic' })
    .raw()
    .toBuffer();

  const out = Buffer.allocUnsafe(w * h * 3);
  const strength = clamp(deshadow, 0, 100) / 100;

  for (let i = 0; i < w * h; i++) {
    const idx = i * 3;
    let r = data[idx];
    let g = data[idx + 1];
    let b = data[idx + 2];

    if (strength > 0) {
      if (docMode === 'color-preserve' && disableWhiteSnap) {
        // Luminance-only background division for IDs preserves pastel security hues/patterns
        const bLum = Math.max(
          24,
          0.299 * bgSurface[idx] + 0.587 * bgSurface[idx + 1] + 0.114 * bgSurface[idx + 2],
        );
        const lumGain = Math.min(3.0, 255 / bLum);
        const divR = Math.min(255, r * lumGain);
        const divG = Math.min(255, g * lumGain);
        const divB = Math.min(255, b * lumGain);

        r = Math.round(r * (1 - strength) + divR * strength);
        g = Math.round(g * (1 - strength) + divG * strength);
        b = Math.round(b * (1 - strength) + divB * strength);
      } else {
        const br = Math.max(24, bgSurface[idx]);
        const bg = Math.max(24, bgSurface[idx + 1]);
        const bb = Math.max(24, bgSurface[idx + 2]);

        const divR = Math.min(255, (r / br) * 255);
        const divG = Math.min(255, (g / bg) * 255);
        const divB = Math.min(255, (b / bb) * 255);

        r = Math.round(r * (1 - strength) + divR * strength);
        g = Math.round(g * (1 - strength) + divG * strength);
        b = Math.round(b * (1 - strength) + divB * strength);
      }
    }

    if (docMode === 'color-preserve') {
      // Lift soft paper cast to crisp #FFFFFF for docs (disabled for IDs to preserve pastel security patterns)
      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      const chroma = maxC - minC;
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      if (!disableWhiteSnap && lum > 204 && chroma < 28) {
        const snap = clamp((lum - 204) / 30, 0, 1);
        r = Math.round(r + (255 - r) * snap);
        g = Math.round(g + (255 - g) * snap);
        b = Math.round(b + (255 - b) * snap);
      } else if (!disableWhiteSnap && lum < 160 && chroma < 36 && strength > 0.2) {
        // Smoothly deepen neutral dark ink for print-ready contrast without a sharp posterization step
        const t = clamp((160 - lum) / 80, 0, 1);
        const chromaFade = clamp((36 - chroma) / 16, 0, 1);
        const inkFactor = 1 - 0.12 * t * chromaFade;
        r = Math.round(r * inkFactor);
        g = Math.round(g * inkFactor);
        b = Math.round(b * inkFactor);
      }
      out[idx] = clamp(r, 0, 255);
      out[idx + 1] = clamp(g, 0, 255);
      out[idx + 2] = clamp(b, 0, 255);
    } else {
      // Grayscale luminance
      let lum = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
      if (docMode === 'grayscale' && lum > 206) {
        const snap = clamp((lum - 206) / 30, 0, 1);
        lum = Math.round(lum + (255 - lum) * snap);
      }
      out[idx] = lum;
      out[idx + 1] = lum;
      out[idx + 2] = lum;
    }
  }

  if (docMode === 'bw-binarized') {
    // Sauvola adaptive thresholding via dual integral images (mean + variance):
    // crisp ink strokes on shaded docs while suppressing speckle noise on blank paper.
    const stride = w + 1;
    const integral = new Float64Array(stride * (h + 1));
    const integralSq = new Float64Array(stride * (h + 1));
    for (let y = 0; y < h; y++) {
      let rowSum = 0;
      let rowSq = 0;
      for (let x = 0; x < w; x++) {
        const v = out[(y * w + x) * 3];
        rowSum += v;
        rowSq += v * v;
        const idxI = (y + 1) * stride + (x + 1);
        integral[idxI] = integral[y * stride + (x + 1)] + rowSum;
        integralSq[idxI] = integralSq[y * stride + (x + 1)] + rowSq;
      }
    }

    const winRad = Math.max(10, Math.min(42, Math.round(Math.min(w, h) / 24)));
    const k = 0.22;
    const dynR = 128;
    for (let y = 0; y < h; y++) {
      const y0 = Math.max(0, y - winRad);
      const y1 = Math.min(h - 1, y + winRad);
      for (let x = 0; x < w; x++) {
        const x0 = Math.max(0, x - winRad);
        const x1 = Math.min(w - 1, x + winRad);
        const area = (x1 - x0 + 1) * (y1 - y0 + 1);
        const a = (y1 + 1) * stride + (x1 + 1);
        const b = y0 * stride + (x1 + 1);
        const c = (y1 + 1) * stride + x0;
        const d = y0 * stride + x0;
        const sum = integral[a] - integral[b] - integral[c] + integral[d];
        const sumSq = integralSq[a] - integralSq[b] - integralSq[c] + integralSq[d];
        const mean = sum / area;
        const variance = Math.max(0, sumSq / area - mean * mean);
        const std = Math.sqrt(variance);
        const threshold = mean * (1 + k * (std / dynR - 1));
        const idx = (y * w + x) * 3;
        const val = out[idx];
        // Low-variance blank paper stays white; true ink strokes snap cleanly black.
        const bin = (std > 6 && val < threshold) || val < 72 ? 0 : 255;
        out[idx] = bin;
        out[idx + 1] = bin;
        out[idx + 2] = bin;
      }
    }
  }

  return sharp(out, { raw: { width: w, height: h, channels: 3 } })
    .png()
    .toBuffer();
}

/**
 * Intelligent portrait background cleanup & solid-color replacement
 * ('white' | 'light-gray' | 'passport-blue').
 * Clusters top/side border colors + protects head/torso silhouette (guided by optional faceBox)
 * + edge-aware flood-fill + soft alpha feathering.
 */
async function applyPortraitBgReplacement(
  imageBuffer: Buffer,
  bgChoice: Exclude<PipelineRecipe['aiBgReplace'], undefined | 'none'>,
  faceBox?: CropRect,
): Promise<Buffer> {
  const targetRgb: [number, number, number] =
    bgChoice === 'white'
      ? [255, 255, 255]
      : bgChoice === 'light-gray'
        ? [241, 245, 249]
        : [185, 220, 250]; // clean studio passport blue (stays distinctly blue under exposure lift)

  const { data, info } = await sharp(imageBuffer)
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const w = info.width;
  const h = info.height;

  // Studio-quality neural portrait background removal in production (when image >= 260px)
  if (!process.env.VITEST && w >= 260) {
    try {
      const optionalBgModule = '@imgly/background-removal-node';
      const { removeBackground } = (await import(optionalBgModule)) as {
        removeBackground: (
          input: Blob,
          options?: { model?: string; output?: { format?: string } },
        ) => Promise<Blob>;
      };
      const inputBlob = new Blob([new Uint8Array(imageBuffer)], { type: 'image/png' });
      const fgBlob = await removeBackground(inputBlob, {
        model: 'small',
        output: { format: 'image/png' },
      });
      const fgPng = Buffer.from(await fgBlob.arrayBuffer());
      const { data: fgRaw, info: fgInfo } = await sharp(fgPng)
        .ensureAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });

      const fw = fgInfo.width;
      const fh = fgInfo.height;
      const topTrimY = Math.floor(fh * 0.02);

      // Suppress colored wall fringe/halo on semi-transparent edges & clean tiny top-2% edge specks
      for (let y = 0; y < fh; y++) {
        for (let x = 0; x < fw; x++) {
          const pIdx = (y * fw + x) * 4;
          const alpha = fgRaw[pIdx + 3];
          if (y < topTrimY && alpha < 110) {
            fgRaw[pIdx + 3] = 0;
            continue;
          }
          if (alpha > 20 && alpha < 235) {
            const r = fgRaw[pIdx];
            const g = fgRaw[pIdx + 1];
            const b = fgRaw[pIdx + 2];
            const lum = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
            // Desaturate pink/magenta or strong color cast in semi-transparent hair/shoulder fringe
            const edgeBlend = clamp((235 - alpha) / 215, 0.25, 0.9);
            fgRaw[pIdx] = Math.round(r * (1 - edgeBlend) + lum * edgeBlend);
            fgRaw[pIdx + 1] = Math.round(g * (1 - edgeBlend) + lum * edgeBlend);
            fgRaw[pIdx + 2] = Math.round(b * (1 - edgeBlend) + lum * edgeBlend);
          }
        }
      }

      return await sharp(fgRaw, { raw: { width: fw, height: fh, channels: 4 } })
        .flatten({ background: { r: targetRgb[0], g: targetRgb[1], b: targetRgb[2] } })
        .png()
        .toBuffer();
    } catch {
      // Fall through cleanly to built-in CV flood-fill segmentation
    }
  }

  // Work on <= 320px mask for smooth, fast segmentation
  const { data: small, info: sInfo } = await sharp(data, {
    raw: { width: w, height: h, channels: 3 },
  })
    .resize({ width: 320, height: 320, fit: 'inside', withoutEnlargement: true })
    .raw()
    .toBuffer({ resolveWithObject: true });

  const sw = sInfo.width;
  const sh = sInfo.height;

  // Collect outer top, left, and upper-right border color samples and cluster into up to 3 dominant BG colors
  const borderSamples: Array<[number, number, number]> = [];
  for (let y = 0; y < Math.floor(sh * 0.72); y++) {
    for (let x = 0; x < sw; x++) {
      if (y < 5 || x < 5 || x >= sw - 5) {
        const idx = (y * sw + x) * 3;
        borderSamples.push([small[idx], small[idx + 1], small[idx + 2]]);
      }
    }
  }

  const centroids: Array<[number, number, number]> = [];
  for (const s of borderSamples) {
    let matched = false;
    for (const c of centroids) {
      if (Math.hypot(s[0] - c[0], s[1] - c[1], s[2] - c[2]) < 45) {
        c[0] = c[0] * 0.85 + s[0] * 0.15;
        c[1] = c[1] * 0.85 + s[1] * 0.15;
        c[2] = c[2] * 0.85 + s[2] * 0.15;
        matched = true;
        break;
      }
    }
    if (!matched && centroids.length < 3) {
      centroids.push([s[0], s[1], s[2]]);
    }
  }
  if (centroids.length === 0) {
    centroids.push([255, 255, 255]);
  }

  const minDistToBgClusters = (r: number, g: number, b: number) => {
    let best = Infinity;
    for (const c of centroids) {
      const d = Math.hypot(r - c[0], g - c[1], b - c[2]);
      if (d < best) best = d;
    }
    return best;
  };

  // Protected head/hair + torso silhouette
  const headCx = faceBox ? faceBox.x + faceBox.w / 2 : 0.5;
  const headCy = faceBox ? faceBox.y + faceBox.h / 2 : 0.38;
  const headRx = faceBox ? Math.max(0.16, faceBox.w * 0.7) : 0.22;
  const headRy = faceBox ? Math.max(0.2, faceBox.h * 0.82) : 0.26;
  const torsoRx = faceBox ? Math.max(0.26, faceBox.w * 1.45) : 0.34;
  const torsoTop = Math.min(0.85, headCy + headRy * 0.45);

  const isInsideProtectedSubject = (px: number, py: number): boolean => {
    const u = px / sw;
    const v = py / sh;
    const hnx = (u - headCx) / headRx;
    const hny = (v - headCy) / headRy;
    if (hnx * hnx + hny * hny < 1.0) return true;
    if (v >= torsoTop) {
      const tny = (v - (torsoTop + 0.35)) / 0.42;
      const tnx = (u - headCx) / torsoRx;
      if (tnx * tnx + tny * tny < 1.0) return true;
    }
    return false;
  };

  // Flood fill from top/side border pixels within cluster tolerance, guarding head/torso silhouette
  const isBg = new Uint8Array(sw * sh);
  const visited = new Uint8Array(sw * sh);
  const queue = new Int32Array(sw * sh);
  let head = 0;
  let tail = 0;

  const trySeed = (x: number, y: number) => {
    const pos = y * sw + x;
    if (visited[pos] || isInsideProtectedSubject(x, y)) return;
    const idx = pos * 3;
    if (minDistToBgClusters(small[idx], small[idx + 1], small[idx + 2]) < 68) {
      visited[pos] = 1;
      isBg[pos] = 1;
      queue[tail++] = pos;
    }
  };

  for (let x = 0; x < sw; x++) trySeed(x, 0);
  for (let y = 0; y < Math.floor(sh * 0.85); y++) {
    trySeed(0, y);
    trySeed(sw - 1, y);
  }

  const dirs = [-1, 1, -sw, sw];
  while (head < tail) {
    const pos = queue[head++];
    const x = pos % sw;
    const y = (pos - x) / sw;
    const baseIdx = pos * 3;

    if (isInsideProtectedSubject(x, y)) continue;

    for (const d of dirs) {
      const npos = pos + d;
      if (npos < 0 || npos >= sw * sh || visited[npos]) continue;
      const nx2 = npos % sw;
      if (Math.abs(nx2 - x) > 1) continue;
      const ny2 = (npos - nx2) / sw;
      if (isInsideProtectedSubject(nx2, ny2)) continue;

      const nIdx = npos * 3;
      const distToGlobal = minDistToBgClusters(small[nIdx], small[nIdx + 1], small[nIdx + 2]);
      const distToNeighbor = Math.hypot(
        small[nIdx] - small[baseIdx],
        small[nIdx + 1] - small[baseIdx + 1],
        small[nIdx + 2] - small[baseIdx + 2],
      );

      if (distToGlobal < 68 && distToNeighbor < 28) {
        visited[npos] = 1;
        isBg[npos] = 1;
        queue[tail++] = npos;
      }
    }
  }

  // Convert to foreground alpha (255 = foreground, 0 = background), blur slightly for soft edges
  const fgMask = Buffer.allocUnsafe(sw * sh);
  for (let i = 0; i < sw * sh; i++) {
    fgMask[i] = isBg[i] ? 0 : 255;
  }

  const { data: upsampledAlpha, info: alphaInfo } = await sharp(fgMask, {
    raw: { width: sw, height: sh, channels: 1 },
  })
    .blur(1.2)
    .resize(w, h, { fit: 'fill', kernel: 'cubic' })
    .raw()
    .toBuffer({ resolveWithObject: true });

  const alphaChannels = alphaInfo.channels;
  const out = Buffer.allocUnsafe(w * h * 3);
  for (let i = 0; i < w * h; i++) {
    const a = upsampledAlpha[i * alphaChannels] / 255;
    const idx = i * 3;
    out[idx] = Math.round(data[idx] * a + targetRgb[0] * (1 - a));
    out[idx + 1] = Math.round(data[idx + 1] * a + targetRgb[1] * (1 - a));
    out[idx + 2] = Math.round(data[idx + 2] * a + targetRgb[2] * (1 - a));
  }

  return sharp(out, { raw: { width: w, height: h, channels: 3 } })
    .png()
    .toBuffer();
}

/**
 * Applies exposure, brightness, contrast, saturation, warmth, and AI tone auto-levels in raw RGB.
 */
async function applyToneAndColor(
  imageBuffer: Buffer,
  recipe: PipelineRecipe,
): Promise<Buffer> {
  const needsTone =
    recipe.brightness !== 0 ||
    recipe.contrast !== 0 ||
    recipe.exposure !== 0 ||
    recipe.saturation !== 0 ||
    recipe.warmth !== 0 ||
    recipe.aiEnhance;

  if (!needsTone && recipe.sharpen === 0) {
    return imageBuffer;
  }

  let current = imageBuffer;

  if (needsTone) {
    const { data, info } = await sharp(current)
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });

    const w = info.width;
    const h = info.height;
    const total = w * h;

    // Optional AI auto-levels percentile stretch + conservative gray-world white balance
    let lowCut = 0;
    let highCut = 255;
    let wbR = 1;
    let wbG = 1;
    let wbB = 1;
    if (recipe.aiEnhance) {
      const hist = new Uint32Array(256);
      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let midCount = 0;
      for (let i = 0; i < total; i++) {
        const idx = i * 3;
        const r = data[idx];
        const g = data[idx + 1];
        const b = data[idx + 2];
        const lum = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
        hist[clamp(lum, 0, 255)]++;
        if (lum >= 25 && lum <= 235) {
          sumR += r;
          sumG += g;
          sumB += b;
          midCount++;
        }
      }
      if (recipe.mode === 'photo' && midCount > total * 0.15) {
        const avgR = sumR / midCount;
        const avgG = sumG / midCount;
        const avgB = sumB / midCount;
        const avgGray = (avgR + avgG + avgB) / 3;
        // Blend 70% toward neutral to kill harsh tungsten/green casts while keeping natural skin warmth
        wbR = 1 + (clamp(avgGray / Math.max(20, avgR), 0.76, 1.28) - 1) * 0.7;
        wbG = 1 + (clamp(avgGray / Math.max(20, avgG), 0.76, 1.28) - 1) * 0.7;
        wbB = 1 + (clamp(avgGray / Math.max(20, avgB), 0.76, 1.28) - 1) * 0.7;
      }
      const targetLow = total * 0.01;
      const targetHigh = total * 0.99;
      let acc = 0;
      for (let v = 0; v < 256; v++) {
        acc += hist[v];
        if (acc >= targetLow) {
          lowCut = v;
          break;
        }
      }
      acc = 0;
      for (let v = 0; v < 256; v++) {
        acc += hist[v];
        if (acc >= targetHigh) {
          highCut = v;
          break;
        }
      }
      // Keep gentle so we don't crush shadows or clip highlights
      lowCut = Math.min(28, lowCut);
      highCut = Math.max(225, highCut);
    }

    const expGain = Math.pow(2, recipe.exposure / 55);
    const brightOffset = (recipe.brightness / 100) * 65;
    const contrastFactor = Math.pow((100 + recipe.contrast) / 100, 1.35);
    const satFactor = clamp(1 + recipe.saturation / 100, 0, 2.2);
    const warmShift = (recipe.warmth / 100) * 28;
    const stretchScale = highCut > lowCut ? 255 / (highCut - lowCut) : 1;

    // Precompute 256-entry LUT for AI photo shadow-lift & highlight-protecting S-curve
    let photoToneLut: Float32Array | null = null;
    if (recipe.aiEnhance && recipe.mode === 'photo') {
      photoToneLut = new Float32Array(256);
      for (let v = 0; v < 256; v++) {
        const nv = v / 255;
        const lifted = Math.pow(nv, 0.9);
        const sCurve = lifted * lifted * (3 - 2 * lifted);
        const blended = lifted * 0.72 + sCurve * 0.28;
        photoToneLut[v] = (nv * 0.35 + blended * 0.65) * 255;
      }
    }

    const out = Buffer.allocUnsafe(total * 3);
    for (let i = 0; i < total; i++) {
      const idx = i * 3;
      let r = data[idx];
      let g = data[idx + 1];
      let b = data[idx + 2];

      if (recipe.aiEnhance && stretchScale > 1.01) {
        r = (r - lowCut) * stretchScale;
        g = (g - lowCut) * stretchScale;
        b = (b - lowCut) * stretchScale;
      }

      if (recipe.aiEnhance && recipe.mode === 'photo') {
        r *= wbR;
        g *= wbG;
        b *= wbB;
      }

      // Studio fill-light shadow lift + soft highlight-protecting S-curve for AI photos (via LUT)
      if (photoToneLut) {
        r = photoToneLut[clamp(Math.round(r), 0, 255)];
        g = photoToneLut[clamp(Math.round(g), 0, 255)];
        b = photoToneLut[clamp(Math.round(b), 0, 255)];

        // Gentle vibrance: boosts muted colors slightly more than already-saturated tones/skin
        const maxC = Math.max(r, g, b);
        const minC = Math.min(r, g, b);
        const satEst = maxC > 1 ? (maxC - minC) / maxC : 0;
        const vibGain = 1 + 0.08 * (1 - satEst);
        const lumV = 0.299 * r + 0.587 * g + 0.114 * b;
        r = lumV + (r - lumV) * vibGain;
        g = lumV + (g - lumV) * vibGain;
        b = lumV + (b - lumV) * vibGain;
      }

      // Exposure & brightness
      r = r * expGain + brightOffset;
      g = g * expGain + brightOffset;
      b = b * expGain + brightOffset;

      // Contrast around mid-gray 128
      r = (r - 128) * contrastFactor + 128;
      g = (g - 128) * contrastFactor + 128;
      b = (b - 128) * contrastFactor + 128;

      // Warmth
      if (warmShift !== 0) {
        r += warmShift;
        b -= warmShift;
      }

      // Saturation
      if (satFactor !== 1) {
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        r = lum + (r - lum) * satFactor;
        g = lum + (g - lum) * satFactor;
        b = lum + (b - lum) * satFactor;
      }

      out[idx] = clamp(Math.round(r), 0, 255);
      out[idx + 1] = clamp(Math.round(g), 0, 255);
      out[idx + 2] = clamp(Math.round(b), 0, 255);
    }

    current = await sharp(out, { raw: { width: w, height: h, channels: 3 } })
      .png()
      .toBuffer();
  }

  // Noise-safe sharpening tuned per mode (single pipeline avoids extra PNG round-trip)
  const effectiveSharpen = recipe.aiEnhance ? Math.max(recipe.sharpen, recipe.mode === 'photo' ? 16 : 24) : recipe.sharpen;
  if (effectiveSharpen > 0) {
    const sigma = 0.5 + (effectiveSharpen / 100) * 1.25;
    let pipeline = sharp(current);
    if (recipe.aiEnhance && recipe.mode === 'photo') {
      pipeline = pipeline.blur(0.35);
    }
    current = await pipeline
      .sharpen({ sigma, m1: recipe.mode === 'photo' ? 0.6 : 0.4, m2: recipe.mode === 'photo' ? 1.4 : 2.1 })
      .png()
      .toBuffer();
  }

  return current;
}

export async function detectForegroundCardOnSheet(
  imageBuffer: Buffer,
): Promise<[NormalizedPoint, NormalizedPoint, NormalizedPoint, NormalizedPoint] | null> {
  const { data, info } = await sharp(imageBuffer)
    .resize({ width: 144, height: 144, fit: 'inside', withoutEnlargement: true })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const w = info.width;
  const h = info.height;
  if (w < 24 || h < 24) return null;

  const origMeta = await sharp(imageBuffer).metadata();
  const ow = origMeta.width ?? w;
  const oh = origMeta.height ?? h;

  const isTinted = new Uint8Array(w * h);
  const isNonPaper = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const r = data[i * 3];
    const g = data[i * 3 + 1];
    const b = data[i * 3 + 2];
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    const chroma = Math.max(r, g, b) - Math.min(r, g, b);
    // Cool/cyan laminated card core (e.g. PAN card) distinct from bright neutral white paper
    if (lum < 198 && lum > 35 && chroma >= 8 && b >= r - 2) {
      isTinted[i] = 1;
    }
    if (lum < 195 || chroma >= 12) {
      isNonPaper[i] = 1;
    }
  }

  let bestStart = 0;
  let bestEnd = -1;
  let curStart = -1;
  for (let y = 0; y <= h; y++) {
    let active = false;
    if (y < h) {
      let c = 0;
      for (let x = 0; x < w; x++) {
        if (isTinted[y * w + x]) c++;
      }
      active = c / w >= 0.35;
    }
    if (active) {
      if (curStart === -1) curStart = y;
    } else if (curStart !== -1) {
      if (y - 1 - curStart > bestEnd - bestStart) {
        bestStart = curStart;
        bestEnd = y - 1;
      }
      curStart = -1;
    }
  }

  const coreRows = bestEnd - bestStart + 1;
  if (coreRows < Math.max(10, Math.floor(h * 0.2))) {
    return null;
  }

  let colMin = w;
  let colMax = -1;
  for (let x = 0; x < w; x++) {
    let c = 0;
    for (let y = bestStart; y <= bestEnd; y++) {
      if (isTinted[y * w + x]) c++;
    }
    if (c / coreRows >= 0.5) {
      if (x < colMin) colMin = x;
      if (x > colMax) colMax = x;
    }
  }

  const coreWFrac = (colMax - colMin + 1) / w;
  if (colMax <= colMin || coreWFrac < 0.35 || coreWFrac > 0.9) {
    return null;
  }

  // Expand vertically across [colMin..colMax] to capture card top/bottom hologram & edges
  const spanW = colMax - colMin + 1;
  const rowCardFrac = (y: number) => {
    let c = 0;
    for (let x = colMin; x <= colMax; x++) {
      if (isNonPaper[y * w + x]) c++;
    }
    return c / spanW;
  };
  let topY = bestStart;
  let botY = bestEnd;
  while (topY > 0 && rowCardFrac(topY - 1) >= 0.55) topY--;
  while (botY < h - 1 && rowCardFrac(botY + 1) >= 0.55) botY++;

  const fullRows = botY - topY + 1;
  let cMin = w;
  let cMax = -1;
  for (let x = 0; x < w; x++) {
    let c = 0;
    for (let y = topY; y <= botY; y++) {
      if (isNonPaper[y * w + x]) c++;
    }
    if (c / fullRows >= 0.65) {
      if (x < cMin) cMin = x;
      if (x > cMax) cMax = x;
    }
  }

  if (cMax <= cMin) return null;

  const boxW = (cMax - cMin + 1) / w;
  const boxH = fullRows / h;
  const area = boxW * boxH;
  if (boxW < 0.35 || boxW > 0.88 || boxH < 0.35 || boxH > 0.82 || area < 0.18 || area > 0.68) {
    return null;
  }

  let fill = 0;
  const boxCells = (cMax - cMin + 1) * fullRows;
  for (let y = topY; y <= botY; y++) {
    for (let x = cMin; x <= cMax; x++) {
      if (isNonPaper[y * w + x]) fill++;
    }
  }
  if (fill / Math.max(1, boxCells) < 0.7) {
    return null;
  }

  const pxW = boxW * ow;
  const pxH = boxH * oh;
  const aspect = Math.max(pxW, pxH) / Math.max(1, Math.min(pxW, pxH));
  if (aspect < 1.22 || aspect > 1.98) {
    return null;
  }

  const x0 = clamp(cMin / w, 0, 0.95);
  const y0 = clamp(topY / h, 0, 0.95);
  const x1 = clamp((cMax + 1) / w, x0 + 0.05, 1);
  const y1 = clamp((botY + 1) / h, y0 + 0.05, 1);

  return [
    { x: x0, y: y0 },
    { x: x1, y: y0 },
    { x: x1, y: y1 },
    { x: x0, y: y1 },
  ];
}

/**
 * Fast built-in CV heuristic to classify content ('doc' | 'id' | 'photo')
 * and detect sideways 90° text/page orientation using projection profile variance.
 */
export async function detectAutoOrientationAndType(
  imageBuffer: Buffer,
  looseCardPortrait = false,
): Promise<{ detectedType: 'doc' | 'id' | 'photo'; detectedRotate90: 0 | 90 | 180 | 270 }> {
  const { data, info } = await sharp(imageBuffer)
    .resize({ width: 180, height: 180, fit: 'inside', withoutEnlargement: true })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const w = info.width;
  const h = info.height;
  if (w < 16 || h < 16) {
    return { detectedType: 'doc', detectedRotate90: 0 };
  }

  const rowMeans = new Float64Array(h);
  const colMeans = new Float64Array(w);
  let skinCount = 0;
  let colorCount = 0;
  let centerTotal = 0;

  const cx0 = Math.floor(w * 0.25);
  const cx1 = Math.ceil(w * 0.75);
  const cy0 = Math.floor(h * 0.2);
  const cy1 = Math.ceil(h * 0.8);

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 3;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      rowMeans[y] += lum;
      colMeans[x] += lum;

      if (Math.max(r, g, b) - Math.min(r, g, b) > 22) {
        colorCount++;
      }

      if (x >= cx0 && x < cx1 && y >= cy0 && y < cy1) {
        centerTotal++;
        if (r > 95 && g > 40 && b > 20 && r > g && r > b && r - Math.min(g, b) > 15) {
          skinCount++;
        }
      }
    }
  }

  for (let y = 0; y < h; y++) rowMeans[y] /= w;
  for (let x = 0; x < w; x++) colMeans[x] /= h;

  const diffEnergy = (arr: Float64Array) => {
    let sum = 0;
    for (let i = 1; i < arr.length; i++) {
      sum += Math.abs(arr[i] - arr[i - 1]);
    }
    return sum / Math.max(1, arr.length - 1);
  };

  const rowDiff = diffEnergy(rowMeans);
  const colDiff = diffEnergy(colMeans);

  const origMeta = await sharp(imageBuffer).metadata();
  const ow = origMeta.width ?? w;
  const oh = origMeta.height ?? h;
  const aspect = Math.max(ow, oh) / Math.max(1, Math.min(ow, oh));

  // Sideways text lines create higher column-to-column high-frequency transitions
  // than row-to-row transitions (while ignoring smooth left-right illumination shadows).
  let detectedRotate90: 0 | 90 | 180 | 270 = 0;
  if (
    (colDiff > rowDiff * 1.65 && colDiff > 1.8) ||
    (looseCardPortrait && oh > ow * 1.32 && oh < ow * 1.92 && colDiff > rowDiff * 1.12 && colDiff > 1.8)
  ) {
    detectedRotate90 = 90;
  }

  const skinRatio = skinCount / Math.max(1, centerTotal);
  const colorRatio = colorCount / (w * h);

  let detectedType: 'doc' | 'id' | 'photo' = 'doc';
  if (skinRatio > 0.18 && colorRatio > 0.22) {
    detectedType = 'photo';
  } else if (Math.abs(aspect - 1.585) < 0.2 && colorRatio > 0.08) {
    detectedType = 'id';
  }

  return { detectedType, detectedRotate90 };
}

function rotateNormalizedRect(rect: CropRect, rotate90: 0 | 90 | 180 | 270): CropRect {
  if (rotate90 === 90) {
    return {
      x: clamp(1 - (rect.y + rect.h), 0, 1),
      y: clamp(rect.x, 0, 1),
      w: clamp(rect.h, 0.01, 1),
      h: clamp(rect.w, 0.01, 1),
    };
  }
  if (rotate90 === 180) {
    return {
      x: clamp(1 - (rect.x + rect.w), 0, 1),
      y: clamp(1 - (rect.y + rect.h), 0, 1),
      w: clamp(rect.w, 0.01, 1),
      h: clamp(rect.h, 0.01, 1),
    };
  }
  if (rotate90 === 270) {
    return {
      x: clamp(rect.y, 0, 1),
      y: clamp(1 - (rect.x + rect.w), 0, 1),
      w: clamp(rect.h, 0.01, 1),
      h: clamp(rect.w, 0.01, 1),
    };
  }
  return rect;
}

/**
 * Fast CV skin-tone face bounding box estimator used when Vision did not supply `faceBox`.
 */
async function estimateCvFaceBox(imageBuffer: Buffer): Promise<CropRect | undefined> {
  const { data, info } = await sharp(imageBuffer)
    .resize({ width: 120, height: 160, fit: 'inside', withoutEnlargement: true })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const w = info.width;
  const h = info.height;
  if (w < 20 || h < 20) return undefined;

  const x0 = Math.floor(w * 0.14);
  const x1 = Math.ceil(w * 0.86);
  const y0 = Math.floor(h * 0.06);
  const y1 = Math.ceil(h * 0.68);
  const rowCounts = new Uint16Array(h);
  const colCounts = new Uint16Array(w);
  let skinPixels = 0;

  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const idx = (y * w + x) * 3;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      // Exclude monochrome/neutral uniform blocks so synthetic monochrome buffers keep default fallback
      if (
        r > 95 &&
        g > 40 &&
        b > 20 &&
        r > g &&
        r > b &&
        Math.max(r, g, b) - Math.min(r, g, b) > 18 &&
        r - g > 12 &&
        r < 248
      ) {
        rowCounts[y]++;
        colCounts[x]++;
        skinPixels++;
      }
    }
  }

  const roiArea = Math.max(1, (x1 - x0) * (y1 - y0));
  const skinDensity = skinPixels / roiArea;
  // Require natural portrait face fraction (~4%..68% of upper portrait ROI, avoid full uniform skin fills)
  if (skinDensity < 0.04 || skinDensity > 0.68) {
    return undefined;
  }

  let minX = w;
  let maxX = -1;
  let minY = h;
  let maxY = -1;
  for (let x = x0; x < x1; x++) {
    if (colCounts[x] >= 3) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
    }
  }
  for (let y = y0; y < y1; y++) {
    if (rowCounts[y] >= 3) {
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }

  if (maxX <= minX || maxY <= minY) return undefined;
  const fw = (maxX - minX + 1) / w;
  const fh = (maxY - minY + 1) / h;
  if (fw < 0.14 || fw > 0.72 || fh < 0.14 || fh > 0.68) return undefined;

  return {
    x: clamp(minX / w, 0.05, 0.8),
    y: clamp(minY / h, 0.04, 0.65),
    w: clamp(fw, 0.14, 0.72),
    h: clamp(fh, 0.14, 0.68),
  };
}

/**
 * Draws a tailored vector formal-attire SVG (suit+tie, blazer+shirt, or crisp white collar)
 * anchored cleanly at the shoulders / lower neck below the face/chin and extending edge-to-edge.
 */
export async function applyFormalAttireOverlay(
  imageBuffer: Buffer,
  w: number,
  h: number,
  formalAttire: PipelineRecipe['formalAttire'],
  faceBox?: CropRect,
  bgReplace?: PipelineRecipe['aiBgReplace'],
): Promise<Buffer> {
  if (!formalAttire || formalAttire === 'none' || w < 16 || h < 16) {
    return imageBuffer;
  }

  const faceCx = faceBox ? (faceBox.x + faceBox.w / 2) * w : 0.5 * w;
  const chinY = faceBox ? clamp((faceBox.y + faceBox.h) * h, 0.32 * h, 0.82 * h) : 0.65 * h;
  const anchorY = faceBox ? Math.min(h * 0.78, chinY + 0.018 * h) : 0.65 * h;
  const faceW = faceBox ? Math.max(w * 0.24, faceBox.w * w) : w * 0.36;

  const cx = clamp(faceCx, w * 0.25, w * 0.75);
  const neckHalfW = Math.round(clamp(faceW * 0.36, w * 0.09, w * 0.23));
  // Always extend shoulders past horizontal edges (-20..w+20) so wide casual sleeves/zippers never poke out
  const shoulderHalfW = Math.round(clamp(faceW * 1.7, w * 0.58, w * 0.88));
  const shoulderDrop = Math.round(clamp(h - anchorY, h * 0.18, h * 0.48));
  const y0 = Math.round(anchorY);
  const yCollarTop = Math.round(y0 - Math.max(5, shoulderDrop * 0.16));
  const yShoulderOuter = Math.round(y0 + shoulderDrop * 0.15);
  const yBottom = h + 10;
  const vDepth = Math.round(y0 + shoulderDrop * 0.86);
  const collarTipY = Math.round(y0 + shoulderDrop * 0.26);

  const leftNeck = cx - neckHalfW;
  const rightNeck = cx + neckHalfW;
  const leftEdge = Math.min(-20, cx - shoulderHalfW);
  const rightEdge = Math.max(w + 20, cx + shoulderHalfW);

  const parts: string[] = [
    `<defs>
      <linearGradient id="suitGrad" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#273244" />
        <stop offset="100%" stop-color="#111827" />
      </linearGradient>
      <linearGradient id="blazerGrad" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#1e3a5f" />
        <stop offset="100%" stop-color="#0f172a" />
      </linearGradient>
      <linearGradient id="tieGrad" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#1d3557" />
        <stop offset="100%" stop-color="#0b1d36" />
      </linearGradient>
      <linearGradient id="shirtGrad" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#ffffff" />
        <stop offset="100%" stop-color="#eef2f6" />
      </linearGradient>
    </defs>`,
  ];

  // Clean away raised casual selfie sleeves/shoulders outside the neck silhouette when studio background is set
  if (bgReplace && bgReplace !== 'none') {
    const bgHex =
      bgReplace === 'white'
        ? '#FFFFFF'
        : bgReplace === 'light-gray'
          ? '#F1F5F9'
          : '#B9DCFA';
    const clearTopY = Math.max(0, Math.round(yCollarTop - h * 0.11));
    const clearLeftX = Math.max(0, Math.round(leftNeck - neckHalfW * 0.28));
    const clearRightX = Math.min(w, Math.round(rightNeck + neckHalfW * 0.28));
    parts.push(
      `<rect x="-20" y="${clearTopY}" width="${clearLeftX + 20}" height="${yBottom - clearTopY}" fill="${bgHex}" />`,
      `<rect x="${clearRightX}" y="${clearTopY}" width="${w + 20 - clearRightX}" height="${yBottom - clearTopY}" fill="${bgHex}" />`,
    );
  }

  if (formalAttire === 'white-collar') {
    parts.push(
      `<path d="M ${leftNeck - 6} ${yCollarTop} Q ${cx} ${y0 + Math.round(shoulderDrop * 0.16)} ${rightNeck + 6} ${yCollarTop} C ${cx + Math.round(shoulderHalfW * 0.46)} ${y0 - 2}, ${Math.round((cx + rightEdge) * 0.6)} ${y0 + Math.round(shoulderDrop * 0.06)}, ${rightEdge} ${yShoulderOuter} L ${rightEdge} ${yBottom} L ${leftEdge} ${yBottom} L ${leftEdge} ${yShoulderOuter} C ${Math.round((cx + leftEdge) * 0.6)} ${y0 + Math.round(shoulderDrop * 0.06)}, ${cx - Math.round(shoulderHalfW * 0.46)} ${y0 - 2}, ${leftNeck - 6} ${yCollarTop} Z" fill="url(#shirtGrad)" stroke="#cbd5e1" stroke-width="1.5" />`,
      // Folded left & right shirt collars
      `<polygon points="${leftNeck},${yCollarTop} ${cx - 2},${y0 + Math.round(shoulderDrop * 0.16)} ${cx - Math.round(neckHalfW * 1.15)},${collarTipY} ${leftNeck - Math.round(neckHalfW * 0.35)},${y0 + 4}" fill="#ffffff" stroke="#cbd5e1" stroke-width="1.4" />`,
      `<polygon points="${rightNeck},${yCollarTop} ${cx + 2},${y0 + Math.round(shoulderDrop * 0.16)} ${cx + Math.round(neckHalfW * 1.15)},${collarTipY} ${rightNeck + Math.round(neckHalfW * 0.35)},${y0 + 4}" fill="#ffffff" stroke="#cbd5e1" stroke-width="1.4" />`,
      // Center placket & buttons
      `<rect x="${cx - Math.max(3, Math.round(neckHalfW * 0.14))}" y="${y0 + Math.round(shoulderDrop * 0.16)}" width="${Math.max(6, Math.round(neckHalfW * 0.28))}" height="${yBottom - y0}" fill="#f8fafc" stroke="#e2e8f0" stroke-width="1" />`,
      `<circle cx="${cx}" cy="${y0 + Math.round(shoulderDrop * 0.38)}" r="${Math.max(2, Math.round(neckHalfW * 0.08))}" fill="#cbd5e1" />`,
      `<circle cx="${cx}" cy="${y0 + Math.round(shoulderDrop * 0.68)}" r="${Math.max(2, Math.round(neckHalfW * 0.08))}" fill="#cbd5e1" />`,
    );
  } else {
    const isSuitTie = formalAttire === 'suit-tie';
    const jacketFill = isSuitTie ? 'url(#suitGrad)' : 'url(#blazerGrad)';
    const lapelFill = isSuitTie ? '#334155' : '#26466d';
    const vHalf = Math.round(neckHalfW * 1.15);
    const vBottomHalf = Math.round(neckHalfW * 0.68);
    const lapelPeakOut = Math.round(neckHalfW * 2.05);
    const lapelMidY = Math.round(y0 + shoulderDrop * 0.36);

    // 1. Full outer jacket halves extending edge-to-edge, leaving central shirt+tie V open down to yBottom
    parts.push(
      `<path d="M ${leftNeck - 6} ${yCollarTop} C ${cx - Math.round(shoulderHalfW * 0.45)} ${y0 - Math.round(shoulderDrop * 0.02)}, ${Math.round((cx + leftEdge) * 0.58)} ${y0 + Math.round(shoulderDrop * 0.06)}, ${leftEdge} ${yShoulderOuter} L ${leftEdge} ${yBottom} L ${cx - vBottomHalf} ${yBottom} L ${cx - vHalf} ${y0 + Math.round(shoulderDrop * 0.2)} Z" fill="${jacketFill}" />`,
      `<path d="M ${rightNeck + 6} ${yCollarTop} C ${cx + Math.round(shoulderHalfW * 0.45)} ${y0 - Math.round(shoulderDrop * 0.02)}, ${Math.round((cx + rightEdge) * 0.58)} ${y0 + Math.round(shoulderDrop * 0.06)}, ${rightEdge} ${yShoulderOuter} L ${rightEdge} ${yBottom} L ${cx + vBottomHalf} ${yBottom} L ${cx + vHalf} ${y0 + Math.round(shoulderDrop * 0.2)} Z" fill="${jacketFill}" />`,
      // 2. Crisp white shirt filling the central chest V down to yBottom
      `<polygon points="${leftNeck - 4},${yCollarTop} ${rightNeck + 4},${yCollarTop} ${cx + vHalf},${y0 + Math.round(shoulderDrop * 0.22)} ${cx + vBottomHalf},${yBottom} ${cx - vBottomHalf},${yBottom} ${cx - vHalf},${y0 + Math.round(shoulderDrop * 0.22)}" fill="url(#shirtGrad)" stroke="#cbd5e1" stroke-width="1.2" />`,
    );

    if (isSuitTie) {
      const knotW = Math.max(8, Math.round(neckHalfW * 0.42));
      const knotH = Math.max(10, Math.round(shoulderDrop * 0.16));
      const knotTop = y0 + Math.round(shoulderDrop * 0.06);
      const bladeW = Math.round(knotW * 1.18);
      // 3. Full tie blade & knot rendered ABOVE shirt V down to yBottom (never clipped by vDepth)
      parts.push(
        `<polygon points="${cx - Math.round(knotW * 0.52)},${knotTop + knotH} ${cx + Math.round(knotW * 0.52)},${knotTop + knotH} ${cx + bladeW},${yBottom} ${cx - bladeW},${yBottom}" fill="url(#tieGrad)" />`,
        `<polygon points="${cx - knotW},${knotTop} ${cx + knotW},${knotTop} ${cx + Math.round(knotW * 0.62)},${knotTop + knotH} ${cx - Math.round(knotW * 0.62)},${knotTop + knotH}" fill="#172554" stroke="#0f172a" stroke-width="1" />`,
      );
    }

    // 4. Crisp folded white shirt collar tips beside tie knot / throat V
    parts.push(
      `<polygon points="${leftNeck},${yCollarTop} ${cx - 2},${y0 + Math.round(shoulderDrop * 0.15)} ${cx - Math.round(neckHalfW * 1.05)},${collarTipY} ${leftNeck - Math.round(neckHalfW * 0.35)},${y0 + 4}" fill="#ffffff" stroke="#cbd5e1" stroke-width="1.3" />`,
      `<polygon points="${rightNeck},${yCollarTop} ${cx + 2},${y0 + Math.round(shoulderDrop * 0.15)} ${cx + Math.round(neckHalfW * 1.05)},${collarTipY} ${rightNeck + Math.round(neckHalfW * 0.35)},${y0 + 4}" fill="#ffffff" stroke="#cbd5e1" stroke-width="1.3" />`,
      // 5. Left & right structured notch lapels flanking (not overlapping) the shirt V & tie
      `<polygon points="${leftNeck - 6},${yCollarTop} ${cx - lapelPeakOut},${lapelMidY} ${cx - Math.round(lapelPeakOut * 0.72)},${lapelMidY + 8} ${cx - vBottomHalf},${yBottom} ${cx - Math.max(vBottomHalf + 6, Math.round(vHalf * 0.86))},${yBottom} ${cx - vHalf},${y0 + Math.round(shoulderDrop * 0.22)}" fill="${lapelFill}" stroke="#0f172a" stroke-width="1.2" />`,
      `<polygon points="${rightNeck + 6},${yCollarTop} ${cx + lapelPeakOut},${lapelMidY} ${cx + Math.round(lapelPeakOut * 0.72)},${lapelMidY + 8} ${cx + vBottomHalf},${yBottom} ${cx + Math.max(vBottomHalf + 6, Math.round(vHalf * 0.86))},${yBottom} ${cx + vHalf},${y0 + Math.round(shoulderDrop * 0.22)}" fill="${lapelFill}" stroke="#0f172a" stroke-width="1.2" />`,
      `<line x1="${cx - Math.round(vHalf * 0.92)}" y1="${vDepth}" x2="${cx - vBottomHalf}" y2="${yBottom}" stroke="#0f172a" stroke-width="1.2" />`,
      `<line x1="${cx + Math.round(vHalf * 0.92)}" y1="${vDepth}" x2="${cx + vBottomHalf}" y2="${yBottom}" stroke="#0f172a" stroke-width="1.2" />`,
    );
  }

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${parts.join('')}</svg>`;
  return sharp(imageBuffer)
    .composite([{ input: Buffer.from(svg), top: 0, left: 0 }])
    .png()
    .toBuffer();
}

/**
 * Splits a 2-in-1 capture into two separate PNG buffers (`[side1, side2]`).
 * Searches the 0.35..0.65 range across all 3 RGB channels for the lowest-energy whitespace seam.
 */
export async function splitImageBuffer(
  imageBuffer: Buffer,
  direction: 'auto' | 'horizontal' | 'vertical' = 'auto',
): Promise<[Buffer, Buffer]> {
  const baseline = await sharp(imageBuffer)
    .rotate()
    .toColorspace('srgb')
    .flatten({ background: '#ffffff' })
    .png()
    .toBuffer();

  const meta = await sharp(baseline).metadata();
  const w = meta.width ?? 1;
  const h = meta.height ?? 1;
  if (w < 4 || h < 4) {
    return [baseline, baseline];
  }

  // Analyze seam energy across all 3 RGB channels on a compact grid
  const { data, info } = await sharp(baseline)
    .resize({ width: 160, height: 160, fit: 'inside', withoutEnlargement: true })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const sw = info.width;
  const sh = info.height;

  const findBestSeam = (isHorizontalSplit: boolean): { normPos: number; minScore: number } => {
    const dim = isHorizontalSplit ? sh : sw;
    const cross = isHorizontalSplit ? sw : sh;
    const start = Math.max(1, Math.floor(dim * 0.35));
    const end = Math.min(dim - 2, Math.ceil(dim * 0.65));
    const scores: Array<{ pos: number; score: number }> = [];
    let minScore = Infinity;

    for (let pos = start; pos <= end; pos++) {
      let gradSum = 0;
      let inkSum = 0;
      for (let c = 1; c < cross; c++) {
        const i1 = isHorizontalSplit ? (pos * sw + c) * 3 : (c * sw + pos) * 3;
        const i0 = isHorizontalSplit ? (pos * sw + c - 1) * 3 : ((c - 1) * sw + pos) * 3;
        const dr = Math.abs(data[i1] - data[i0]);
        const dg = Math.abs(data[i1 + 1] - data[i0 + 1]);
        const db = Math.abs(data[i1 + 2] - data[i0 + 2]);
        gradSum += dr + dg + db;
        const lum = 0.299 * data[i1] + 0.587 * data[i1 + 1] + 0.114 * data[i1 + 2];
        inkSum += 255 - lum;
      }
      const norm = Math.max(1, cross - 1);
      // Combine RGB gradient energy with darkness penalty so white gaps win over solid dark bands
      const score = gradSum / norm + (inkSum / norm) * 0.65;
      scores.push({ pos, score });
      if (score < minScore) {
        minScore = score;
      }
    }

    // Group near-minimum tied positions into contiguous plateaus and pick the best plateau's midpoint
    const tieEps = 0.5;
    const midDim = dim * 0.5;
    let bestMid = midDim;
    let bestDist = Infinity;
    let runStart = -1;
    let runEnd = -1;

    const flushRun = () => {
      if (runStart === -1) return;
      // If the minimum-energy plateau spans the exact center, snap to center for crisp 50/50 splits
      const mid =
        runStart <= midDim && runEnd >= midDim ? midDim : (runStart + runEnd) / 2;
      const dist = Math.abs(mid - midDim);
      if (dist < bestDist) {
        bestDist = dist;
        bestMid = mid;
      }
      runStart = -1;
      runEnd = -1;
    };

    for (const s of scores) {
      if (s.score <= minScore + tieEps) {
        if (runStart === -1) runStart = s.pos;
        runEnd = s.pos;
      } else {
        flushRun();
      }
    }
    flushRun();

    return {
      normPos: clamp(bestMid / dim, 0.35, 0.65),
      minScore,
    };
  };

  const horizSeam = findBestSeam(true);
  const vertSeam = findBestSeam(false);

  let chosen: 'horizontal' | 'vertical';
  if (direction === 'horizontal' || direction === 'vertical') {
    chosen = direction;
  } else if (Math.abs(horizSeam.minScore - vertSeam.minScore) > 4) {
    chosen = horizSeam.minScore <= vertSeam.minScore ? 'horizontal' : 'vertical';
  } else {
    chosen = w > h ? 'vertical' : 'horizontal';
  }

  if (chosen === 'horizontal') {
    const splitY = clamp(Math.round(horizSeam.normPos * h), 1, h - 1);
    const side1 = await sharp(baseline)
      .extract({ left: 0, top: 0, width: w, height: splitY })
      .png()
      .toBuffer();
    const side2 = await sharp(baseline)
      .extract({ left: 0, top: splitY, width: w, height: h - splitY })
      .png()
      .toBuffer();
    return [side1, side2];
  }

  const splitX = clamp(Math.round(vertSeam.normPos * w), 1, w - 1);
  const side1 = await sharp(baseline)
    .extract({ left: 0, top: 0, width: splitX, height: h })
    .png()
    .toBuffer();
  const side2 = await sharp(baseline)
    .extract({ left: splitX, top: 0, width: w - splitX, height: h })
    .png()
    .toBuffer();
  return [side1, side2];
}

async function applyRedactionsAndWatermark(
  imageBuffer: Buffer,
  width: number,
  height: number,
  redactions: PipelineRecipe['redactions'],
  watermark: PipelineRecipe['watermark'],
): Promise<Buffer> {
  const hasRedactions = Array.isArray(redactions) && redactions.length > 0;
  const hasWatermark = Boolean(watermark && watermark !== 'none');
  if (!hasRedactions && !hasWatermark) {
    return imageBuffer;
  }

  const svgParts: string[] = [];

  if (hasRedactions && redactions) {
    for (const r of redactions) {
      const rx = Math.round(clamp(r.x, 0, 1) * width);
      const ry = Math.round(clamp(r.y, 0, 1) * height);
      const rw = Math.max(2, Math.round(clamp(r.w, 0, 1) * width));
      const rh = Math.max(2, Math.round(clamp(r.h, 0, 1) * height));
      svgParts.push(`<rect x="${rx}" y="${ry}" width="${rw}" height="${rh}" fill="#0F172A" />`);
    }
  }

  if (hasWatermark && watermark && watermark !== 'none') {
    const label =
      watermark === 'copy-only'
        ? 'COPY ONLY'
        : watermark === 'self-attested'
          ? 'SELF-ATTESTED'
          : 'DRAFT';
    const fontSize = Math.max(22, Math.round(Math.min(width, height) * 0.085));
    const cx = Math.round(width / 2);
    const cy = Math.round(height / 2);
    svgParts.push(
      `<g transform="translate(${cx}, ${cy}) rotate(-32)">` +
        `<rect x="${-fontSize * 4.2}" y="${-fontSize * 0.9}" width="${fontSize * 8.4}" height="${
          fontSize * 1.65
        }" rx="8" fill="none" stroke="rgba(15, 23, 42, 0.24)" stroke-width="${Math.max(
          2,
          Math.round(fontSize * 0.08),
        )}" />` +
        `<text x="0" y="${Math.round(fontSize * 0.32)}" text-anchor="middle" font-family="Arial, sans-serif" font-weight="bold" font-size="${fontSize}" letter-spacing="4" fill="rgba(15, 23, 42, 0.24)">${label}</text>` +
        `</g>`,
    );
  }

  const overlaySvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${svgParts.join(
    '',
  )}</svg>`;

  return sharp(imageBuffer)
    .composite([{ input: Buffer.from(overlaySvg), left: 0, top: 0 }])
    .png()
    .toBuffer();
}

/**
 * Processes a single JobItem according to preset & PipelineRecipe, writing full-res processed PNG
 * and <=2048px processed proxy JPEG to the job's isolated temp directory.
 */
export async function processJobItem(
  job: JobRecord,
  item: JobItem,
  preset: PresetId,
  recipeInput?: Partial<PipelineRecipe>,
  passportSize: '35x45mm' | '2x2in' = '35x45mm',
): Promise<{ result: ProcessedItemResult; provider: AiProviderName }> {
  const recipe = getDefaultRecipeForPreset(preset, recipeInput);
  const notes: string[] = [];
  let provider: AiProviderName = 'cloud-cv-worker';

  let buffer: Buffer = await fs.readFile(item.originalPath);
  // Ensure clean sRGB PNG baseline & clamp overly huge working inputs to prevent serverless OOM
  const maxWorkingEdge = recipe.mode === 'doc' ? 3600 : 2200;
  const origMeta = await sharp(buffer).rotate().metadata();
  let baselinePipe = sharp(buffer).rotate().toColorspace('srgb').flatten({ background: '#ffffff' });
  if (Math.max(origMeta.width ?? 0, origMeta.height ?? 0) > maxWorkingEdge) {
    baselinePipe = baselinePipe.resize({
      width: maxWorkingEdge,
      height: maxWorkingEdge,
      fit: 'inside',
      withoutEnlargement: true,
    });
    notes.push(`Clamped working input to ${maxWorkingEdge}px long edge`);
  }
  buffer = await baselinePipe.png().toBuffer();

  // Fast CV classification & orientation check
  const cvOrient = await detectAutoOrientationAndType(buffer);
  let detectedType: 'doc' | 'id' | 'photo' = cvOrient.detectedType;
  let detectedRotate90: 0 | 90 | 180 | 270 = cvOrient.detectedRotate90;

  // Optional external Cloud AI Vision analysis on proxy (runs for doc/id autoQuad AND photo auto-enhance)
  let detectedQuad = recipe.quad;
  let autoCrop: CropRect | undefined = recipe.crop;
  let faceBox: CropRect | undefined;
  let skipDocQuad = false;

  // Before running doc vision/quad on a doc upload, check if it's a small photo on a blank white scanner bed
  if (recipe.mode === 'doc' && !recipe.quad && !recipe.crop) {
    const blankScanCrop = await detectPhotoInBlankScan(buffer);
    if (blankScanCrop) {
      detectedType = 'photo';
      autoCrop = blankScanCrop;
      skipDocQuad = true;
      notes.push('Auto-detected small photo on blank scanner bed');
    }
  }

  const effectiveVisionMode = skipDocQuad ? 'photo' : recipe.mode;
  const shouldCallVision =
    !recipe.quad &&
    !recipe.crop &&
    (skipDocQuad || recipe.autoQuad || (recipe.mode === 'photo' && recipe.aiEnhance !== false));

  if (shouldCallVision) {
    const proxyBuf = await fs.readFile(item.proxyPath);
    const external = await tryExternalCloudAiAnalysis(
      proxyBuf,
      effectiveVisionMode,
    );
    if (external) {
      provider = external.provider;
      notes.push(...external.notes);
      if (external.quad && !skipDocQuad && (recipe.mode === 'doc' || recipe.mode === 'id')) {
        detectedQuad = external.quad;
      }
      if (external.crop && (recipe.mode === 'photo' || detectedType === 'photo')) {
        autoCrop = external.crop;
      }
      if (external.faceBox) {
        faceBox = external.faceBox;
      }
      if (external.detectedType && !skipDocQuad) {
        detectedType = external.detectedType;
      }
      if (external.rotate90 !== undefined) {
        detectedRotate90 = external.rotate90;
      }
    }
  }

  // CV fallback for small photo on blank white scanner bed
  if (
    recipe.mode === 'photo' &&
    !autoCrop &&
    (recipe.aiEnhance !== false || preset === 'passport-8up-4x6' || preset === 'passport-bg-4x6')
  ) {
    const blankScanCrop = await detectPhotoInBlankScan(buffer);
    if (blankScanCrop) {
      autoCrop = blankScanCrop;
      notes.push('Auto-cropped photo from blank white scanner bed');
    }
  }

  // Built-in CV quad detection if needed
  if (!skipDocQuad && !detectedQuad && (recipe.autoQuad || recipe.mode === 'doc' || recipe.mode === 'id')) {
    const cv = await detectDocumentQuad(buffer);
    detectedQuad = cv.quad;
    if (cv.detectedNonFullFrame) {
      notes.push('Auto-detected 4-corner document boundary & perspective deskewed');
    } else {
      notes.push('Full-frame document alignment preserved');
    }
  }

  // Foreground laminated card-on-paper safeguard (overrides oversized background-sheet quads)
  let fgCardDetected = false;
  if (recipe.mode === 'id' && !recipe.quad && !recipe.crop) {
    const fgCardQuad = await detectForegroundCardOnSheet(buffer);
    if (fgCardQuad) {
      fgCardDetected = true;
      const quadArea = (q: [NormalizedPoint, NormalizedPoint, NormalizedPoint, NormalizedPoint]) => {
        const xs = q.map((p) => p.x);
        const ys = q.map((p) => p.y);
        return (Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys));
      };
      if (
        !detectedQuad ||
        isFullFrameQuad(detectedQuad) ||
        quadArea(detectedQuad) > quadArea(fgCardQuad) * 1.35
      ) {
        detectedQuad = fgCardQuad;
        // Preserve Vision's detectedRotate90 unless post-warp orientation explicitly overrides it
        notes.push('Detected foreground laminated ID card on background sheet');
      }
    }
  }

  // For auto-detected ID cards, apply a 1.8% inward safe-trim to clip laminate edges & surrounding paper/leather
  if (
    recipe.mode === 'id' &&
    !recipe.quad &&
    detectedQuad &&
    !isFullFrameQuad(detectedQuad)
  ) {
    const cx =
      (detectedQuad[0].x + detectedQuad[1].x + detectedQuad[2].x + detectedQuad[3].x) / 4;
    const cy =
      (detectedQuad[0].y + detectedQuad[1].y + detectedQuad[2].y + detectedQuad[3].y) / 4;
    const shrink = 0.964; // 1.8% inward on each edge
    detectedQuad = detectedQuad.map((p) => ({
      x: clamp(cx + (p.x - cx) * shrink, 0, 1),
      y: clamp(cy + (p.y - cy) * shrink, 0, 1),
    })) as [NormalizedPoint, NormalizedPoint, NormalizedPoint, NormalizedPoint];
  }

  // 1. Perspective warp if quad is non-rectangular / cropped
  if (detectedQuad && !isFullFrameQuad(detectedQuad)) {
    buffer = await warpPerspectiveQuad(buffer, detectedQuad);
    // Re-check text orientation on the isolated warped ID card (unpolluted by underlying paper text)
    if (recipe.mode === 'id' && recipe.rotate90 === 0) {
      const postWarpOrient = await detectAutoOrientationAndType(buffer, fgCardDetected);
      if (postWarpOrient.detectedRotate90 !== 0) {
        detectedRotate90 = postWarpOrient.detectedRotate90;
      }
    }
  }

  // 2. Rectangular crop (normalized)
  if (autoCrop) {
    const meta = await sharp(buffer).metadata();
    const w = meta.width ?? 1;
    const h = meta.height ?? 1;
    const left = clamp(Math.round(autoCrop.x * w), 0, w - 1);
    const top = clamp(Math.round(autoCrop.y * h), 0, h - 1);
    const cw = clamp(Math.round(autoCrop.w * w), 1, w - left);
    const ch = clamp(Math.round(autoCrop.h * h), 1, h - top);
    if (cw < w || ch < h || left > 0 || top > 0) {
      buffer = await sharp(buffer).extract({ left, top, width: cw, height: ch }).png().toBuffer();
      notes.push(`Applied crop (${cw}x${ch}px)`);
      if (faceBox) {
        faceBox = {
          x: clamp((faceBox.x - autoCrop.x) / autoCrop.w, 0, 0.9),
          y: clamp((faceBox.y - autoCrop.y) / autoCrop.h, 0, 0.9),
          w: clamp(faceBox.w / autoCrop.w, 0.05, 1),
          h: clamp(faceBox.h / autoCrop.h, 0.05, 1),
        };
      }
    }
  }

  // 3. flipH BEFORE rotate90 so it matches CSS `rotate(...) scaleX(-1)` transform order
  if (recipe.flipH) {
    buffer = await sharp(buffer).flop().png().toBuffer();
  }
  const effectiveRotate90: 0 | 90 | 180 | 270 =
    recipe.rotate90 !== 0
      ? recipe.rotate90
      : recipe.autoOrient !== false
        ? detectedRotate90
        : 0;
  if (effectiveRotate90 !== 0) {
    buffer = await sharp(buffer).rotate(effectiveRotate90).png().toBuffer();
    if (faceBox) {
      faceBox = rotateNormalizedRect(faceBox, effectiveRotate90);
    }
    if (recipe.rotate90 === 0 && detectedRotate90 !== 0) {
      notes.push(`Auto-oriented ${detectedRotate90}° upright`);
    }
  }

  // 3b. Aadhaar pocket cutout fallback AFTER upright rotation so sideways PAN/ID cards are upright first
  if (!fgCardDetected && recipe.aadhaarCutoutOnly && recipe.mode === 'id' && !recipe.quad && !recipe.crop) {
    const postRotMeta = await sharp(buffer).metadata();
    const rw = postRotMeta.width ?? item.width;
    const rh = postRotMeta.height ?? item.height;
    if (rh > rw * 1.48) {
      // Distinguish vertical e-Aadhaar letter (upper paper+content + horizontal separator gap + lower cutout)
      // from a single light upright ID card.
      const { data: scanData, info: scanInfo } = await sharp(buffer)
        .resize({ width: 120, height: 220, fit: 'inside', withoutEnlargement: true })
        .removeAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
      const sw = scanInfo.width;
      const sh = scanInfo.height;
      const upperEndY = Math.max(4, Math.floor(sh * 0.55));
      let upperPaper = 0;
      let upperContent = 0;
      const upperTotal = Math.max(1, sw * upperEndY);
      const isPaperPixel = (idx: number) => {
        const r = scanData[idx];
        const g = scanData[idx + 1];
        const b = scanData[idx + 2];
        return (r + g + b) / 3 > 165 && Math.max(r, g, b) - Math.min(r, g, b) < 42;
      };
      for (let y = 0; y < upperEndY; y++) {
        for (let x = 0; x < sw; x++) {
          if (isPaperPixel((y * sw + x) * 3)) upperPaper++;
          else upperContent++;
        }
      }
      // Check for a clear horizontal separation band between upper letter and lower card cutout
      const sepStartY = Math.floor(sh * 0.42);
      const sepEndY = Math.ceil(sh * 0.72);
      let hasHorizontalGap = false;
      for (let y = sepStartY; y < sepEndY; y++) {
        let rowPaper = 0;
        for (let x = 0; x < sw; x++) {
          if (isPaperPixel((y * sw + x) * 3)) rowPaper++;
        }
        if (rowPaper / Math.max(1, sw) >= 0.82) {
          hasHorizontalGap = true;
          break;
        }
      }
      // Also confirm lower cutout band contains substantive card content
      const lowerStartY = Math.floor(sh * 0.62);
      let lowerContent = 0;
      const lowerTotal = Math.max(1, (sh - lowerStartY) * sw);
      for (let y = lowerStartY; y < sh; y++) {
        for (let x = 0; x < sw; x++) {
          if (!isPaperPixel((y * sw + x) * 3)) lowerContent++;
        }
      }

      if (
        upperPaper / upperTotal >= 0.18 &&
        upperContent / upperTotal >= 0.12 &&
        hasHorizontalGap &&
        lowerContent / lowerTotal >= 0.2
      ) {
        const left = clamp(Math.round(0.03 * rw), 0, rw - 1);
        const top = clamp(Math.round(0.62 * rh), 0, rh - 1);
        const cw = clamp(Math.round(0.94 * rw), 1, rw - left);
        const ch = clamp(Math.round(0.36 * rh), 1, rh - top);
        buffer = await sharp(buffer).extract({ left, top, width: cw, height: ch }).png().toBuffer();
        notes.push('Cropped bottom pocket Aadhaar card cutout (37% lower band)');
      }
    }
  }

  // 4. Micro-straighten (-15..15 deg)
  if (Math.abs(recipe.straightenDeg) > 0.05) {
    const preMeta = await sharp(buffer).metadata();
    const pw = preMeta.width ?? 100;
    const ph = preMeta.height ?? 100;
    buffer = await sharp(buffer)
      .rotate(recipe.straightenDeg, { background: '#ffffff' })
      .png()
      .toBuffer();

    // For photos, trim rotated white corner triangles by cropping inscribed clean rectangle
    if (recipe.mode === 'photo') {
      const rad = (Math.abs(recipe.straightenDeg) * Math.PI) / 180;
      const postMeta = await sharp(buffer).metadata();
      const rw = postMeta.width ?? pw;
      const rh = postMeta.height ?? ph;
      const shrink = 1 / (Math.cos(rad) + Math.sin(rad) * Math.max(pw / ph, ph / pw));
      const cw = Math.max(16, Math.floor(pw * shrink));
      const ch = Math.max(16, Math.floor(ph * shrink));
      const left = Math.max(0, Math.floor((rw - cw) / 2));
      const top = Math.max(0, Math.floor((rh - ch) / 2));
      if (left + cw <= rw && top + ch <= rh) {
        buffer = await sharp(buffer).extract({ left, top, width: cw, height: ch }).png().toBuffer();
      }
    }
    notes.push(`Straightened ${recipe.straightenDeg.toFixed(1)}°`);
  }

  // 5. Document de-shadow & output mode (color-preserve / grayscale / bw-binarized)
  if (recipe.mode === 'doc' || recipe.mode === 'id' || recipe.deshadow > 0 || recipe.docMode !== 'color-preserve') {
    if (recipe.deshadow > 0 || recipe.docMode !== 'color-preserve') {
      buffer = await applyDocumentEnhancement(
        buffer,
        recipe.deshadow,
        recipe.docMode,
        recipe.mode === 'id',
      );
      if (recipe.deshadow > 0) {
        notes.push(`Shadow removal (${recipe.deshadow}%)`);
      }
      notes.push(`Doc mode: ${recipe.docMode}`);
    }
  }

  // 6. Tone, exposure, warmth, saturation, AI enhance & sharpen BEFORE BG replacement
  // so gray-world WB never samples synthetic studio BG colors (e.g. passport-blue) as a color cast.
  buffer = await applyToneAndColor(buffer, recipe);
  if (recipe.aiEnhance) {
    notes.push('Cloud AI tone & clarity enhance');
  }

  // 6b. Estimate CV skin-tone faceBox if missing for portrait bg replacement or formal attire
  if (
    recipe.mode === 'photo' &&
    !faceBox &&
    ((recipe.aiBgReplace && recipe.aiBgReplace !== 'none') ||
      (recipe.formalAttire && recipe.formalAttire !== 'none'))
  ) {
    faceBox = await estimateCvFaceBox(buffer);
  }

  // 7. Portrait background replacement (keeps studio BG hex exact!)
  if (recipe.aiBgReplace && recipe.aiBgReplace !== 'none') {
    buffer = await applyPortraitBgReplacement(buffer, recipe.aiBgReplace, faceBox);
    notes.push(`AI background replaced (${recipe.aiBgReplace})`);
  }

  // 8. Optional uniform 2x Lanczos/sharpened upscale (never center-crops non-square images)
  if (recipe.aiUpscale) {
    const meta = await sharp(buffer).metadata();
    const curW = meta.width ?? 1;
    const curH = meta.height ?? 1;
    const scale = Math.min(2, 6000 / Math.max(curW, curH));
    if (scale > 1.001) {
      const targetW = Math.round(curW * scale);
      const targetH = Math.round(curH * scale);
      buffer = await sharp(buffer)
        .resize(targetW, targetH, { fit: 'inside', kernel: 'lanczos3' })
        .sharpen({ sigma: 0.8, m1: 0.4, m2: 1.5 })
        .png()
        .toBuffer();
      notes.push(`High-res Lanczos 2× upscale & sharpen (${targetW}x${targetH}px)`);
    }
  }

  const preOverlayMeta = await sharp(buffer).metadata();
  const outW = preOverlayMeta.width ?? item.width;
  const outH = preOverlayMeta.height ?? item.height;

  // 8b. Formal Attire Overlay (for passport/photo workflows)
  if (recipe.mode === 'photo' && recipe.formalAttire && recipe.formalAttire !== 'none') {
    buffer = await applyFormalAttireOverlay(
      buffer,
      outW,
      outH,
      recipe.formalAttire,
      faceBox,
      recipe.aiBgReplace,
    );
    notes.push(`Applied formal attire overlay (${recipe.formalAttire})`);
  }

  // 9. Privacy Redaction Masks & Watermark Stamp (applied to both full-res & proxy)
  if ((recipe.redactions && recipe.redactions.length > 0) || (recipe.watermark && recipe.watermark !== 'none')) {
    buffer = await applyRedactionsAndWatermark(
      buffer,
      outW,
      outH,
      recipe.redactions,
      recipe.watermark,
    );
    if (recipe.redactions && recipe.redactions.length > 0) {
      notes.push(`Applied ${recipe.redactions.length} privacy redaction mask(s)`);
    }
    if (recipe.watermark && recipe.watermark !== 'none') {
      notes.push(`Watermark: ${recipe.watermark}`);
    }
  }

  if (job.wiped) {
    throw new HttpError(404, 'Job was wiped');
  }

  const processedPath = path.join(job.dirPath, `processed_${item.itemId}.png`);
  const processedProxyPath = path.join(job.dirPath, `processed_proxy_${item.itemId}.jpg`);

  await fs.writeFile(processedPath, buffer);
  await sharp(buffer)
    .resize({
      width: PROXY_MAX_DIMENSION,
      height: PROXY_MAX_DIMENSION,
      fit: 'inside',
      withoutEnlargement: true,
    })
    .flatten({ background: '#ffffff' })
    .jpeg({ quality: 92 })
    .toFile(processedProxyPath);

  if (job.wiped) {
    await fs.rm(job.dirPath, { recursive: true, force: true }).catch(() => undefined);
    throw new HttpError(404, 'Job was wiped');
  }

  const { wIn, hIn } = getTargetInchesForPreset(preset, passportSize);
  const { effectiveDpi, dpiStatus } = calculateEffectiveDpi(outW, outH, wIn, hIn);

  if (recipe.aiUpscale && preset === 'passport-8up-4x6') {
    notes.push('Biometric notice: verify upscaled portrait preserves natural facial features');
  }

  item.processedPath = processedPath;
  item.processedProxyPath = processedProxyPath;
  item.processedProxyUrl = `/api/jobs/${job.jobId}/items/${item.itemId}/processed`;
  item.processedWidth = outW;
  item.processedHeight = outH;
  item.detectedQuad = detectedQuad;
  item.detectedType = detectedType;
  item.detectedRotate90 = detectedRotate90;
  item.effectiveDpi = effectiveDpi;
  item.dpiStatus = dpiStatus;
  item.aiNotes = notes;
  item.lastRecipe = recipe;
  item.status = 'processed';

  return {
    provider,
    result: {
      itemId: item.itemId,
      processedProxyUrl: item.processedProxyUrl,
      detectedQuad,
      detectedType,
      detectedRotate90,
      effectiveDpi,
      dpiStatus,
      aiNotes: notes,
      width: outW,
      height: outH,
    },
  };
}

export async function processJobItems(
  job: JobRecord,
  itemIds: string[] | undefined,
  preset: PresetId,
  recipeInput?: Partial<PipelineRecipe>,
  passportSize: '35x45mm' | '2x2in' = '35x45mm',
  options?: { concurrency?: number; deadlineMs?: number },
): Promise<{
  jobId: string;
  processed: ProcessedItemResult[];
  aiProvider: AiProviderName;
  durationMs: number;
}> {
  const start = Date.now();
  const targets =
    itemIds && itemIds.length > 0
      ? job.items.filter((i) => itemIds.includes(i.itemId))
      : job.items;

  if (targets.length === 0) {
    throw new HttpError(400, 'No matching items in job to process');
  }

  const concurrency = Math.max(1, Math.min(4, options?.concurrency ?? 2));
  const deadline = start + Math.max(1000, options?.deadlineMs ?? 48000);
  let overallProvider: AiProviderName = 'cloud-cv-worker';
  const orderedResults: Array<ProcessedItemResult | undefined> = new Array(targets.length);
  let nextIndex = 0;

  const runWorker = async () => {
    while (true) {
      const idx = nextIndex++;
      if (idx >= targets.length) break;
      if (job.wiped) {
        throw new HttpError(404, 'Job was wiped');
      }
      if (Date.now() >= deadline) {
        console.warn(
          `[process] deadline reached before item ${idx + 1}/${targets.length}; stopping batch`,
        );
        break;
      }
      const item = targets[idx];
      item.status = 'processing';
      const { result, provider } = await processJobItem(
        job,
        item,
        preset,
        recipeInput,
        passportSize,
      );
      if (provider !== 'cloud-cv-worker') {
        overallProvider = provider;
      }
      orderedResults[idx] = result;
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(concurrency, targets.length) }, () => runWorker()),
  );

  const processed = orderedResults.filter((r): r is ProcessedItemResult => r !== undefined);
  if (processed.length === 0) {
    throw new HttpError(504, 'Processing deadline exceeded');
  }

  return {
    jobId: job.jobId,
    processed,
    aiProvider: overallProvider,
    durationMs: Date.now() - start,
  };
}

/**
 * Portal Ready Optimizer: compresses/resizes an item to a strict JPEG KB budget
 * (e.g. <= 20 KB, 50 KB, 100 KB, 200 KB) with optional signature cleanup (pure white bg + dark ink).
 */
export async function exportPortalOptimizedJpeg(
  item: JobItem,
  opts: PortalExportRequestInput,
): Promise<{
  buffer: Buffer;
  sizeBytes: number;
  quality: number;
  width: number;
  height: number;
  dimsReduced?: boolean;
}> {
  const targetMaxBytes = Math.max(5, opts.targetMaxKb ?? 50) * 1024;
  const srcPath = item.processedPath ?? item.originalPath;
  let working: Buffer = await fs.readFile(srcPath);
  working = await sharp(working)
    .rotate()
    .toColorspace('srgb')
    .flatten({ background: '#ffffff' })
    .png()
    .toBuffer();

  if (opts.isSignature) {
    working = await applyDocumentEnhancement(working, 80, 'grayscale', false);
    const { data, info } = await sharp(working)
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    for (let i = 0; i < info.width * info.height; i++) {
      const idx = i * 3;
      const lum = data[idx];
      const outVal = lum > 202 ? 255 : clamp(Math.round((lum - 35) * 0.92), 0, 255);
      data[idx] = outVal;
      data[idx + 1] = outVal;
      data[idx + 2] = outVal;
    }
    const cleaned = await sharp(data, {
      raw: { width: info.width, height: info.height, channels: 3 },
    })
      .png()
      .toBuffer();
    // Auto-trim blank white borders around signature safely (falls back if image is completely blank)
    try {
      const trimmed = await sharp(cleaned)
        .trim({ background: '#ffffff', threshold: 18 })
        .png()
        .toBuffer();
      const tMeta = await sharp(trimmed).metadata();
      if ((tMeta.width ?? 0) >= 8 && (tMeta.height ?? 0) >= 8) {
        working = trimmed;
      } else {
        working = cleaned;
      }
    } catch {
      working = cleaned;
    }
  }

  if (opts.targetWidthPx || opts.targetHeightPx) {
    working = await sharp(working)
      .resize({
        width: opts.targetWidthPx,
        height: opts.targetHeightPx,
        fit: 'inside',
        background: '#ffffff',
      })
      .flatten({ background: '#ffffff' })
      .png()
      .toBuffer();
  }

  const baseMeta = await sharp(working).metadata();
  let curW = baseMeta.width ?? item.width;
  let curH = baseMeta.height ?? item.height;

  const binarySearchJpeg = async (
    inputBuf: Buffer,
    minQ: number,
    maxQ: number,
  ): Promise<{
    fit: { buffer: Buffer; quality: number } | null;
    smallest: { buffer: Buffer; quality: number };
  }> => {
    let lo = minQ;
    let hi = maxQ;
    let fit: { buffer: Buffer; quality: number } | null = null;
    let smallest: { buffer: Buffer; quality: number } | null = null;

    while (lo <= hi) {
      const mid = Math.floor((lo + hi) / 2);
      const candidate = await sharp(inputBuf)
        .flatten({ background: '#ffffff' })
        .jpeg({ quality: mid, mozjpeg: true })
        .toBuffer();
      if (!smallest || mid < smallest.quality) {
        smallest = { buffer: candidate, quality: mid };
      }
      if (candidate.length <= targetMaxBytes) {
        fit = { buffer: candidate, quality: mid };
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }

    return { fit, smallest: smallest! };
  };

  // Phase 1: Binary-search JPEG quality at target/current resolution with mozjpeg
  const phase1 = await binarySearchJpeg(working, 12, 92);
  if (phase1.fit) {
    return {
      buffer: phase1.fit.buffer,
      sizeBytes: phase1.fit.buffer.length,
      quality: phase1.fit.quality,
      width: curW,
      height: curH,
      dimsReduced: false,
    };
  }

  let bestBuf = phase1.smallest.buffer;
  let bestQuality = phase1.smallest.quality;
  let bestW = curW;
  let bestH = curH;

  // Phase 2: Iteratively scale dimensions by 0.85x if still above KB budget (up to 18 steps down to 16px)
  for (let step = 0; step < 18; step++) {
    const nextW = Math.max(16, Math.round(curW * 0.85));
    const nextH = Math.max(16, Math.round(curH * 0.85));
    if (nextW === curW && nextH === curH) break;
    curW = nextW;
    curH = nextH;

    const scaled = await sharp(working)
      .resize(curW, curH, { fit: 'inside' })
      .flatten({ background: '#ffffff' })
      .png()
      .toBuffer();

    const attempt = await binarySearchJpeg(scaled, 12, 65);
    if (attempt.fit) {
      return {
        buffer: attempt.fit.buffer,
        sizeBytes: attempt.fit.buffer.length,
        quality: attempt.fit.quality,
        width: curW,
        height: curH,
        dimsReduced: true,
      };
    }

    bestBuf = attempt.smallest.buffer;
    bestQuality = attempt.smallest.quality;
    bestW = curW;
    bestH = curH;
  }

  return {
    buffer: bestBuf,
    sizeBytes: bestBuf.length,
    quality: bestQuality,
    width: bestW,
    height: bestH,
    dimsReduced: true,
  };
}
