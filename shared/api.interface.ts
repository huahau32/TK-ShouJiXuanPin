export type DecisionType = 'untouched' | 'keep' | 'discard' | 'pending';

export const BATCH_REGIONS = ['br', 'mx', 'us', 'sea', 'other', 'mixed'] as const;
export type BatchRegion = (typeof BATCH_REGIONS)[number];
export const isBatchRegion = (value: string): value is BatchRegion =>
  (BATCH_REGIONS as readonly string[]).includes(value);
export const BATCH_REGION_LABELS: Record<BatchRegion, string> = {
  br: '巴西',
  mx: '墨西哥',
  us: '美国',
  sea: '东南亚',
  other: '其他',
  mixed: '混合地区',
};
export const UNSET_REGION_LABEL = '未标注';
export const getBatchRegionLabel = (region: string | null | undefined): string =>
  region && isBatchRegion(region) ? BATCH_REGION_LABELS[region] : UNSET_REGION_LABEL;

export const BATCH_REGION_SOURCES = ['sheet', 'filename', 'price'] as const;
export type BatchRegionSource = (typeof BATCH_REGION_SOURCES)[number];
export const isBatchRegionSource = (value: string): value is BatchRegionSource =>
  (BATCH_REGION_SOURCES as readonly string[]).includes(value);
export const BATCH_REGION_SOURCE_LABELS: Record<BatchRegionSource, string> = {
  sheet: '来自表格地区列',
  filename: '来自文件名',
  price: '按价格币种推断',
};

export interface BatchInfo {
  id: string;
  fileName: string;
  region: BatchRegion | null;
  regionSource: BatchRegionSource | null;
  totalCount: number;
  pendingCount: number;
  importedCount: number;
  status: string;
  createdAt: string;
  keepCount?: number;
  discardCount?: number;
  pendingDecisionCount?: number;
  untouchedCount?: number;
}

export interface ProductInfo {
  id: string;
  batchId: string;
  productId: string;
  title: string;
  region: string | null;
  productUrl: string;
  shopUrl: string;
  imageUrl: string | null;
  category: string | null;
  shopName: string | null;
  shopType: string | null;
  operationMode: string | null;
  shopSales: number | null;
  price: string | null;
  priceBrl: string | null;
  firstThreeDaysSales: number | null;
  recentThreeDaysSales: number | null;
  totalSales: number | null;
  firstThreeDaysRevenue: string | null;
  firstThreeDaysRevenueBrl: string | null;
  recentThreeDaysRevenue: string | null;
  recentThreeDaysRevenueBrl: string | null;
  totalRevenue: string | null;
  totalRevenueBrl: string | null;
  influencerCount: number | null;
  decision: DecisionType;
  sortIndex: number;
  recommendScore?: number;
  recommendReasons?: string[];
  salesPerInfluencer?: number;
}

export interface BatchListResponse {
  items: BatchInfo[];
}

export interface BatchDetailResponse {
  id: string;
  fileName: string;
  region: BatchRegion | null;
  regionSource: BatchRegionSource | null;
}

export interface ProductListResponse {
  items: ProductInfo[];
  total: number;
  page: number;
  pageSize: number;
  filterDecision?: DecisionType | null;
  sort?: string | null;
  recommendStats?: RecommendStats | null;
}

export interface RecommendStats {
  baselineKeepRate: number;
  topKeepRates: { topN: number; estimatedKeepRate: number; lift: number }[];
}

export interface ProductRecommendInfo {
  score: number;
  reasons: string[];
  salesPerInfluencer: number | null;
  sellThroughRate3d: number | null;
  categoryLevel: string | null;
}

export const HIGH_KEEP_CATEGORIES_L2 = [
  '眼镜',
  '洗车和保养',
  '男士下装',
  '护发和造型',
  '汽车灯',
  '节日和派对用品',
  '摩托车配件',
  '女包',
] as const;

export const ZERO_KEEP_CATEGORIES_L2 = [
  '女士连衣裙',
  '平价饰品',
  '女鞋',
  '女童服装',
  '装饰',
  '女士下装',
  '香水',
  '泳装&冲浪服&潜水服',
  '女士睡衣和家居服',
  '护肤品',
  '床上用品',
  '家居收纳用品',
  '烹饪工具',
  'DIY爱好',
] as const;

export interface BatchProgressResponse {
  total: number;
  keep: number;
  discard: number;
  pending: number;
  untouched: number;
  processed: number;
}

export interface UploadResponse {
  batchId: string;
  fileName: string;
  totalCount: number;
  filteredCount: number;
  status: string;
}

export interface DecisionRequest {
  decision: DecisionType;
}

export interface BatchDecisionRequest {
  productIds: string[];
  decision: 'pending' | 'discard';
}

export interface BatchDecisionResponse {
  updatedCount: number;
}

export interface RenameBatchRequest {
  fileName: string;
}

export interface RenameBatchResponse {
  success: boolean;
  batchId: string;
  fileName: string;
}

export interface DeleteBatchResponse {
  success: boolean;
  deletedBatchId: string;
}

export interface DecisionSyncItem {
  id: string;
  decision: DecisionType;
  sortIndex: number;
}

export interface DecisionSyncResponse {
  items: DecisionSyncItem[];
  serverTime: string;
}
