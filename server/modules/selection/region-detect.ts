import type { BatchRegion, BatchRegionSource } from '@shared/api.interface';

export interface RegionDetection {
  region: BatchRegion | null;
  source: BatchRegionSource | null;
}

interface RegionRule {
  region: BatchRegion;
  pattern: RegExp;
}

const REGION_RULES: RegionRule[] = [
  { region: 'br', pattern: /br|巴西|brasil|bra/i },
  { region: 'mx', pattern: /mx|mex|m[eé]x|墨西哥/i },
  { region: 'us', pattern: /us|美国/i },
  {
    region: 'sea',
    pattern: /泰国|越南|印尼|菲律宾|马来西亚|thailand|vietnam|indonesia|philippines|malaysia|th|vn|id|ph|my/i,
  },
];

function matchRegionRule(text: string): BatchRegion | null {
  const value = text.trim();
  if (!value) return null;
  for (const rule of REGION_RULES) {
    if (rule.pattern.test(value)) return rule.region;
  }
  return null;
}

export function detectRegionFromFileName(fileName: string): RegionDetection {
  const region = matchRegionRule(fileName);
  return region === null ? { region: null, source: null } : { region, source: 'filename' };
}

export function resolveBatchRegion(fileName: string, sheetRegions: string[]): RegionDetection {
  const distinct: string[] = Array.from(
    new Set(sheetRegions.map((value: string) => value.trim()).filter((value: string) => value !== '')),
  );

  if (distinct.length === 1) {
    const matched = matchRegionRule(distinct[0] ?? '');
    return { region: matched ?? 'other', source: 'sheet' };
  }
  if (distinct.length > 1) {
    return { region: 'mixed', source: 'sheet' };
  }
  return detectRegionFromFileName(fileName);
}
