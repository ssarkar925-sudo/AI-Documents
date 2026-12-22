import { z } from 'zod';

export const PresetIdSchema = z.enum([
  'doc-clean-a4',
  'doc-color-a4',
  'id-fb-a4',
  'id-fb-4x6',
  'passport-8up-4x6',
  'passport-bg-4x6',
  'aadhaar-pan-a4',
  'photo-4x6',
  'collage',
  'custom',
]);
export type PresetId = z.infer<typeof PresetIdSchema>;

export const CollageTemplateSchema = z.enum([
  '2-up',
  '3-hero',
  '4-grid',
  '6-grid',
  '9-grid',
  'strip-4',
  'polaroid-4',
]);
export type CollageTemplate = z.infer<typeof CollageTemplateSchema>;

export const CollageOptionsSchema = z.object({
  template: CollageTemplateSchema.default('4-grid'),
  orientation: z.enum(['portrait', 'landscape']).default('portrait'),
  gapMm: z.number().min(0).max(10).default(3),
  bgColor: z.enum(['#FFFFFF', '#FDF8F0', '#F1F5F9']).default('#FFFFFF'),
  fitMode: z.enum(['fit', 'fill']).default('fill'),
});
export type CollageOptions = z.infer<typeof CollageOptionsSchema>;
export type CollageOptionsInput = z.input<typeof CollageOptionsSchema>;

export const PaperSizeSchema = z.enum(['A4', '4x6', '5x7', 'Letter']);
export type PaperSize = z.infer<typeof PaperSizeSchema>;

export const PointSchema = z.object({
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
});
export type NormalizedPoint = z.infer<typeof PointSchema>;

export class HttpError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

export const CropRectSchema = z
  .object({
    x: z.number().min(0).max(1),
    y: z.number().min(0).max(1),
    w: z.number().gt(0).max(1),
    h: z.number().gt(0).max(1),
  })
  .refine((c) => c.x + c.w <= 1.001 && c.y + c.h <= 1.001, {
    message: 'Crop rectangle exceeds normalized image bounds [0..1]',
  });
export type CropRect = z.infer<typeof CropRectSchema>;

export const FormalAttireSchema = z.enum(['none', 'suit-tie', 'blazer-shirt', 'white-collar']);
export type FormalAttire = z.infer<typeof FormalAttireSchema>;

export const PipelineRecipeSchema = z.object({
  mode: z.enum(['doc', 'photo', 'id']).default('doc'),
  quad: z.tuple([PointSchema, PointSchema, PointSchema, PointSchema]).optional(),
  crop: CropRectSchema.optional(),
  rotate90: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]).default(0),
  straightenDeg: z.number().min(-15).max(15).default(0),
  flipH: z.boolean().optional().default(false),
  brightness: z.number().min(-100).max(100).default(0),
  contrast: z.number().min(-100).max(100).default(0),
  exposure: z.number().min(-100).max(100).default(0),
  saturation: z.number().min(-100).max(100).default(0),
  warmth: z.number().min(-100).max(100).default(0),
  sharpen: z.number().min(0).max(100).default(0),
  deshadow: z.number().min(0).max(100).default(0),
  docMode: z.enum(['color-preserve', 'grayscale', 'bw-binarized']).default('color-preserve'),
  aiEnhance: z.boolean().optional().default(false),
  aiUpscale: z.boolean().optional().default(false),
  aiBgReplace: z.enum(['none', 'white', 'light-gray', 'passport-blue']).optional().default('none'),
  formalAttire: FormalAttireSchema.optional().default('none'),
  autoQuad: z.boolean().optional().default(false),
  autoOrient: z.boolean().optional().default(true),
  aadhaarCutoutOnly: z.boolean().optional().default(false),
  watermark: z.enum(['none', 'copy-only', 'self-attested', 'draft']).optional().default('none'),
  redactions: z.array(CropRectSchema).max(20).optional().default([]),
});
export type PipelineRecipe = z.infer<typeof PipelineRecipeSchema>;

export const ProcessRequestSchema = z.object({
  itemIds: z.array(z.string().min(1)).optional(),
  preset: PresetIdSchema.default('doc-clean-a4'),
  recipe: PipelineRecipeSchema.optional(),
  passportSize: z.enum(['35x45mm', '2x2in']).optional(),
});
export type ProcessRequest = z.infer<typeof ProcessRequestSchema>;

