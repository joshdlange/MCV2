// Market Trends data comes from ACTIVE eBay listings (asking prices), never
// completed sales. Trend points are stored daily snapshots only.
export type DailyTrendPoint = {
  date: string;
  averagePrice: number;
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
  listingsSampled: number;
  observedAt: string | null;
};

export type SentimentType = 'seller' | 'neutral' | 'buyer';

export interface MarketSentiment {
  type: SentimentType;
  label: string;
  description: string;
  avgPriceChangePct: number;
  color: string;
  bgColor: string;
}

export type TimeRange = '30d' | '60d' | '90d';

export interface DailyKPIs {
  avgPrice: number;
  /** null when there is not enough stored history to compare periods. */
  priceChangePct: number | null;
}

const RANGE_DAYS: Record<TimeRange, number> = { '30d': 30, '60d': 60, '90d': 90 };

/** Keeps only snapshots dated within the range (calendar days, not entry count). */
export function filterTrendDataByRange(trendData: DailyTrendPoint[], range: TimeRange, now: Date = new Date()): DailyTrendPoint[] {
  const cutoff = new Date(now.getTime() - RANGE_DAYS[range] * 86400000).toISOString().slice(0, 10);
  return trendData.filter(d => d.date.slice(0, 10) >= cutoff);
}

/** Expects data already filtered to the range. */
export function calculateDailyKPIs(filteredData: DailyTrendPoint[]): DailyKPIs {
  if (filteredData.length < 2) {
    return { avgPrice: filteredData[0]?.averagePrice || 0, priceChangePct: null };
  }
  const half = Math.floor(filteredData.length / 2);
  const currentPeriod = filteredData.slice(-half);
  const previousPeriod = filteredData.slice(0, half);
  const avg = (rows: DailyTrendPoint[]) => rows.reduce((sum, d) => sum + d.averagePrice, 0) / rows.length;
  const currentAvgPrice = avg(currentPeriod);
  const previousAvgPrice = avg(previousPeriod);
  return {
    avgPrice: parseFloat(currentAvgPrice.toFixed(2)),
    priceChangePct: previousAvgPrice > 0
      ? parseFloat((((currentAvgPrice - previousAvgPrice) / previousAvgPrice) * 100).toFixed(1))
      : null,
  };
}

export function calculateMarketSentiment(trendData: DailyTrendPoint[]): MarketSentiment {
  const kpis = calculateDailyKPIs(trendData);

  if (trendData.length < 7 || kpis.priceChangePct == null) {
    return {
      type: 'neutral',
      label: 'Not Enough Data',
      description: 'We need more daily price snapshots to describe how asking prices are moving.',
      avgPriceChangePct: 0,
      color: 'text-gray-600',
      bgColor: 'bg-gray-100',
    };
  }

  const pctChange = kpis.priceChangePct;

  if (pctChange > 10) {
    return {
      type: 'seller',
      label: "Seller's Market",
      description: "Average asking prices on active eBay listings are trending up.",
      avgPriceChangePct: pctChange,
      color: 'text-green-700',
      bgColor: 'bg-green-100',
    };
  } else if (pctChange < -5) {
    return {
      type: 'buyer',
      label: "Buyer's Market",
      description: "Average asking prices on active eBay listings are trending down.",
      avgPriceChangePct: pctChange,
      color: 'text-blue-700',
      bgColor: 'bg-blue-100',
    };
  } else {
    return {
      type: 'neutral',
      label: 'Stable Market',
      description: "Average asking prices on active eBay listings are relatively stable.",
      avgPriceChangePct: pctChange,
      color: 'text-gray-600',
      bgColor: 'bg-gray-100',
    };
  }
}

export interface RawMarketData {
  dataBasis?: "active_listings";
  observedAt?: string | null;
  marketMovement: {
    averageAskingPrice: number;
    listingsSampled: number;
    highestAskingPrice: number;
    lowestAskingPrice: number;
  };
  trendData: { date: string; averageAskingPrice: number }[];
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
    trendData: (raw.trendData || []).map(d => ({ date: d.date, averagePrice: d.averageAskingPrice })),
    aboveMedian: (raw.aboveMedian || []).map(toMover),
    belowMedian: (raw.belowMedian || []).map(toMover),
    activeListings: raw.activeListings || [],
    highestAskingPrice: raw.marketMovement?.highestAskingPrice ?? 0,
    lowestAskingPrice: raw.marketMovement?.lowestAskingPrice ?? 0,
    currentAvgAskingPrice: raw.marketMovement?.averageAskingPrice ?? 0,
    listingsSampled: raw.marketMovement?.listingsSampled ?? 0,
    observedAt: raw.observedAt ?? null,
  };
}

export function formatChartLabels(trendData: DailyTrendPoint[]): string[] {
  return trendData.map(d => {
    const [, month, day] = d.date.slice(0, 10).split('-').map(Number);
    return `${month}/${day}`;
  });
}

export function hasEnoughData(trendData: DailyTrendPoint[]): boolean {
  return trendData.length >= 7;
}
