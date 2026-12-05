import { Inject, Injectable, NotFoundException, BadRequestException, Logger } from '@nestjs/common';
import { DRIZZLE_DATABASE, type PostgresJsDatabase } from "@lark-apaas/fullstack-nestjs-core";
import { eq, desc, asc, count, and, inArray, isNull, gt } from 'drizzle-orm';
import { batches, products } from "@server/database/schema";
import type {
  BatchDetailResponse,
  BatchInfo,
  BatchListResponse,
  BatchProgressResponse,
  BatchRegion,
  DecisionSyncItem,
  DecisionSyncResponse,
  DecisionType,
  ProductInfo,
  ProductListResponse,
  RecommendStats,
  UploadResponse,
} from '@shared/api.interface';
import {
  BATCH_REGION_LABELS,
  HIGH_KEEP_CATEGORIES_L2,
  ZERO_KEEP_CATEGORIES_L2,
  isBatchRegion,
  isBatchRegionSource,
} from '@shared/api.interface';
import * as XLSX from 'xlsx';
import * as ExcelJS from 'exceljs';
import * as QRCode from 'qrcode';
// eslint-disable-next-line import/no-extraneous-dependencies
import JSZip from 'jszip';
import { detectRegionFromFileName, resolveBatchRegion } from './region-detect';

const INSERT_BATCH_SIZE = 1000;
const DECISIONS: DecisionType[] = ['untouched', 'keep', 'discard', 'pending'];

function shouldFilterCategory(category: string): boolean {
  if (!category) return false;
  if (category.startsWith('保健') || category.startsWith('食品饮料')) return true;
  if (category.includes('健康')) return true;
  return false;
}

function extractProductIdFromTikTok(url: string): string | null {
  if (!url) return null;
  const match = url.match(/\/product\/(\d+)/);
  return match ? match[1] : null;
}

function extractProductIdFromFastMoss(url: string): string | null {
  if (!url) return null;
  const match = url.match(/\/detail\/(\d+)/);
  return match ? match[1] : null;
}

function resolveProductId(
  row: unknown[],
  headerMap: ColumnMap,
): { productId: string | null; productUrl: string | null } {
  const tiktokUrl = col(row, headerMap.productUrl) ?? '';
  const fromTikTok = extractProductIdFromTikTok(tiktokUrl);
  if (fromTikTok) {
    return { productId: fromTikTok, productUrl: tiktokUrl };
  }

  const fromQuery = tiktokUrl.match(/[?&]id=(\d+)/);
  if (fromQuery?.[1]) {
    const pid = fromQuery[1];
    const agencyUrl = `https://shop.tiktok.com/view/product/${pid}?source=agency&region=br`;
    return { productId: pid, productUrl: agencyUrl };
  }

  const fastmossUrl = col(row, headerMap.fastmossUrl) ?? '';
  const fromFastMoss = extractProductIdFromFastMoss(fastmossUrl);
  if (fromFastMoss) {
    const agencyUrl = `https://shop.tiktok.com/view/product/${fromFastMoss}?source=agency&region=br`;
    return { productId: fromFastMoss, productUrl: agencyUrl };
  }

  const idCol = col(row, headerMap.productIdCol) ?? '';
  const idMatch = idCol.match(/^(\d+)$/);
  if (idMatch) {
    const pid = idMatch[1];
    const agencyUrl = `https://shop.tiktok.com/view/product/${pid}?source=agency&region=br`;
    return { productId: pid, productUrl: agencyUrl };
  }

  return { productId: null, productUrl: tiktokUrl || null };
}

function toInt(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  return Number.isFinite(num) ? Math.floor(num) : null;
}

function toStr(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  return String(value);
}

function formatKalodataPrice(value: string | null): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.includes('¥')) return trimmed;
  const num = Number(trimmed.replace(/[¥,]/g, ''));
  if (!Number.isFinite(num)) return trimmed;
  return `¥${num.toFixed(2)}`;
}

function normalizeHeaderName(name: string): string {
  return name
    .replace(/[（(][^（()）]*[)）]\s*$/, '')
    .replace(/\s+/g, '')
    .trim();
}

const PRODUCT_HEADER_HINTS = ['商品名称', '商品标题', 'Product Name', 'product name'];

function pickProductSheetRows(workbook: XLSX.WorkBook): unknown[][] {
  let fallback: unknown[][] = [];
  for (const sheetName of workbook.SheetNames) {
    const worksheet = workbook.Sheets[sheetName];
    if (!worksheet) continue;
    const rows = XLSX.utils.sheet_to_json<unknown[]>(worksheet, {
      header: 1,
      defval: '',
    });
    if (rows.length > fallback.length) fallback = rows;
    if (rows.length <= 1) continue;
    const headerRow = rows[0] ?? [];
    const hasProductHeader = headerRow.some((cell: unknown) => {
      const name = String(cell ?? '').trim();
      return PRODUCT_HEADER_HINTS.some((hint: string) => name.includes(hint));
    });
    if (hasProductHeader) return rows;
  }
  return fallback;
}

interface ColumnMap {
  title: number | null;
  region: number | null;
  productUrl: number | null;
  fastmossUrl: number | null;
  productIdCol: number | null;
  imageUrl: number | null;
  category: number | null;
  shopName: number | null;
  shopType: number | null;
  operationMode: number | null;
  price: number | null;
  priceBrl: number | null;
  shopSales: number | null;
  firstThreeDaysSales: number | null;
  recentThreeDaysSales: number | null;
  totalSales: number | null;
  firstThreeDaysRevenue: number | null;
  firstThreeDaysRevenueBrl: number | null;
  recentThreeDaysRevenue: number | null;
  recentThreeDaysRevenueBrl: number | null;
  totalRevenue: number | null;
  totalRevenueBrl: number | null;
  influencerCount: number | null;
  commissionRate: number | null;
  format: 'default' | 'kalodata';
}

