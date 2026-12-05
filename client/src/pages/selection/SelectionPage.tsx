import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  RefreshCw,
  Loader2,
  QrCode,
  ChevronDown,
  ChevronUp,
  X,
  Download,
  RefreshCcw,
  Sparkles,
} from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { logger } from '@lark-apaas/client-toolkit/logger';
import { resolveAppUrl } from '@lark-apaas/client-toolkit/utils/resolveAppUrl';
import { toast } from 'sonner';

import { selection } from '@client/src/api';
import { Button } from '@client/src/components/ui/button';
import { Input } from '@client/src/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@client/src/components/ui/dialog';
import type {
  BatchProgressResponse,
  BatchRegion,
  BatchRegionSource,
  DecisionType,
  ProductInfo,
} from '@shared/api.interface';
import { UniversalLink } from '@lark-apaas/client-toolkit/components/UniversalLink';
import BulkScreener from '@client/src/components/selection/BulkScreener';
import BatchRegionTag from '@client/src/components/selection/BatchRegionTag';
import ProductCard from '@client/src/components/selection/ProductCard';

const PAGE_SIZE = 30;

const DECISION_LABEL: Record<DecisionType, string> = {
  untouched: '未处理',
  keep: '要',
  discard: '弃',
  pending: '待定',
};

const DECISION_BG_CLASS: Record<DecisionType, string> = {
  untouched: 'bg-gray-400',
  keep: 'bg-green-500',
  discard: 'bg-red-500',
  pending: 'bg-amber-400',
};

const DECISION_TEXT_CLASS: Record<DecisionType, string> = {
  untouched: 'text-white',
  keep: 'text-white',
  discard: 'text-white',
  pending: 'text-gray-900',
};

type FilterDecision = DecisionType | null;

interface StatItem {
  key: FilterDecision;
  label: string;
  value: number;
  activeBg: string;
  activeText: string;
  barColor: string;
}

function getImageProxyUrl(originalUrl: string | null): string | null {
  if (!originalUrl) return null;
  return resolveAppUrl(`/api/selection/image-proxy?url=${encodeURIComponent(originalUrl)}`);
}

// 价格格式化：避免 R$ 重复前缀
function formatPrice(
  priceBrl: string | null,
  price: string | null,
): string {
  const candidates = [priceBrl, price].filter(
    (item): item is string => Boolean(item && item.trim()),
  );
  if (candidates.length === 0) return '--';
  const withSymbol = candidates.find((item) => /R\$|¥|\$/.test(item));
  if (withSymbol) return withSymbol;
  return `R$ ${candidates[0]}`;
}

