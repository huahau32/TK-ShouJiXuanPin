import { memo, useState, useCallback } from 'react';
import { RefreshCcw } from 'lucide-react';
import { Image } from '@client/src/components/ui/image';
import type { DecisionType, ProductInfo } from '@shared/api.interface';
import { resolveAppUrl } from '@lark-apaas/client-toolkit/utils/resolveAppUrl';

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

interface ProductCardProps {
  product: ProductInfo;
  isCurrent: boolean;
  sortIndex: number;
  onClick: () => void;
  onImageLoaded?: () => void;
}

function getImageProxyUrl(originalUrl: string | null): string | null {
  if (!originalUrl) return null;
  return resolveAppUrl(
    `/api/selection/image-proxy?url=${encodeURIComponent(originalUrl)}`,
  );
}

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

const ProductCard = memo(function ProductCard({
  product,
  isCurrent,
  sortIndex,
  onClick,
  onImageLoaded,
}: ProductCardProps) {
  const [errorCount, setErrorCount] = useState(0);

  const directSrc = product.imageUrl;
  const proxySrc = getImageProxyUrl(product.imageUrl);
  const hasError = errorCount >= 2;
  const useProxy = errorCount >= 1 && proxySrc !== null;
  const currentSrc = useProxy ? proxySrc : directSrc;
  const imgKey = `${product.id}-${errorCount}`;

  const handleLoad = useCallback(() => {
    onImageLoaded?.();
  }, [onImageLoaded]);

  const handleError = useCallback(() => {
    setErrorCount((prev) => prev + 1);
  }, []);

  const handleRetry = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    setErrorCount(0);
  }, []);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        onClick();
      }
    },
    [onClick],
  );

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onClick}
      onKeyDown={handleKeyDown}
      aria-pressed={isCurrent}
      aria-label={`${product.title}${isCurrent ? '（当前）' : ''}`}
      className={`bg-white rounded-xl shadow-sm overflow-hidden border w-full max-w-full transition-all cursor-pointer ${
        isCurrent
          ? 'border-blue-500 ring-2 ring-blue-500/30'
          : 'border-gray-100 hover:border-gray-200'
      }${product.decision !== 'untouched' && !isCurrent ? ' opacity-60' : ''}`}
    >
      <div className="relative w-full">
        <span
          className={`absolute top-2 left-2 z-10 px-2 py-0.5 text-xs font-medium rounded ${DECISION_BG_CLASS[product.decision]} text-white`}
        >
          {DECISION_LABEL[product.decision]}
        </span>
        {isCurrent && (
          <span className="absolute top-2 left-1/2 -translate-x-1/2 z-10 px-2 py-0.5 text-xs font-medium bg-blue-500 text-white rounded">
            当前
          </span>
        )}
        <div className="absolute top-2 right-2 z-10 flex items-center gap-1">
          {product.recommendScore !== undefined && (
            <span
              className={`px-1.5 py-0.5 text-[10px] font-bold rounded-full text-white ${
                product.recommendScore >= 70
                  ? 'bg-green-500'
                  : product.recommendScore >= 50
                    ? 'bg-blue-500'
                    : product.recommendScore >= 30
                      ? 'bg-amber-400 text-gray-900'
                      : 'bg-gray-400'
              }`}
            >
              {Math.round(product.recommendScore)}分
            </span>
          )}
          <span className="px-2 py-0.5 text-xs bg-black/50 text-white rounded">
            #{sortIndex}
          </span>
        </div>

        <div className="w-full h-[200px] bg-gray-100 relative overflow-hidden shrink-0">
          {currentSrc && !hasError ? (
             <Image
               key={imgKey}
               src={currentSrc}
               alt={product.title}
               className="w-full h-full object-cover"
               loading="lazy"
               onError={handleError}
               onLoad={handleLoad}
             />
          ) : hasError ? (
            <div className="w-full h-[200px] flex flex-col items-center justify-center gap-2 bg-gray-200">
              <span className="text-sm text-gray-500">图片加载失败</span>
              <button
                type="button"
                onClick={handleRetry}
                className="flex items-center gap-1 px-3 py-1 text-xs text-blue-600 bg-white rounded border border-gray-300 hover:bg-gray-50 active:bg-gray-100"
                aria-label="重试加载图片"
              >
                <RefreshCcw className="w-3 h-3" />
                重试
              </button>
            </div>
          ) : (
            <div className="w-full h-[200px] flex items-center justify-center text-gray-400 text-sm">
              无图片
            </div>
          )}
        </div>
      </div>

      <div className="p-3 space-y-0.5">
        <h3 className="text-sm font-medium text-gray-900 line-clamp-2 leading-snug">
          {product.title}
        </h3>
        <p className="text-xs text-gray-500 truncate">
          {product.category || '未知类目'}
        </p>
        <p className="text-xs text-gray-600 truncate">
          {product.shopName || '未知店铺'}
        </p>
        <p className="text-lg font-bold text-red-500">
          {formatPrice(product.priceBrl, product.price)}
        </p>
        {product.recommendScore !== undefined && product.recommendReasons && product.recommendReasons.length > 0 && (
          <div className="flex flex-wrap gap-1 pt-1">
            {product.recommendReasons.slice(0, 2).map((reason: string, idx: number) => {
              const isPositive = reason.startsWith('+');
              return (
                <span
                  key={idx}
                  className={`text-[10px] px-1.5 py-0.5 rounded ${
                    isPositive
                      ? 'text-green-600 bg-green-50'
                      : 'text-red-500 bg-red-50'
                  }`}
                >
                  {reason}
                </span>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
});

export default ProductCard;
