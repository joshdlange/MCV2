import { storage } from './storage';
import { ebayBrowseApi } from './ebay-browse-api';
import { ebayMarketplaceInsights } from './ebay-marketplace-insights';
import { db } from './db';
import { sql } from 'drizzle-orm';

interface CachedMarketData {
  data: MarketTrendsResponse;
  timestamp: number;
}

/**
 * Market Trends is built from ACTIVE eBay listings (Browse API asking prices),
 * not completed sales. Nothing here may be labelled as a sale, and no
 * movement is shown unless it comes from stored daily snapshots.
 */
export interface MarketTrendsResponse {
  dataBasis: "active_listings";
  observedAt: string | null;
  marketMovement: {
    averageAskingPrice: number;
    listingsSampled: number;
    highestAskingPrice: number;
    lowestAskingPrice: number;
  };
  /** Stored daily snapshots of average asking price (real history only; may be empty). */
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

const EMPTY_RESPONSE: MarketTrendsResponse = {
  dataBasis: "active_listings", observedAt: null,
  marketMovement: { averageAskingPrice: 0, listingsSampled: 0, highestAskingPrice: 0, lowestAskingPrice: 0 },
  trendData: [], aboveMedian: [], belowMedian: [], activeListings: [],
};

export class MarketTrendsService {
  private cache: CachedMarketData | null = null;
  private readonly CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes cache

  async getMarketTrendsResponse(): Promise<MarketTrendsResponse> {
    if (this.cache && Date.now() - this.cache.timestamp < this.CACHE_TTL_MS) {
      return this.cache.data;
    }

    try {
      const listings = await ebayBrowseApi.getMarvelCardTrends();
      const observedAt = new Date().toISOString();

      const response: MarketTrendsResponse = {
        dataBasis: "active_listings",
        observedAt,
        marketMovement: {
          averageAskingPrice: listings.averagePrice,
          listingsSampled: listings.items.length,
          highestAskingPrice: listings.highestSale,
          lowestAskingPrice: listings.lowestSale,
        },
        trendData: await this.storedSnapshots(90),
        aboveMedian: compareToMedian(listings.items, "above"),
        belowMedian: compareToMedian(listings.items, "below"),
        activeListings: [...listings.items]
          .sort((a, b) => b.price - a.price)
          .slice(0, 10)
          .map(item => ({
            title: item.title, askingPrice: item.price, imageUrl: item.imageUrl,
            itemWebUrl: item.itemWebUrl, category: item.category,
          })),
      };

      this.cache = { data: response, timestamp: Date.now() };
      return response;
    } catch (error) {
      console.error('❌ Error getting market trends:', error);
      return EMPTY_RESPONSE;
    }
  }

  /** Real stored daily snapshots only. Returns [] when there is no recent history. */
  private async storedSnapshots(days: number): Promise<{ date: string; averageAskingPrice: number }[]> {
    try {
      const result: any = await db.execute(sql`
        SELECT left(date, 10) AS date, average_price::float AS avg
        FROM market_trends
        WHERE left(date, 10) >= to_char(now() - make_interval(days => ${days}), 'YYYY-MM-DD')
        ORDER BY left(date, 10)`);
      return (result.rows ?? [])
        .filter((r: any) => Number(r.avg) > 0)
        .map((r: any) => ({ date: r.date, averageAskingPrice: Number(r.avg) }));
    } catch (error) {
      console.error('Market trend history unavailable:', error);
      return [];
    }
  }

  /**
   * Force refresh the cache (useful for admin)
   */
  async refreshCache(): Promise<void> {
    this.cache = null;
    await this.getMarketTrendsResponse();
  }

  /**
   * Fetch and store market trends data for a specific date (for historical storage)
   */
  async updateMarketTrendsForDate(date: string): Promise<void> {
    console.log(`📈 Updating market trends for ${date}...`);
    
    try {
      const existingTrend = await storage.getMarketTrend(date);
      if (existingTrend) {
        console.log(`📊 Market trends already exist for ${date}`);
        return;
      }

      const trendData = await ebayBrowseApi.getMarvelCardTrends();
      
      if (trendData.totalSold === 0) {
        console.log(`⚠️ No active listings found for ${date}`);
        return;
      }

      const previousDay = new Date(date);
      previousDay.setDate(previousDay.getDate() - 1);
      const previousDayString = previousDay.toISOString().split('T')[0];
      
      const previousTrend = await storage.getMarketTrend(previousDayString);
      let percentChange = 0;
      
      if (previousTrend) {
        const previousPrice = parseFloat(previousTrend.averagePrice);
        percentChange = ebayBrowseApi.calculatePercentageChange(trendData.averagePrice, previousPrice);
      }

      const marketTrend = await storage.createMarketTrend({
        date,
        averagePrice: trendData.averagePrice.toString(),
        totalSold: trendData.totalSold,
        highestSale: trendData.highestSale.toString(),
        lowestSale: trendData.lowestSale.toString(),
        percentChange: percentChange.toString()
      });

      for (const item of trendData.items.slice(0, 20)) {
        await storage.createMarketTrendItem({
          trendId: marketTrend.id,
          title: item.title,
          price: item.price.toString(),
          currency: item.currency,
          imageUrl: item.imageUrl,
          itemWebUrl: item.itemWebUrl,
          category: item.category
        });
      }

      console.log(`✅ Market trends updated for ${date}: avg asking $${trendData.averagePrice.toFixed(2)}, ${trendData.totalSold} active listings sampled`);
      
    } catch (error) {
      console.error('❌ Error updating market trends:', error);
      throw error;
    }
  }

  /**
   * Run daily market trends update (to be called by cron job)
   */
  async runDailyUpdate(): Promise<void> {
    const today = new Date().toISOString().split('T')[0];
    await this.updateMarketTrendsForDate(today);
    // Also refresh the cache
    await this.refreshCache();
  }
}

export function compareToMedian(
  items: Array<{ title: string; price: number; imageUrl?: string; itemWebUrl: string }>,
  side: "above" | "below",
): ListingVsMedian[] {
  if (!items || items.length < 10) return [];
  const sorted = [...items].sort((a, b) => b.price - a.price);
  const median = sorted[Math.floor(sorted.length / 2)].price;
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