const SelectionPage = () => {
  const { batchId = '' } = useParams<{ batchId: string }>();
  const navigate = useNavigate();

  const [products, setProducts] = useState<ProductInfo[]>([]);
  const productsRef = useRef<ProductInfo[]>([]);
  useEffect(() => {
    productsRef.current = products;
  }, [products]);
  const [progress, setProgress] = useState<BatchProgressResponse | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [hasMore, setHasMore] = useState(true);
  const [loading, setLoading] = useState(false);
  const [pageInput, setPageInput] = useState('');
  const [indexInput, setIndexInput] = useState('');
  const [qrDialogOpen, setQrDialogOpen] = useState(false);
  const [filterDecision, setFilterDecision] = useState<FilterDecision>(null);
  const [viewMode, setViewMode] = useState<'single' | 'bulk'>('single');
  const [sortMode, setSortMode] = useState<'default' | 'recommend'>('default');
  const [batchRegion, setBatchRegion] = useState<BatchRegion | null>(null);
  const [batchRegionSource, setBatchRegionSource] = useState<BatchRegionSource | null>(null);
  const [jumpPanelOpen, setJumpPanelOpen] = useState(false);
  const [exportDialogOpen, setExportDialogOpen] = useState(false);
  const [exportingType, setExportingType] = useState<'keep' | 'pending' | null>(null);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [loadError, setLoadError] = useState<string | null>(null);

  const cardRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const isInitialLoad = useRef(true);
  const didInitialScroll = useRef(false);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const isDecisionLock = useRef(false);

  const PULL_THRESHOLD = 70;
  const [pullDistance, setPullDistance] = useState(0);
  const [isPulling, setIsPulling] = useState(false);
  const pullStartY = useRef(0);
  const isRefreshing = useRef(false);
  const isRefreshingData = useRef(false);

  const processedCount = progress?.processed ?? 0;
  const totalCount = progress?.total ?? 0;

  const filterLabel = useMemo(() => {
    if (filterDecision === null) return '全部';
    return DECISION_LABEL[filterDecision];
  }, [filterDecision]);

  const filterCount = useMemo(() => {
    if (!progress) return 0;
    if (filterDecision === null) return progress.total;
    return progress[filterDecision] ?? 0;
  }, [progress, filterDecision]);

  const effectiveTotal = filterCount;

  const { totalPages, pageStartIdx, pageEndIdx } = useMemo(() => {
    const tp = effectiveTotal > 0 ? Math.ceil(effectiveTotal / PAGE_SIZE) : 1;
    const start = (currentPage - 1) * PAGE_SIZE + 1;
    const end = Math.min(currentPage * PAGE_SIZE, effectiveTotal);
    return { totalPages: tp, pageStartIdx: start, pageEndIdx: end };
  }, [currentPage, effectiveTotal]);

  const stats = useMemo<StatItem[]>(
    () => [
      {
        key: null,
        label: '全部',
        value: progress?.total ?? 0,
        activeBg: 'bg-blue-50',
        activeText: 'text-blue-700',
        barColor: 'bg-blue-500',
      },
      {
        key: 'keep',
        label: '要',
        value: progress?.keep ?? 0,
        activeBg: 'bg-green-50',
        activeText: 'text-green-700',
        barColor: 'bg-green-500',
      },
      {
        key: 'discard',
        label: '弃',
        value: progress?.discard ?? 0,
        activeBg: 'bg-red-50',
        activeText: 'text-red-700',
        barColor: 'bg-red-500',
      },
      {
        key: 'pending',
        label: '待定',
        value: progress?.pending ?? 0,
        activeBg: 'bg-amber-50',
        activeText: 'text-amber-700',
        barColor: 'bg-amber-400',
      },
      {
        key: 'untouched',
        label: '剩余',
        value: progress?.untouched ?? 0,
        activeBg: 'bg-gray-100',
        activeText: 'text-gray-700',
        barColor: 'bg-gray-400',
      },
    ],
    [progress],
  );

  const currentProduct = useMemo(() => {
    if (products.length === 0) return null;
    if (currentIndex < 0 || currentIndex >= products.length) return null;
    return products[currentIndex] ?? null;
  }, [currentIndex, products]);

  const getOriginalIndex = (product: ProductInfo): number => product.sortIndex;

  const loadBatchRegion = useCallback(async () => {
    if (!batchId) return;
    try {
      const data = await selection.getBatchDetail(batchId);
      setBatchRegion(data.region);
      setBatchRegionSource(data.regionSource ?? null);
    } catch (error) {
      logger.error('获取批次地区失败', error);
    }
  }, [batchId]);

  useEffect(() => {
    void loadBatchRegion();
  }, [loadBatchRegion]);

  const fetchProgress = useCallback(async () => {
    if (!batchId) return;
    try {
      const data = await selection.getBatchProgress(batchId);
      setProgress(data);
    } catch (error) {
      logger.error('刷新进度失败', error);
    }
  }, [batchId]);

  const lastSyncTimeRef = useRef<string | null>(null);
  const syncDecisions = useCallback(async () => {
    if (!batchId) return;
    if (isDecisionLock.current) return;
    try {
      const data = await selection.getDecisionSync(batchId, lastSyncTimeRef.current);
      lastSyncTimeRef.current = data.serverTime;
      if (data.items.length === 0) return;

      const changedMap = new Map<string, { decision: DecisionType; sortIndex: number }>();
      for (const item of data.items) {
        changedMap.set(item.id, { decision: item.decision, sortIndex: item.sortIndex });
      }

      setProducts((prev) => {
        if (filterDecision === null) {
          return prev.map((p: ProductInfo) => {
            const changed = changedMap.get(p.id);
            if (changed && changed.decision !== p.decision) {
              return { ...p, decision: changed.decision };
            }
            return p;
          });
        }

        const filtered = prev.filter((p: ProductInfo) => {
          const changed = changedMap.get(p.id);
          const currentDecision = changed ? changed.decision : p.decision;
          return currentDecision === filterDecision;
        });

        if (filtered.length !== prev.length) {
          requestAnimationFrame(() => {
            setCurrentIndex((prevIdx) =>
              Math.min(prevIdx, Math.max(0, filtered.length - 1)),
            );
          });
        }

        return filtered.map((p: ProductInfo) => {
          const changed = changedMap.get(p.id);
          if (changed && changed.decision !== p.decision) {
            return { ...p, decision: changed.decision };
          }
          return p;
        });
      });
    } catch (error) {
      logger.error('同步商品状态失败', error);
    }
  }, [batchId, filterDecision]);

  useEffect(() => {
    if (!batchId) return;
    const timer = setInterval(() => {
      void fetchProgress();
    }, 3000);
    return () => clearInterval(timer);
  }, [batchId, fetchProgress]);

  useEffect(() => {
    if (!batchId) return;
    const timer = setInterval(() => {
      void syncDecisions();
    }, 5000);
    return () => clearInterval(timer);
  }, [batchId, syncDecisions]);

  const loadPage = useCallback(
    async (page: number) => {
      if (!batchId) return;
      if (page > 1 && loadingRef.current) return;
      const myRequestId = requestIdRef.current + 1;
      requestIdRef.current = myRequestId;
      loadingRef.current = true;
      setLoading(true);
      try {
        const decisionParam = filterDecision ?? undefined;
        const sortParam = sortMode === 'recommend' ? 'recommend' : undefined;
        const data = await selection.getProducts(
          batchId,
          page,
          PAGE_SIZE,
          decisionParam,
          sortParam,
        );
        if (requestIdRef.current !== myRequestId) return;
        setProducts((prev) => {
          if (page === 1) return data.items;
          const existingIds = new Set(prev.map((p: ProductInfo) => p.id));
          const newItems = data.items.filter(
            (item: ProductInfo) => !existingIds.has(item.id),
          );
          return [...prev, ...newItems];
        });
        setCurrentPage(page);
        setHasMore(data.items.length === PAGE_SIZE && (data.total ?? 0) > page * PAGE_SIZE);
        setLoadError(null);
      } catch (error) {
        if (requestIdRef.current !== myRequestId) return;
        logger.error('加载商品失败', error);
        toast.error('加载商品失败，请下拉刷新');
        setLoadError('加载商品失败，请检查网络后重试');
      } finally {
        if (requestIdRef.current === myRequestId) {
          loadingRef.current = false;
          setLoading(false);
        }
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [batchId, filterDecision, viewMode, sortMode],
  );

  // 初始加载 & 筛选切换（bulk 模式下 filterDecision 变化触发；single 模式下 filterDecision 不变）
  useEffect(() => {
    if (!batchId) return;
    isInitialLoad.current = true;
    didInitialScroll.current = false;
    setProducts([]);
    setHasMore(true);
    setCurrentPage(1);
    indexChangedByScroll.current = true;
    setCurrentIndex(0);
    window.scrollTo({ top: 0, behavior: 'instant' });
    fetchProgress();
    lastSyncTimeRef.current = new Date(Date.now() - 2000).toISOString();
    loadPage(1).finally(() => {
      // 初始加载完成后，把第一个商品滚动到顶部导航下方
      setTimeout(() => {
        const firstProduct = productsRef.current[0];
        if (firstProduct) {
          const el = cardRefs.current.get(firstProduct.id);
          if (el) {
            isScrollingToIndex.current = true;
            const rect = el.getBoundingClientRect();
            const navOffset = 56; // 顶部导航栏高度 + 一点间距
            window.scrollTo({
              top: window.scrollY + rect.top - navOffset,
              behavior: 'instant',
            });
            setTimeout(() => {
              isScrollingToIndex.current = false;
            }, 300);
          }
        }
        didInitialScroll.current = true;
        isInitialLoad.current = false;
        indexChangedByScroll.current = false;
      }, 0);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [batchId, filterDecision, viewMode, sortMode]);

  useEffect(() => {
    const prev = history.scrollRestoration;
    if ('scrollRestoration' in history) {
      history.scrollRestoration = 'manual';
    }
    return () => {
      if ('scrollRestoration' in history) {
        history.scrollRestoration = prev;
      }
    };
  }, []);

  const loadingRef = useRef(false);
  const requestIdRef = useRef(0);
  useEffect(() => {
    loadingRef.current = loading;
  }, [loading]);

  // IntersectionObserver 加载更多
  useEffect(() => {
    if (!sentinelRef.current) return;

    const observer = new IntersectionObserver(
      (entries) => {
        const [entry] = entries;
        if (
          entry.isIntersecting &&
          hasMore &&
          !loadingRef.current &&
          !isInitialLoad.current
        ) {
          loadPage(currentPage + 1);
        }
      },
      { rootMargin: '200px' },
    );

    observer.observe(sentinelRef.current);
    return () => observer.disconnect();
  }, [hasMore, currentPage, loadPage]);

  const isScrollingToIndex = useRef(false);
  const indexChangedByScroll = useRef(false);
  const lastUserScrollTime = useRef(0);

  const scrollToIndex = useCallback(
    (idx: number, behavior: ScrollBehavior = 'instant') => {
      const items = productsRef.current;
      if (idx < 0 || idx >= items.length) return;
      const product = items[idx];
      if (!product) return;
      const el = cardRefs.current.get(product.id);
      if (el) {
        isScrollingToIndex.current = true;
        el.scrollIntoView({ behavior, block: 'center' });
        didInitialScroll.current = true;
        setTimeout(() => {
          isScrollingToIndex.current = false;
        }, 300);
      }
    },
    [],
  );



  useEffect(() => {
    if (
      hasMore &&
      !loadingRef.current &&
      !isInitialLoad.current &&
      products.length > 0 &&
      currentIndex >= products.length - 5
    ) {
      loadPage(currentPage + 1);
    }
  }, [currentIndex, products.length, hasMore, currentPage, loadPage]);

  const handleDecision = useCallback(
    async (decision: DecisionType) => {
      if (currentIndex < 0 || currentIndex >= products.length) return;
      const product = products[currentIndex];
      if (!product) return;

      const productId = product.id;
      const prevProducts = products;
      const prevDecision = product.decision;
      const isFiltering = filterDecision !== null;
      const willLeaveFilter = isFiltering && decision !== filterDecision;

      if (willLeaveFilter) {
        setProducts((prev) => prev.filter((p) => p.id !== productId));
      } else {
        setProducts((prev) =>
          prev.map((p) => (p.id === productId ? { ...p, decision } : p)),
        );
        const nextIndex = Math.min(currentIndex + 1, products.length - 1);
        setCurrentIndex(nextIndex);
      }

      isDecisionLock.current = true;

      setTimeout(() => {
        const targetIdx = willLeaveFilter
          ? Math.min(currentIndex, Math.max(0, prevProducts.length - 2))
          : Math.min(currentIndex + 1, prevProducts.length - 1);
        const referenceArr = willLeaveFilter
          ? prevProducts.filter((p) => p.id !== productId)
          : prevProducts;
        const targetProduct = referenceArr[targetIdx];
        if (targetProduct) {
          const el = cardRefs.current.get(targetProduct.id);
          if (el) {
            isScrollingToIndex.current = true;
            el.scrollIntoView({ behavior: 'smooth', block: 'center' });
            setTimeout(() => {
              isScrollingToIndex.current = false;
            }, 300);
          }
        }
      }, 0);

      setTimeout(() => {
        isDecisionLock.current = false;
      }, 800);

      try {
        await selection.setProductDecision(productId, decision);
        await fetchProgress();
      } catch (error) {
        logger.error('判定失败', error);
        toast.error('判定失败，已自动回滚');
        if (willLeaveFilter) {
          setProducts((prev) => {
            const restored = [...prev];
            const insertIdx = Math.min(currentIndex, prev.length);
            restored.splice(insertIdx, 0, { ...product, decision: prevDecision });
            return restored;
          });
          setCurrentIndex(currentIndex);
        } else {
          setProducts((prev) =>
            prev.map((p) => (p.id === productId ? { ...p, decision: prevDecision } : p)),
          );
          setCurrentIndex(prevProducts.findIndex((p: ProductInfo) => p.id === productId));
        }
        fetchProgress();
      }
    },
    [currentIndex, products, fetchProgress, filterDecision],
  );

  const handleJumpPage = useCallback(async () => {
    const page = parseInt(pageInput, 10);
    if (isNaN(page) || page < 1) {
      toast.error('请输入有效的页码');
      return;
    }
    if (page > totalPages) {
      toast.error(`页码超出范围，共 ${totalPages} 页`);
      return;
    }
    setLoading(true);
    try {
      const decisionParam = filterDecision ?? undefined;
      const sortParam = sortMode === 'recommend' ? 'recommend' : undefined;
      const allItems: ProductInfo[] = [];
      for (let p = 1; p <= page; p++) {
        const data = await selection.getProducts(
          batchId,
          p,
          PAGE_SIZE,
          decisionParam,
          sortParam,
        );
        allItems.push(...data.items);
        if (data.items.length < PAGE_SIZE) break;
      }
      setProducts(allItems);
      setCurrentPage(page);
      setHasMore(allItems.length < effectiveTotal && allItems.length >= page * PAGE_SIZE);

      // 滚动到该页第一个商品并设为当前聚焦
      const firstIdx = (page - 1) * PAGE_SIZE;
      const firstItem = allItems[firstIdx];
      if (firstItem) {
        didInitialScroll.current = false;
        setCurrentIndex(firstIdx);
        setTimeout(() => {
          const el = cardRefs.current.get(firstItem.id);
          el?.scrollIntoView({
            behavior: 'instant' as ScrollBehavior,
            block: 'center',
          });
          didInitialScroll.current = true;
        }, 50);
      }
    } catch (error) {
      logger.error('跳转失败', error);
      toast.error('跳转失败');
    } finally {
      setLoading(false);
    }
  }, [pageInput, batchId, totalPages, filterDecision, effectiveTotal, viewMode, sortMode]);

  const handleJumpIndex = useCallback(async () => {
    const sortIdx = parseInt(indexInput, 10);
    if (isNaN(sortIdx) || sortIdx < 1) {
      toast.error('请输入有效的商品序号');
      return;
    }
    if (sortIdx > totalCount) {
      toast.error(`序号超出范围，共 ${totalCount} 个商品`);
      return;
    }
    setLoading(true);
    try {
      const decisionParam = filterDecision ?? undefined;
      const allItems: ProductInfo[] = [];
      let page = 1;
      let found = false;
      let targetArrIdx = -1;
      while (!found) {
        const data = await selection.getProducts(
          batchId,
          page,
          PAGE_SIZE,
          decisionParam,
        );
        allItems.push(...data.items);
        for (let i = 0; i < data.items.length; i += 1) {
          const item = data.items[i];
          if (item && item.sortIndex >= sortIdx) {
            targetArrIdx = allItems.length - data.items.length + i;
            found = true;
            break;
          }
        }
        if (data.items.length < PAGE_SIZE) {
          if (!found) {
            targetArrIdx = allItems.length - 1;
            found = true;
          }
          break;
        }
        page += 1;
        if (page > totalPages + 5) break;
      }
      setProducts(allItems);
      setCurrentPage(Math.max(1, page));
      setHasMore(allItems.length < effectiveTotal);

      if (targetArrIdx >= 0 && allItems[targetArrIdx]) {
        didInitialScroll.current = false;
        setCurrentIndex(targetArrIdx);
        setTimeout(() => {
          const el = cardRefs.current.get(allItems[targetArrIdx].id);
          el?.scrollIntoView({
            behavior: 'instant' as ScrollBehavior,
            block: 'center',
          });
          didInitialScroll.current = true;
        }, 50);
      }
    } catch (error) {
      logger.error('跳转失败', error);
      toast.error('跳转失败');
    } finally {
      setLoading(false);
    }
  }, [indexInput, batchId, totalCount, totalPages, filterDecision, effectiveTotal, viewMode, sortMode]);

  const handleRefresh = useCallback(() => {
    isRefreshingData.current = true;
    fetchProgress();
    setLoadError(null);
    setProducts([]);
    setHasMore(true);
    setCurrentPage(1);
    indexChangedByScroll.current = true;
    setCurrentIndex(0);
    void loadPage(1).then(() => {
      setTimeout(() => {
        const firstProduct = productsRef.current[0];
        if (firstProduct) {
          const el = cardRefs.current.get(firstProduct.id);
          if (el) {
            isScrollingToIndex.current = true;
            const rect = el.getBoundingClientRect();
            const navOffset = 56;
            window.scrollTo({
              top: window.scrollY + rect.top - navOffset,
              behavior: 'instant',
            });
            setTimeout(() => {
              isScrollingToIndex.current = false;
            }, 300);
          }
        }
        indexChangedByScroll.current = false;
        isRefreshingData.current = false;
        didInitialScroll.current = true;
      }, 0);
    });
  }, [fetchProgress, loadPage]);

  const handleTouchStart = useCallback((e: React.TouchEvent) => {
    pullStartY.current = e.touches[0].clientY;
    lastUserScrollTime.current = Date.now();
  }, []);

  const handleTouchMove = useCallback((e: React.TouchEvent) => {
    if (isRefreshing.current) return;
    lastUserScrollTime.current = Date.now();
    const currentY = e.touches[0].clientY;
    const deltaY = currentY - pullStartY.current;
    if (deltaY > 0 && window.scrollY <= 2) {
      const distance = Math.min(deltaY * 0.5, 120);
      setPullDistance(distance);
      setIsPulling(true);
    } else if (isPulling && deltaY <= 0) {
      setPullDistance(0);
      setIsPulling(false);
    }
  }, [isPulling]);

  const handleTouchEnd = useCallback(() => {
    if (!isPulling || isRefreshing.current) {
      setPullDistance(0);
      setIsPulling(false);
      return;
    }
    if (pullDistance >= PULL_THRESHOLD) {
      isRefreshing.current = true;
      setPullDistance(PULL_THRESHOLD);
      handleRefresh();
      setTimeout(() => {
        setPullDistance(0);
        setIsPulling(false);
        isRefreshing.current = false;
      }, 800);
    } else {
      setPullDistance(0);
      setIsPulling(false);
    }
  }, [isPulling, pullDistance, handleRefresh]);

  const handleExport = useCallback(
    async (decision: 'keep' | 'pending') => {
      if (!batchId || exportingType) return;
      setExportingType(decision);
      try {
        const { blob, fileName } = await selection.exportExcel(batchId, decision);
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download =
          fileName ?? `${decision === 'keep' ? '要' : '待定'}_清单_${batchId.slice(0, 8)}.xlsx`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        toast.success('导出成功');
        setExportDialogOpen(false);
      } catch (error) {
        logger.error('导出失败', error);
        toast.error('导出失败，请稍后重试');
      } finally {
        setExportingType(null);
      }
    },
    [batchId, exportingType],
  );

  const handleStatClick = useCallback((key: FilterDecision) => {
    setFilterDecision(key);
    setCurrentIndex(0);
  }, []);

  const handleClearFilter = useCallback(() => {
    setFilterDecision(null);
    setCurrentIndex(0);
  }, []);

  const setCardRef = useCallback((id: string) => {
    return (el: HTMLDivElement | null) => {
      if (el) {
        cardRefs.current.set(id, el);
      } else {
        cardRefs.current.delete(id);
      }
    };
  }, []);

  const handleCardClick = useCallback((idx: number) => {
    isScrollingToIndex.current = true;
    setCurrentIndex(idx);
  }, []);

  const currentIndexRef = useRef(0);
  useEffect(() => {
    currentIndexRef.current = currentIndex;
  }, [currentIndex]);

  const updateCurrentFromScroll = useCallback(() => {
    if (isScrollingToIndex.current) return;
    if (isDecisionLock.current) return;
    if (isInitialLoad.current || isRefreshingData.current) return;
    if (!didInitialScroll.current) return;
    // 守卫：距最后一次用户滚动超过 100ms 且非程序滚动时，不更新 currentIndex
    // 防止图片加载、内容追加等被动滚动触发 currentIndex 变化
    const now = Date.now();
    if (now - lastUserScrollTime.current > 100) return;
    const items = productsRef.current;
    if (items.length === 0) return;

    const viewportH = window.innerHeight;
    const topOffset = 112;
    const bottomOffset = 150;
    const visibleTop = topOffset;
    const visibleBottom = viewportH - bottomOffset;
    if (visibleBottom <= visibleTop) return;

    let bestIdx = currentIndexRef.current;
    let bestVisibleRatio = 0;

    for (let i = 0; i < items.length; i += 1) {
      const p = items[i];
      if (!p) continue;
      const el = cardRefs.current.get(p.id);
      if (!el) continue;
      const rect = el.getBoundingClientRect();
      if (rect.bottom <= visibleTop || rect.top >= visibleBottom) continue;
      const overlapTop = Math.max(rect.top, visibleTop);
      const overlapBottom = Math.min(rect.bottom, visibleBottom);
      const visiblePx = Math.max(0, overlapBottom - overlapTop);
      const cardH = rect.height || 1;
      const ratio = visiblePx / cardH;
      if (ratio > bestVisibleRatio) {
        bestVisibleRatio = ratio;
        bestIdx = i;
      }
    }

    if (bestVisibleRatio <= 0) return;
    if (bestIdx === currentIndexRef.current) return;

    const currentEl = cardRefs.current.get(items[currentIndexRef.current]?.id ?? '');
    let currentRatio = 0;
    if (currentEl) {
      const rect = currentEl.getBoundingClientRect();
      const overlapTop = Math.max(rect.top, visibleTop);
      const overlapBottom = Math.min(rect.bottom, visibleBottom);
      const visiblePx = Math.max(0, overlapBottom - overlapTop);
      const cardH = rect.height || 1;
      currentRatio = visiblePx / cardH;
    }

    if (bestVisibleRatio > currentRatio + 0.2) {
      indexChangedByScroll.current = true;
      setCurrentIndex(bestIdx);
      setTimeout(() => {
        indexChangedByScroll.current = false;
      }, 0);
    }
  }, []);

  useEffect(() => {
    let ticking = false;
    const onScroll = () => {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(() => {
        ticking = false;
        updateCurrentFromScroll();
      });
    };
    const onUserActiveScroll = () => {
      lastUserScrollTime.current = Date.now();
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('touchstart', onUserActiveScroll, { passive: true });
    window.addEventListener('touchmove', onUserActiveScroll, { passive: true });
    window.addEventListener('wheel', onUserActiveScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('touchstart', onUserActiveScroll);
      window.removeEventListener('touchmove', onUserActiveScroll);
      window.removeEventListener('wheel', onUserActiveScroll);
    };
  }, [updateCurrentFromScroll]);

  const showEmpty =
    !loading &&
    products.length === 0 &&
    !loadError &&
    totalCount > 0 &&
    filterDecision !== null;
  const showLoadError = !loading && products.length === 0 && loadError !== null;
  const showNothingLoaded = !loading && products.length === 0 && !loadError && totalCount === 0 && progress !== null;

  // 打开商品页链接
  const productShopUrl = useMemo(() => {
    if (!currentProduct?.productId) return '';
    return `https://shop.tiktok.com/view/product/${currentProduct.productId}?source=agency&region=br`;
  }, [currentProduct]);

  return (
    <div className="min-h-screen bg-gray-50 flex flex-col max-w-full overflow-x-hidden">
      {/* 顶部导航栏 */}
      <div className="fixed top-0 left-0 right-0 z-50 bg-white border-b border-gray-200 shadow-sm">
        {/* 桌面端顶部栏：带模式切换 */}
        <div className={`hidden lg:flex items-center justify-between h-12 w-full ${viewMode === 'bulk' ? 'px-5' : 'px-4 max-w-7xl mx-auto'}`}>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => navigate('/')}
              className="w-9 h-9 flex items-center justify-center rounded-full hover:bg-gray-100 active:bg-gray-200"
            aria-label="返回首页"
          >
            <ArrowLeft className="w-5 h-5 text-gray-700" />
          </button>
          <BatchRegionTag
            region={batchRegion}
            regionSource={batchRegionSource}
            className="text-[11px] px-2 py-1"
          />
          <span className="text-sm font-medium text-gray-800">
            已处理 {processedCount} / 总数 {totalCount}
          </span>
            <div className="flex rounded-lg border border-gray-200 overflow-hidden">
              <button
                type="button"
                onClick={() => setViewMode('single')}
                className={`px-3 py-1 text-sm font-medium transition-colors ${
                  viewMode === 'single'
                    ? 'bg-blue-500 text-white'
                    : 'bg-white text-gray-600 hover:bg-gray-50'
                }`}
              >
                逐个精选
              </button>
              <button
                type="button"
                onClick={() => setViewMode('bulk')}
                className={`px-3 py-1 text-sm font-medium transition-colors ${
                  viewMode === 'bulk'
                    ? 'bg-blue-500 text-white'
                    : 'bg-white text-gray-600 hover:bg-gray-50'
                }`}
              >
                批量初筛
              </button>
            </div>
            <div className="flex items-center gap-2 ml-3 pl-3 border-l border-gray-200">
              <span className="text-xs text-gray-500">排序</span>
              <div className="flex rounded-lg border border-gray-200 overflow-hidden">
                <button
                  type="button"
                  onClick={() => setSortMode('default')}
                  className={`px-3 py-1 text-xs font-medium transition-colors ${
                    sortMode === 'default'
                      ? 'bg-blue-500 text-white'
                      : 'bg-white text-gray-600 hover:bg-gray-50'
                  }`}
                >
                  默认
                </button>
                <button
                  type="button"
                  onClick={() => setSortMode('recommend')}
                  className={`px-3 py-1 text-xs font-medium transition-colors flex items-center gap-1 ${
                    sortMode === 'recommend'
                      ? 'bg-blue-500 text-white'
                      : 'bg-white text-gray-600 hover:bg-gray-50'
                  }`}
                >
                  <Sparkles className="w-3 h-3" />
                  推荐
                </button>
              </div>
            </div>
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setExportDialogOpen(true)}
              className="px-3 h-9 flex items-center gap-1.5 rounded-lg hover:bg-gray-100 active:bg-gray-200 text-sm text-gray-700"
              aria-label="导出清单"
            >
              <Download className="w-4 h-4" />
              导出
            </button>
            <button
              type="button"
              onClick={() => setQrDialogOpen(true)}
              className="px-3 h-9 flex items-center gap-1.5 rounded-lg hover:bg-gray-100 active:bg-gray-200 text-sm text-gray-700"
              aria-label="手机扫码"
            >
              <QrCode className="w-4 h-4" />
              手机扫码
            </button>
            <button
              type="button"
              onClick={handleRefresh}
              className="w-9 h-9 flex items-center justify-center rounded-full hover:bg-gray-100 active:bg-gray-200"
              aria-label="刷新"
            >
              <RefreshCw className="w-4 h-4 text-gray-600" />
            </button>
          </div>
        </div>

        {/* 手机端顶部栏 */}
        <div className="flex items-center justify-between h-12 px-3 max-w-lg mx-auto w-full lg:hidden">
          <button
            type="button"
            onClick={() => navigate('/')}
            className="w-9 h-9 flex items-center justify-center rounded-full hover:bg-gray-100 active:bg-gray-200"
            aria-label="返回首页"
          >
            <ArrowLeft className="w-5 h-5 text-gray-700" />
          </button>
          <BatchRegionTag
            region={batchRegion}
            regionSource={batchRegionSource}
            className="mr-1"
          />
          <div className="text-[13px] font-medium text-gray-800 flex-1 text-center px-1 truncate">
            已处理 {processedCount} / 总数 {totalCount}
          </div>
          <div className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={() => setSortMode(sortMode === 'recommend' ? 'default' : 'recommend')}
              className={`w-9 h-9 flex items-center justify-center rounded-full hover:bg-gray-100 active:bg-gray-200 ${sortMode === 'recommend' ? 'text-purple-500' : 'text-gray-700'}`}
              aria-label={sortMode === 'recommend' ? '推荐排序' : '默认排序'}
            >
              <Sparkles className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={() => setExportDialogOpen(true)}
              className="w-9 h-9 flex items-center justify-center rounded-full hover:bg-gray-100 active:bg-gray-200"
              aria-label="导出清单"
            >
              <Download className="w-5 h-5 text-gray-700" />
            </button>
            <button
              type="button"
              onClick={() => setQrDialogOpen(true)}
              className="w-9 h-9 flex items-center justify-center rounded-full hover:bg-gray-100 active:bg-gray-200"
              aria-label="手机扫码一起工作"
            >
              <QrCode className="w-5 h-5 text-gray-700" />
            </button>
            <button
              type="button"
              onClick={handleRefresh}
              className="w-9 h-9 flex items-center justify-center rounded-full hover:bg-gray-100 active:bg-gray-200"
              aria-label="刷新"
            >
              <RefreshCw className="w-5 h-5 text-gray-700" />
            </button>
          </div>
        </div>

        {/* 进度统计条 - 可点击筛选 */}
        <div
          className="flex border-t border-gray-100 max-w-lg mx-auto w-full"
          data-ai-section-type="card-stat"
        >
          {stats.map((stat) => {
            const isActive = filterDecision === stat.key;
            return (
              <button
                key={stat.key}
                type="button"
                onClick={() => handleStatClick(stat.key)}
                className={`flex-1 flex flex-col items-center py-1.5 transition-colors cursor-pointer relative ${
                  isActive ? `${stat.activeBg}` : 'hover:bg-gray-50 active:bg-gray-100'
                }`}
                aria-pressed={isActive}
              >
                <span
                  className={`text-[15px] font-bold ${
                    isActive ? stat.activeText : 'text-gray-700'
                  }`}
                >
                  {stat.value}
                </span>
                <span className={`text-[10px] ${isActive ? 'text-gray-700 font-medium' : 'text-gray-500'}`}>{stat.label}</span>
                {isActive && (
                  <span
                    className={`absolute bottom-0 left-1/2 -translate-x-1/2 w-10 h-0.5 rounded-full ${stat.barColor}`}
                  />
                )}
              </button>
            );
          })}
        </div>

        {/* 筛选模式提示条 */}
        {filterDecision !== null && (
          <div className="flex items-center justify-between px-3 py-1.5 border-t border-gray-100 bg-gray-50 max-w-lg mx-auto w-full">
            <span className="text-xs text-gray-600">
              当前筛选：{filterLabel} · 共 {filterCount} 件
            </span>
            <button
              type="button"
              onClick={handleClearFilter}
              className="flex items-center gap-0.5 text-xs text-blue-600 font-medium hover:text-blue-700 active:text-blue-800"
            >
              <X className="w-3 h-3" />
              返回全部
            </button>
          </div>
        )}

        {/* AI 推荐排序提示条 */}
        {sortMode === 'recommend' && (
          <div className="px-3 py-2 border-t border-gray-100 bg-gradient-to-r from-purple-50 to-blue-50 max-w-lg mx-auto w-full">
            <div className="flex items-start gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-purple-500 shrink-0 mt-0.5" />
              <div className="flex-1 min-w-0">
                <p className="text-xs text-purple-700 font-medium">
                  AI 推荐排序 · 按单达人产出、价格、类目、销量综合评分，越靠前越值得优先看
                </p>
              </div>
            </div>
          </div>
        )}

        {/* 跳转控制 - 可折叠（推荐排序下隐藏） */}
        {jumpPanelOpen && sortMode !== 'recommend' && (
          <div className="flex items-center gap-2 px-3 py-2 border-t border-gray-100 bg-gray-50 max-w-lg mx-auto w-full">
            <div className="flex-1 flex flex-col gap-0.5 min-w-0">
              <div className="flex items-center gap-1 min-w-0">
                <Input
                  type="number"
                  value={pageInput}
                  onChange={(e) => setPageInput(e.target.value)}
                  placeholder="页码"
                  className="h-7 text-[11px] px-2"
                />
                <Button
                  variant="default"
                  size="sm"
                  onClick={handleJumpPage}
                  className="shrink-0 h-7 text-[11px] px-2"
                >
                  跳转
                </Button>
              </div>
              <div className="text-[10px] text-gray-500 text-center">
                第 {currentPage} / {totalPages} 页
              </div>
            </div>
            <div className="flex-1 flex flex-col gap-0.5 min-w-0">
              <div className="flex items-center gap-1 min-w-0">
                <Input
                  type="number"
                  value={indexInput}
                  onChange={(e) => setIndexInput(e.target.value)}
                  placeholder="序号"
                  className="h-7 text-[11px] px-2"
                />
                <Button
                  variant="default"
                  size="sm"
                  onClick={handleJumpIndex}
                  className="shrink-0 h-7 text-[11px] px-2"
                >
                  跳序
                </Button>
              </div>
              <div className="text-[10px] text-gray-500 text-center">
                #{pageStartIdx} - #{pageEndIdx}
              </div>
            </div>
          </div>
        )}

        {/* 展开/收起跳转面板按钮（推荐排序下隐藏） */}
        {sortMode !== 'recommend' && (
          <button
            type="button"
            onClick={() => setJumpPanelOpen((v) => !v)}
            className="w-full flex items-center justify-center py-1 text-[10px] text-gray-400 hover:text-gray-600 border-t border-gray-100 max-w-lg mx-auto"
            aria-label={jumpPanelOpen ? '收起跳转' : '展开跳转'}
          >
            {jumpPanelOpen ? (
              <ChevronUp className="w-3 h-3" />
            ) : (
              <ChevronDown className="w-3 h-3" />
            )}
          </button>
        )}
      </div>

      {/* 二维码弹窗 */}
      <Dialog open={qrDialogOpen} onOpenChange={setQrDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>手机扫码一起工作</DialogTitle>
            <DialogDescription>
              扫码打开该批次选品页，多台手机同时分工，判定状态实时同步
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col items-center gap-3 py-2">
            <div className="p-3 bg-white rounded-lg border border-gray-200">
              <QRCodeSVG
                value={resolveAppUrl(`/selection/${batchId}`)}
                size={200}
              />
            </div>
            <p className="text-xs text-gray-500 break-all text-center max-w-full">
              {resolveAppUrl(`/selection/${batchId}`)}
            </p>
          </div>
        </DialogContent>
      </Dialog>

      {/* 导出弹窗 */}
      <Dialog open={exportDialogOpen} onOpenChange={setExportDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>导出清单</DialogTitle>
            <DialogDescription>
              选择要导出的商品判定类型
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-3 py-2">
            {exportingType && (
              <div className="flex items-center gap-2 px-3 py-2 bg-blue-50 rounded-lg text-sm text-blue-700">
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>正在导出，请稍候...</span>
              </div>
            )}
            <button
              type="button"
              onClick={() => handleExport('keep')}
              disabled={exportingType !== null}
              className={`w-full h-12 font-medium rounded-lg text-sm flex items-center justify-center gap-2 transition-colors ${exportingType === 'keep' ? 'bg-green-400 text-white cursor-not-allowed' : exportingType ? 'bg-gray-200 text-gray-400 cursor-not-allowed' : 'bg-green-500 text-white hover:bg-green-600 active:bg-green-700'}`}
              data-ai-section-type="button"
            >
              {exportingType === 'keep' && <Loader2 className="w-4 h-4 animate-spin" />}
              {exportingType === 'keep' ? '导出中...' : '导出"要"清单'}
            </button>
            <button
              type="button"
              onClick={() => handleExport('pending')}
              disabled={exportingType !== null}
              className={`w-full h-12 font-medium rounded-lg text-sm flex items-center justify-center gap-2 transition-colors ${exportingType === 'pending' ? 'bg-amber-300 text-gray-900 cursor-not-allowed' : exportingType ? 'bg-gray-200 text-gray-400 cursor-not-allowed' : 'bg-amber-400 text-gray-900 hover:bg-amber-500 active:bg-amber-600'}`}
              data-ai-section-type="button"
            >
              {exportingType === 'pending' && <Loader2 className="w-4 h-4 animate-spin" />}
              {exportingType === 'pending' ? '导出中...' : '导出"待定"清单'}
            </button>
            <p className="text-xs text-gray-400 text-center pt-1">
              导出包含商品图片，数据量大时可能需要等待数十秒
            </p>
          </div>
        </DialogContent>
      </Dialog>

      {/* 桌面端批量初筛视图 */}
      <div className="hidden lg:block pt-[140px]">
        {viewMode === 'bulk' && (
          <BulkScreener
            batchId={batchId}
            progress={progress}
            onProgressRefresh={fetchProgress}
            sortMode={sortMode}
          />
        )}
      </div>

      {/* 逐个精选视图（手机+桌面单条模式） */}
      <div className={viewMode === 'bulk' ? 'hidden lg:hidden' : ''}>
      {/* 下拉刷新提示 */}
      {pullDistance > 0 && (
        <div
          className="fixed top-[112px] left-1/2 -translate-x-1/2 z-40 flex items-center gap-2 px-4 py-2 bg-white rounded-full shadow-md text-xs text-gray-600 transition-transform"
          style={{ transform: `translateX(-50%) translateY(${pullDistance - 20}px)` }}
        >
          {pullDistance >= PULL_THRESHOLD ? (
            <>
              <RefreshCw className="w-3.5 h-3.5 text-blue-500 animate-spin" />
              <span>释放立即刷新</span>
            </>
          ) : (
            <>
              <ChevronDown className="w-3.5 h-3.5" />
              <span>下拉刷新</span>
            </>
          )}
        </div>
      )}
      {/* 商品卡片流 */}
      <div
        ref={scrollContainerRef}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        className="flex-1 w-full pt-[112px] pb-[150px] px-3 max-w-lg mx-auto overscroll-y-contain"
        style={{ WebkitOverflowScrolling: 'touch', touchAction: 'pan-y' }}
      >
         {showLoadError ? (
           <div className="flex flex-col items-center justify-center py-20">
             <p className="text-sm text-red-500 font-medium">{loadError}</p>
             <button
               type="button"
               onClick={() => {
                 setLoadError(null);
                 setHasMore(true);
                 loadPage(1);
               }}
               className="mt-3 px-4 py-2 text-sm bg-blue-500 text-white rounded-lg font-medium"
             >
               重新加载
             </button>
           </div>
         ) : showNothingLoaded ? (
           <div className="flex flex-col items-center justify-center py-20">
             <p className="text-sm text-gray-500">暂无商品数据</p>
             <button
               type="button"
               onClick={() => {
                 fetchProgress();
                 setHasMore(true);
                 loadPage(1);
               }}
               className="mt-3 px-4 py-2 text-sm bg-blue-500 text-white rounded-lg font-medium"
             >
               刷新
             </button>
           </div>
         ) : showEmpty ? (
          <div className="flex flex-col items-center justify-center py-20">
            <p className="text-sm text-gray-500">已全部处理完</p>
            <button
              type="button"
              onClick={handleClearFilter}
              className="mt-3 text-sm text-blue-600 font-medium"
            >
              返回全部列表
            </button>
          </div>
        ) : products.length === 0 && loading ? (
          <div className="flex flex-col items-center justify-center py-20">
            <Loader2 className="w-8 h-8 text-blue-500 animate-spin" />
            <p className="mt-3 text-sm text-gray-500">加载中...</p>
          </div>
        ) : (
          <div className="flex flex-col gap-3 w-full" data-ai-section-type="card-list">
             {products.map((product, idx) => {
               const isCurrent = currentIndex === idx;
               return (
                 <div
                   key={product.id}
                   ref={setCardRef(product.id)}
                   data-product-id={product.id}
                 >
                   <ProductCard
                     product={product}
                     isCurrent={isCurrent}
                     sortIndex={getOriginalIndex(product)}
                     onClick={() => handleCardClick(idx)}
                     onImageLoaded={updateCurrentFromScroll}
                   />
                 </div>
               );
             })}
           </div>
        )}

        {/* 加载更多哨兵 */}
        <div ref={sentinelRef} className="h-16 flex items-center justify-center">
          {loading && !showEmpty && (
            <div className="flex items-center gap-2 text-sm text-gray-500">
              <Loader2 className="w-4 h-4 animate-spin" />
              加载中...
            </div>
          )}
          {!hasMore && products.length > 0 && !loading && (
            <p className="text-sm text-gray-400">没有更多了</p>
          )}
        </div>
      </div>

      {/* 底部固定判定操作栏 */}
      <div className="fixed bottom-0 left-0 right-0 z-50 bg-white border-t border-gray-200 shadow-[0_-2px_8px_rgba(0_0_0_0.06)] pb-[env(safe-area-inset-bottom)]">
        <div className="max-w-lg mx-auto w-full">
          {/* 当前商品信息 */}
          <div className="px-3 pt-2 pb-1 flex items-center justify-between gap-2 border-b border-gray-100">
            <span className="text-xs text-gray-700 truncate flex-1">
              {currentProduct?.title ?? '--'}
            </span>
            <span className="text-sm font-bold text-red-500 shrink-0">
              {currentProduct
                ? formatPrice(currentProduct.priceBrl, currentProduct.price)
                : '--'}
            </span>
          </div>

          {/* 打开商品页按钮 */}
          <div className="px-3 pt-2">
            {currentProduct ? (
              <UniversalLink
                to={productShopUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="block w-full h-10 bg-blue-500 text-white text-center leading-[40px] font-medium rounded-lg hover:bg-blue-600 active:bg-blue-700 text-sm"
              >
                打开商品页
              </UniversalLink>
            ) : (
              <div className="w-full h-10 bg-gray-200 text-gray-400 text-center leading-[40px] rounded-lg text-sm">
                打开商品页
              </div>
            )}
          </div>

          {/* 三个判定按钮 */}
          <div className="flex gap-2 p-3">
            <button
              type="button"
              onClick={() => handleDecision('keep')}
              disabled={!currentProduct}
              className="flex-1 h-11 bg-green-500 text-white font-medium rounded-lg hover:bg-green-600 active:bg-green-700 text-base disabled:bg-gray-300 disabled:cursor-not-allowed"
              data-ai-section-type="button"
            >
              要
            </button>
            <button
              type="button"
              onClick={() => handleDecision('discard')}
              disabled={!currentProduct}
              className="flex-1 h-11 bg-red-500 text-white font-medium rounded-lg hover:bg-red-600 active:bg-red-700 text-base disabled:bg-gray-300 disabled:cursor-not-allowed"
              data-ai-section-type="button"
            >
              弃
            </button>
            <button
              type="button"
              onClick={() => handleDecision('pending')}
              disabled={!currentProduct}
              className="flex-1 h-11 bg-amber-400 text-gray-900 font-medium rounded-lg hover:bg-amber-500 active:bg-amber-600 text-base disabled:bg-gray-300 disabled:cursor-not-allowed"
              data-ai-section-type="button"
            >
              待定
            </button>
          </div>
        </div>
      </div>
      </div>
    </div>
  );
};

export default SelectionPage;
