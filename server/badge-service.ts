import { db } from "./db";
import { badges, userBadges, users, messages, friends, cardSets, userCollections, cards } from "../shared/schema";
import { eq, and, count, gte, lte, gt, sql } from "drizzle-orm";
import { notificationService } from "./notification-service";

const MAX_CONCURRENT_BADGE_CHECKS = 2;
let activeBadgeChecks = 0;
const pendingBadgeChecks = new Map<number, ReturnType<typeof setTimeout>>();

export class BadgeService {
  // List of curse words for Potty Mouth badge
  private readonly curseWords = [
    'damn', 'hell', 'shit', 'fuck', 'ass', 'bitch', 'crap', 'piss', 'bastard', 'bloody'
  ];

  // Check if user has already earned a badge
  async hasUserEarnedBadge(userId: number, badgeId: number): Promise<boolean> {
    const existingBadge = await db.select()
      .from(userBadges)
      .where(and(
        eq(userBadges.userId, userId),
        eq(userBadges.badgeId, badgeId)
      ))
      .limit(1);
    
    return existingBadge.length > 0;
  }

  // Transactional callers own post-commit effects. Retro awards stay out of feed backfills.
  async insertAward(tx: Pick<typeof db, "execute">, userId: number, badgeId: number, retro: boolean, christmasOnly = false) {
    const result = await tx.execute(sql`
      INSERT INTO user_badges (user_id, badge_id, retro)
      SELECT ${userId}, ${badgeId}, ${retro}
      ${christmasOnly ? sql`WHERE (clock_timestamp() AT TIME ZONE 'America/Chicago')::date IN (date '2026-12-24',date '2026-12-25')` : sql``}
      ON CONFLICT (user_id, badge_id) DO NOTHING RETURNING id`);
    return result.rows.length > 0;
  }

  // Award badge to user (uses ON CONFLICT to prevent race condition duplicates)
  async awardBadge(userId: number, badgeId: number, christmasOnly = false): Promise<boolean> {
    try {
      const inserted = await this.insertAward(db, userId, badgeId, false, christmasOnly);

      // Only log and notify if a new badge was actually inserted
      if (inserted) {
        const badge = await db.select()
          .from(badges)
          .where(eq(badges.id, badgeId))
          .limit(1);

        if (badge[0]) {
          console.log(`🏆 BADGE EARNED: User ${userId} earned "${badge[0].name}" (${badge[0].rarity})`);
          await notificationService.createBadgeNotification(userId, badge[0].name, badge[0].rarity);
          // Feed v1: badge feed event (idempotent, never throws)
          const { emitBadgeEarned } = await import('./services/feedService');
          emitBadgeEarned(userId, badge[0].id).catch(() => {});
        }
        return true;
      }
      return false;
    } catch (error) {
      // Silently handle any duplicate key errors as a safety net
      console.log(`[BADGE] Could not award badge ${badgeId} to user ${userId}: ${error}`);
      return false;
    }
  }

  // Get badge by name
  async getBadgeByName(name: string) {
    const badge = await db.select()
      .from(badges)
      .where(eq(badges.name, name))
      .limit(1);
    
    return badge[0] || null;
  }

  // 1. Potty Mouth - Check message for curse words
  async checkPottyMouth(userId: number, messageContent: string): Promise<void> {
    const badge = await this.getBadgeByName('Potty Mouth');
    if (!badge) return;

    const containsCurseWord = this.curseWords.some(word => 
      messageContent.toLowerCase().includes(word.toLowerCase())
    );

    if (containsCurseWord) {
      await this.awardBadge(userId, badge.id);
    }
  }

