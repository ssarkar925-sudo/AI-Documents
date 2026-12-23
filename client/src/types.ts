export type BaseMode = 'doc' | 'photo' | 'id';

export type PresetId =
  | 'doc-clean-a4'
  | 'doc-color-a4'
  | 'id-fb-a4'
  | 'id-fb-4x6'
  | 'passport-8up-4x6'
  | 'passport-bg-4x6'
  | 'aadhaar-pan-a4'
  | 'photo-4x6'
  | 'collage'
  | 'custom';

export type CollageTemplate =
  | '2-up'
  | '3-hero'
  | '4-grid'
  | '6-grid'
  | '9-grid'
  | 'strip-4'
  | 'polaroid-4';

export interface CollageOptions {
  template: CollageTemplate;
  orientation: 'portrait' | 'landscape';
  gapMm: number;
  bgColor: '#FFFFFF' | '#FDF8F0' | '#F1F5F9';
  fitMode: 'fit' | 'fill';
}

export type PaperSize = 'A4' | '4x6' | '5x7' | 'Letter';

export type PassportSize = '35x45mm' | '2x2in';

export type DocOutputMode = 'color-preserve' | 'grayscale' | 'bw-binarized';

export type AiBgReplace = 'none' | 'white' | 'light-gray' | 'passport-blue';

export type PageLayoutMode =
  | 'auto'
  | 'single-side'
  | 'both-sides'
  | 'side-by-side'
  | 'up-down';

export type WatermarkMode = 'none' | 'copy-only' | 'self-attested' | 'draft';

export type FormalAttire = 'none' | 'suit-tie' | 'blazer-shirt' | 'white-collar';

export type SlotType = 'front' | 'back';

export type SampleType = 'document' | 'id-pair' | 'passport';

export type DpiStatus = 'ok' | 'warn' | 'low';

export type CloudItemState = 'uploading' | 'processing' | 'ready' | 'error';

export interface Point {
  x: number;
  y: number;
}

export interface CropRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PipelineRecipe {
  mode: BaseMode;
  quad?: [Point, Point, Point, Point];
  crop?: CropRect;
  rotate90: 0 | 90 | 180 | 270;
  straightenDeg: number;
  flipH?: boolean;
  brightness: number;
  contrast: number;
  exposure: number;
  saturation: number;
  warmth: number;
  sharpen: number;
  deshadow: number;
  docMode: DocOutputMode;
  aiEnhance?: boolean;
  aiUpscale?: boolean;
  aiBgReplace?: AiBgReplace;
  autoQuad?: boolean;
  autoOrient?: boolean;
  watermark?: WatermarkMode;
  redactions?: CropRect[];
  aadhaarCutoutOnly?: boolean;
  formalAttire?: FormalAttire;
}

export interface SheetConfig {
  paper: PaperSize;
  copies: 1 | 2 | 4 | 6 | 8 | 9;
  passportSize: PassportSize;
  pageLayout: PageLayoutMode;
  pack2UpPerSheet?: boolean;
  marginMm: number;
  bleedMm: number;
  cutMarks: boolean;
  borderless: boolean;
  fitMode: 'fit' | 'fill';
  collage?: CollageOptions;
}

export interface JobItem {
  itemId: string;
  filename: string;
  mimeType?: string;
  width: number;
  height: number;
  slot?: SlotType;
  proxyUrl: string;
  processedProxyUrl?: string;
  detectedQuad?: [Point, Point, Point, Point];
  detectedType?: BaseMode;
  detectedRotate90?: 0 | 90 | 180 | 270;
  effectiveDpi?: number;
  dpiStatus?: DpiStatus;
  aiNotes?: string[];
  cloudState: CloudItemState;
  recipe: PipelineRecipe;
}

export interface JobInfo {
  jobId: string;
  jobToken?: string;
  createdAt: string;
  expiresAt: string;
  ttlSeconds: number;
  ttlSecondsRemaining?: number;
  qrUploadUrl: string;
  qrDataUrl: string;
  items: JobItem[];
}

export interface ProcessItemResult {
  itemId: string;
  processedProxyUrl: string;
  detectedQuad?: [Point, Point, Point, Point];
  detectedType?: BaseMode;
  detectedRotate90?: 0 | 90 | 180 | 270;
  effectiveDpi: number;
  dpiStatus: DpiStatus;
  aiNotes?: string[] | string;
}

export interface ProcessResponse {
  jobId: string;
  processed: ProcessItemResult[];
  aiProvider?: string;
  durationMs?: number;
}

export interface RenderSheetPayload {
  preset: PresetId;
  paper: PaperSize;
  passportSize?: PassportSize;
  pageLayout?: PageLayoutMode;
  pack2UpPerSheet?: boolean;
  copies: number;
  marginMm: number;
  bleedMm: number;
  cutMarks: boolean;
  borderless: boolean;
  fitMode: 'fit' | 'fill';
  collage?: CollageOptions;
  format: 'pdf' | 'jpeg' | 'preview-png' | 'batch-pdf';
  itemIds?: string[];
  offsetXmm?: number;
  offsetYmm?: number;
  printerProfileId?: string;
}

export interface PrinterProfile {
  id: string;
  name: string;
  paper: PaperSize;
  docMode: DocOutputMode;
  borderless: boolean;
  offsetXmm: number;
  offsetYmm: number;
  scalePercent: number;
}

export interface ShopStats {
  date?: string;
  sheetsPrintedToday: number;
  jobsCompletedToday: number;
  revenueToday?: number;
  persistence?: 'supabase' | 'local-json';
  supabaseConnected?: boolean;
}

export interface ShopPricing {
  currency: string;
  docClean: number;
  docColor: number;
  idCard: number;
  aadhaarPan: number;
  passport8up: number;
  photo4x6: number;
  portalExport: number;
  collage?: number;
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
  config: Record<string, unknown>;
  status: 'ready' | 'printed' | 'wiped';
  createdAt: string;
  updatedAt: string;
}

export interface PublicShopInfo {
  shopName: string;
  receiptSubtitle: string;
  receiptFooter: string;
  receiptWidthMm: 58 | 80;
  jobTtlSeconds: number;
  upiId?: string;
  pricing: ShopPricing;
}

export interface ShopSettings {
  shopName: string;
  receiptSubtitle: string;
  receiptFooter: string;
  receiptWidthMm: 58 | 80;
  jobTtlSeconds: number;
  upiId?: string;
  pinSource?: 'env' | 'ui' | 'none';
}

export interface HealthStatus {
  ok: boolean;
  version?: string;
  pinRequired?: boolean;
  pinSource?: 'env' | 'ui' | 'none';
  aiProvider?: string;
  persistence?: 'supabase' | 'local-json';
  supabaseConnected?: boolean;
}

export interface PortalExportResult {
  blob: Blob;
  sizeBytes: number;
  width: number;
  height: number;
}

export interface CustomerSession {
  id: string;
  label: string;
  job: JobInfo | null;
  ttlRemaining: number;
  activeItemId: string | null;
  baseMode: BaseMode;
  preset: PresetId;
  sheet: SheetConfig;
  aiStatusText: string;
  manualModeLocked: boolean;
}
