import { Lock } from 'lucide-react';

import {
  BATCH_REGION_SOURCE_LABELS,
  UNSET_REGION_LABEL,
  getBatchRegionLabel,
  type BatchRegion,
  type BatchRegionSource,
} from '@shared/api.interface';

interface BatchRegionTagProps {
  region: BatchRegion | null;
  regionSource?: BatchRegionSource | null;
  className?: string;
}

const BatchRegionTag = ({ region, regionSource = null, className = '' }: BatchRegionTagProps) => {
  const label = getBatchRegionLabel(region);
  const isSet = region !== null;
  const sourceLabel = regionSource ? BATCH_REGION_SOURCE_LABELS[regionSource] : null;
  const hint = isSet
    ? `${sourceLabel ?? '自动识别'}，不可手动修改`
    : '表格地区列与文件名都未识别到地区，不可手动修改';

  return (
    <span
      title={`${isSet ? label : UNSET_REGION_LABEL} · ${hint}`}
      aria-label={`批次地区：${isSet ? label : UNSET_REGION_LABEL}，${hint}`}
      className={`inline-flex shrink-0 items-center gap-0.5 rounded-md border px-1.5 py-0.5 text-[10px] font-medium leading-tight ${
        isSet
          ? 'border-blue-200 bg-blue-50 text-blue-700'
          : 'border-gray-200 bg-gray-100 text-gray-500'
      } ${className}`}
    >
      {isSet ? label : UNSET_REGION_LABEL}
      <Lock className="h-2.5 w-2.5 opacity-60" aria-hidden="true" />
    </span>
  );
};

export default BatchRegionTag;