  // 2. Loyalist - Check subscription payments (placeholder - would need Stripe webhook)
  async checkLoyalist(userId: number): Promise<void> {
    const badge = await this.getBadgeByName('Loyalist');
    if (!badge) return;
    
    // This would be triggered by Stripe webhook on second payment
    // For now, we'll check if user has been subscribed for 2+ months
    const user = await db.select()
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    // Loyalist = paying subscriber for 2+ months. Free-tier (SIDE_KICK) accounts
    // also carry subscriptionStatus 'active', so the plan check is required.
    // Measured from upgradedAt (when they actually started paying) when known;
    // account age is only a fallback for legacy subscribers with no record.
    if (user[0] && user[0].plan === 'SUPER_HERO' && user[0].subscriptionStatus === 'active') {
      const since = user[0].upgradedAt ?? user[0].createdAt;
      const payingFor = new Date().getTime() - new Date(since).getTime();
      const twoMonthsMs = 2 * 30 * 24 * 60 * 60 * 1000;

      if (payingFor >= twoMonthsMs) {
        await this.awardBadge(userId, badge.id);
      }
    }
  }

  // 3. Annual Avenger - Check for annual subscription (placeholder)
  async checkAnnualAvenger(userId: number): Promise<void> {
    const badge = await this.getBadgeByName('Annual Avenger');
    if (!badge) return;
    
    // This would be triggered by Stripe webhook for annual payment
    // Implementation would depend on Stripe subscription metadata
  }

  // 4. Price Checker - Check when user refreshes card price
  async checkPriceChecker(userId: number): Promise<void> {
    const badge = await this.getBadgeByName('Price Checker');
    if (!badge) return;
    
    await this.awardBadge(userId, badge.id);
  }