interface ColumnAliases {
  productUrl: string[];
  imageUrl: string[];
  category: string[];
  price: string[];
  totalSales: string[];
  totalRevenue: string[];
  influencerCount: string[];
}

const EMPTY_ALIASES: ColumnAliases = {
  productUrl: [],
  imageUrl: [],
  category: [],
  price: [],
  totalSales: [],
  totalRevenue: [],
  influencerCount: [],
};

const KALODATA_ALIASES: ColumnAliases = {
  productUrl: ['TikTok链接', 'Kalodata详情页链接'],
  imageUrl: [],
  category: [],
  price: [],
  totalSales: ['销量'],
  totalRevenue: ['成交金额'],
  influencerCount: ['达人数量'],
};

function buildHeaderMap(headerRow: unknown[]): ColumnMap {
  const headerNames: string[] = [];
  for (let i = 0; i < headerRow.length; i++) {
    const raw = headerRow[i];
    headerNames.push(raw === null || raw === undefined ? '' : String(raw).trim());
  }

  const nameToIndex = new Map<string, number>();
  const normalizedCounts = new Map<string, number>();
  for (let i = 0; i < headerNames.length; i += 1) {
    const name = headerNames[i] ?? '';
    if (!name) continue;
    if (!nameToIndex.has(name)) nameToIndex.set(name, i);
    const normalized = normalizeHeaderName(name);
    normalizedCounts.set(normalized, (normalizedCounts.get(normalized) ?? 0) + 1);
  }

  const normalizedToIndex = new Map<string, number>();
  for (let i = 0; i < headerNames.length; i += 1) {
    const name = headerNames[i] ?? '';
    if (!name) continue;
    const normalized = normalizeHeaderName(name);
    if (!normalized) continue;
    if (normalizedToIndex.has(normalized)) continue;
    if ((normalizedCounts.get(normalized) ?? 0) > 1) continue;
    normalizedToIndex.set(normalized, i);
  }

  const isKalodata =
    nameToIndex.has('Kalodata详情页链接') ||
    nameToIndex.has('TikTok链接') ||
    (nameToIndex.has('日期范围') && nameToIndex.has('达人数量'));
  const aliases: ColumnAliases = isKalodata ? KALODATA_ALIASES : EMPTY_ALIASES;

  const find = (names: string[]): number | null => {
    for (const n of names) {
      const idx = nameToIndex.get(n);
      if (idx !== undefined) return idx;
      const normalizedIdx = normalizedToIndex.get(normalizeHeaderName(n));
      if (normalizedIdx !== undefined) return normalizedIdx;
    }
    return null;
  };

  return {
    title: find(['商品标题', '商品名称']),
    region: find(['地区', '国家/地区', '国家/地区 ']),
    productUrl: find([
      ...aliases.productUrl,
      '商品链接',
      'TikTok官网商品详情页',
      'TikTok 官网商品详情页',
      'TikTok商品落地页地址',
      'TikTok商品落地页',
    ]),
    fastmossUrl: find([
      'FastMoss商品详情页',
      'FastMoss 商品详情页',
      'FastMoss商品详情页地址',
    ]),
    productIdCol: find(['商品ID', '商品id']),
    imageUrl: find([...aliases.imageUrl, '图片链接', '商品封面链接', '商品图片']),
    category: find([...aliases.category, '商品类目全路径', '商品类目', '商品分类', '类目名', '类目']),
    shopName: find(['店铺名称', '所属店铺名称', '店铺名']),
    shopType: find(['店铺类型']),
    operationMode: find(['运营模式']),
    price: find([...aliases.price, '售价', '价格']),
    priceBrl: find([
      '售价(BRL)', '售价(brl)', '售价（BRL）', '售价（brl）',
      '售价', '商品售价',
    ]),
    shopSales: find(['店铺销量', '店铺总销量', '销量']),
    firstThreeDaysSales: find(['起始三日销量']),
    recentThreeDaysSales: find(['近3日销量', '近三日销量', '7天销量', '范围销量']),
    totalSales: find([...aliases.totalSales, '总销量']),
    firstThreeDaysRevenue: find(['起始三日销售额']),
    firstThreeDaysRevenueBrl: find(['起始三日销售额(BRL)', '起始三日销售额(brl)', '起始三日销售额（BRL）', '起始三日销售额（brl）']),
    recentThreeDaysRevenue: find(['近三日销售额', '近3日销售额', '7天销售额', '范围销售额']),
    recentThreeDaysRevenueBrl: find(['近三日销售额(BRL)', '近三日销售额(brl)', '近三日销售额（BRL）', '近三日销售额（brl）', '范围销售额(BRL)', '范围销售额(brl)', '范围销售额（BRL）', '范围销售额（brl）']),
    totalRevenue: find([...aliases.totalRevenue, '总销售额', '销售额']),
    totalRevenueBrl: find(['总销售额(BRL)', '总销售额(brl)', '总销售额（BRL）', '总销售额（brl）']),
    influencerCount: find([
      ...aliases.influencerCount,
      '关联达人数', '关联达人总数', '带货达人总数',
      '总关联达人', '关联达人',
    ]),
    commissionRate: find(['佣金比例']),
    format: isKalodata ? 'kalodata' : 'default',
  };
}

function col(row: unknown[], idx: number | null): string | null {
  if (idx === null) return null;
  return toStr(row[idx]);
}

function colInt(row: unknown[], idx: number | null): number | null {
  if (idx === null) return null;
  return toInt(row[idx]);
}

@Injectable()
export class SelectionService {
  constructor(@Inject(DRIZZLE_DATABASE) private readonly db: PostgresJsDatabase) {}

