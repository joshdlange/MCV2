import fetch from 'node-fetch';
import { reserveBrowseRequest } from './pricing/ebay-budget';
import { ebayOAuthService } from './ebay-oauth';
import { affiliateContextHeader, affiliateListingUrl } from './ebay-affiliate';

interface eBaySearchResponse {
  href: string;
  total: number;
  next?: string;
  limit: number;
  offset: number;
  itemSummaries?: eBayItemSummary[];
}

interface eBayItemSummary {
  itemId: string;
  title: string;
  price: {
    value: string;
    currency: string;
  };
  condition: string;
  conditionId: string;
  itemWebUrl: string;
  itemAffiliateWebUrl?: string;
  image?: {
    imageUrl: string;
  };
  categories?: Array<{
    categoryId: string;
    categoryName: string;
  }>;
  seller: {
    username: string;
    feedbackPercentage?: string;
    feedbackScore?: number;
  };
  itemLocation?: {
    country: string;
  };
  shippingOptions?: Array<{
    shippingCost?: {
      value: string;
      currency: string;
    };
    shippingCostType: string;
  }>;
}

export interface MarvelTrendData {
  averagePrice: number;
  /** Number of listings sampled (legacy name; these are active listings, not sales). */
  totalSold: number;
  highestSale: number;
  lowestSale: number;
  medianPrice: number;
  p25Price: number;
  p75Price: number;
  items: Array<{
    itemId?: string;
    title: string;
    price: number;
    currency: string;
    imageUrl?: string;
    /** Affiliate-attributed listing link (falls back to the plain eBay link). */
    itemWebUrl: string;
    category: string;
  }>;
}

const EMPTY_TRENDS: MarvelTrendData = {
  averagePrice: 0, totalSold: 0, highestSale: 0, lowestSale: 0,
  medianPrice: 0, p25Price: 0, p75Price: 0, items: [],
};

/** Market Trends sample query. Changing it breaks comparability with stored snapshots. */
export const MARKET_SAMPLE_METHODOLOGY = "browse:q=Marvel trading card;cat=183050;USD;sort=newlyListed;limit=200";

function quantile(sorted: number[], q: number) {
  if (!sorted.length) return 0;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos), hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

export function summarizeListingPrices(prices: number[]) {
  const sorted = prices.filter(p => p > 0).sort((a, b) => a - b);
  if (!sorted.length) return { averagePrice: 0, medianPrice: 0, p25Price: 0, p75Price: 0, highestSale: 0, lowestSale: 0, count: 0 };
  const round = (n: number) => Math.round(n * 100) / 100;
  return {
    averagePrice: sorted.reduce((a, b) => a + b, 0) / sorted.length,
    medianPrice: round(quantile(sorted, 0.5)),
    p25Price: round(quantile(sorted, 0.25)),
    p75Price: round(quantile(sorted, 0.75)),
    highestSale: sorted[sorted.length - 1],
    lowestSale: sorted[0],
    count: sorted.length,
  };
}

export class eBayBrowseApi {
  private baseUrl = 'https://api.ebay.com/buy/browse/v1';
  
  constructor() {
    console.log('eBay Browse API initialized');
  }

