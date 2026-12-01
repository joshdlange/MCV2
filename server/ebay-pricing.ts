import { db, pool } from "./db";
import { randomUUID } from "node:crypto";
import { ebayRequestContext, reserveBrowseRequest } from "./pricing/ebay-budget";
import { describeDbError, runExclusiveJob } from "./jobs/exclusiveJob";
import {
  emptyCounters, ensurePricingStateSchema, finishRunRecord, markInvalidationRestored, missingPricingIdentity, nightlyConfig,
  recordAttempt, selectNightlyCandidates, startRunRecord, type PricingOutcome, type RunCounters,
} from "./pricing/pricing-state";
import { cards, cardPriceCache, cardSets } from "../shared/schema";
import { eq, and, lt, or, isNull, isNotNull, asc, sql } from "drizzle-orm";
import { ebayOAuthService } from './ebay-oauth';
import { CronJob } from 'cron';
import type { PricingCard } from "./pricing/soldgraph-matching";
import { ACTIVE_SEARCH_FILTER, EBAY_ACTIVE_METHOD, analyzeActiveListings, buildActiveQueries, type BrowseItem } from "./pricing/ebay-active-matching";

export class EbayPricingService {
  private readonly appId: string;
  private readonly browseApiUrl = 'https://api.ebay.com/buy/browse/v1';
  private lastRequestTime: number = 0;
  private readonly minRequestInterval = 3000; // 3 seconds between requests
  private requestCount: number = 0;
  private totalRequestCount: number = 0; // lifetime counter (never reset) — used for per-run call budgets
  private readonly maxRequestsPerHour = 70; // Increased limit but stay under eBay's limits
  private hourlyLimitOverride: number | null = null; // Temporarily raised during the nightly backfill window
  private hourlyResetTime: number = Date.now() + (60 * 60 * 1000); // Reset every hour
  private failedRequests: Set<number> = new Set(); // Track failed card IDs for retry
  
  constructor() {
    // Use production keys if available, otherwise fall back to sandbox
    this.appId = process.env.EBAY_APP_ID_PROD || process.env.EBAY_APP_ID || '';
    if (!this.appId) {
      throw new Error('EBAY_APP_ID_PROD or EBAY_APP_ID environment variable is required');
    }
    console.log('eBay Pricing Service initialized with:', this.appId.startsWith('JoshLan') ? 'PRODUCTION' : 'SANDBOX', 'credentials');
  }

  /**
   * Check and enforce hourly rate limits
   */
  private canMakeRequest(): boolean {
    const now = Date.now();
    
    // Reset hourly counter if needed
    if (now > this.hourlyResetTime) {
      this.requestCount = 0;
      this.hourlyResetTime = now + (60 * 60 * 1000);
      console.log('eBay API rate limit counter reset');
    }
    
    return this.requestCount < (this.hourlyLimitOverride ?? this.maxRequestsPerHour);
  }

  /**
   * Temporarily raise (or restore) the hourly request ceiling.
   * Used only by the nightly backfill, which does its own gentle pacing.
   */
  setHourlyLimitOverride(limit: number | null): void {
    this.hourlyLimitOverride = limit;
  }

  /**
   * Rate limiting helper to prevent hitting eBay API limits
   */
  private async waitForRateLimit(): Promise<void> {
    const now = Date.now();
    const timeSinceLastRequest = now - this.lastRequestTime;
    
    if (timeSinceLastRequest < this.minRequestInterval) {
      const waitTime = this.minRequestInterval - timeSinceLastRequest;
      console.log(`Rate limiting: waiting ${waitTime}ms before next eBay API call`);
      await new Promise(resolve => setTimeout(resolve, waitTime));
    }
    
    this.lastRequestTime = Date.now();
    this.requestCount++;
    this.totalRequestCount++;
  }

  /** Lifetime outbound-request counter, for measuring API calls used by a batch run */
  getTotalRequestCount(): number {
    return this.totalRequestCount;
  }