  async uploadAndParse(file: Express.Multer.File): Promise<UploadResponse> {
    const fileName = Buffer.from(file.originalname, 'latin1').toString('utf8');

    const initialRegion = detectRegionFromFileName(fileName);

    const [batch] = await this.db
      .insert(batches)
      .values({
        fileName,
        region: initialRegion.region,
        regionSource: initialRegion.source,
        totalCount: 0,
        pendingCount: 0,
        importedCount: 0,
        status: 'processing',
      })
      .returning({ id: batches.id, fileName: batches.fileName });

    const fileBuffer = file.buffer;
    void this.importBatchAsync(batch.id, fileBuffer, batch.fileName).catch((err) => {
      Logger.error(`导入批次失败 ${batch.id}: ${(err as Error)?.message ?? String(err)}`, 'SelectionService');
    });

    return {
      batchId: batch.id,
      fileName: batch.fileName,
      totalCount: 0,
      filteredCount: 0,
      status: 'processing',
    };
  }

  private async importBatchAsync(
    batchId: string,
    fileBuffer: Buffer,
    batchFileName: string,
  ): Promise<void> {
    try {
      const workbook = XLSX.read(fileBuffer, { type: 'buffer' });
      const rows: unknown[][] = pickProductSheetRows(workbook);

      if (rows.length === 0) {
        await this.db
          .update(batches)
          .set({ status: 'ready', totalCount: 0, pendingCount: 0, importedCount: 0 })
          .where(eq(batches.id, batchId));
        return;
      }

      const headerMap = buildHeaderMap(rows[0]);
      const dataRows = rows.slice(1);
      const totalCount = dataRows.length;

      await this.db
        .update(batches)
        .set({ status: 'processing', totalCount, importedCount: 0 })
        .where(eq(batches.id, batchId));

      const allProducts: typeof products.$inferInsert[] = [];
      let sortIndex = 1;

      for (let i = 0; i < dataRows.length; i += 1) {
        const row = dataRows[i];
        if (!row) continue;

        const rawCategory = col(row, headerMap.category) ?? '';
        const category = headerMap.format === 'kalodata'
          ? rawCategory.replace(/\s*>\s*/g, ' - ')
          : rawCategory;
        const shouldFilter = headerMap.format !== 'kalodata' && shouldFilterCategory(category);
        if (shouldFilter) continue;

        const { productId, productUrl } = resolveProductId(row, headerMap);
        if (!productId) continue;

        allProducts.push({
          batchId,
          productId,
          title: col(row, headerMap.title) ?? '',
          region: col(row, headerMap.region),
          productUrl: productUrl ?? '',
          imageUrl: col(row, headerMap.imageUrl),
          category,
          shopName: col(row, headerMap.shopName),
          shopType: col(row, headerMap.shopType),
          operationMode: col(row, headerMap.operationMode),
          shopSales: colInt(row, headerMap.shopSales),
          price: headerMap.format === 'kalodata'
            ? formatKalodataPrice(col(row, headerMap.price))
            : col(row, headerMap.price),
          priceBrl: headerMap.format === 'kalodata'
            ? null
            : col(row, headerMap.priceBrl),
          firstThreeDaysSales: colInt(row, headerMap.firstThreeDaysSales),
          recentThreeDaysSales: colInt(row, headerMap.recentThreeDaysSales),
          totalSales: colInt(row, headerMap.totalSales),
          firstThreeDaysRevenue: col(row, headerMap.firstThreeDaysRevenue),
          firstThreeDaysRevenueBrl: col(row, headerMap.firstThreeDaysRevenueBrl),
          recentThreeDaysRevenue: col(row, headerMap.recentThreeDaysRevenue),
          recentThreeDaysRevenueBrl: col(row, headerMap.recentThreeDaysRevenueBrl),
          totalRevenue: col(row, headerMap.totalRevenue),
          totalRevenueBrl: col(row, headerMap.totalRevenueBrl),
          influencerCount: colInt(row, headerMap.influencerCount),
          decision: 'untouched' as DecisionType,
          sortIndex,
        });
        sortIndex += 1;
      }

      const filteredCount = allProducts.length;

      for (let i = 0; i < allProducts.length; i += INSERT_BATCH_SIZE) {
        const chunk = allProducts.slice(i, i + INSERT_BATCH_SIZE);
        await this.db.insert(products).values(chunk);
        const imported = Math.min(i + INSERT_BATCH_SIZE, filteredCount);
        await this.db
          .update(batches)
          .set({ importedCount: imported })
          .where(eq(batches.id, batchId));
      }

      const sheetRegionValues: string[] = allProducts
        .map((item: typeof products.$inferInsert) => item.region ?? '')
        .filter((value: string) => value.trim() !== '');
      const detection = resolveBatchRegion(batchFileName, sheetRegionValues);

      await this.db
        .update(batches)
        .set({
          status: 'ready',
          pendingCount: filteredCount,
          importedCount: filteredCount,
          region: detection.region,
          regionSource: detection.source,
        })
        .where(eq(batches.id, batchId));
    } catch (err) {
      const msg = (err as Error)?.message ?? String(err);
      Logger.error(`导入批次失败 ${batchId}: ${msg}`, 'SelectionService');
      try {
        const errorName = batchFileName.length > 200
          ? batchFileName.slice(0, 200) + ' [失败]'
          : batchFileName + ' [导入失败]';
        await this.db
          .update(batches)
          .set({ status: 'failed', fileName: errorName })
          .where(eq(batches.id, batchId));
      } catch (updateErr) {
        Logger.error(`更新失败状态也失败了 ${batchId}: ${(updateErr as Error)?.message}`, 'SelectionService');
      }
    }
  }