export const RenderSheetRequestSchema = z.object({
  itemIds: z.array(z.string().min(1)).optional(),
  preset: PresetIdSchema.default('doc-clean-a4'),
  format: z.enum(['pdf', 'jpeg', 'preview-png', 'batch-pdf']).default('pdf'),
  paper: PaperSizeSchema.optional(),
  passportSize: z.enum(['35x45mm', '2x2in']).optional().default('35x45mm'),
  copies: z
    .union([
      z.literal(1),
      z.literal(2),
      z.literal(4),
      z.literal(6),
      z.literal(8),
      z.literal(9),
    ])
    .optional(),
  marginMm: z.number().min(0).max(25).optional(),
  bleedMm: z.number().min(0).max(5).optional(),
  cutMarks: z.boolean().optional(),
  borderless: z.boolean().optional(),
  fitMode: z.enum(['fit', 'fill']).optional().default('fit'),
  pageLayout: z
    .enum(['auto', 'single-side', 'both-sides', 'side-by-side', 'up-down'])
    .optional()
    .default('auto'),
  pack2UpPerSheet: z.boolean().optional().default(false),
  offsetXmm: z.number().min(-20).max(20).optional().default(0),
  offsetYmm: z.number().min(-20).max(20).optional().default(0),
  printerProfileId: z.string().optional(),
  targetWidthMm: z.number().min(5).max(300).optional(),
  targetHeightMm: z.number().min(5).max(400).optional(),
  collage: CollageOptionsSchema.optional(),
});
export type RenderSheetRequest = z.infer<typeof RenderSheetRequestSchema>;
export type RenderSheetRequestInput = z.input<typeof RenderSheetRequestSchema>;

export const PrinterProfileSchema = z.object({
  id: z.string().min(1).max(64).optional(),
  name: z.string().min(1).max(80),
  paper: PaperSizeSchema.default('A4'),
  docMode: z.enum(['color-preserve', 'grayscale', 'bw-binarized']).default('color-preserve'),
  borderless: z.boolean().default(false),
  offsetXmm: z.number().min(-20).max(20).default(0),
  offsetYmm: z.number().min(-20).max(20).default(0),
  scalePercent: z.number().min(90).max(110).default(100),
});
export type PrinterProfile = z.infer<typeof PrinterProfileSchema> & { id: string };

export const PortalExportSchema = z.object({
  targetMaxKb: z.number().min(5).max(1000).default(50),
  targetWidthPx: z.number().min(40).max(4000).optional(),
  targetHeightPx: z.number().min(40).max(4000).optional(),
  isSignature: z.boolean().optional().default(false),
});
export type PortalExportRequest = z.infer<typeof PortalExportSchema>;
export type PortalExportRequestInput = z.input<typeof PortalExportSchema>;

export const ShopPricingSchema = z.object({
  currency: z.string().min(1).max(8).default('₹'),
  docClean: z.number().min(0).max(10000).default(5),
  docColor: z.number().min(0).max(10000).default(10),
  idCard: z.number().min(0).max(10000).default(15),
  aadhaarPan: z.number().min(0).max(10000).default(20),
  passport8up: z.number().min(0).max(10000).default(40),
  photo4x6: z.number().min(0).max(10000).default(30),
  collage: z.number().min(0).max(10000).default(40),
  portalExport: z.number().min(0).max(10000).default(10),
});
export const ShopPricingPatchSchema = z.object({
  currency: z.string().min(1).max(8).optional(),
  docClean: z.number().min(0).max(10000).optional(),
  docColor: z.number().min(0).max(10000).optional(),
  idCard: z.number().min(0).max(10000).optional(),
  aadhaarPan: z.number().min(0).max(10000).optional(),
  passport8up: z.number().min(0).max(10000).optional(),
  photo4x6: z.number().min(0).max(10000).optional(),
  collage: z.number().min(0).max(10000).optional(),
  portalExport: z.number().min(0).max(10000).optional(),
});
export type ShopPricing = z.infer<typeof ShopPricingSchema>;

export const PrintOrderStatusSchema = z.enum(['ready', 'printed', 'wiped']);
export type PrintOrderStatus = z.infer<typeof PrintOrderStatusSchema>;

