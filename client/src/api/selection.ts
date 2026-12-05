import { logger } from '@lark-apaas/client-toolkit/logger';
import { axiosForBackend } from '@lark-apaas/client-toolkit/utils/getAxiosForBackend';

import type {
  BatchDecisionRequest,
  BatchDecisionResponse,
  BatchDetailResponse,
  BatchListResponse,
  BatchProgressResponse,
  DecisionRequest,
  DecisionSyncResponse,
  DecisionType,
  DeleteBatchResponse,
  ProductListResponse,
  RenameBatchRequest,
  RenameBatchResponse,
  UploadResponse,
} from '@shared/api.interface';

async function withRetry<T>(
  fn: () => Promise<T>,
  maxRetries: number,
  delaysMs: number[],
  label: string,
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;
      if (attempt >= maxRetries) break;
      const delay = delaysMs[attempt] ?? 1000;
      logger.warn(`${label} 第 ${attempt + 1} 次失败，${delay}ms 后重试`, error);
      await new Promise((resolve) => {
        setTimeout(resolve, delay);
      });
    }
  }
  throw lastError;
}

export async function getBatches(): Promise<BatchListResponse> {
  try {
    const response = await axiosForBackend({
      url: '/api/selection/batches',
      method: 'GET',
    });
    return response.data;
  } catch (error) {
    logger.error('获取批次列表失败', error);
    throw error;
  }
}

export async function uploadBatch(file: File): Promise<UploadResponse> {
  try {
    const formData = new FormData();
    formData.append('file', file);
    const response = await axiosForBackend.post(
      '/api/selection/upload',
      formData,
      {
        headers: { 'Content-Type': 'multipart/form-data' },
      },
    );
    return response.data;
  } catch (error) {
    logger.error('上传解析失败', error);
    throw error;
  }
}

export async function getBatchDetail(batchId: string): Promise<BatchDetailResponse> {
  try {
    const response = await axiosForBackend.get(`/api/selection/batches/${batchId}/info`);
    return response.data;
  } catch (error) {
    logger.error('获取批次信息失败', error);
    throw error;
  }
}

export async function getBatchProgress(batchId: string): Promise<BatchProgressResponse> {
  return withRetry(
    async () => {
      const response = await axiosForBackend({
        url: `/api/selection/batches/${batchId}/progress`,
        method: 'GET',
      });
      return response.data;
    },
    2,
    [1000, 2000],
    'getBatchProgress',
  );
}

export async function getDecisionSync(
  batchId: string,
  since: string | null,
): Promise<DecisionSyncResponse> {
  try {
    const params = new URLSearchParams();
    if (since) params.set('since', since);
    const response = await axiosForBackend({
      url: `/api/selection/batches/${batchId}/decision-sync?${params.toString()}`,
      method: 'GET',
    });
    return response.data;
  } catch (error) {
    logger.error('同步商品状态失败', error);
    throw error;
  }
}

export async function getProducts(
  batchId: string,
  page: number,
  pageSize: number,
  decision?: DecisionType,
  sort?: string,
): Promise<ProductListResponse> {
  return withRetry(
    async () => {
      const params = new URLSearchParams({
        page: String(page),
        pageSize: String(pageSize),
      });
      if (decision) params.set('decision', decision);
      if (sort) params.set('sort', sort);
      const response = await axiosForBackend({
        url: `/api/selection/batches/${batchId}/products?${params.toString()}`,
        method: 'GET',
      });
      return response.data;
    },
    3,
    [1000, 2000, 3000],
    'getProducts',
  );
}

export async function setProductDecision(
  productId: string,
  decision: DecisionRequest['decision'],
): Promise<{ decision: DecisionRequest['decision'] }> {
  return withRetry(
    async () => {
      const response = await axiosForBackend.patch(
        `/api/selection/products/${productId}/decision`,
        { decision },
      );
      return response.data;
    },
    2,
    [1000, 2000],
    `setProductDecision:${productId}`,
  );
}

export async function batchSetDecision(
  batchId: string,
  productIds: string[],
  decision: 'pending' | 'discard',
): Promise<BatchDecisionResponse> {
  try {
    const response = await axiosForBackend.post(
      `/api/selection/batches/${batchId}/batch-decision`,
      { productIds, decision } satisfies BatchDecisionRequest,
    );
    return response.data;
  } catch (error) {
    logger.error('批量判定失败', error);
    throw error;
  }
}

export async function deleteBatch(
  batchId: string,
): Promise<DeleteBatchResponse> {
  try {
    const response = await axiosForBackend({
      url: `/api/selection/batches/${batchId}`,
      method: 'DELETE',
    });
    return response.data;
  } catch (error) {
    logger.error('删除批次失败', error);
    throw error;
  }
}

export async function renameBatch(
  batchId: string,
  fileName: string,
): Promise<RenameBatchResponse> {
  try {
    const response = await axiosForBackend.patch(
      `/api/selection/batches/${batchId}/rename`,
      { fileName } satisfies RenameBatchRequest,
    );
    return response.data;
  } catch (error) {
    logger.error('重命名批次失败', error);
    throw error;
  }
}

export async function exportExcel(
  batchId: string,
  decision: 'keep' | 'pending',
): Promise<{ blob: Blob; fileName: string | null }> {
  try {
    const response = await axiosForBackend.get(
      `/api/selection/batches/${batchId}/export?decision=${decision}`,
      { responseType: 'blob' },
    );
    const disposition = response.headers?.['content-disposition'];
    let fileName: string | null = null;
    if (typeof disposition === 'string') {
      const match = /filename\*=UTF-8''([^;]+)/i.exec(disposition);
      if (match?.[1]) {
        fileName = decodeURIComponent(match[1]);
      }
    }
    return { blob: response.data, fileName };
  } catch (error) {
    logger.error('导出失败', error);
    throw error;
  }
}