  async getBatchList(): Promise<BatchListResponse> {
    const batchList = await this.db
      .select()
      .from(batches)
      .where(isNull(batches.deletedAt))
      .orderBy(desc(batches.createdAt));

    if (batchList.length === 0) {
      return { items: [] };
    }

    const batchIds = batchList.map((b) => b.id);

    // Group by batch_id and decision
    const decisionCounts = await this.db
      .select({
        batchId: products.batchId,
        decision: products.decision,
        count: count(),
      })
      .from(products)
      .where(inArray(products.batchId, batchIds))
      .groupBy(products.batchId, products.decision);

    const countsMap = new Map<string, Record<string, number>>();
    for (const row of decisionCounts) {
      if (!countsMap.has(row.batchId)) {
        countsMap.set(row.batchId, { untouched: 0, keep: 0, discard: 0, pending: 0 });
      }
      const m = countsMap.get(row.batchId)!;
      const dec = row.decision as DecisionType;
      if (DECISIONS.includes(dec)) {
        m[dec] = Number(row.count);
      }
    }

    const items: BatchInfo[] = batchList.map((b) => {
      const c = countsMap.get(b.id) ?? { untouched: 0, keep: 0, discard: 0, pending: 0 };
      return {
        id: b.id,
        fileName: b.fileName,
        region: b.region && isBatchRegion(b.region) ? b.region : null,
        regionSource: isBatchRegionSource(b.regionSource) ? b.regionSource : null,
        totalCount: b.totalCount,
        pendingCount: b.pendingCount,
        importedCount: b.importedCount,
        status: b.status,
        createdAt: b.createdAt.toISOString(),
        keepCount: c.keep,
        discardCount: c.discard,
        pendingDecisionCount: c.pending,
        untouchedCount: c.untouched,
      };
    });

    return { items };
  }

  async getBatchDetail(batchId: string): Promise<BatchDetailResponse> {
    const [batch] = await this.db
      .select({
        id: batches.id,
        fileName: batches.fileName,
        region: batches.region,
        regionSource: batches.regionSource,
      })
      .from(batches)
      .where(and(eq(batches.id, batchId), isNull(batches.deletedAt)));

    if (!batch) {
      throw new NotFoundException('批次不存在');
    }

    return {
      id: batch.id,
      fileName: batch.fileName,
      region: batch.region && isBatchRegion(batch.region) ? batch.region : null,
      regionSource: isBatchRegionSource(batch.regionSource) ? batch.regionSource : null,
    };
  }

  async getDecisionSync(
    batchId: string,
    sinceIso: string | null,
  ): Promise<DecisionSyncResponse> {
    const now = new Date();
    const query = this.db
      .select({
        id: products.id,
        decision: products.decision,
        sortIndex: products.sortIndex,
      })
      .from(products)
      .where(
        sinceIso
          ? and(eq(products.batchId, batchId), gt(products.updatedAt, new Date(sinceIso)))
          : eq(products.batchId, batchId),
      )
      .orderBy(asc(products.sortIndex))
      .limit(500);

    const rows = await query;
    const items: DecisionSyncItem[] = rows.map((r) => ({
      id: r.id,
      decision: r.decision as DecisionType,
      sortIndex: r.sortIndex,
    }));

    return {
      items,
      serverTime: now.toISOString(),
    };
  }

  async getBatchProgress(batchId: string): Promise<BatchProgressResponse> {
    const rows = await this.db
      .select({
        decision: products.decision,
        count: count(),
      })
      .from(products)
      .where(eq(products.batchId, batchId))
      .groupBy(products.decision);

    const result: Record<string, number> = {
      untouched: 0,
      keep: 0,
      discard: 0,
      pending: 0,
    };
    for (const row of rows) {
      const dec = row.decision as DecisionType;
      if (DECISIONS.includes(dec)) {
        result[dec] = Number(row.count);
      }
    }

    const total = result.untouched + result.keep + result.discard + result.pending;
    const processed = result.keep + result.discard + result.pending;

    return {
      total,
      keep: result.keep,
      discard: result.discard,
      pending: result.pending,
      untouched: result.untouched,
      processed,
    };
  }

  private parsePriceBrl(
    priceBrl: string | null,
    price?: string | null,
  ): number | null {
    const raw = priceBrl ?? price;
    if (!raw) return null;
    // 取下界（区间格式如 "R$23.94-R$35.91"）
    const firstPart = raw.split('-')[0];
    const cleaned = firstPart.replace(/[R$¥$,\s]/g, '');
    const num = Number(cleaned);
    return Number.isFinite(num) ? num : null;
  }

  private getL2Category(category: string | null): string | null {
    if (!category) return null;
    const parts = category.split(' - ');
    return parts.length >= 2 ? parts[1] : null;
  }