  // 5. Welcome Back - login after 2+ weeks inactivity.
  // Uses the PRE-login lastLogin captured by the caller (recordUserLogin runs
  // concurrently and can overwrite lastLogin before we read it, which made
  // this badge unwinnable when the update won the race).
  async checkWelcomeBack(userId: number, priorLastLogin?: Date | string | null): Promise<void> {
    if (!priorLastLogin) return; // new user or unknown — not a return from inactivity
    const badge = await this.getBadgeByName('Welcome Back');
    if (!badge) return;
    const last = new Date(priorLastLogin);
    if (isNaN(last.getTime())) return;
    const twoWeeksAgo = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000);
    if (last < twoWeeksAgo) {
      await this.awardBadge(userId, badge.id);
    }
  }

  // 5b. I'll Never Leave You Again - login after 30+ days away.
  // Uses the PRE-login lastLogin captured by the caller (before
  // recordUserLogin updates it) to avoid the read-after-update race.
  async checkNeverLeaveYouAgain(userId: number, priorLastLogin?: Date | string | null): Promise<void> {
    if (!priorLastLogin) return; // new user or unknown — never a dormant return
    const badge = await this.getBadgeByName("I'll Never Leave You Again");
    if (!badge) return;
    const last = new Date(priorLastLogin);
    if (isNaN(last.getTime())) return;
    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    if (last < thirtyDaysAgo) {
      await this.awardBadge(userId, badge.id);
    }
  }

  async checkVaultRegular(userId: number, nativeLoginCount: number) {
    if (nativeLoginCount < 4) return null;
    let badge = await this.getBadgeByName("Vault Regular");
    if (!badge) {
      // The startup seed normally runs first. This fallback closes the small
      // rolling-deploy window where a login can arrive before the seed task.
      const { seedVaultRegularBadge } = await import("./services/vaultRegularBadgeSeed");
      await seedVaultRegularBadge();
      badge = await this.getBadgeByName("Vault Regular");
    }
    if (!badge) return null;
    const awardedNow = await this.awardBadge(userId, badge.id);
    if (!awardedNow && !(await this.hasUserEarnedBadge(userId, badge.id))) {
      return null;
    }
    return badge;
  }

  // 6. Deal Maker - Check for completed trades (placeholder)
  async checkDealMaker(userId: number): Promise<void> {
    const badge = await this.getBadgeByName('Deal Maker');
    if (!badge) return;
    
    // This would be triggered when trade system is implemented
    // For now, this is a placeholder
  }

  // 7. Completionist - Check if user completed all sets from one year
  async checkCompletionist(userId: number): Promise<void> {
    const badge = await this.getBadgeByName('Completionist');
    if (!badge) return;

    // Early exit: skip expensive N+1 loop if user has fewer than 50 cards
    const userTotal = await db.select({ count: count() })
      .from(userCollections)
      .where(eq(userCollections.userId, userId));
    if (Number(userTotal[0].count) < 50) return;

    // Also skip if already earned
    if (await this.hasUserEarnedBadge(userId, badge.id)) return;

    // Get all years that have card sets with valid totalCards > 0
    const years = await db.select({ year: cardSets.year })
      .from(cardSets)
      .where(gt(cardSets.totalCards, 0))
      .groupBy(cardSets.year);

    for (const yearData of years) {
      const year = yearData.year;
      
      // Get all sets from this year that have valid totalCards
      const setsFromYear = await db.select()
        .from(cardSets)
        .where(and(
          eq(cardSets.year, year),
          gt(cardSets.totalCards, 0)
        ));

      // Must have at least one set to complete
      if (setsFromYear.length === 0) continue;

      // Check if user has completed all sets from this year
      let yearCompleted = true;
      let totalCardsCollected = 0;
      
      for (const set of setsFromYear) {
        const userCardsInSet = await db.select({ count: count() })
          .from(userCollections)
          .innerJoin(cards, eq(userCollections.cardId, cards.id))
          .where(and(
            eq(userCollections.userId, userId),
            eq(cards.setId, set.id)
          ));

        const userCount = Number(userCardsInSet[0].count);
        totalCardsCollected += userCount;
        
        // User must have at least as many cards as the set requires
        if (userCount < set.totalCards) {
          yearCompleted = false;
          break;
        }
      }

      // Only award if user actually has cards (not just comparing 0 to 0)
      if (yearCompleted && totalCardsCollected > 0) {
        await this.awardBadge(userId, badge.id);
        return;
      }
    }
  }

  // 8. Hall of Fame - Top 10 largest collections by card count
  async checkHallOfFame(userId: number): Promise<void> {
    const badge = await this.getBadgeByName('Hall of Fame');
    if (!badge) return;

    // Get top 10 users by collection count (distinct from Top 10 Collector which uses XP)
    const topUsers = await db.select({
      userId: userCollections.userId,
      count: count(userCollections.id)
    })
    .from(userCollections)
    .groupBy(userCollections.userId)
    .orderBy(sql`count(${userCollections.id}) DESC`)
    .limit(10);

    const isInTop10 = topUsers.some(user => user.userId === userId);
    if (isInTop10) {
      await this.awardBadge(userId, badge.id);
    }
  }

  // 9. Chatty Cathy - Check if user sent 500+ messages
  async checkChattyCathy(userId: number): Promise<void> {
    const badge = await this.getBadgeByName('Chatty Cathy');
    if (!badge) return;

    const messageCount = await db.select({ count: count() })
      .from(messages)
      .where(eq(messages.senderId, userId));

    if (messageCount[0].count >= 500) {
      await this.awardBadge(userId, badge.id);
    }
  }

  // 10. Friendship is Magic - Check if user has 5+ friends for 3+ months
  async checkFriendshipIsMagic(userId: number): Promise<void> {
    const badge = await this.getBadgeByName('Friendship is Magic');
    if (!badge) return;

    // Unified model: friendships ≥3 months old = mutual follows where both
    // follow rows were created at least 3 months ago.
    const res = await db.execute(sql`
      SELECT COUNT(*) AS count
      FROM follows f1
      JOIN follows f2
        ON f2.follower_user_id = f1.following_user_id
       AND f2.following_user_id = f1.follower_user_id
      WHERE f1.follower_user_id = ${userId}
        AND f1.created_at <= NOW() - INTERVAL '3 months'
        AND f2.created_at <= NOW() - INTERVAL '3 months'
    `);
    const friendCount = Number(((res as any).rows?.[0] ?? {}).count ?? 0);

    if (friendCount >= 5) {
      await this.awardBadge(userId, badge.id);
    }
  }

  // 11. Nightcrawler - Check 7 consecutive midnight logins
  async checkNightcrawler(userId: number): Promise<void> {
    const badge = await this.getBadgeByName('Nightcrawler');
    if (!badge) return;

    // This would require tracking login times and checking for midnight logins
    // For now, this is a placeholder that would need more detailed login tracking
    
    const user = await db.select()
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    if (user[0] && user[0].loginStreak >= 7) {
      // Additional logic would be needed to verify these were midnight logins.
      // Simplified implementation; hour checked in US Eastern (the app's home
      // timezone, same as Night Owl) — the server runs in UTC, so a raw
      // getHours() would award this to afternoon collectors.
      const hour = Number(new Intl.DateTimeFormat('en-US', { hour: 'numeric', hour12: false, timeZone: 'America/New_York' }).format(new Date()));
      if (hour >= 0 && hour < 6) {
        await this.awardBadge(userId, badge.id);
      }
    }
  }

  // Count fully-completed sets for a user (distinct owned cards >= set's totalCards, totalCards > 0)
  private async countCompletedSets(userId: number): Promise<number> {
    const result = await db.execute(sql`
      SELECT COUNT(*)::int AS completed FROM (
        SELECT c.set_id
        FROM user_collections uc
        JOIN cards c ON c.id = uc.card_id
        JOIN card_sets cs ON cs.id = c.set_id
        WHERE uc.user_id = ${userId} AND cs.total_cards > 0
        GROUP BY c.set_id, cs.total_cards
        HAVING COUNT(DISTINCT uc.card_id) >= cs.total_cards
      ) t
    `);
    return Number((result.rows[0] as any)?.completed ?? 0);
  }

  // Insert Hunter - Collected 10 insert cards
  async checkInsertHunter(userId: number): Promise<void> {
    const badge = await this.getBadgeByName('Insert Hunter');
    if (!badge) return;
    if (await this.hasUserEarnedBadge(userId, badge.id)) return;

    const insertCount = await db.select({ count: count() })
      .from(userCollections)
      .innerJoin(cards, eq(userCollections.cardId, cards.id))
      .where(and(eq(userCollections.userId, userId), eq(cards.isInsert, true)));

    if (Number(insertCount[0].count) >= 10) {
      await this.awardBadge(userId, badge.id);
    }
  }

  // Set Completer (1 full set) + Master Collector (5 full sets) — computed
  // together so the completed-sets query runs at most once per check cycle.
  async checkSetCompletionBadges(userId: number): Promise<void> {
    const setCompleter = await this.getBadgeByName('Set Completer');
    const masterCollector = await this.getBadgeByName('Master Collector');
    const needsSetCompleter = setCompleter && !(await this.hasUserEarnedBadge(userId, setCompleter.id));
    const needsMasterCollector = masterCollector && !(await this.hasUserEarnedBadge(userId, masterCollector.id));
    if (!needsSetCompleter && !needsMasterCollector) return;

    const completed = await this.countCompletedSets(userId);
    if (needsSetCompleter && completed >= 1) {
      await this.awardBadge(userId, setCompleter.id);
    }
    if (needsMasterCollector && completed >= 5) {
      await this.awardBadge(userId, masterCollector.id);
    }
  }

  // Speed Collector - Added 50 cards in a single day
  async checkSpeedCollector(userId: number): Promise<void> {
    const badge = await this.getBadgeByName('Speed Collector');
    if (!badge) return;
    if (await this.hasUserEarnedBadge(userId, badge.id)) return;

    const result = await db.execute(sql`
      SELECT COALESCE(MAX(cnt), 0)::int AS max_day FROM (
        SELECT COUNT(*) AS cnt FROM user_collections
        WHERE user_id = ${userId}
        GROUP BY acquired_date::date
      ) t
    `);
    if (Number((result.rows[0] as any)?.max_day ?? 0) >= 50) {
      await this.awardBadge(userId, badge.id);
    }
  }

  // Curator - Added personal notes to 50 cards
  async checkCurator(userId: number): Promise<void> {
    const badge = await this.getBadgeByName('Curator');
    if (!badge) return;
    if (await this.hasUserEarnedBadge(userId, badge.id)) return;

    const result = await db.execute(sql`
      SELECT COUNT(*)::int AS noted FROM user_collections
      WHERE user_id = ${userId} AND notes IS NOT NULL AND btrim(notes) != ''
    `);
    if (Number((result.rows[0] as any)?.noted ?? 0) >= 50) {
      await this.awardBadge(userId, badge.id);
    }
  }

  // Historian - Documented details for 100 cards
  async checkHistorian(userId: number): Promise<void> {
    const badge = await this.getBadgeByName('Historian');
    if (!badge) return;
    if (await this.hasUserEarnedBadge(userId, badge.id)) return;

    const result = await db.execute(sql`
      SELECT COUNT(*)::int AS noted FROM user_collections
      WHERE user_id = ${userId} AND notes IS NOT NULL AND btrim(notes) != ''
    `);
    if (Number((result.rows[0] as any)?.noted ?? 0) >= 100) {
      await this.awardBadge(userId, badge.id);
    }
  }

  // Night Owl - Active between midnight and 6 AM (US Eastern, the app's home timezone)
  async checkNightOwl(userId: number): Promise<void> {
    const badge = await this.getBadgeByName('Night Owl');
    if (!badge) return;

    const hour = Number(new Intl.DateTimeFormat('en-US', { hour: 'numeric', hour12: false, timeZone: 'America/New_York' }).format(new Date()));
    if (hour >= 0 && hour < 6) {
      await this.awardBadge(userId, badge.id);
    }
  }

  // Binder Builder (1 PC binder) + Binder Boss (5 PC binders)
  async checkBinderBadges(userId: number): Promise<void> {
    const builder = await this.getBadgeByName('Binder Builder');
    const boss = await this.getBadgeByName('Binder Boss');
    const needsBuilder = builder && !(await this.hasUserEarnedBadge(userId, builder.id));
    const needsBoss = boss && !(await this.hasUserEarnedBadge(userId, boss.id));
    if (!needsBuilder && !needsBoss) return;

    const result = await db.execute(sql`SELECT COUNT(*)::int AS n FROM pc_binders WHERE user_id = ${userId}`);
    const binderCount = Number((result.rows[0] as any)?.n ?? 0);

    if (needsBuilder && binderCount >= 1) {
      await this.awardBadge(userId, builder.id);
    }
    if (needsBoss && binderCount >= 5) {
      await this.awardBadge(userId, boss.id);
    }
  }

  async checkBadgesOnBinderChange(userId: number): Promise<void> {
    await this.checkBinderBadges(userId);
  }

  // Run all retroactive badge checks for a user
  async runRetroactiveBadgeChecks(userId: number): Promise<void> {
    // Collection badges
    await this.checkRookieCollector(userId);
    await this.checkHundredClub(userId);
    await this.checkVaultGuardian(userId);
    await this.checkCompletionist(userId);
    await this.checkHallOfFame(userId);
    await this.checkInsertHunter(userId);
    await this.checkSetCompletionBadges(userId);
    await this.checkSpeedCollector(userId);
    await this.checkCurator(userId);
    await this.checkHistorian(userId);
    await this.checkBinderBadges(userId);
    // Friend badges
    await this.checkFriendlyFace(userId);
    await this.checkSquadAssembled(userId);
    await this.checkFriendshipIsMagic(userId);
    // Message badges
    await this.checkChatterbox(userId);
    await this.checkChattyCathy(userId);
    // Login badges
    await this.check7DayStreak(userId);
    await this.checkNightcrawler(userId);
    await this.checkLoyalist(userId);
  }

  // Run badge checks when user performs specific actions
  async checkBadgesOnMessage(userId: number, messageContent: string): Promise<void> {
    await this.checkPottyMouth(userId, messageContent);
    await this.checkChatterbox(userId);
    await this.checkChattyCathy(userId);
  }

  async checkBadgesOnLogin(userId: number, priorLastLogin?: Date | string | null): Promise<void> {
    await this.checkWelcomeBack(userId, priorLastLogin);
    await this.checkNeverLeaveYouAgain(userId, priorLastLogin);
    await this.checkNightcrawler(userId);
    await this.check7DayStreak(userId);
    await this.checkNightOwl(userId);
  }

  async checkBadgesOnPriceRefresh(userId: number): Promise<void> {
    await this.checkPriceChecker(userId);
  }

  async checkBadgesOnCollectionChange(userId: number): Promise<void> {
    // Debounce: cancel any pending check for this user and schedule a new one
    const existing = pendingBadgeChecks.get(userId);
    if (existing) clearTimeout(existing);

    return new Promise((resolve) => {
      const timer = setTimeout(async () => {
        pendingBadgeChecks.delete(userId);

        // Concurrency guard: drop if too many checks already running
        if (activeBadgeChecks >= MAX_CONCURRENT_BADGE_CHECKS) {
          resolve();
          return;
        }

        activeBadgeChecks++;
        try {
          await this.checkCollectionCountBadges(userId);
          await this.checkCompletionist(userId);
          await this.checkHallOfFame(userId);
          await this.checkInsertHunter(userId);
          await this.checkSetCompletionBadges(userId);
          await this.checkSpeedCollector(userId);
          await this.checkCurator(userId);
          await this.checkHistorian(userId);
        } finally {
          activeBadgeChecks--;
          resolve();
        }
      }, 5000); // 5-second debounce window

      pendingBadgeChecks.set(userId, timer);
    });
  }

  // All collection-count threshold badges in one pass (single count query).
  // Keep this list in sync with the seeded collection_count badges.
  async checkCollectionCountBadges(userId: number): Promise<void> {
    const thresholds: [string, number][] = [
      ['Rookie Collector', 1],
      ['Round 50', 50],
      ['Hundred Club', 100],
      ['Round 250', 250],
      ['No Longer a Sidekick', 500],
      ['Vault Guardian', 1000],
    ];
    const collectionCount = await db.select({ count: count() })
      .from(userCollections)
      .where(eq(userCollections.userId, userId));
    const n = Number(collectionCount[0].count);
    for (const [name, value] of thresholds) {
      if (n < value) continue;
      const badge = await this.getBadgeByName(name);
      if (!badge) {
        console.log(`[BADGE] ${name} badge not found in database`);
        continue;
      }
      await this.awardBadge(userId, badge.id);
    }
  }

  // Rookie Collector - First card added to collection
  async checkRookieCollector(userId: number): Promise<void> {
    const badge = await this.getBadgeByName('Rookie Collector');
    if (!badge) {
      console.log('[BADGE] Rookie Collector badge not found in database');
      return;
    }

    const collectionCount = await db.select({ count: count() })
      .from(userCollections)
      .where(eq(userCollections.userId, userId));

    if (Number(collectionCount[0].count) >= 1) {
      console.log(`[BADGE] User ${userId} has ${collectionCount[0].count} cards, awarding Rookie Collector`);
      await this.awardBadge(userId, badge.id);
    }
  }

  // Hundred Club - 100 cards added
  async checkHundredClub(userId: number): Promise<void> {
    const badge = await this.getBadgeByName('Hundred Club');
    if (!badge) return;

    const collectionCount = await db.select({ count: count() })
      .from(userCollections)
      .where(eq(userCollections.userId, userId));

    if (Number(collectionCount[0].count) >= 100) {
      await this.awardBadge(userId, badge.id);
    }
  }

  // Vault Guardian - 1000 cards added
  async checkVaultGuardian(userId: number): Promise<void> {
    const badge = await this.getBadgeByName('Vault Guardian');
    if (!badge) return;

    const collectionCount = await db.select({ count: count() })
      .from(userCollections)
      .where(eq(userCollections.userId, userId));

    if (Number(collectionCount[0].count) >= 1000) {
      await this.awardBadge(userId, badge.id);
    }
  }

  async checkBadgesOnFriendChange(userId: number): Promise<void> {
    await this.checkFriendlyFace(userId);
    await this.checkSquadAssembled(userId);
    await this.checkFriendshipIsMagic(userId);
  }

  // Unified model: friends = mutual follows
  private async getMutualFollowCount(userId: number): Promise<number> {
    const { getFriendIds } = await import('./services/followService');
    return (await getFriendIds(userId)).length;
  }

  // Friendly Face - First friend added
  async checkFriendlyFace(userId: number): Promise<void> {
    const badge = await this.getBadgeByName('Friendly Face');
    if (!badge) return;

    if ((await this.getMutualFollowCount(userId)) >= 1) {
      await this.awardBadge(userId, badge.id);
    }
  }

  // Squad Assembled - 10 friends
  async checkSquadAssembled(userId: number): Promise<void> {
    const badge = await this.getBadgeByName('Squad Assembled');
    if (!badge) return;

    if ((await this.getMutualFollowCount(userId)) >= 10) {
      await this.awardBadge(userId, badge.id);
    }
  }

  // Chatterbox - First message sent
  async checkChatterbox(userId: number): Promise<void> {
    const badge = await this.getBadgeByName('Chatterbox');
    if (!badge) return;

    const messageCount = await db.select({ count: count() })
      .from(messages)
      .where(eq(messages.senderId, userId));

    if (Number(messageCount[0].count) >= 1) {
      await this.awardBadge(userId, badge.id);
    }
  }

  // 7-Day Streak - Login streak check
  async check7DayStreak(userId: number): Promise<void> {
    const badge = await this.getBadgeByName('7-Day Streak');
    if (!badge) return;

    const user = await db.select()
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    if (user[0] && user[0].loginStreak >= 7) {
      await this.awardBadge(userId, badge.id);
    }
  }

  // 12. First Listing - Award when user lists their first item on marketplace
  async checkFirstListing(userId: number): Promise<void> {
    const badge = await this.getBadgeByName('First Listing');
    if (!badge) return;
    
    await this.awardBadge(userId, badge.id);
  }

  // 13. First Sale - Award when user completes their first sale on marketplace
  async checkFirstSale(userId: number): Promise<void> {
    const badge = await this.getBadgeByName('First Sale');
    if (!badge) return;
    
    await this.awardBadge(userId, badge.id);
  }

  // Contributor - 3+ approved card image uploads. Counts approved rows itself
  // so every call site stays consistent with the badge's definition.
  async checkContributor(userId: number): Promise<void> {
    const badge = await this.getBadgeByName('Contributor');
    if (!badge) return;
    if (await this.hasUserEarnedBadge(userId, badge.id)) return;

    const result = await db.execute(sql`
      SELECT COUNT(*)::int AS n FROM pending_card_images
      WHERE user_id = ${userId} AND status = 'approved'
    `);
    if (Number((result.rows[0] as any)?.n ?? 0) >= 3) {
      await this.awardBadge(userId, badge.id);
    }
  }

  // Badge checks for marketplace actions
  async checkBadgesOnMarketplaceListing(userId: number): Promise<void> {
    await this.checkFirstListing(userId);
  }

  async checkBadgesOnMarketplaceSale(userId: number): Promise<void> {
    await this.checkFirstSale(userId);
  }
}

export const badgeService = new BadgeService();