  /**
   * One Browse request: the newest 200 USD Marvel trading card listings.
   * Throws on quota refusal or eBay errors so callers can tell "no data"
   * from "could not ask". Listing links carry eBay Partner Network attribution.
   */
  async fetchMarvelListingSample(): Promise<MarvelTrendData> {
    const accessToken = await ebayOAuthService.getAccessToken();
    const searchParams = new URLSearchParams({
      category_ids: '183050',
      q: 'Marvel trading card',
      filter: 'priceCurrency:USD',
      limit: '200',
      sort: 'newlyListed',
    });
    const headers: Record<string, string> = {
      'Authorization': `Bearer ${accessToken}`,
      'X-EBAY-C-MARKETPLACE-ID': 'EBAY_US',
      'Accept': 'application/json',
      'Content-Type': 'application/json',
    };
    const ctx = affiliateContextHeader('market-trends');
    if (ctx) headers['X-EBAY-C-ENDUSERCTX'] = ctx;

    await reserveBrowseRequest();
    const response = await fetch(`${this.baseUrl}/item_summary/search?${searchParams}`, { headers });
    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`eBay Browse API request failed: ${response.status} ${errorText.slice(0, 200)}`);
    }
    const data = await response.json() as eBaySearchResponse;
    const items = (data.itemSummaries ?? [])
      .map(item => ({
        itemId: item.itemId,
        title: item.title,
        price: parseFloat(item.price?.value),
        currency: item.price?.currency,
        imageUrl: item.image?.imageUrl,
        itemWebUrl: affiliateListingUrl(item, 'market-trends') ?? '',
        category: item.categories?.[0]?.categoryName || 'Non-Sport Trading Card Singles',
      }))
      .filter(item => item.price > 0 && item.currency === 'USD' && item.itemWebUrl);
    const s = summarizeListingPrices(items.map(i => i.price));
    return {
      averagePrice: s.averagePrice, totalSold: s.count, highestSale: s.highestSale, lowestSale: s.lowestSale,
      medianPrice: s.medianPrice, p25Price: s.p25Price, p75Price: s.p75Price, items,
    };
  }

  /** Same as fetchMarvelListingSample but never throws (empty sample on failure). */
  async getMarvelCardTrends(): Promise<MarvelTrendData> {
    try {
      return await this.fetchMarvelListingSample();
    } catch (error) {
      console.error('❌ Error fetching Marvel card listings:', error instanceof Error ? error.message : error);
      return { ...EMPTY_TRENDS, items: [] };
    }
  }

  /**
   * Calculate percentage change between two values
   */
  calculatePercentageChange(current: number, previous: number): number {
    if (previous === 0) {
      return current > 0 ? 100 : 0;
    }
    
    return ((current - previous) / previous) * 100;
  }

  /**
   * Search for specific Marvel card using eBay Browse API
   */
  async searchMarvelCard(cardName: string, setName?: string): Promise<eBayItemSummary[]> {
    try {
      const accessToken = await ebayOAuthService.getAccessToken();
      
      let query = `${cardName} Marvel trading card`;
      if (setName) {
        query += ` ${setName}`;
      }

      const searchParams = new URLSearchParams({
        category_ids: '183050',
        q: query,
        filter: 'conditionIds:{2750|4000},price:[1..],priceCurrency:USD',
        limit: '50',
        sort: 'price'
      });

      await reserveBrowseRequest();
      const response = await fetch(`${this.baseUrl}/item_summary/search?${searchParams}`, {
        headers: {
          'Authorization': `Bearer ${accessToken}`,
          'X-EBAY-C-MARKETPLACE-ID': 'EBAY_US',
          'Accept': 'application/json'
        }
      });

      if (!response.ok) {
        throw new Error(`eBay search failed: ${response.status}`);
      }

      const data: eBaySearchResponse = await response.json();
      return data.itemSummaries || [];

    } catch (error) {
      console.error('❌ Error searching Marvel card:', error);
      return [];
    }
  }

  /**
   * Get detailed item information
   */
  async getItemDetails(itemId: string): Promise<any> {
    try {
      const accessToken = await ebayOAuthService.getAccessToken();
      
      await reserveBrowseRequest();
      const response = await fetch(`${this.baseUrl}/item/${itemId}`, {
        headers: {
          'Authorization': `Bearer ${accessToken}`,
          'X-EBAY-C-MARKETPLACE-ID': 'EBAY_US',
          'Accept': 'application/json'
        }
      });

      if (!response.ok) {
        throw new Error(`eBay item details failed: ${response.status}`);
      }

      return await response.json();

    } catch (error) {
      console.error('❌ Error getting item details:', error);
      return null;
    }
  }
}

export const ebayBrowseApi = new eBayBrowseApi();