  private calculateRecommendScore(product: ProductInfo): {
    score: number;
    reasons: string[];
    salesPerInfluencer: number | null;
  } {
    const details: { score: number; label: string; value: string; positive: boolean }[] = [];

    // 1. 单达人累计销量（40分）
    const totalSales = product.totalSales ?? 0;
    const influencerCount = product.influencerCount ?? 0;
    let spiScore = 0;
    let salesPerInfluencer: number | null = null;
    if (influencerCount > 0) {
      const spi = totalSales / influencerCount;
      salesPerInfluencer = Number(spi.toFixed(2));
      if (spi >= 50) spiScore = 40;
      else if (spi >= 20) spiScore = 38;
      else if (spi >= 10) spiScore = 32;
      else if (spi >= 5) spiScore = 25;
      else if (spi >= 3) spiScore = 20;
      else if (spi >= 1) spiScore = 10;
      else spiScore = 0;
      details.push({
        score: spiScore,
        label: '单达人产出',
        value: `${spi.toFixed(1)}单/达人`,
        positive: spiScore >= 20,
      });
    } else {
      details.push({
        score: 0,
        label: '无达人数据',
        value: '0达人',
        positive: false,
      });
    }

    // 2. 价格（20分）
    const priceNum = this.parsePriceBrl(product.priceBrl, product.price);
    let priceScore = 0;
    if (priceNum !== null) {
      if (priceNum < 20) priceScore = 20;
      else if (priceNum < 40) priceScore = 16;
      else if (priceNum < 60) priceScore = 10;
      else if (priceNum < 80) priceScore = 5;
      else if (priceNum < 100) priceScore = 2;
      else priceScore = 0;
      const isNegative = priceScore <= 2;
      details.push({
        score: priceScore,
        label: isNegative ? '价格偏高' : '价格便宜',
        value: product.priceBrl ?? product.price ?? '',
        positive: priceScore >= 10,
      });
    } else {
      details.push({
        score: 0,
        label: '价格解析失败',
        value: product.priceBrl ?? product.price ?? '未知',
        positive: false,
      });
    }

    // 3. 类目（15分）
    const l2 = this.getL2Category(product.category);
    let categoryScore = 0;
    if (l2) {
      const isHigh = (HIGH_KEEP_CATEGORIES_L2 as readonly string[]).includes(l2);
      const isZero = (ZERO_KEEP_CATEGORIES_L2 as readonly string[]).includes(l2);
      if (isHigh) {
        categoryScore = 15;
        details.push({
          score: 15,
          label: '高潜力类目',
          value: l2,
          positive: true,
        });
      } else if (isZero) {
        categoryScore = -10;
        details.push({
          score: -10,
          label: '低潜力类目',
          value: l2,
          positive: false,
        });
      } else {
        details.push({
          score: 0,
          label: '普通类目',
          value: l2,
          positive: false,
        });
      }
    } else {
      details.push({
        score: 0,
        label: '类目未知',
        value: product.category ?? '未知',
        positive: false,
      });
    }

    // 4. 总销量（15分）
    let totalScore = 0;
    if (product.totalSales === null || product.totalSales === undefined) {
      totalScore = 0;
    } else if (product.totalSales < 10) totalScore = 0;
    else if (product.totalSales < 20) totalScore = 3;
    else if (product.totalSales < 40) totalScore = 6;
    else if (product.totalSales < 100) totalScore = 10;
    else if (product.totalSales < 500) totalScore = 13;
    else totalScore = 15;
    details.push({
      score: totalScore,
      label: '总销量高',
      value: `${product.totalSales ?? 0}单`,
      positive: totalScore >= 10,
    });

    // 5. 3天动销率（5分）
    let sellThroughScore = 0;
    let sellThroughRate = 0;
    if (totalSales > 0) {
      const recent = product.recentThreeDaysSales ?? 0;
      sellThroughRate = recent / totalSales;
      if (sellThroughRate < 0.1) sellThroughScore = 5;
      else if (sellThroughRate < 0.2) sellThroughScore = 4;
      else if (sellThroughRate < 0.3) sellThroughScore = 3;
      else if (sellThroughRate < 0.5) sellThroughScore = 2;
      else sellThroughScore = 0;
    }
    const isStable = sellThroughScore >= 4;
    details.push({
      score: sellThroughScore,
      label: isStable ? '稳定出货' : '动销波动大',
      value: `动销率${sellThroughRate.toFixed(2)}`,
      positive: sellThroughScore >= 3,
    });

    // 6. 店铺销量（5分）
    let shopScore = 0;
    const shopSales = product.shopSales;
    if (shopSales === null || shopSales === undefined) {
      shopScore = 0;
    } else if (shopSales >= 50000) shopScore = 5;
    else if (shopSales >= 10000) shopScore = 4;
    else if (shopSales >= 1000) shopScore = 3;
    else if (shopSales >= 500) shopScore = 2;
    else shopScore = 0;
    details.push({
      score: shopScore,
      label: '店铺销量',
      value: `${shopSales ?? 0}`,
      positive: shopScore >= 3,
    });

    // 计算总分，限制 0-100
    const rawScore = spiScore + priceScore + categoryScore + totalScore + sellThroughScore + shopScore;
    const finalScore = Math.max(0, Math.min(100, rawScore));

    // 生成原因标签：取前 2-3 个
    // 正面加分项按得分从高到低，扣分项也展示
    const positiveItems = details.filter((d) => d.score > 0 && d.positive)
      .sort((a, b) => b.score - a.score);
    const negativeItems = details.filter((d) => d.score < 0 || (d.score <= 2 && !d.positive && d.score > 0))
      .sort((a, b) => a.score - b.score);

    const reasons: string[] = [];
    // 先放 2 个正面最高的
    for (let i = 0; i < Math.min(2, positiveItems.length); i++) {
      const d = positiveItems[i];
      reasons.push(`+${d.score} ${d.label} (${d.value})`);
    }
    // 如果有扣分项（类目-10 或价格分<=2），再加一个
    const penalty = details.find((d) => d.score < 0 || (d.score <= 2 && d.label === '价格偏高'));
    if (penalty && reasons.length < 3) {
      const sign = penalty.score >= 0 ? '+' : '';
      reasons.push(`${sign}${penalty.score} ${penalty.label} (${penalty.value})`);
    }
    // 如果正面不够 2 个，用其他项补齐到至少 2 个
    if (reasons.length < 2) {
      const others = details
        .filter((d) => !reasons.some((r) => r.includes(d.label)))
        .sort((a, b) => b.score - a.score);
      for (let i = 0; i < others.length && reasons.length < 2; i++) {
        const d = others[i];
        const sign = d.score >= 0 ? '+' : '';
        reasons.push(`${sign}${d.score} ${d.label} (${d.value})`);
      }
    }

    return { score: finalScore, reasons, salesPerInfluencer };
  }