export const SubmitOrderRequestSchema = z.object({
  preset: PresetIdSchema.default('doc-clean-a4'),
  paper: PaperSizeSchema.default('A4'),
  copies: z.number().int().min(1).max(50).default(1),
  passportSize: z.enum(['35x45mm', '2x2in']).optional(),
  fitMode: z.enum(['fit', 'fill']).optional(),
  cutMarks: z.boolean().optional(),
  borderless: z.boolean().optional(),
  marginMm: z.number().min(0).max(25).optional(),
  collage: CollageOptionsSchema.optional(),
  itemIds: z.array(z.string().min(1)).optional(),
  customerName: z.string().trim().max(80).optional(),
  note: z.string().trim().max(240).optional(),
});
export type SubmitOrderRequest = z.infer<typeof SubmitOrderRequestSchema>;

export const UpdateOrderStatusSchema = z.object({
  status: PrintOrderStatusSchema,
});

export interface PrintOrderConfig {
  passportSize?: '35x45mm' | '2x2in';
  fitMode?: 'fit' | 'fill';
  cutMarks?: boolean;
  borderless?: boolean;
  marginMm?: number;
  collage?: CollageOptions;
  itemIds?: string[];
}

export interface PrintOrder {
  id: string;
  tokenNumber: number;
  tokenLabel: string;
  date: string;
  jobId: string;
  preset: PresetId;
  paper: PaperSize;
  copies: number;
  itemCount: number;
  estimatedTotal: number;
  customerName?: string;
  note?: string;
  config: PrintOrderConfig;
  status: PrintOrderStatus;
  createdAt: string;
  updatedAt: string;
}

export interface ShopStats {
  date: string;
  sheetsPrintedToday: number;
  jobsCompletedToday: number;
  revenueToday: number;
  persistence?: 'supabase' | 'local-json';
  supabaseConnected?: boolean;
}

export const ShopSettingsSchema = z.object({
  shopName: z.string().trim().min(1).max(60).default('DocPrint Studio'),
  receiptSubtitle: z.string().trim().min(1).max(80).default('PRINT & DOCUMENT COUNTER'),
  receiptFooter: z.string().trim().min(1).max(80).default('Customer files auto-wiped'),
  receiptWidthMm: z.union([z.literal(58), z.literal(80)]).default(80),
  jobTtlSeconds: z.number().int().min(300).max(7200).default(1800),
  upiId: z
    .string()
    .trim()
    .max(80)
    .refine((v) => !v || /^[a-zA-Z0-9._-]{2,}@[a-zA-Z0-9.-]{2,}$/.test(v), {
      message: 'Invalid UPI ID format (expected e.g. shopname@upi)',
    })
    .optional()
    .default(''),
});
export const ShopSettingsPatchSchema = ShopSettingsSchema.partial();
export type ShopSettings = z.infer<typeof ShopSettingsSchema> & {
  pinSource?: 'env' | 'ui' | 'none';
};

export const SampleTypeSchema = z.enum(['document', 'id-pair', 'passport']);
export type SampleType = z.infer<typeof SampleTypeSchema>;

export type DpiStatus = 'ok' | 'warn' | 'low';

export interface JobItem {
  itemId: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  width: number;
  height: number;
  processedWidth?: number;
  processedHeight?: number;
  slot?: 'front' | 'back' | null;
  sourceType: 'image' | 'pdf';
  pageCount?: number;
  uploadedAt: string;
  originalPath: string;
  proxyPath: string;
  processedPath?: string;
  processedProxyPath?: string;
  proxyUrl: string;
  processedProxyUrl?: string;
  detectedQuad?: [NormalizedPoint, NormalizedPoint, NormalizedPoint, NormalizedPoint];
  detectedType?: 'doc' | 'id' | 'photo';
  detectedRotate90?: 0 | 90 | 180 | 270;
  effectiveDpi?: number;
  dpiStatus?: DpiStatus;
  aiNotes?: string[];
  lastRecipe?: PipelineRecipe;
  status: 'ready' | 'processing' | 'processed' | 'error';
}

export interface JobRecord {
  jobId: string;
  token: string;
  createdAt: number;
  expiresAt: number;
  ttlSeconds: number;
  qrUploadUrl: string;
  qrDataUrl: string;
  items: JobItem[];
  dirPath: string;
  wiped?: boolean;
}

export interface ProcessedItemResult {
  itemId: string;
  processedProxyUrl: string;
  detectedQuad?: [NormalizedPoint, NormalizedPoint, NormalizedPoint, NormalizedPoint];
  detectedType?: 'doc' | 'id' | 'photo';
  detectedRotate90?: 0 | 90 | 180 | 270;
  effectiveDpi: number;
  dpiStatus: DpiStatus;
  aiNotes: string[];
  width: number;
  height: number;
  processedWidth?: number;
  processedHeight?: number;
}
