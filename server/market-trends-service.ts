import { ebayBrowseApi, type MarvelTrendData } from './ebay-browse-api';
import { pool } from './db';
import { loadSnapshotHistory, maybeCatchUpSnapshot, ensureMarketTrendsSchema, type SnapshotObservation } from './market-trends-snapshot';

/**
 * Market Trends is built from ACTIVE eBay listings (Browse API asking prices),
 * not completed sales. Nothing here may be labelled as a sale. History comes
 * only from stored daily snapshots (see market-trends-snapshot.ts); missing
 * days are never filled in.
 */
export interface MarketTrendsResponse {
  dataBasis: "active_listings";
  observedAt: string | null;
  marketMovement: {
    averageAskingPrice: number;
    medianAskingPrice: number;
    listingsSampled: number;
    highestAskingPrice: number;
    lowestAskingPrice: number;
  };
  /** Stored daily snapshots within the last 90 days (real observations only; may be empty). */
  history: SnapshotObservation[];
  historyMeta: {
    validObservations: number;
    range: { from: string; to: string } | null;
    /** Older observations that recorded only an average (no median); not comparable, not charted. */
    legacyMeanOnly: number;
  };
  /** @deprecated kept for older app builds: median (or average for legacy rows) per stored snapshot. */
  trendData: { date: string; averageAskingPrice: number }[];
  /** Current listings compared with the current median asking price (not price changes over time). */
  aboveMedian: ListingVsMedian[];
  belowMedian: ListingVsMedian[];
  activeListings: {
    title: string; askingPrice: number; imageUrl?: string; itemWebUrl?: string; category?: string;
  }[];
}

export interface ListingVsMedian {
  name: string;
  askingPrice: number;
  medianAskingPrice: number;
  pctVsMedian: number;
  imageUrl?: string;
  itemUrl: string;
}

export class MarketTrendsService {
  private cache: { data: MarketTrendsResponse; timestamp: number } | null = null;
  private sample: { data: MarvelTrendData; fetchedAt: number } | null = null;
  private readonly CACHE_TTL_MS = 15 * 60 * 1000;

  /** The most recent live listing sample, reused by the daily snapshot to avoid a second eBay call. */
  recentSample = () => this.sample;

  async getMarketTrendsResponse(): Promise<MarketTrendsResponse> {
    maybeCatchUpSnapshot();
    if (this.cache && Date.now() - this.cache.timestamp < this.CACHE_TTL_MS) {
      return this.cache.data;
    }

    let listings: MarvelTrendData | null = null;
    try {
      listings = await ebayBrowseApi.fetchMarvelListingSample();
      this.sample = { data: listings, fetchedAt: Date.now() };
    } catch (error) {
      console.error('❌ Market Trends live listings unavailable:', error instanceof Error ? error.message : error);
    }
    const history = await this.history(90);
    const items = listings?.items ?? [];

    const response: MarketTrendsResponse = {
      dataBasis: "active_listings",
      observedAt: listings ? new Date().toISOString() : null,
      marketMovement: {
        averageAskingPrice: listings?.averagePrice ?? 0,
        medianAskingPrice: listings?.medianPrice ?? 0,
        listingsSampled: listings?.totalSold ?? 0,
        highestAskingPrice: listings?.highestSale ?? 0,
        lowestAskingPrice: listings?.lowestSale ?? 0,
      },
      history: history.observations,
      historyMeta: { validObservations: history.allValid, range: history.validRange, legacyMeanOnly: history.legacyMeanOnly },
      trendData: history.observations
        .filter(o => o.medianAskingPrice != null)
        .map(o => ({ date: o.date, averageAskingPrice: o.medianAskingPrice! })),
      aboveMedian: compareToMedian(items, "above"),
      belowMedian: compareToMedian(items, "below"),
      activeListings: [...items]
        .sort((a, b) => b.price - a.price)
        .slice(0, 10)
        .map(item => ({
          title: item.title, askingPrice: item.price, imageUrl: item.imageUrl,
          itemWebUrl: item.itemWebUrl, category: item.category,
        })),
    };

    // Failed live lookups are cached briefly so a quota problem isn't retried on every request.
    this.cache = { data: response, timestamp: listings ? Date.now() : Date.now() - this.CACHE_TTL_MS + 60_000 };
    return response;
  }

  private async history(days: number) {
    try {
      await ensureMarketTrendsSchema(pool);
      return await loadSnapshotHistory(pool, days);
    } catch (error) {
      console.error('Market trend history unavailable:', error instanceof Error ? error.message : error);
      return { observations: [], allValid: 0, validRange: null, legacyMeanOnly: 0, excluded: {} };
    }
  }

  async refreshCache(): Promise<void> {
    this.cache = null;
    await this.getMarketTrendsResponse();
  }
}

/**
 * Today's sampled listings compared with today's median asking price. These
 * are different cards: the percentage says how far one listing's asking price
 * is from the middle of the sample, not how any price has changed.
 */
export function compareToMedian(
  items: Array<{ title: string; price: number; imageUrl?: string; itemWebUrl: string }>,
  side: "above" | "below",
): ListingVsMedian[] {
  if (!items || items.length < 10) return [];
  const sorted = [...items].sort((a, b) => b.price - a.price);
  const asc = [...sorted].reverse().map(i => i.price);
  const mid = (asc.length - 1) / 2;
  const median = (asc[Math.floor(mid)] + asc[Math.ceil(mid)]) / 2;
  if (!(median > 0)) return [];
  const chosen = side === "above" ? sorted.slice(0, 5) : sorted.slice(-5).reverse();
  return chosen.map(item => ({
    name: item.title.length > 50 ? item.title.substring(0, 47) + '...' : item.title,
    askingPrice: Math.round(item.price * 100) / 100,
    medianAskingPrice: Math.round(median * 100) / 100,
    pctVsMedian: Math.round(((item.price - median) / median) * 1000) / 10,
    imageUrl: item.imageUrl,
    itemUrl: item.itemWebUrl,
  }));
}

export const marketTrendsService = new MarketTrendsService();