  async getProducts(
    batchId: string,
    page: number,
    pageSize: number,
    filterDecision?: DecisionType,
    sort?: 'recommend',
  ): Promise<ProductListResponse> {
    const offset = (page - 1) * pageSize;

    const whereCondition = filterDecision
      ? and(eq(products.batchId, batchId), eq(products.decision, filterDecision))
      : eq(products.batchId, batchId);

    if (sort === 'recommend') {
      // 推荐排序：查出所有符合条件的商品，内存打分后排序，再分页
      const [totalResult, allItems] = await Promise.all([
        this.db
          .select({ count: count() })
          .from(products)
          .where(whereCondition),
        this.db
          .select()
          .from(products)
          .where(whereCondition),
      ]);

      const total = Number(totalResult[0]?.count ?? 0);

      const scored: (ProductInfo & { _score: number })[] = allItems.map((p) => {
        const info: ProductInfo = {
          id: p.id,
          batchId: p.batchId,
          productId: p.productId,
          title: p.title,
          region: p.region,
          productUrl: p.productUrl,
          shopUrl: `https://shop.tiktok.com/view/product/${p.productId}?source=agency&region=br`,
          imageUrl: p.imageUrl,
          category: p.category,
          shopName: p.shopName,
          shopType: p.shopType,
          operationMode: p.operationMode,
          shopSales: p.shopSales,
          price: p.price,
          priceBrl: p.priceBrl,
          firstThreeDaysSales: p.firstThreeDaysSales,
          recentThreeDaysSales: p.recentThreeDaysSales,
          totalSales: p.totalSales,
          firstThreeDaysRevenue: p.firstThreeDaysRevenue,
          firstThreeDaysRevenueBrl: p.firstThreeDaysRevenueBrl,
          recentThreeDaysRevenue: p.recentThreeDaysRevenue,
          recentThreeDaysRevenueBrl: p.recentThreeDaysRevenueBrl,
          totalRevenue: p.totalRevenue,
          totalRevenueBrl: p.totalRevenueBrl,
          influencerCount: p.influencerCount,
          decision: p.decision as DecisionType,
          sortIndex: p.sortIndex,
        };
        const { score, reasons, salesPerInfluencer } = this.calculateRecommendScore(info);
        return {
          ...info,
          recommendScore: score,
          recommendReasons: reasons,
          salesPerInfluencer,
          _score: score,
        };
      });

      scored.sort((a, b) => b._score - a._score);

      const items: ProductInfo[] = scored.slice(offset, offset + pageSize).map(({ _score, ...rest }) => rest);

      const recommendStats: RecommendStats = {
        baselineKeepRate: 0.093,
        topKeepRates: [
          { topN: 50, estimatedKeepRate: 0.30, lift: 3.23 },
          { topN: 100, estimatedKeepRate: 0.27, lift: 2.91 },
          { topN: 200, estimatedKeepRate: 0.18, lift: 1.94 },
        ],
      };

      return {
        items,
        total,
        page,
        pageSize,
        filterDecision: filterDecision ?? null,
        sort: 'recommend',
        recommendStats,
      };
    }

    const [totalResult, itemsResult] = await Promise.all([
      this.db
        .select({ count: count() })
        .from(products)
        .where(whereCondition),
      this.db
        .select()
        .from(products)
        .where(whereCondition)
        .orderBy(asc(products.sortIndex))
        .limit(pageSize)
        .offset(offset),
    ]);

    const total = Number(totalResult[0]?.count ?? 0);
    const items: ProductInfo[] = itemsResult.map((p) => ({
      id: p.id,
      batchId: p.batchId,
      productId: p.productId,
      title: p.title,
      region: p.region,
      productUrl: p.productUrl,
      shopUrl: `https://shop.tiktok.com/view/product/${p.productId}?source=agency&region=br`,
      imageUrl: p.imageUrl,
      category: p.category,
      shopName: p.shopName,
      shopType: p.shopType,
      operationMode: p.operationMode,
      shopSales: p.shopSales,
      price: p.price,
      priceBrl: p.priceBrl,
      firstThreeDaysSales: p.firstThreeDaysSales,
      recentThreeDaysSales: p.recentThreeDaysSales,
      totalSales: p.totalSales,
      firstThreeDaysRevenue: p.firstThreeDaysRevenue,
      firstThreeDaysRevenueBrl: p.firstThreeDaysRevenueBrl,
      recentThreeDaysRevenue: p.recentThreeDaysRevenue,
      recentThreeDaysRevenueBrl: p.recentThreeDaysRevenueBrl,
      totalRevenue: p.totalRevenue,
      totalRevenueBrl: p.totalRevenueBrl,
      influencerCount: p.influencerCount,
      decision: p.decision as DecisionType,
      sortIndex: p.sortIndex,
    }));

    return { items, total, page, pageSize, filterDecision: filterDecision ?? null };
  }

  async setDecision(productId: string, decision: DecisionType): Promise<{ decision: DecisionType }> {
    // Get the product's batchId first
    const productResult = await this.db
      .select({ batchId: products.batchId })
      .from(products)
      .where(eq(products.id, productId));

    if (productResult.length === 0) {
      throw new NotFoundException('商品不存在');
    }

    const batchId = productResult[0].batchId;

    const updated = await this.db
      .update(products)
      .set({ decision })
      .where(eq(products.id, productId))
      .returning({ decision: products.decision });

    if (updated.length === 0) {
      throw new NotFoundException('商品不存在');
    }

    // Recalculate pendingCount (= untouched count) for the batch
    const untouchedResult = await this.db
      .select({ count: count() })
      .from(products)
      .where(and(eq(products.batchId, batchId), eq(products.decision, 'untouched')));

    const untouchedCount = Number(untouchedResult[0]?.count ?? 0);

    await this.db
      .update(batches)
      .set({ pendingCount: untouchedCount })
      .where(eq(batches.id, batchId));

    return { decision: updated[0].decision as DecisionType };
  }

