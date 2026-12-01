// Market Trends data comes from ACTIVE eBay listings (asking prices), never
// completed sales. History points are stored daily snapshots only — one per
// Central-time day, never interpolated, back-filled or estimated.
//
// What the history measures: the median asking price of the newest ~200 USD
// Marvel trading card listings on eBay that day. Different cards are listed
// each day, so this is a sampled asking-price statistic, not a market index.
export type DailyTrendPoint = {
  date: string;
  /** Median asking price of that day's sample. */
  medianPrice: number;
  listingsSampled: number;
  methodology: string | null;
};

export type Mover = {
  cardName: string;
  setName: string;
  askingPrice: number;
  medianAskingPrice: number;
  pctVsMedian: number;
  imageUrl?: string;
  itemUrl?: string;
};

export type ActiveListing = {
  title: string;
  askingPrice: number;
  imageUrl?: string;
  itemWebUrl?: string;
  category?: string;
};

export type MarketTrendsData = {
  trendData: DailyTrendPoint[];
  aboveMedian: Mover[];
  belowMedian: Mover[];
  activeListings: ActiveListing[];
  highestAskingPrice: number;
  lowestAskingPrice: number;
  currentAvgAskingPrice: number;
  currentMedianAskingPrice: number;
  listingsSampled: number;
  observedAt: string | null;
};

export type TimeRange = '30d' | '60d' | '90d';

/** Minimum stored snapshots in the selected range before a chart is shown. */
export const MIN_CHART_OBSERVATIONS = 7;
/** Minimum snapshots in EACH half of the range before a % change is shown. */
export const MIN_OBSERVATIONS_PER_HALF = 3;

export const INSUFFICIENT_HISTORY_MESSAGE =
  "Market history is being collected. Check back as more daily pricing data becomes available.";

export interface MedianChange {
  /** null when there is not enough comparable history. */
  pct: number | null;
  earlierMedian: number | null;
  laterMedian: number | null;
  earlierRange: { from: string; to: string } | null;
  laterRange: { from: string; to: string } | null;
}

const RANGE_DAYS: Record<TimeRange, number> = { '30d': 30, '60d': 60, '90d': 90 };

/** Keeps only snapshots dated within the range (calendar days, not entry count). */
export function filterTrendDataByRange<T extends { date: string }>(trendData: T[], range: TimeRange, now: Date = new Date()): T[] {
  const cutoff = new Date(now.getTime() - RANGE_DAYS[range] * 86400000).toISOString().slice(0, 10);
  return trendData.filter(d => d.date.slice(0, 10) >= cutoff);
}

/** Only points collected with the same query as the newest point are comparable with it. */
export function comparablePoints(points: DailyTrendPoint[]): DailyTrendPoint[] {
  const valid = points.filter(p => p.medianPrice > 0 && p.methodology);
  const latest = valid[valid.length - 1]?.methodology;
  return latest ? valid.filter(p => p.methodology === latest) : [];
}

const median = (values: number[]) => {
  const s = [...values].sort((a, b) => a - b);
  const mid = (s.length - 1) / 2;
  return (s[Math.floor(mid)] + s[Math.ceil(mid)]) / 2;
};

/**
 * Change between the median of the earlier half of the comparable snapshots
 * and the median of the later half. Requires at least
 * MIN_OBSERVATIONS_PER_HALF snapshots in each half; otherwise pct is null.
 */
export function medianChange(points: DailyTrendPoint[]): MedianChange {
  const comparable = comparablePoints(points);
  const none: MedianChange = { pct: null, earlierMedian: null, laterMedian: null, earlierRange: null, laterRange: null };
  const half = Math.floor(comparable.length / 2);
  if (half < MIN_OBSERVATIONS_PER_HALF) return none;
  const earlier = comparable.slice(0, half);
  const later = comparable.slice(-half);
  const a = median(earlier.map(p => p.medianPrice));
  const b = median(later.map(p => p.medianPrice));
  if (!(a > 0)) return none;
  return {
    pct: parseFloat((((b - a) / a) * 100).toFixed(1)),
    earlierMedian: a, laterMedian: b,
    earlierRange: { from: earlier[0].date, to: earlier[earlier.length - 1].date },
    laterRange: { from: later[0].date, to: later[later.length - 1].date },
  };
}

export interface RawMarketData {
  dataBasis?: "active_listings";
  observedAt?: string | null;
  marketMovement: {
    averageAskingPrice: number;
    medianAskingPrice?: number;
    listingsSampled: number;
    highestAskingPrice: number;
    lowestAskingPrice: number;
  };
  history?: Array<{
    date: string;
    medianAskingPrice: number | null;
    listingsSampled: number;
    methodology: string | null;
  }>;
  aboveMedian: RawListingVsMedian[];
  belowMedian: RawListingVsMedian[];
  activeListings: Array<{
    title: string;
    askingPrice: number;
    imageUrl?: string;
    itemWebUrl?: string;
    category?: string;
  }>;
}

interface RawListingVsMedian {
  name: string;
  askingPrice: number;
  medianAskingPrice: number;
  pctVsMedian: number;
  imageUrl?: string;
  itemUrl: string;
}

const toMover = (m: RawListingVsMedian): Mover => ({
  cardName: m.name,
  setName: '',
  askingPrice: m.askingPrice,
  medianAskingPrice: m.medianAskingPrice,
  pctVsMedian: m.pctVsMedian,
  imageUrl: m.imageUrl,
  itemUrl: m.itemUrl,
});

export function mapRawMarketDataToMarketTrendsData(raw: RawMarketData): MarketTrendsData {
  return {
    // Only snapshots that recorded a median are charted (older mean-only rows are not comparable).
    trendData: (raw.history || [])
      .filter(d => d.medianAskingPrice != null && d.medianAskingPrice > 0)
      .map(d => ({ date: d.date, medianPrice: d.medianAskingPrice!, listingsSampled: d.listingsSampled, methodology: d.methodology })),
    aboveMedian: (raw.aboveMedian || []).map(toMover),
    belowMedian: (raw.belowMedian || []).map(toMover),
    activeListings: raw.activeListings || [],
    highestAskingPrice: raw.marketMovement?.highestAskingPrice ?? 0,
    lowestAskingPrice: raw.marketMovement?.lowestAskingPrice ?? 0,
    currentAvgAskingPrice: raw.marketMovement?.averageAskingPrice ?? 0,
    currentMedianAskingPrice: raw.marketMovement?.medianAskingPrice ?? 0,
    listingsSampled: raw.marketMovement?.listingsSampled ?? 0,
    observedAt: raw.observedAt ?? null,
  };
}

export function formatChartLabels(trendData: { date: string }[]): string[] {
  return trendData.map(d => {
    const [, month, day] = d.date.slice(0, 10).split('-').map(Number);
    return `${month}/${day}`;
  });
}

export function formatObservationDate(date: string): string {
  const [y, m, d] = date.slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}

export function hasEnoughData(trendData: DailyTrendPoint[]): boolean {
  return comparablePoints(trendData).length >= MIN_CHART_OBSERVATIONS;
}