  /**
   * Exponential backoff retry helper
   */
  private async retryWithExponentialBackoff<T>(
    operation: () => Promise<T>,
    maxRetries: number = 3,
    baseDelay: number = 2000
  ): Promise<T> {
    let lastError: Error | null = null;
    
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        return await operation();
      } catch (error) {
        lastError = error as Error;
        
        if (attempt === maxRetries) {
          console.error(`Operation failed after ${maxRetries + 1} attempts:`, lastError.message);
          throw lastError;
        }
        
        const delay = baseDelay * Math.pow(2, attempt); // 2s, 4s, 8s
        console.warn(`Attempt ${attempt + 1} failed, retrying in ${delay}ms:`, lastError.message);
        await new Promise(resolve => setTimeout(resolve, delay));
      }
    }
    
    throw lastError;
  }

  /**
   * One eBay Browse search for active listings. Exactly one outbound call per
   * invocation (no hidden duplicate retry); every call is reserved through the
   * shared quota guard and counted toward per-run budgets.
   */
  async searchActiveListings(query: string): Promise<{ items: BrowseItem[]; total: number }> {
    const accessToken = await ebayOAuthService.getAccessToken();
    const params = new URLSearchParams({
      q: query,
      category_ids: '183050', // Non-Sport Trading Card Singles
      filter: ACTIVE_SEARCH_FILTER,
      limit: '50',
    });
    const url = `${this.browseApiUrl}/item_summary/search?${params.toString()}`;
    await reserveBrowseRequest();
    this.totalRequestCount++;
    const response = await fetch(url, {
      method: 'GET',
      headers: {
        'Authorization': `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
        'X-EBAY-C-MARKETPLACE-ID': 'EBAY_US',
      },
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) {
      const body = await response.text().catch(() => '');
      if (response.status === 401) ebayOAuthService.resetToken();
      if (response.status === 429) throw new Error('Rate limit exceeded');
      throw new Error(`Browse API Error: ${response.status} ${body.slice(0, 200)}`);
    }
    const data = await response.json();
    return { items: Array.isArray(data.itemSummaries) ? data.itemSummaries : [], total: Number(data.total) || 0 };
  }

  /** Card identity used by the shared matching rules. */
  async loadPricingCard(cardId: number): Promise<PricingCard | null> {
    const { rows } = await pool.query(`SELECT c.id,c.name,c.card_number AS "cardNumber",s.year,
      m.name AS parent,s.name AS subset,c.variation,
      ARRAY(SELECT DISTINCT s2.name FROM cards c2 JOIN card_sets s2 ON s2.id=c2.set_id
        WHERE s2.main_set_id=s.main_set_id AND c2.name=c.name AND c2.card_number=c.card_number
        AND c2.id<>c.id AND c2.archived_at IS NULL) AS siblings
      FROM cards c JOIN card_sets s ON s.id=c.set_id JOIN main_sets m ON m.id=s.main_set_id
      WHERE c.id=$1 AND c.archived_at IS NULL`, [cardId]);
    return rows[0] ?? null;
  }

  /**
   * Bounded active-listing valuation: the primary query, plus the broader
   * fallback only when the primary produced fewer than three usable fixed-price
   * listings. At most two Browse calls per card.
   */
  async priceFromActiveListings(card: PricingCard, search = (q: string) => this.searchActiveListings(q)) {
    const queries = buildActiveQueries(card);
    const attempted: string[] = [];
    const items: BrowseItem[] = [];
    let analysis = analyzeActiveListings(card, []);
    for (const query of queries) {
      attempted.push(query);
      const page = await search(query);
      items.push(...page.items);
      analysis = analyzeActiveListings(card, items); // duplicates across queries are removed by item ID
      if (analysis.usableCount >= 3) break;
    }
    return { queries: attempted, analysis };
  }

  /**
   * Get cached price as fallback when API fails
   */
  private async getCachedPriceAsFallback(cardId: number): Promise<{ avgPrice: number; salesCount: number; lastFetched: Date } | null> {
    try {
      const [cachedPrice] = await db
        .select()
        .from(cardPriceCache)
        .where(eq(cardPriceCache.cardId, cardId))
        .limit(1);

      if (cachedPrice) {
        console.log(`Using cached price as fallback for card ${cardId}`);
        return {
          avgPrice: parseFloat(cachedPrice.avgPrice || '0'),
          salesCount: cachedPrice.salesCount || 0,
          lastFetched: cachedPrice.lastFetched
        };
      }
    } catch (error) {
      console.error(`Error getting cached price for card ${cardId}:`, error);
    }
    
    return null;
  }

  /**
   * Check if price cache is stale (older than 24 hours)
   */
  public isCacheStale(lastFetched: Date): boolean {
    const twentyFourHoursAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
    return lastFetched < twentyFourHoursAgo;
  }

  /**
   * Check if we should skip API call due to rate limits
   */
  private shouldSkipApiCall(): boolean {
    return !this.canMakeRequest();
  }

  /**
   * Get or fetch pricing for a specific card with improved error handling
   */
  async getCardPricing(cardId: number): Promise<{ avgPrice: number; salesCount: number; lastFetched: Date } | null> {
    try {
      // Check if we have cached data
      const [cachedPrice] = await db
        .select()
        .from(cardPriceCache)
        .where(eq(cardPriceCache.cardId, cardId))
        .limit(1);

      // If we have cached data, return it immediately (don't auto-refresh)
      if (cachedPrice) {
        console.log(`Using cached price for card ${cardId} - cached on ${cachedPrice.lastFetched}`);
        return {
          avgPrice: parseFloat(cachedPrice.avgPrice || '0'),
          salesCount: cachedPrice.salesCount || 0,
          lastFetched: cachedPrice.lastFetched
        };
      }

      // Only fetch fresh data if no cache exists AND we can make API calls
      if (!cachedPrice && this.canMakeRequest()) {
        console.log(`No cached data found for card ${cardId} - fetching fresh pricing`);
        return await this.fetchAndCacheCardPricing(cardId);
      }

      // If no cache and can't make API call, return null
      if (!cachedPrice && this.shouldSkipApiCall()) {
        console.log(`No cached data for card ${cardId} and rate limit reached`);
        return null;
      }

      // Fallback - should not reach here
      return null;

    } catch (error) {
      console.error(`Error getting pricing for card ${cardId}:`, error);
      this.failedRequests.add(cardId);
      // Try to return cached data as fallback
      return await this.getCachedPriceAsFallback(cardId);
    }
  }

  /**
   * Force refresh pricing data bypassing cache and rate limits (for user-triggered refresh)
   */
  async forceRefreshCardPricing(cardId: number): ReturnType<EbayPricingService['fetchAndCacheCardPricing']> {
    console.log(`🔄 Force refreshing pricing for card ${cardId} - bypassing cache and rate limits`);
    console.log(`📊 Current rate limit status: ${this.requestCount}/${this.maxRequestsPerHour} requests used`);
    
    // Temporarily reset rate limiting for user-triggered refresh
    const originalRequestCount = this.requestCount;
    const originalResetTime = this.hourlyResetTime;
    
    // Reset rate limits to allow this request
    this.requestCount = 0;
    this.hourlyResetTime = Date.now() + (60 * 60 * 1000);
    
    try {
      console.log(`✅ Rate limits temporarily reset - proceeding with eBay API call`);
      return await this.fetchAndCacheCardPricing(cardId);
    } finally {
      // Restore original rate limiting state
      this.requestCount = originalRequestCount + 1; // Count this request
      this.hourlyResetTime = originalResetTime;
      console.log(`🔄 Rate limits restored: ${this.requestCount}/${this.maxRequestsPerHour} requests used`);
    }
  }

  /**
   * Fetch fresh pricing data and update cache (asking-price median, v2)
   */
  async fetchAndCacheCardPricing(cardId: number): Promise<{ avgPrice: number; salesCount: number; lastFetched: Date; confidence?: string; method?: string; preserved?: boolean; outcome?: PricingOutcome } | null> {
    if (ebayRequestContext.getStore()?.cardId !== cardId) {
      return ebayRequestContext.run({ ...ebayRequestContext.getStore(), cardId },
        () => this.fetchAndCacheCardPricing(cardId));
    }
    const eligible = await pool.query(`SELECT c.id FROM cards c
      JOIN card_sets s ON s.id=c.set_id JOIN main_sets m ON m.id=s.main_set_id
      WHERE c.id=$1 AND c.archived_at IS NULL AND s.archived_at IS NULL AND s.is_active
      AND m.archived_at IS NULL AND m.is_active`,[cardId]);
    if (!eligible.rowCount) return null;
    try {
      const card = await this.loadPricingCard(cardId);
      if (!card) return null;
      const missing = missingPricingIdentity(card);
      if (missing) {
        // Never search on partial identity (results would be other cards); nothing is cached.
        console.log(`[eBayPricing] card ${cardId}: skipped, missing ${missing}`);
        return { avgPrice: -1, salesCount: 0, lastFetched: new Date(), outcome: 'insufficient_metadata' };
      }

      const [existing] = await db.select().from(cardPriceCache)
        .where(eq(cardPriceCache.cardId, cardId)).limit(1);
      const existingPrice = Number(existing?.avgPrice);
      const preserve = () => existing && existingPrice > 0 ? {
        avgPrice: existingPrice, salesCount: existing.salesCount || 0, lastFetched: existing.lastFetched,
        confidence: existing.confidence ?? 'estimate', method: existing.method ?? undefined, preserved: true,
      } : null;

      let result;
      try {
        result = await this.priceFromActiveListings(card);
      } catch (apiError: any) {
        const message = String(apiError?.message || apiError);
        console.error(`eBay API error for card ${cardId}:`, message);
        this.failedRequests.add(cardId);
        // A failed search never overwrites a cached value (no -1/0 writes).
        // Retry indicator only; nothing is cached.
        const outcome: PricingOutcome = ebayRequestContext.getStore()?.stop?.exhausted || /budget exhausted|quota|429/i.test(message)
          ? 'quota_exhausted' : 'provider_error';
        const kept = preserve();
        return kept ? { ...kept, outcome } : { avgPrice: -1, salesCount: 0, lastFetched: new Date(), outcome };
      }

      const { analysis, queries } = result;
      console.log(`[eBayPricing] card ${cardId}: ${queries.length} call(s), ${analysis.upstreamCount} listings, ` +
        `${analysis.usableCount} usable, median ${analysis.median ?? 'n/a'} (${analysis.confidence})`);

      if (analysis.median != null && analysis.median > 0) {
        const urls = analysis.decisions.filter(d => d.usable).map(d => d.url).filter(Boolean).slice(0, 10);
        await this.updatePriceCache(cardId, analysis.median, urls, analysis.usableCount, analysis.confidence);
        // A legitimate replacement closes any owner-approved invalidation automatically.
        await markInvalidationRestored(pool, cardId, analysis.median);
        return { avgPrice: analysis.median, salesCount: analysis.usableCount, lastFetched: new Date(),
          confidence: analysis.confidence, method: EBAY_ACTIVE_METHOD,
          outcome: analysis.confidence === 'limited' ? 'limited' : 'estimate' };
      }

      // No comparable listings: keep a valid cached value, timestamp and source untouched.
      const kept = preserve();
      if (kept) return { ...kept, outcome: 'no_match_preserved' };
      // An invalidated row stays marked (its audit copy is separate); otherwise
      // record that this card was searched (0 = no data).
      if (existing?.confidence !== 'invalidated') await this.updatePriceCache(cardId, 0, [], 0, 'none');
      return { avgPrice: 0, salesCount: 0, lastFetched: new Date(), confidence: 'none', method: EBAY_ACTIVE_METHOD, outcome: 'no_match' };
    } catch (error) {
      console.error(`Error fetching pricing for card ${cardId}:`, error);
      return null;
    }
  }

  /**
   * Helper method to update price cache in database. Every write from this
   * service is made by the current method, so the method marker is stamped.
   */
  private async updatePriceCache(cardId: number, avgPrice: number, recentSales: string[], salesCount: number, confidence: string): Promise<void> {
    const values = { avgPrice: avgPrice.toString(), recentSales, salesCount, lastFetched: new Date(),
      method: EBAY_ACTIVE_METHOD, confidence };
    const [existingCache] = await db.select({ id: cardPriceCache.id }).from(cardPriceCache)
      .where(eq(cardPriceCache.cardId, cardId)).limit(1);
    if (existingCache) {
      await db.update(cardPriceCache).set(values).where(eq(cardPriceCache.cardId, cardId));
    } else {
      await db.insert(cardPriceCache).values({ cardId, ...values });
    }
  }

  /**
   * Batch update pricing for multiple cards with improved error handling
   */
  async updatePricingForCards(cardIds: number[]): Promise<void> {
    console.log(`Starting batch pricing update for ${cardIds.length} cards...`);
    let successCount = 0;
    let failedCount = 0;
    
    for (const cardId of cardIds) {
      try {
        // Check if we can make more requests
        if (!this.canMakeRequest()) {
          console.log(`Rate limit reached after ${successCount} successful updates. Remaining cards queued for retry.`);
          // Add remaining cards to failed requests for later retry
          for (let i = cardIds.indexOf(cardId); i < cardIds.length; i++) {
            this.failedRequests.add(cardIds[i]);
          }
          break;
        }

        const result = await this.fetchAndCacheCardPricing(cardId);
        if (result) {
          successCount++;
          this.failedRequests.delete(cardId); // Remove from failed on success
        } else {
          failedCount++;
          this.failedRequests.add(cardId);
          console.log(`Failed to fetch pricing for card ${cardId}, added to retry queue`);
        }
        
        // Add small delay to respect eBay API rate limits
        await new Promise(resolve => setTimeout(resolve, 1000));
      } catch (error) {
        failedCount++;
        this.failedRequests.add(cardId);
        console.error(`Failed to update pricing for card ${cardId}:`, error);
      }
    }
    
    console.log(`Batch pricing update completed: ${successCount} successful, ${failedCount} failed`);
    console.log(`Failed requests queue size: ${this.failedRequests.size}`);
  }

  /**
   * Retry failed requests when rate limits reset
   */
  async retryFailedRequests(): Promise<void> {
    if (this.failedRequests.size === 0) {
      return;
    }

    console.log(`Retrying ${this.failedRequests.size} failed pricing requests...`);
    const failedCards = Array.from(this.failedRequests);
    
    // Clear the failed requests set to prevent duplicates
    this.failedRequests.clear();
    
    // Retry the failed requests
    await this.updatePricingForCards(failedCards);
  }

  /**
   * Update pricing for cards with stale cache data
   */
  async updateStalePricing(): Promise<void> {
    const twentyFourHoursAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
    
    const staleCards = await db
      .select({ cardId: cardPriceCache.cardId })
      .from(cardPriceCache)
      .where(lt(cardPriceCache.lastFetched, twentyFourHoursAgo));

    if (staleCards.length > 0) {
      console.log(`Found ${staleCards.length} cards with stale pricing data`);
      await this.updatePricingForCards(staleCards.map(c => c.cardId));
    }
  }

  /**
   * Get current service status and failed requests info
   */
  getServiceStatus(): {
    requestCount: number;
    maxRequestsPerHour: number;
    failedRequestsCount: number;
    canMakeRequest: boolean;
    nextResetTime: Date;
  } {
    return {
      requestCount: this.requestCount,
      maxRequestsPerHour: this.maxRequestsPerHour,
      failedRequestsCount: this.failedRequests.size,
      canMakeRequest: this.canMakeRequest(),
      nextResetTime: new Date(this.hourlyResetTime)
    };
  }
}

export const ebayPricingService = new EbayPricingService();

/**
 * Background service to auto-fetch pricing for cards without cached data
 */
export function startBackgroundPricingFetch() {
  console.log('Starting background pricing fetch service...');
  
  // Run every 10 minutes to check for cards needing pricing updates
  setInterval(async () => {
    try {
      // Get cards that don't have pricing data or have stale data
      const cardsNeedingPricing = await db
        .select({ cardId: cards.id })
        .from(cards)
        .leftJoin(cardPriceCache, eq(cards.id, cardPriceCache.cardId))
        .where(
          or(
            isNull(cardPriceCache.cardId), // No pricing data
            lt(cardPriceCache.lastFetched, new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)) // Older than 7 days
          )
        )
        .limit(10); // Process 10 cards at a time
      
      if (cardsNeedingPricing.length > 0) {
        console.log(`Background fetch: Found ${cardsNeedingPricing.length} cards needing pricing updates`);
        const cardIds = cardsNeedingPricing.map(c => c.cardId);
        await ebayPricingService.updatePricingForCards(cardIds);
      }
    } catch (error) {
      console.error('Background pricing fetch error:', error);
    }
  }, 10 * 60 * 1000); // Every 10 minutes
}

/**
 * Nightly owned-card-first eBay pricing (3 AM CT, after eBay's 2 AM CT daily
 * quota reset). Candidate selection, priority tiers, refresh intervals and
 * retry backoff live in server/pricing/pricing-state.ts and are configurable
 * with PRICING_* environment variables.
 *
 * Quota safety:
 * - Every Browse call goes through reserveBrowseRequest, which enforces the
 *   per-run call budget (PRICING_NIGHTLY_CALL_BUDGET, default 3,000), the
 *   rolling 24h app budget (EBAY_BROWSE_DAILY_BUDGET, 4,000) and keeps
 *   EBAY_BROWSE_SAFETY_RESERVE (1,000) of the live eBay allowance for
 *   interactive Check Value, Market Trends and admin use. Fallback searches
 *   are reserved individually, so they count.
 * - The first quota exhaustion stops the run; the card is not penalized.
 * - Background runs never touch Side Kick allowances or SoldGraph.
 * - runExclusiveJob holds a cross-instance advisory lock on a dedicated
 *   connection and aborts the run if that connection is lost.
 */
const NIGHTLY_BACKFILL_DEFAULT_LIMIT = nightlyConfig().cardLimit;
const BACKFILL_LOCK_KEY = 'nightly-pricing-backfill'; // keep stable: older instances use the same lock
// A full run is ~2,500 cards × (5s pacing + ~1-2s of eBay time) ≈ 4.5-6 hours.
// A local marker older than this no longer blocks; the database lock decides.
const NIGHTLY_BACKFILL_STALE_MS = 12 * 60 * 60 * 1000;
let nightlyBackfillActiveSince: Date | null = null;
let nightlyBackfillLastRun: { at: Date; status: string; attempted: number; succeeded: number; failed: number; apiCalls: number; stopReason?: string; counters?: RunCounters } | null = null;

export function getNightlyBackfillStatus() {
  return { running: nightlyBackfillActiveSince !== null, activeSince: nightlyBackfillActiveSince, lastRun: nightlyBackfillLastRun };
}

type FetchFn = (cardId: number) => ReturnType<EbayPricingService['fetchAndCacheCardPricing']>;

/**
 * Previously the in-process "running" flag was set before the database
 * connection was opened, outside the try/finally. When opening that
 * connection timed out (Nov 26, 2026), the flag was never cleared and every
 * later night logged "Previous run still in progress — skipping" until the
 * instance restarted. runExclusiveJob now owns the flag, the connection and
 * the cross-instance lock, and always clears/releases them.
 *
 * `options` exist for tests and simulations: a mocked fetch, a pacing
 * override and an explicit card subset. Production uses the defaults.
 */
export async function runNightlyPricingBackfill(
  maxCards: number = NIGHTLY_BACKFILL_DEFAULT_LIMIT,
  options: { fetch?: FetchFn; delayMs?: number; onlyCardIds?: number[]; callBudget?: number } = {},
): Promise<void> {
  const config = { ...nightlyConfig(), cardLimit: maxCards };
  const callBudget = options.callBudget ?? config.callBudget;
  if (!ebayRequestContext.getStore()?.runId) {
    return ebayRequestContext.run({ runId: randomUUID(), limit: callBudget, stop: { exhausted: false } },
      () => runNightlyPricingBackfill(maxCards, options));
  }
  const runId = ebayRequestContext.getStore()!.runId!;
  const fetchPrice: FetchFn = options.fetch ?? (id => ebayPricingService.fetchAndCacheCardPricing(id));
  const delayMs = options.delayMs ?? config.delayMs;
  const counters = emptyCounters();
  let stopReason: string | undefined;
  let runRecordId: number | null = null;

  const outcome = await runExclusiveJob('pricing-backfill', async (lockConnection, ctx) => {
    nightlyBackfillActiveSince = new Date();
    const callsAtStart = ebayPricingService.getTotalRequestCount();
    // Reservations are the authoritative call count (they include fallback
    // searches and work even when another code path makes the request).
    const reservedCalls = async () => Number((await pool.query(
      `SELECT count(*)::int AS n FROM ebay_browse_reservations WHERE run_id=$1`, [runId]).catch(() => ({ rows: [{ n: 0 }] }))).rows[0].n);
    try {
      await ensurePricingStateSchema(pool);
      runRecordId = await startRunRecord(pool, runId);
      const targets = await selectNightlyCandidates(lockConnection, config, { onlyCardIds: options.onlyCardIds });
      if (targets.length === 0) {
        console.log('[PricingBackfill] No cards are due for pricing — nothing to do');
        return;
      }
      const planned: Record<string, number> = {};
      for (const t of targets) planned[t.tier] = (planned[t.tier] ?? 0) + 1;
      console.log(`[PricingBackfill] Starting nightly run: ${targets.length} cards ${JSON.stringify(planned)}, budget ${callBudget} API calls`);
      // The run paces itself; the per-run reservation budget is the real quota guard.
      ebayPricingService.setHourlyLimitOverride(1200);

      for (const { cardId, tier } of targets) {
        if (ctx.signal.aborted) { stopReason = 'lock_lost'; break; }
        if (ebayRequestContext.getStore()?.stop?.exhausted) { stopReason = 'ebay_quota_exhausted'; break; }
        if (counters.providerErrors >= 10 && counters.providerErrors > counters.attempted / 4) { stopReason = 'provider_errors'; break; }
        const used = Math.max(await reservedCalls(), ebayPricingService.getTotalRequestCount() - callsAtStart);
        if (used + 2 > callBudget) { stopReason = 'call_budget'; break; } // a card may need 2 searches

        let result: Awaited<ReturnType<FetchFn>> = null;
        try {
          result = await fetchPrice(cardId);
        } catch (error) {
          console.error(`[PricingBackfill] Card ${cardId} failed:`, describeDbError(error));
          result = { avgPrice: -1, salesCount: 0, lastFetched: new Date(), outcome: 'provider_error' };
        }
        const cardOutcome: PricingOutcome = result?.outcome ?? (result == null ? 'ineligible' : 'provider_error');
        if (cardOutcome === 'quota_exhausted') { stopReason = 'ebay_quota_exhausted'; break; }
        if (cardOutcome === 'insufficient_metadata') counters.skippedMetadata++;
        else if (cardOutcome !== 'ineligible') {
          counters.attempted++;
          counters.tiers[tier] = (counters.tiers[tier] ?? 0) + 1;
        }
        if (cardOutcome === 'estimate') counters.estimates++;
        if (cardOutcome === 'limited') counters.limited++;
        if (cardOutcome === 'no_match') counters.noMatch++;
        if (cardOutcome === 'no_match_preserved') { counters.noMatch++; counters.preserved++; }
        if (cardOutcome === 'provider_error') counters.providerErrors++;
        try {
          if ((cardOutcome === 'estimate' || cardOutcome === 'limited') && tier === 'P1') {
            const r = await pool.query(`SELECT 1 FROM card_price_invalidations WHERE card_id=$1 AND restored_at > now() - interval '1 minute'`, [cardId]);
            if (r.rowCount) counters.restored++;
          }
          await recordAttempt(pool, cardId, cardOutcome, config);
        } catch (error) {
          console.error(`[PricingBackfill] Could not record outcome for card ${cardId}:`, describeDbError(error));
        }
        if ((counters.attempted + counters.skippedMetadata) % 100 === 0) {
          console.log(`[PricingBackfill] Progress: ${counters.attempted}/${targets.length} cards, ${counters.estimates + counters.limited} priced, ${counters.noMatch} no match, ${counters.providerErrors} errors`);
        }
        if (delayMs > 0 && cardOutcome !== 'insufficient_metadata') await new Promise(resolve => setTimeout(resolve, delayMs));
      }
      counters.apiCalls = Math.max(await reservedCalls(), ebayPricingService.getTotalRequestCount() - callsAtStart);
      console.log(`[PricingBackfill] Done: ${JSON.stringify(counters)}${stopReason ? `, stopped: ${stopReason}` : ''}`);
    } finally {
      ebayPricingService.setHourlyLimitOverride(null);
      nightlyBackfillActiveSince = null;
    }
  }, { pool, lockKey: BACKFILL_LOCK_KEY, staleAfterMs: NIGHTLY_BACKFILL_STALE_MS });

  if (outcome.status === 'skipped') return;
  const status = outcome.status === 'ran' ? 'completed' : `failed_${outcome.stage}`;
  if (runRecordId != null) {
    await finishRunRecord(pool, runRecordId, status, stopReason ?? null, counters)
      .catch(error => console.error('[PricingBackfill] Could not save run summary:', describeDbError(error)));
  }
  nightlyBackfillLastRun = {
    at: new Date(), status, attempted: counters.attempted,
    succeeded: counters.estimates + counters.limited, failed: counters.providerErrors,
    apiCalls: counters.apiCalls, stopReason, counters,
  };
  if (outcome.status === 'failed') {
    console.error(`[PricingBackfill] Run aborted at ${outcome.stage} after ${counters.attempted} cards; the next scheduled run will retry`);
  }
}

let nightlyBackfillCronStarted = false;

export function startNightlyPricingBackfillCron(): void {
  if (nightlyBackfillCronStarted) return;
  nightlyBackfillCronStarted = true;

  const job = new CronJob(
    '0 3 * * *', // 3:00 AM daily
    async () => {
      try {
        await runNightlyPricingBackfill();
      } catch (error) {
        console.error('[PricingBackfill] Cron error:', error);
      }
    },
    null,
    false,
    'America/Chicago'
  );
  job.start();
  console.log(`[PricingBackfill] Cron started: daily 3 AM CT, owned cards first, up to ${NIGHTLY_BACKFILL_DEFAULT_LIMIT} cards/night`);
}