  async batchSetDecision(
    batchId: string,
    productIds: string[],
    decision: 'pending' | 'discard',
  ): Promise<{ updatedCount: number }> {
    if (productIds.length === 0) {
      return { updatedCount: 0 };
    }
    const MAX_BATCH = 500;
    if (productIds.length > MAX_BATCH) {
      throw new BadRequestException(`单次最多处理 ${MAX_BATCH} 个商品`);
    }

    const updated = await this.db
      .update(products)
      .set({ decision })
      .where(
        and(
          eq(products.batchId, batchId),
          inArray(products.id, productIds),
        ),
      )
      .returning({ id: products.id });

    if (updated.length > 0) {
      const untouchedResult = await this.db
        .select({ count: count() })
        .from(products)
        .where(and(eq(products.batchId, batchId), eq(products.decision, 'untouched')));

      const untouchedCount = Number(untouchedResult[0]?.count ?? 0);

      await this.db
        .update(batches)
        .set({ pendingCount: untouchedCount })
        .where(eq(batches.id, batchId));
    }

    return { updatedCount: updated.length };
  }

  async exportBatch(batchId: string, decision: 'keep' | 'pending'): Promise<{ buffer: Buffer; fileName: string }> {
    const [batchResult, productRows] = await Promise.all([
      this.db.select({ fileName: batches.fileName, region: batches.region }).from(batches).where(and(eq(batches.id, batchId), isNull(batches.deletedAt))),
      this.db
        .select({
          title: products.title,
          productId: products.productId,
          productUrl: products.productUrl,
          imageUrl: products.imageUrl,
        })
        .from(products)
        .where(and(eq(products.batchId, batchId), eq(products.decision, decision)))
        .orderBy(asc(products.sortIndex)),
    ]);

    if (batchResult.length === 0) {
      throw new NotFoundException('批次不存在');
    }

    const baseName = batchResult[0].fileName.replace(/\.xlsx?$/i, '');
    const suffix = decision === 'keep' ? '要' : '待定';
    const rawRegion = batchResult[0].region;
    const regionPrefix = rawRegion && isBatchRegion(rawRegion)
      ? `${BATCH_REGION_LABELS[rawRegion]}_`
      : '';
    const fileName = `${regionPrefix}${baseName}_${suffix}.xlsx`;

    const workbook = new ExcelJS.Workbook();
    const worksheet = workbook.addWorksheet('选品');

    worksheet.columns = [
      { key: 'index', width: 20.625 },
      { key: 'productId', width: 20.625 },
      { key: 'image', width: 13 },
      { key: 'qrcode', width: 13 },
      { key: 'title', width: 100.625 },
    ];

    worksheet.getColumn(1).width = 20.625;
    worksheet.getColumn(2).width = 20.625;
    worksheet.getColumn(3).width = 13;
    worksheet.getColumn(4).width = 13;
    worksheet.getColumn(5).width = 100.625;

    const headerRow = worksheet.getRow(1);
    headerRow.values = ['序号', '产品ID', '产品图片', '产品详情', '视频标题'];
    headerRow.font = { bold: true, size: 11 };
    headerRow.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    headerRow.border = {
      top: { style: 'thin' },
      left: { style: 'thin' },
      bottom: { style: 'thin' },
      right: { style: 'thin' },
    };
    headerRow.height = 20;

    const ROW_HEIGHT = 100;
    const IMG_CELL_SIZE_PX = 95;
    const QR_SIZE_PX = 95;
    const IMAGE_BATCH_SIZE = 10;
    const IMAGE_TIMEOUT_MS = 3000;

    // 先写出所有行的文字内容和样式
    for (let i = 0; i < productRows.length; i += 1) {
      const rowIndex = i + 2;
      const row = worksheet.getRow(rowIndex);
      const product = productRows[i];
      const productIdNum = product.productId || extractProductIdFromTikTok(product.productUrl) || '';

      row.getCell(1).value = i + 1;
      row.getCell(2).value = productIdNum;
      row.getCell(5).value = product.title;

      row.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
      row.getCell(5).alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
      row.height = ROW_HEIGHT;

      for (let c = 1; c <= 5; c += 1) {
        row.getCell(c).border = {
          top: { style: 'thin' },
          left: { style: 'thin' },
          bottom: { style: 'thin' },
          right: { style: 'thin' },
        };
      }
    }

    // 批量并发下载图片
    const imageBuffers = new Map<number, ExcelJS.Buffer>();
    const imageUrls: { index: number; url: string }[] = [];
    for (let i = 0; i < productRows.length; i += 1) {
      const product = productRows[i];
      if (product?.imageUrl) {
        imageUrls.push({ index: i, url: product.imageUrl });
      }
    }

    async function fetchOneImage(url: string): Promise<Buffer | null> {
      try {
        const response = await fetch(url, {
          signal: AbortSignal.timeout(IMAGE_TIMEOUT_MS),
          headers: { 'User-Agent': 'Mozilla/5.0 (compatible; MiaodaExport/1.0)' },
        });
        if (!response.ok) return null;
        const arrayBuffer = await response.arrayBuffer();
        return Buffer.from(arrayBuffer as unknown as Uint8Array);
      } catch {
        return null;
      }
    }

    for (let i = 0; i < imageUrls.length; i += IMAGE_BATCH_SIZE) {
      const batch = imageUrls.slice(i, i + IMAGE_BATCH_SIZE);
      const results = await Promise.all(
        batch.map((item) => fetchOneImage(item.url)),
      );
      for (let j = 0; j < batch.length; j += 1) {
        const buf = results[j];
        if (buf) {
          imageBuffers.set(batch[j]!.index, buf as unknown as ExcelJS.Buffer);
        }
      }
    }

    // 批量生成 QR 码
    const qrBuffers = new Map<number, ExcelJS.Buffer>();
    const qrItems: { index: number; productId: string }[] = [];
    for (let i = 0; i < productRows.length; i += 1) {
      const product = productRows[i];
      if (!product) continue;
      const productIdNum = product.productId || extractProductIdFromTikTok(product.productUrl) || '';
      if (productIdNum) {
        qrItems.push({ index: i, productId: productIdNum });
      }
    }

    for (let i = 0; i < qrItems.length; i += IMAGE_BATCH_SIZE) {
      const batch = qrItems.slice(i, i + IMAGE_BATCH_SIZE);
      const results = await Promise.all(
        batch.map(async (item) => {
          try {
            const qrUrl = `https://shop.tiktok.com/view/product/${item.productId}?source=agency&region=br`;
            const qrDataUrl = await QRCode.toDataURL(qrUrl, {
              errorCorrectionLevel: 'H',
              margin: 1,
              width: 512,
            });
            const qrBase64 = qrDataUrl.replace(/^data:image\/png;base64,/, '');
            return Buffer.from(qrBase64, 'base64') as unknown as ExcelJS.Buffer;
          } catch {
            return null;
          }
        }),
      );
      for (let j = 0; j < batch.length; j += 1) {
        const buf = results[j];
        if (buf) {
          qrBuffers.set(batch[j]!.index, buf);
        }
      }
    }

    // 把图片和 QR 码写入 worksheet
    for (let i = 0; i < productRows.length; i += 1) {
      const rowIndex = i + 2;
      const imgBuf = imageBuffers.get(i);
      if (imgBuf) {
        const imgId = workbook.addImage({
          buffer: imgBuf,
          extension: 'jpeg',
        });
        worksheet.addImage(imgId, {
          tl: { col: 2 + 0.05, row: rowIndex - 1 + 0.05 },
          ext: { width: IMG_CELL_SIZE_PX, height: IMG_CELL_SIZE_PX },
          editAs: 'oneCell',
        });
      }
      const qrBuf = qrBuffers.get(i);
      if (qrBuf) {
        const qrImgId = workbook.addImage({
          buffer: qrBuf,
          extension: 'png',
        });
        worksheet.addImage(qrImgId, {
          tl: { col: 3 + 0.05, row: rowIndex - 1 + 0.05 },
          ext: { width: QR_SIZE_PX, height: QR_SIZE_PX },
          editAs: 'oneCell',
        });
      }
    }

    let buffer = await workbook.xlsx.writeBuffer();

    const zip = await JSZip.loadAsync(buffer as unknown as Blob);
    const sheetXml = await zip.file('xl/worksheets/sheet1.xml')!.async('string');
    const splitColsXml =
      '<cols>' +
      '<col min="1" max="1" width="20.625" customWidth="1"/>' +
      '<col min="2" max="2" width="20.625" customWidth="1"/>' +
      '<col min="3" max="3" width="13" customWidth="1"/>' +
      '<col min="4" max="4" width="13" customWidth="1"/>' +
      '<col min="5" max="5" width="100.625" customWidth="1"/>' +
      '</cols>';
    const newSheetXml = sheetXml.replace(/<cols>.*<\/cols>/s, splitColsXml);
    zip.file('xl/worksheets/sheet1.xml', newSheetXml);
    buffer = (await zip.generateAsync({ type: 'nodebuffer' })) as unknown as ArrayBuffer;

    return { buffer: Buffer.from(buffer as unknown as Uint8Array), fileName };
  }

  async proxyImage(url: string): Promise<{ buffer: Buffer; contentType: string }> {
    const allowedSuffixes = [
      '.ibyteimg.com',
      'image.zhenghedata.com',
      '.zhenghedata.com',
      's.500fd.com',
      '.500fd.com',
      'p16-oec-sg.ibyteimg.com',
    ];
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(url);
    } catch {
      throw new BadRequestException('无效的图片 URL');
    }
    const hostname = parsedUrl.hostname;
    const isAllowed = allowedSuffixes.some((suffix) =>
      suffix.startsWith('.')
        ? hostname.endsWith(suffix)
        : hostname === suffix,
    );
    if (!isAllowed) {
      throw new BadRequestException('不支持的图片来源');
    }

    const response = await fetch(url, {
      signal: AbortSignal.timeout(10000),
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; MiaodaImageProxy/1.0)',
      },
    });

    if (!response.ok) {
      throw new Error(`图片获取失败: ${response.status}`);
    }

    const contentType = response.headers.get('content-type') ?? 'image/jpeg';
    const arrayBuffer = await response.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    return { buffer, contentType };
  }

  async deleteBatch(batchId: string, userId: string): Promise<{ deletedBatchId: string }> {
    const batch = await this.db
      .select({ id: batches.id })
      .from(batches)
      .where(and(eq(batches.id, batchId), isNull(batches.deletedAt)));

    if (batch.length === 0) {
      throw new NotFoundException('批次不存在');
    }

    await this.db
      .update(batches)
      .set({
        deletedAt: new Date(),
        deletedBy: userId,
      })
      .where(eq(batches.id, batchId));

    return { deletedBatchId: batchId };
  }

  async renameBatch(
    batchId: string,
    fileName: string,
  ): Promise<{ success: boolean; batchId: string; fileName: string }> {
    const trimmed = fileName.trim();
    if (!trimmed) {
      throw new BadRequestException('批次名称不能为空');
    }
    if (trimmed.length > 100) {
      throw new BadRequestException('批次名称不能超过100个字符');
    }

    const batch = await this.db
      .select({ id: batches.id })
      .from(batches)
      .where(and(eq(batches.id, batchId), isNull(batches.deletedAt)));

    if (batch.length === 0) {
      throw new NotFoundException('批次不存在');
    }

    await this.db
      .update(batches)
      .set({ fileName: trimmed })
      .where(eq(batches.id, batchId));

    return { success: true, batchId, fileName: trimmed };
  }
}
