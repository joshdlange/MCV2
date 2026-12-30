import { tileBack, tileFront, visibleCard } from "./services/catalogArtwork";
import { invalidateUserById } from "./user-cache";
import { getCollectionValueSummary } from "./services/collectionValue";
import { cardNumberNaturalSortKey } from "./cardNumberSort";
import { 
  users, 
  mainSets,
  cardSets, 
  cards, 
  userCollections, 
  userWishlists,
  cardPriceCache,
  pendingCardImages,
  friends,
  messages,
  badges,
  userBadges,
  notifications,
  marketTrends,
  marketTrendItems,
  analyticsEvents,
  scanUploads,
  scanFeedback,
  type ScanUpload,
  type InsertScanUpload,
  type ScanFeedback,
  type InsertScanFeedback,
  type User, 
  type InsertUser,
  type MainSet,
  type InsertMainSet,
  type CardSet,
  type InsertCardSet,
  type Card,
  type InsertCard,
  type UserCollection,
  type InsertUserCollection,
  type UserWishlist,
  type InsertUserWishlist,
  type PendingCardImage,
  type InsertPendingCardImage,
  type CardWithSet,
  type CollectionItem,
  type WishlistItem,
  type CollectionStats,
  type Friend,
  type InsertFriend,
  type Message,
  type InsertMessage,
  type Badge,
  type InsertBadge,
  type UserBadge,
  type InsertUserBadge,
  type FriendWithUser,
  type MessageWithUsers,
  type UserWithBadges,
  type ProfileStats,
  type MarketTrend,
  type InsertMarketTrend,
  type MarketTrendItem,
  type InsertMarketTrendItem,
  type UpcomingSet,
  type InsertUpcomingSet,
  upcomingSets,
  upcomingSetInterests,
  xpEvents
} from "../shared/schema";
import { XP_PER_CARD_ADDED } from "../shared/xp";
import { db, withDatabaseRetry } from "./db";
import { awardCardAddedXp } from "./services/xpService";
import { getTableColumns, eq, ilike, and, count, sum, desc, sql, isNull, isNotNull, or, lt, gte, gt, ne, inArray } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

// Utility function to generate slugs
function generateSlug(name: string): string {
  return name
    .toLowerCase()
    .trim()
    .replace(/[^\w\s-]/g, '') // Remove special characters except spaces and hyphens
    .replace(/\s+/g, '-') // Replace spaces with hyphens
    .replace(/-+/g, '-') // Replace multiple hyphens with single hyphen
    .replace(/^-+|-+$/g, ''); // Remove leading/trailing hyphens
}

interface IStorage {
  // Users
  getUser(id: number): Promise<User | undefined>;
  getUserByFirebaseUid(firebaseUid: string): Promise<User | undefined>;
  getUserByEmail(email: string): Promise<User | undefined>;
  getUserByAppleUserId(appleUserId: string): Promise<User | undefined>;
  getUserByUsername(username: string): Promise<User | undefined>;
  createUser(insertUser: InsertUser): Promise<User>;
  getAllUsers(): Promise<User[]>;
  updateUser(id: number, insertUser: Partial<InsertUser>): Promise<User | undefined>;
  deleteUser(id: number): Promise<void>;
  recordUserLogin(firebaseUid: string): Promise<number | undefined>;
  
  // Main Sets
  getMainSets(): Promise<MainSet[]>;
  getMainSet(id: number): Promise<MainSet | undefined>;
  getMainSetBySlug(slug: string): Promise<MainSet | undefined>;
  createMainSet(insertMainSet: InsertMainSet): Promise<MainSet>;
  updateMainSet(id: number, updates: Partial<InsertMainSet>): Promise<MainSet | undefined>;
  deleteMainSet(id: number): Promise<void>;

  // Card Sets
  getCardSets(): Promise<CardSet[]>;
  getCardSet(id: number): Promise<CardSet | undefined>;
  getCardSetBySlug(slug: string): Promise<CardSet | undefined>;
  createCardSet(insertCardSet: InsertCardSet): Promise<CardSet>;
  updateCardSet(id: number, updates: Partial<InsertCardSet>): Promise<CardSet | undefined>;
  searchCardSets(query: string): Promise<CardSet[]>;
  getUnassignedCardSets(): Promise<CardSet[]>;
  
  // Cards
  getCards(filters?: { setId?: number; search?: string; rarity?: string; isInsert?: boolean }): Promise<CardWithSet[]>;
  getCard(id: number): Promise<CardWithSet | undefined>;
  getCardsBySet(setId: number): Promise<Card[]>;
  getCardBySetAndNumber(setId: number, cardNumber: string, name: string): Promise<Card | undefined>;
  createCard(insertCard: InsertCard): Promise<Card>;
  updateCard(id: number, insertCard: InsertCard): Promise<Card | undefined>;
  deleteCard(id: number): Promise<void>;
  
  // User Collections
  getUserCollection(userId: number): Promise<CollectionItem[]>;
  addToCollection(insertUserCollection: InsertUserCollection, options?: {
    incrementExisting?: boolean;
    distinctCardLimit?: number;
  }): Promise<UserCollection>;
  removeFromCollection(id: number, userId: number): Promise<boolean>;
  updateCollectionItem(id: number, updates: Partial<UserCollection>): Promise<UserCollection | undefined>;
  
  // Marketplace
  getMarketplaceItems(): Promise<CollectionItem[]>;
  
  // User Wishlists
  getUserWishlist(userId: number): Promise<WishlistItem[]>;
  addToWishlist(insertUserWishlist: InsertUserWishlist): Promise<UserWishlist>;
  removeFromWishlist(id: number, userId: number): Promise<boolean>;
  
  // Stats
  getCollectionStats(userId: number): Promise<CollectionStats>;
  getRecentCards(userId: number, limit: number): Promise<CollectionItem[]>;
  
  // Trending
  getTrendingCards(limit: number): Promise<CardWithSet[]>;
  
  // Missing Cards
  getMissingCardsInSet(userId: number, setId: number): Promise<CardWithSet[]>;
  
  // Pricing
  getCardPricing(cardId: number): Promise<{ avgPrice: number; salesCount: number; lastFetched: Date; method?: string | null; confidence?: string | null } | null>;
  updateCardPricing(cardId: number, avgPrice: number, salesCount: number, recentSales: string[]): Promise<void>;
  
  // Image Management
  getCardsWithoutImages(limit: number): Promise<CardWithSet[]>;
  
  // User-Submitted Card Images
  createPendingCardImage(data: InsertPendingCardImage): Promise<PendingCardImage>;
  getPendingCardImages(): Promise<(PendingCardImage & { user: User; card: CardWithSet })[]>;
  getPendingCardImage(id: number): Promise<PendingCardImage | undefined>;
  updatePendingCardImage(id: number, updates: Partial<PendingCardImage>): Promise<boolean>;
  getUserApprovedImageCount(userId: number): Promise<number>;
  getUserCollectionItem(userId: number, cardId: number): Promise<UserCollection | undefined>;

  // Scan to Add — matching history & feedback
  createScanUpload(data: InsertScanUpload): Promise<ScanUpload>;
  getScanUpload(id: number): Promise<ScanUpload | undefined>;
  createScanFeedback(data: InsertScanFeedback): Promise<ScanFeedback>;
  
  // Admin Functions
  clearAllData(): Promise<void>;

  // Social Features - Friends
  getFriends(userId: number): Promise<FriendWithUser[]>;
  getFriendRequests(userId: number): Promise<FriendWithUser[]>;
  sendFriendRequest(requesterId: number, recipientId: number): Promise<Friend>;
  respondToFriendRequest(friendId: number, status: "accepted" | "declined"): Promise<Friend | undefined>;
  getFriendshipStatus(userId1: number, userId2: number): Promise<Friend | undefined>;
  removeFriend(friendId: number): Promise<void>;
  
  // Friend Collections and Profiles
  canViewCollection(viewerUserId: number, targetUserId: number): Promise<boolean>;
  getFriendCollection(viewerUserId: number, friendUserId: number): Promise<CollectionItem[]>;
  getFriendWishlist(viewerUserId: number, friendUserId: number): Promise<WishlistItem[]>;
  getFriendProfile(viewerUserId: number, friendUserId: number): Promise<{ user: User; stats: ProfileStats; canViewCollection: boolean; canViewWishlist: boolean; }>;
  
  // User Search and Friend Invitations
  searchUsers(query: string, excludeUserId?: number): Promise<User[]>;

  // Social Features - Messages
  getMessages(userId1: number, userId2: number): Promise<MessageWithUsers[]>;
  sendMessage(senderId: number, recipientId: number, content: string): Promise<Message>;
  markMessageAsRead(messageId: number, recipientId?: number): Promise<void>;
  getUnreadMessageCount(userId: number): Promise<number>;
  getMessageThreads(userId: number): Promise<{ user: User; lastMessage: Message; unreadCount: number }[]>;

  // Social Features - Badges
  getBadges(): Promise<Badge[]>;
  getUserBadges(userId: number): Promise<(UserBadge & { badge: Badge })[]>;
  awardBadge(userId: number, badgeId: number): Promise<UserBadge>;
  checkAndAwardBadges(userId: number): Promise<UserBadge[]>;
  createBadge(insertBadge: InsertBadge): Promise<Badge>;

  // Social Features - Profiles
  getProfileStats(userId: number): Promise<ProfileStats>;
  updateProfileVisibility(userId: number, visibility: "public" | "friends" | "private"): Promise<void>;
  canViewProfile(viewerUserId: number, targetUserId: number): Promise<boolean>;

  // Notifications
  getUserNotifications(userId: number, limit?: number): Promise<any[]>;
  getUnreadNotificationCount(userId: number): Promise<number>;
  markNotificationAsRead(notificationId: number): Promise<void>;
  markAllNotificationsAsRead(userId: number): Promise<void>;

  // Market Trends
  createMarketTrend(insertMarketTrend: InsertMarketTrend): Promise<MarketTrend>;
  getMarketTrend(date: string): Promise<MarketTrend | undefined>;
  getLatestMarketTrend(): Promise<MarketTrend | undefined>;
  getMarketTrendHistory(days: number): Promise<MarketTrend[]>;
  createMarketTrendItem(insertMarketTrendItem: InsertMarketTrendItem): Promise<MarketTrendItem>;
  getMarketTrendItems(trendId: number): Promise<MarketTrendItem[]>;

  // Upcoming Sets
  getUpcomingSets(): Promise<UpcomingSet[]>;
  getAllUpcomingSets(): Promise<UpcomingSet[]>;
  getUpcomingSetById(id: number): Promise<UpcomingSet | undefined>;
  createUpcomingSet(setData: InsertUpcomingSet): Promise<UpcomingSet>;
  updateUpcomingSet(id: number, updates: Partial<InsertUpcomingSet>): Promise<UpcomingSet | undefined>;
  deleteUpcomingSet(id: number): Promise<void>;
  incrementSetInterest(id: number, userId: number): Promise<UpcomingSet | undefined>;
  markSetAsReleased(id: number): Promise<UpcomingSet | undefined>;

  // Analytics
  logAnalyticsEvent(data: { userId?: number; eventType: string; platform?: string; trigger?: string }): Promise<void>;
  getAdminFunnelStats(): Promise<any>;
  getUpgradeModalStats(): Promise<any>;
  getSignupsByDay(year: number, month: number): Promise<Array<{ date: string; count: number }>>;
}

export class CollectionLimitExceededError extends Error {
  readonly code = 'COLLECTION_LIMIT_REACHED';

  constructor(
    readonly currentCount: number,
    readonly limit: number,
    /** For whole-set adds: how many new cards the request needed. */
    readonly requested?: number,
  ) {
    super(`Collection limit of ${limit} reached`);
    this.name = 'CollectionLimitExceededError';
  }
}

export class DatabaseStorage implements IStorage {
  private calculateGrowthPercentage(current: number, previous: number): string {
    if (previous === 0) {
      return current > 0 ? '+100%' : '0%';
    }
    
    const growth = ((current - previous) / previous) * 100;
    const rounded = Math.round(growth * 10) / 10; // Round to 1 decimal place
    
    if (rounded > 0) {
      return `+${rounded}%`;
    } else if (rounded < 0) {
      return `${rounded}%`;
    } else {
      return '0%';
    }
  }

  async getCardPricing(cardId: number): Promise<{ avgPrice: number; salesCount: number; lastFetched: Date; method?: string | null; confidence?: string | null } | null> {
    const [pricing] = await db.select().from(cardPriceCache).where(eq(cardPriceCache.cardId, cardId));
    if (!pricing || pricing.avgPrice === null) return null;
    return {
      avgPrice: parseFloat(pricing.avgPrice),
      salesCount: pricing.salesCount || 0,
      lastFetched: pricing.lastFetched,
      method: pricing.method,
      confidence: pricing.confidence,
    };
  }

  async updateCardPricing(cardId: number, avgPrice: number, salesCount: number, recentSales: string[]): Promise<void> {
    await db.insert(cardPriceCache)
      .values({
        cardId,
        avgPrice: avgPrice.toString(),
        salesCount,
        recentSales,
        lastFetched: new Date()
      })
      .onConflictDoUpdate({
        target: cardPriceCache.cardId,
        set: {
          avgPrice: avgPrice.toString(),
          salesCount,
          recentSales,
          lastFetched: new Date()
        }
      });
  }
  async getUser(id: number): Promise<User | undefined> {
    try {
      const [user] = await db.select().from(users).where(eq(users.id, id));
      return user || undefined;
    } catch (error) {
      console.error('Error getting user:', error);
      return undefined;
    }
  }

  async getUserByFirebaseUid(firebaseUid: string): Promise<User | undefined> {
    try {
      const [user] = await db.select().from(users).where(eq(users.firebaseUid, firebaseUid));
      return user || undefined;
    } catch (error) {
      console.error('Error getting user by Firebase UID:', error);
      return undefined;
    }
  }

  async getUserByEmail(email: string): Promise<User | undefined> {
    try {
      const [user] = await db.select().from(users).where(eq(users.email, email));
      return user || undefined;
    } catch (error) {
      console.error('Error getting user by email:', error);
      return undefined;
    }
  }

  async getUserByAppleUserId(appleUserId: string): Promise<User | undefined> {
    try {
      const [user] = await db.select().from(users).where(eq(users.appleUserId, appleUserId));
      return user || undefined;
    } catch (error) {
      console.error('Error getting user by Apple user ID:', error);
      return undefined;
    }
  }

  async getUserByUsername(username: string): Promise<User | undefined> {
    try {
      const [user] = await db.select().from(users).where(eq(users.username, username));
      return user || undefined;
    } catch (error) {
      console.error('Error getting user by username:', error);
      return undefined;
    }
  }

  async createUser(insertUser: InsertUser): Promise<User> {
    const [user] = await db
      .insert(users)
      .values(insertUser)
      .returning();
    return user;
  }

  async getAllUsers(): Promise<User[]> {
    try {
      return await db.select().from(users);
    } catch (error) {
      console.error('Error getting all users:', error);
      return [];
    }
  }

  async updateUser(id: number, insertUser: Partial<InsertUser>): Promise<User | undefined> {
    try {
      const [user] = await db
        .update(users)
        .set(insertUser)
        .where(eq(users.id, id))
        .returning();
      invalidateUserById(id);
      return user || undefined;
    } catch (error) {
      console.error('Error updating user:', error);
      return undefined;
    }
  }

  async deleteUser(id: number): Promise<void> {
    try {
      invalidateUserById(id);
      await db.delete(users).where(eq(users.id, id));
    } catch (error) {
      console.error('Error deleting user:', error);
      throw new Error('Failed to delete user');
    }
  }

  async recordUserLogin(firebaseUid: string): Promise<number | undefined> {
    try {
      const now = new Date();
      const user = await this.getUserByFirebaseUid(firebaseUid);
      
      if (!user) {
        console.error('User not found for login tracking:', firebaseUid);
        return undefined;
      }

      const currentTotalLogins = user.totalLogins || 0;

      // Calculate login streak
      let newLoginStreak = 1;
      if (user.lastLogin) {
        const lastLoginDate = new Date(user.lastLogin);
        const daysDiff = Math.floor((now.getTime() - lastLoginDate.getTime()) / (1000 * 60 * 60 * 24));
        
        if (daysDiff === 1) {
          // Consecutive day login
          newLoginStreak = (user.loginStreak || 0) + 1;
        } else if (daysDiff === 0) {
          // Same day login - don't update streak or total
          newLoginStreak = user.loginStreak || 1;
          return currentTotalLogins; // Exit early to avoid updating for same-day logins
        }
        // If daysDiff > 1, streak resets to 1 (already set above)
      }

      const newTotalLogins = currentTotalLogins + 1;
      await db
        .update(users)
        .set({
          lastLogin: now,
          loginStreak: newLoginStreak,
          totalLogins: newTotalLogins
        })
        .where(eq(users.firebaseUid, firebaseUid));

      console.log(`Login tracked for user ${firebaseUid}: streak ${newLoginStreak}, total ${newTotalLogins}`);
      return newTotalLogins;
    } catch (error) {
      console.error('Error recording user login:', error);
      // Don't throw - login tracking shouldn't break authentication
      return undefined;
    }
  }

  // Main Sets methods
  async getMainSets(): Promise<MainSet[]> {
    try {
      return await db.select().from(mainSets).orderBy(desc(mainSets.createdAt));
    } catch (error) {
      console.error('Error getting main sets:', error);
      return [];
    }
  }

  async getMainSet(id: number): Promise<MainSet | undefined> {
    try {
      const [mainSet] = await db.select().from(mainSets).where(eq(mainSets.id, id));
      return mainSet || undefined;
    } catch (error) {
      console.error('Error getting main set:', error);
      return undefined;
    }
  }

  async getMainSetBySlug(slug: string): Promise<MainSet | undefined> {
    try {
      const [mainSet] = await db.select().from(mainSets).where(eq(mainSets.slug, slug));
      return mainSet || undefined;
    } catch (error) {
      console.error('Error getting main set by slug:', error);
      return undefined;
    }
  }

  async createMainSet(insertMainSet: InsertMainSet): Promise<MainSet> {
    const dataWithSlug = {
      ...insertMainSet,
      slug: generateSlug(insertMainSet.name),
      isCanonical: insertMainSet.isCanonical ?? true,
      isActive: insertMainSet.isActive ?? true,
    };
    const [mainSet] = await db.insert(mainSets).values(dataWithSlug).returning();
    return mainSet;
  }

  async updateMainSet(id: number, updates: Partial<InsertMainSet>): Promise<MainSet | undefined> {
    try {
      // If name is being updated, regenerate slug
      const updatesWithSlug = updates.name 
        ? { ...updates, slug: generateSlug(updates.name) }
        : updates;
      
      const [mainSet] = await db.update(mainSets).set(updatesWithSlug).where(eq(mainSets.id, id)).returning();
      return mainSet || undefined;
    } catch (error) {
      console.error('Error updating main set:', error);
      return undefined;
    }
  }

  async findMatchingBaseSets(mainSetName: string): Promise<CardSet[]> {
    try {
      // Look for card sets that match the main set name exactly or are very similar
      // This helps identify potential base sets for auto-assignment
      const cleanName = mainSetName.toLowerCase().trim();
      
      const matchingSets = await db
        .select()
        .from(cardSets)
        .where(
          or(
            sql`LOWER(${cardSets.name}) = ${cleanName}`,
            sql`LOWER(${cardSets.name}) LIKE ${cleanName + '%'}`,
            sql`LOWER(${cardSets.name}) LIKE ${'%' + cleanName + '%'}`
          )
        )
        .orderBy(
          // Exact matches first, then by name length (shorter = more likely to be base set)
          sql`CASE WHEN LOWER(${cardSets.name}) = ${cleanName} THEN 0 ELSE 1 END`,
          sql`LENGTH(${cardSets.name})`
        );
      
      return matchingSets;
    } catch (error) {
      console.error('Error finding matching base sets:', error);
      return [];
    }
  }

  async deleteMainSet(id: number): Promise<void> {
    try {
      await db.delete(mainSets).where(eq(mainSets.id, id));
    } catch (error) {
      console.error('Error deleting main set:', error);
      throw new Error('Failed to delete main set');
    }
  }

  async getCardSets(): Promise<CardSet[]> {
    try {
      // Catalog metadata can lag card moves/archives. Count each live card ID once,
      // independent of imagery, copies owned or repeated numbers across parallels.
      const sizes = db.select({
        setId: cards.setId,
        size: sql<number>`count(*)::int`.as('live_size'),
      }).from(cards).where(isNull(cards.archivedAt)).groupBy(cards.setId).as('sizes');
      const setsWithCounts = await db
        .select({
          id: cardSets.id,
          name: cardSets.name,
          slug: cardSets.slug,
          year: cardSets.year,
          description: cardSets.description,
          imageUrl: cardSets.imageUrl,
          totalCards: sql<number>`coalesce(${sizes.size}, 0)`,
          mainSetId: cardSets.mainSetId,
          createdAt: cardSets.createdAt
        })
        .from(cardSets)
        .leftJoin(sizes, eq(sizes.setId, cardSets.id))
        .where(and(eq(cardSets.isActive, true), isNull(cardSets.archivedAt)))
        .orderBy(desc(cardSets.year), cardSets.name);
      
      return setsWithCounts;
    } catch (error) {
      console.error('Error getting card sets:', error);
      throw error;
    }
  }

  async getUnassignedCardSets(): Promise<CardSet[]> {
    try {
      const unassignedSets = await db
        .select({
          id: cardSets.id,
          name: cardSets.name,
          slug: cardSets.slug,
          year: cardSets.year,
          description: cardSets.description,
          imageUrl: cardSets.imageUrl,
          totalCards: sql<number>`COALESCE(COUNT(${cards.id}), 0)`,
          mainSetId: cardSets.mainSetId,
          createdAt: cardSets.createdAt
        })
        .from(cardSets)
        .leftJoin(cards, eq(cardSets.id, cards.setId))
        .where(isNull(cardSets.mainSetId))
        .groupBy(cardSets.id, cardSets.name, cardSets.slug, cardSets.year, cardSets.description, cardSets.imageUrl, cardSets.mainSetId, cardSets.createdAt)
        .orderBy(desc(cardSets.year), cardSets.name);
      
      return unassignedSets;
    } catch (error) {
      console.error('Error getting unassigned card sets:', error);
      return [];
    }
  }

  async getCardSet(id: number): Promise<CardSet | undefined> {
    try {
      const [cardSet] = await db.select({
        ...getTableColumns(cardSets), totalCards: sql<number>`count(${cards.id})::int`,
      }).from(cardSets)
        .leftJoin(cards, and(eq(cards.setId, cardSets.id), isNull(cards.archivedAt)))
        .where(eq(cardSets.id, id)).groupBy(cardSets.id);
      return cardSet || undefined;
    } catch (error) {
      console.error('Error getting card set:', error);
      return undefined;
    }
  }

  async getCardSetBySlug(slug: string): Promise<CardSet | undefined> {
    try {
      const [cardSet] = await db.select({
        ...getTableColumns(cardSets), totalCards: sql<number>`count(${cards.id})::int`,
      }).from(cardSets)
        .leftJoin(cards, and(eq(cards.setId, cardSets.id), isNull(cards.archivedAt)))
        .where(eq(cardSets.slug, slug)).groupBy(cardSets.id);
      return cardSet || undefined;
    } catch (error) {
      console.error('Error getting card set by slug:', error);
      return undefined;
    }
  }

  async createCardSet(insertCardSet: InsertCardSet): Promise<CardSet> {
    const dataWithSlug = {
      ...insertCardSet,
      slug: generateSlug(insertCardSet.name)
    };
    const [cardSet] = await db
      .insert(cardSets)
      .values(dataWithSlug)
      .returning();
    return cardSet;
  }

  async updateCardSet(id: number, updates: Partial<InsertCardSet>): Promise<CardSet | undefined> {
    // If name is being updated, regenerate slug
    const updatesWithSlug = updates.name 
      ? { ...updates, slug: generateSlug(updates.name) }
      : updates;
    
    const [cardSet] = await db
      .update(cardSets)
      .set(updatesWithSlug)
      .where(eq(cardSets.id, id))
      .returning();
    return cardSet || undefined;
  }

  async getCards(filters?: { setId?: number; search?: string; rarity?: string; isInsert?: boolean }): Promise<CardWithSet[]> {
    try {
      let query = db
        .select({
          id: cards.id,
          setId: cards.setId,
          cardNumber: cards.cardNumber,
          name: cards.name,
          variation: cards.variation,
          isInsert: cards.isInsert,
          frontImageUrl: cards.frontImageUrl,
          backImageUrl: cards.backImageUrl,
          description: cards.description,
          rarity: cards.rarity,
          estimatedValue: cards.estimatedValue,
          createdAt: cards.createdAt,
          set: {
            id: cardSets.id,
            name: cardSets.name,
            slug: cardSets.slug,
            year: cardSets.year,
            description: cardSets.description,
            imageUrl: cardSets.imageUrl,
            totalCards: cardSets.totalCards,
            mainSetId: cardSets.mainSetId,
            createdAt: cardSets.createdAt,
          }
        })
        .from(cards)
        .innerJoin(cardSets, eq(cards.setId, cardSets.id));

      const conditions: any[] = [visibleCard];

      if (filters?.setId) {
        conditions.push(eq(cards.setId, filters.setId));
      }

      if (filters?.search) {
        conditions.push(
          or(
            ilike(cards.name, `%${filters.search}%`),
            ilike(cards.description, `%${filters.search}%`),
            ilike(cards.cardNumber, `%${filters.search}%`)
          )
        );
      }

      if (filters?.rarity) {
        conditions.push(eq(cards.rarity, filters.rarity));
      }

      if (filters?.isInsert !== undefined) {
        conditions.push(eq(cards.isInsert, filters.isInsert));
      }

      if (conditions.length > 0) {
        query = query.where(and(...conditions)) as any;
      }

      // Sort by card number when filtering by set, otherwise by creation date
      if (filters?.setId) {
        // Natural sorting for card numbers - convert pure numbers to integers, keep mixed strings as-is
        query = query.orderBy(sql`
          CASE 
            WHEN ${cards.cardNumber} ~ '^[0-9]+$' THEN LPAD(${cards.cardNumber}, 10, '0')
            ELSE ${cards.cardNumber}
          END
        `) as any;
      } else {
        query = query.orderBy(cards.createdAt) as any;
      }

      const results = await query;
      return results.map(row => ({
        id: row.id,
        setId: row.setId,
        cardNumber: row.cardNumber,
        name: row.name,
        variation: row.variation,
        isInsert: row.isInsert,
        frontImageUrl: row.frontImageUrl,
        backImageUrl: row.backImageUrl,
        description: row.description,
        rarity: row.rarity,
        estimatedValue: row.estimatedValue,
        createdAt: row.createdAt,
        set: row.set
      }));
    } catch (error) {
      console.error('Error getting cards:', error);
      return [];
    }
  }

  async getCard(id: number): Promise<CardWithSet | undefined> {
    try {
      const result = await db
        .select({
          id: cards.id,
          setId: cards.setId,
          cardNumber: cards.cardNumber,
          name: cards.name,
          variation: cards.variation,
          isInsert: cards.isInsert,
          frontImageUrl: cards.frontImageUrl,
          backImageUrl: cards.backImageUrl,
          description: cards.description,
          rarity: cards.rarity,
          estimatedValue: cards.estimatedValue,
          createdAt: cards.createdAt,
          set: {
            id: cardSets.id,
            name: cardSets.name,
            slug: cardSets.slug,
            year: cardSets.year,
            description: cardSets.description,
            imageUrl: cardSets.imageUrl,
            totalCards: cardSets.totalCards,
            mainSetId: cardSets.mainSetId,
            createdAt: cardSets.createdAt,
          }
        })
        .from(cards)
        .innerJoin(cardSets, eq(cards.setId, cardSets.id))
        .where(eq(cards.id, id));

      if (result.length === 0) return undefined;

      const row = result[0];
      return {
        id: row.id,
        setId: row.setId,
        cardNumber: row.cardNumber,
        name: row.name,
        variation: row.variation,
        isInsert: row.isInsert,
        frontImageUrl: row.frontImageUrl,
        backImageUrl: row.backImageUrl,
        description: row.description,
        rarity: row.rarity,
        estimatedValue: row.estimatedValue,
        createdAt: row.createdAt,
        set: row.set
      };
    } catch (error) {
      console.error('Error getting card:', error);
      return undefined;
    }
  }

  async getCardsBySet(setId: number): Promise<CardWithSet[]> {
    try {
      const result = await db
        .select({
          // Card fields
          id: cards.id,
          setId: cards.setId,
          cardNumber: cards.cardNumber,
          name: cards.name,
          variation: cards.variation,
          isInsert: cards.isInsert,
          frontImageUrl: cards.frontImageUrl,
          backImageUrl: cards.backImageUrl,
          description: cards.description,
          rarity: cards.rarity,
          estimatedValue: cards.estimatedValue,
          createdAt: cards.createdAt,
          // Set fields
          setName: cardSets.name,
          setSlug: cardSets.slug,
          setYear: cardSets.year,
          setDescription: cardSets.description,
          setImageUrl: cardSets.imageUrl,
          setMainSetId: cardSets.mainSetId,
          setCreatedAt: cardSets.createdAt,
        })
        .from(cards)
        .leftJoin(cardSets, eq(cards.setId, cardSets.id))
        .where(and(eq(cards.setId, setId), visibleCard));
      
      // Transform the result to match CardWithSet structure
      return result.map(row => ({
        id: row.id,
        setId: row.setId,
        cardNumber: row.cardNumber,
        name: row.name,
        variation: row.variation,
        isInsert: row.isInsert,
        frontImageUrl: row.frontImageUrl,
        backImageUrl: row.backImageUrl,
        description: row.description,
        rarity: row.rarity,
        estimatedValue: row.estimatedValue,
        createdAt: row.createdAt,
        set: {
          id: row.setId,
          name: row.setName,
          slug: row.setSlug,
          year: row.setYear,
          description: row.setDescription,
          imageUrl: row.setImageUrl,
          totalCards: result.length,
          mainSetId: row.setMainSetId,
          createdAt: row.setCreatedAt,
        }
      }));
    } catch (error) {
      console.error('Error getting cards by set:', error);
      return [];
    }
  }

  async getCardBySetAndNumber(setId: number, cardNumber: string, name: string): Promise<Card | undefined> {
    try {
      const [card] = await db
        .select()
        .from(cards)
        .where(and(
          eq(cards.setId, setId),
          eq(cards.cardNumber, cardNumber),
          eq(cards.name, name)
        ));
      return card || undefined;
    } catch (error) {
      console.error('Error checking for duplicate card:', error);
      return undefined;
    }
  }

  async createCard(insertCard: InsertCard): Promise<Card> {
    const [card] = await db
      .insert(cards)
      .values(insertCard)
      .returning();
    return card;
  }

  async updateCard(id: number, insertCard: InsertCard): Promise<Card | undefined> {
    // DEV image writes fail explicitly before changing the card if embedding fails.
    // Metadata-only writes and every production write keep their existing behavior.
    if (Object.prototype.hasOwnProperty.call(insertCard, "frontImageUrl")) {
      const { prepareDevScanReference, saveDevScanReference } = await import("./services/devScanReferenceSave");
      const reference = await prepareDevScanReference(insertCard.frontImageUrl);
      if (reference) {
        return db.transaction(async tx => {
          const [updated] = await tx.update(cards).set(insertCard).where(eq(cards.id, id)).returning();
          if (updated) await saveDevScanReference(tx, id, reference);
          return updated;
        });
      }
    }
    try {
      const [card] = await db
        .update(cards)
        .set(insertCard)
        .where(eq(cards.id, id))
        .returning();
      return card || undefined;
    } catch (error) {
      console.error('Error updating card:', error);
      return undefined;
    }
  }

  async updateCardImage(id: number, imageUrl: string): Promise<Card | undefined> {
    const { isDevScanVisualEnabled } = await import("./services/devScanVisual");
    if (isDevScanVisualEnabled()) return this.updateCard(id, { frontImageUrl: imageUrl } as InsertCard);
    try {
      const [card] = await db
        .update(cards)
        .set({ frontImageUrl: imageUrl })
        .where(eq(cards.id, id))
        .returning();
      return card || undefined;
    } catch (error) {
      console.error('Error updating card image:', error);
      return undefined;
    }
  }

  async deleteCard(id: number): Promise<void> {
    try {
      // First, delete any user collection items that reference this card
      await db.delete(userCollections).where(eq(userCollections.cardId, id));
      
      // Then, delete any wishlist items that reference this card
      await db.delete(userWishlists).where(eq(userWishlists.cardId, id));
      
      // Finally, delete the card itself
      await db.delete(cards).where(eq(cards.id, id));
    } catch (error) {
      console.error('Error deleting card:', error);
      throw error;
    }
  }

  async getUserCollection(userId: number): Promise<CollectionItem[]> {
    try {
      const results = await db
        .select({
          id: userCollections.id,
          userId: userCollections.userId,
          cardId: userCollections.cardId,
          condition: userCollections.condition,
          acquiredDate: userCollections.acquiredDate,
          personalValue: userCollections.personalValue,
          salePrice: userCollections.salePrice,
          isForSale: userCollections.isForSale,
          serialNumber: userCollections.serialNumber,
          quantity: userCollections.quantity,
          isFavorite: userCollections.isFavorite,
          notes: userCollections.notes,
          card: {
            id: cards.id,
            setId: cards.setId,
            archivedAt: cards.archivedAt,
            cardNumber: cards.cardNumber,
            name: cards.name,
            variation: cards.variation,
            isInsert: cards.isInsert,
            frontImageUrl: tileFront,
            backImageUrl: tileBack,
            description: cards.description,
            rarity: cards.rarity,
            estimatedValue: cards.estimatedValue,
            createdAt: cards.createdAt,
            set: {
              id: cardSets.id,
              name: cardSets.name,
              slug: cardSets.slug,
              year: cardSets.year,
              description: cardSets.description,
              totalCards: cardSets.totalCards,
              mainSetId: cardSets.mainSetId,
              createdAt: cardSets.createdAt,
              imageUrl: cardSets.imageUrl,
            }
          }
        })
        .from(userCollections)
        .innerJoin(cards, eq(userCollections.cardId, cards.id))
        .innerJoin(cardSets, eq(cards.setId, cardSets.id))
        .where(eq(userCollections.userId, userId));

      return results as CollectionItem[];
    } catch (error) {
      console.error('Error getting user collection:', error);
      return [];
    }
  }

  async addToCollection(
    insertUserCollection: InsertUserCollection,
    options: { incrementExisting?: boolean; distinctCardLimit?: number } = {},
  ): Promise<UserCollection> {
    // Guard: never add archived (merged-away) cards. If the archive_reason
    // embeds the canonical card id, transparently redirect the add to it;
    // otherwise reject so retired rows can't re-accumulate user data.
    if (insertUserCollection.cardId) {
      const [cardRow] = await db
        .select({ archivedAt: cards.archivedAt, archiveReason: cards.archiveReason })
        .from(cards)
        .where(eq(cards.id, insertUserCollection.cardId));
      if (!cardRow) {
        throw new Error('Card not found');
      }
      if (cardRow.archivedAt) {
        const m = (cardRow.archiveReason || '').match(/(?:[Mm]erged into card |\[canonical=)(\d+)/);
        const canonicalId = m ? parseInt(m[1], 10) : null;
        let redirected = false;
        if (canonicalId) {
          const [canon] = await db
            .select({ id: cards.id })
            .from(cards)
            .where(and(eq(cards.id, canonicalId), isNull(cards.archivedAt)));
          if (canon) {
            insertUserCollection = { ...insertUserCollection, cardId: canon.id };
            redirected = true;
          }
        }
        if (!redirected) {
          throw new Error('This card has been retired and cannot be added to collections');
        }
      }
    }
    // Use INSERT ON CONFLICT for a single optimized query (requires unique index on user_id, card_id)
    const values = {
      ...insertUserCollection,
      acquiredDate: new Date(),
      condition: insertUserCollection.condition || 'Near Mint',
      personalValue: insertUserCollection.personalValue || null,
      salePrice: insertUserCollection.salePrice || null,
      isForSale: insertUserCollection.isForSale || false,
      serialNumber: insertUserCollection.serialNumber || null,
      quantity: insertUserCollection.quantity || 1,
      isFavorite: insertUserCollection.isFavorite || false,
      notes: insertUserCollection.notes || null,
    };

    const insertOrIncrement = async (executor: any): Promise<UserCollection | undefined> => {
      let stored: UserCollection | undefined;
      if (options.incrementExisting === false) {
        [stored] = await executor
          .insert(userCollections)
          .values(values)
          .onConflictDoNothing()
          .returning();
        if (!stored) {
          [stored] = await executor
            .select()
            .from(userCollections)
            .where(and(
              eq(userCollections.userId, insertUserCollection.userId),
              eq(userCollections.cardId, insertUserCollection.cardId),
            ))
            .limit(1);
        }
      } else {
        [stored] = await executor
          .insert(userCollections)
          .values(values)
          .onConflictDoUpdate({
            target: [userCollections.userId, userCollections.cardId],
            set: {
              quantity: sql`${userCollections.quantity} + 1`,
              acquiredDate: new Date(),
            }
          })
          .returning();
      }
      return stored;
    };

    let item: UserCollection | undefined;
    if (options.distinctCardLimit != null) {
      item = await db.transaction(async (tx) => {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(42813, ${insertUserCollection.userId})`);
        const [existing] = await tx
          .select({ id: userCollections.id })
          .from(userCollections)
          .where(and(
            eq(userCollections.userId, insertUserCollection.userId),
            eq(userCollections.cardId, insertUserCollection.cardId),
          ))
          .limit(1);
        if (!existing) {
          const [countResult] = await tx
            .select({ count: sql<number>`count(*)::int` })
            .from(userCollections)
            .where(eq(userCollections.userId, insertUserCollection.userId));
          const currentCount = Number(countResult?.count ?? 0);
          if (currentCount >= options.distinctCardLimit) {
            throw new CollectionLimitExceededError(currentCount, options.distinctCardLimit);
          }
        }
        return insertOrIncrement(tx);
      });
    } else {
      item = await insertOrIncrement(db);
    }
    if (!item) throw new Error('Failed to add card to collection');

    // Award +1 XP the first time this user adds this card (farm-proof via the
    // xp_events unique index). Covers both add paths (manual + image auto-add).
    // Awaited but never throws — a failed award must not fail the add.
    if (item?.userId && item?.cardId) {
      await awardCardAddedXp(item.userId, item.cardId);
      // Feed v1: first-card / collection-milestone / level-milestone events.
      // Fire-and-forget (dedupe keys make repeats no-ops; must never slow adds).
      import('./services/feedService')
        .then(async (feed) => {
          await feed.checkCollectionMilestones(item.userId);
          const { computeUserXp } = await import('./services/xpService');
          const { totalXp } = await computeUserXp(item.userId);
          await feed.checkLevelMilestone(item.userId, totalXp);
          const { handleVaultCoverLevelUp } = await import('./services/vaultCoverService');
          const { computeXpProgress } = await import('../shared/xp');
          await handleVaultCoverLevelUp(item.userId, computeXpProgress(totalXp).level);
        })
        .catch(() => {});
    }

    return item;
  }

  /**
   * Add every active card in a set that the user doesn't own yet, in ONE transaction.
   * Replaces the old client loop that fired one request per card in parallel, which
   * exhausted the database connection pool on large sets (500 "timeout exceeded when
   * trying to connect"). Serialized per user with the same lock as single adds, so the
   * Side Kick distinct-card limit can't be overshot. All-or-nothing: if the missing cards
   * don't fit under the limit, nothing is added. Owned cards are never touched.
   */
  async addSetToCollection(
    userId: number,
    setId: number,
    options: { distinctCardLimit?: number } = {},
  ): Promise<{ addedCount: number; alreadyOwned: number; totalCards: number; addedCardIds: number[] }> {
    const result = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(42813, ${userId})`);
      const setCards = (await tx.execute(sql`
        SELECT c.id,
               EXISTS (SELECT 1 FROM user_collections uc WHERE uc.user_id = ${userId} AND uc.card_id = c.id) AS owned
        FROM cards c
        JOIN card_sets cs ON cs.id = c.set_id
        WHERE c.set_id = ${setId} AND c.archived_at IS NULL
          AND cs.is_active = true AND cs.archived_at IS NULL
      `)).rows as Array<{ id: number; owned: boolean }>;
      if (setCards.length === 0) throw new Error('Set not found');
      const missing = setCards.filter((c) => !c.owned).map((c) => Number(c.id));
      const alreadyOwned = setCards.length - missing.length;
      if (missing.length === 0) return { addedCount: 0, alreadyOwned, totalCards: setCards.length, addedCardIds: [] as number[] };
      if (options.distinctCardLimit != null) {
        const [countResult] = await tx
          .select({ count: sql<number>`count(*)::int` })
          .from(userCollections)
          .where(eq(userCollections.userId, userId));
        const currentCount = Number(countResult?.count ?? 0);
        if (currentCount + missing.length > options.distinctCardLimit) {
          throw new CollectionLimitExceededError(currentCount, options.distinctCardLimit, missing.length);
        }
      }
      const now = new Date();
      const inserted = await tx
        .insert(userCollections)
        .values(missing.map((cardId) => ({
          userId, cardId, condition: 'Near Mint', quantity: 1, acquiredDate: now,
          isForSale: false, isFavorite: false,
        })))
        .onConflictDoNothing()
        .returning({ cardId: userCollections.cardId });
      const addedCardIds = inserted.map((r) => r.cardId);
      if (addedCardIds.length) {
        // +1 XP per first-time card, same farm-proof ledger as single adds.
        await tx.insert(xpEvents)
          .values(addedCardIds.map((cardId) => ({ userId, eventType: 'card_added', cardId, points: XP_PER_CARD_ADDED })))
          .onConflictDoNothing();
      }
      return { addedCount: addedCardIds.length, alreadyOwned, totalCards: setCards.length, addedCardIds };
    });

    if (result.addedCount > 0) {
      import('./services/feedService')
        .then(async (feed) => {
          await feed.checkCollectionMilestones(userId);
          const { computeUserXp } = await import('./services/xpService');
          const { totalXp } = await computeUserXp(userId);
          await feed.checkLevelMilestone(userId, totalXp);
          const { handleVaultCoverLevelUp } = await import('./services/vaultCoverService');
          const { computeXpProgress } = await import('../shared/xp');
          await handleVaultCoverLevelUp(userId, computeXpProgress(totalXp).level);
        })
        .catch(() => {});
    }
    return result;
  }

  async removeFromCollection(id: number, userId: number): Promise<boolean> {
    const removed = await db
      .delete(userCollections)
      .where(and(eq(userCollections.id, id), eq(userCollections.userId, userId)))
      .returning({ id: userCollections.id });
    return removed.length > 0;
  }

  async updateCollectionItem(id: number, updates: Partial<UserCollection>): Promise<UserCollection | undefined> {
    const [updated] = await db
      .update(userCollections)
      .set(updates)
      .where(eq(userCollections.id, id))
      .returning();
    return updated || undefined;
  }

  async getMarketplaceItems(): Promise<CollectionItem[]> {
    const items = await db
      .select({
        id: userCollections.id,
        userId: userCollections.userId,
        cardId: userCollections.cardId,
        condition: userCollections.condition,
        acquiredDate: userCollections.acquiredDate,
        personalValue: userCollections.personalValue,
        salePrice: userCollections.salePrice,
        isForSale: userCollections.isForSale,
        serialNumber: userCollections.serialNumber,
        notes: userCollections.notes,
        seller: {
          id: users.id,
          username: users.username,
          displayName: users.displayName,
          photoURL: users.photoURL,
          collectorAvatarKey: users.collectorAvatarKey,
          sellerRating: users.sellerRating,
          sellerReviewCount: users.sellerReviewCount,
        },
        card: {
          id: cards.id,
          name: cards.name,
          setId: cards.setId,
          cardNumber: cards.cardNumber,
          variation: cards.variation,
          rarity: cards.rarity,
          isInsert: cards.isInsert,
          description: cards.description,
          frontImageUrl: cards.frontImageUrl,
          backImageUrl: cards.backImageUrl,
          estimatedValue: cards.estimatedValue,
          createdAt: cards.createdAt,
          set: {
            id: cardSets.id,
            name: cardSets.name,
            slug: cardSets.slug,
            year: cardSets.year,
            description: cardSets.description,
            totalCards: cardSets.totalCards,
            mainSetId: cardSets.mainSetId,
            createdAt: cardSets.createdAt,
          }
        }
      })
      .from(userCollections)
      .leftJoin(users, eq(userCollections.userId, users.id))
      .leftJoin(cards, eq(userCollections.cardId, cards.id))
      .leftJoin(cardSets, eq(cards.setId, cardSets.id))
      .where(eq(userCollections.isForSale, true));

    return items as CollectionItem[];
  }

  async getUserWishlist(userId: number): Promise<WishlistItem[]> {
    try {
      const results = await db
        .select({
          id: userWishlists.id,
          userId: userWishlists.userId,
          cardId: userWishlists.cardId,
          priority: userWishlists.priority,
          maxPrice: userWishlists.maxPrice,
          addedDate: userWishlists.addedDate,
          card: {
            id: cards.id,
            setId: cards.setId,
            cardNumber: cards.cardNumber,
            name: cards.name,
            variation: cards.variation,
            isInsert: cards.isInsert,
            frontImageUrl: tileFront,
            backImageUrl: tileBack,
            description: cards.description,
            rarity: cards.rarity,
            estimatedValue: cards.estimatedValue,
            createdAt: cards.createdAt,
            set: {
              id: cardSets.id,
              name: cardSets.name,
              year: cardSets.year,
              description: cardSets.description,
              totalCards: cardSets.totalCards,
              createdAt: cardSets.createdAt,
            }
          }
        })
        .from(userWishlists)
        .innerJoin(cards, eq(userWishlists.cardId, cards.id))
        .innerJoin(cardSets, eq(cards.setId, cardSets.id))
        .where(eq(userWishlists.userId, userId));

      return results.map(row => ({
        id: row.id as number,
        userId: row.userId as number,
        cardId: row.cardId as number,
        priority: row.priority as number,
        maxPrice: row.maxPrice as string | null,
        addedDate: row.addedDate as Date,
        card: row.card as any
      }));
    } catch (error) {
      console.error('Error getting user wishlist:', error);
      return [];
    }
  }

  async addToWishlist(insertUserWishlist: InsertUserWishlist): Promise<UserWishlist> {
    let [item] = await db
      .insert(userWishlists)
      .values(insertUserWishlist)
      .onConflictDoNothing()
      .returning();
    if (!item) {
      [item] = await db
        .select()
        .from(userWishlists)
        .where(and(
          eq(userWishlists.userId, insertUserWishlist.userId),
          eq(userWishlists.cardId, insertUserWishlist.cardId),
        ))
        .limit(1);
    }
    if (!item) throw new Error('Failed to add card to wishlist');
    return item;
  }

  async removeFromWishlist(id: number, userId: number): Promise<boolean> {
    const removed = await db
      .delete(userWishlists)
      .where(and(eq(userWishlists.id, id), eq(userWishlists.userId, userId)))
      .returning({ id: userWishlists.id });
    return removed.length > 0;
  }

  async getCollectionStats(userId: number): Promise<CollectionStats> {
    try {
      console.log(`Calculating stats for user ${userId}`);
      const now = new Date();
      const oneMonthAgo = new Date(now.getFullYear(), now.getMonth() - 1, now.getDate());

      // Current counts with better error handling for new users
      console.log(`Fetching total cards for user ${userId}`);
      const totalCardsResult = await db
        .select({ count: count() })
        .from(userCollections)
        .where(eq(userCollections.userId, userId));
      
      console.log(`Total cards result for user ${userId}:`, totalCardsResult);

      console.log(`Fetching insert cards for user ${userId}`);
      const insertCardsResult = await db
        .select({ count: count() })
        .from(userCollections)
        .innerJoin(cards, eq(userCollections.cardId, cards.id))
        .where(and(eq(userCollections.userId, userId), eq(cards.isInsert, true)));
      
      console.log(`Insert cards result for user ${userId}:`, insertCardsResult);

      // Shared cached-market valuation; no personal/catalog estimate fallback.
      console.log(`Fetching total value for user ${userId}`);
      const valuation = await getCollectionValueSummary(userId);
      
      console.log(`Total value result for user ${userId}:`, valuation.totalValue);

      console.log(`Fetching wishlist for user ${userId}`);
      const wishlistResult = await db
        .select({ count: count() })
        .from(userWishlists)
        .where(eq(userWishlists.userId, userId));
      
      console.log(`Wishlist result for user ${userId}:`, wishlistResult);

      // Previous month counts for growth calculation
      const totalCardsLastMonth = await db
        .select({ count: count() })
        .from(userCollections)
        .where(and(
          eq(userCollections.userId, userId),
          sql`${userCollections.acquiredDate} <= ${oneMonthAgo}`
        ));

      const insertCardsLastMonth = await db
        .select({ count: count() })
        .from(userCollections)
        .innerJoin(cards, eq(userCollections.cardId, cards.id))
        .where(and(
          eq(userCollections.userId, userId),
          eq(cards.isInsert, true),
          sql`${userCollections.acquiredDate} <= ${oneMonthAgo}`
        ));

      const wishlistLastMonth = await db
        .select({ count: count() })
        .from(userWishlists)
        .where(and(
          eq(userWishlists.userId, userId),
          sql`${userWishlists.addedDate} <= ${oneMonthAgo}`
        ));

      // Calculate growth percentages with robust null handling
      const currentTotal = Number(totalCardsResult[0]?.count) || 0;
      const previousTotal = Number(totalCardsLastMonth[0]?.count) || 0;
      const totalGrowth = this.calculateGrowthPercentage(currentTotal, previousTotal);

      const currentInserts = Number(insertCardsResult[0]?.count) || 0;
      const previousInserts = Number(insertCardsLastMonth[0]?.count) || 0;
      const insertGrowth = this.calculateGrowthPercentage(currentInserts, previousInserts);

      const currentWishlist = Number(wishlistResult[0]?.count) || 0;
      const previousWishlist = Number(wishlistLastMonth[0]?.count) || 0;
      const wishlistGrowth = this.calculateGrowthPercentage(currentWishlist, previousWishlist);

      // Match the value page and dashboard, including owned quantities.
      const totalValue = valuation.totalValue;

      console.log(`Final stats calculation for user ${userId}:`, {
        currentTotal,
        currentInserts,
        currentWishlist,
        totalValue
      });

      return {
        totalCards: currentTotal,
        insertCards: currentInserts,
        totalValue: totalValue,
        wishlistItems: currentWishlist,
        completedSets: 0,
        recentAdditions: 0,
        totalCardsGrowth: totalGrowth,
        insertCardsGrowth: insertGrowth,
        totalValueGrowth: '0%', // Will implement when pricing data is available
        wishlistGrowth: wishlistGrowth
      };
    } catch (error) {
      console.error(`Error getting collection stats for user ${userId}:`, error);
      console.error('Stack trace:', error.stack);
      
      // Return safe defaults for new users
      const safeStats = {
        totalCards: 0,
        insertCards: 0,
        totalValue: 0,
        wishlistItems: 0,
        completedSets: 0,
        recentAdditions: 0,
        totalCardsGrowth: '+0%',
        insertCardsGrowth: '+0%',
        totalValueGrowth: '+0%',
        wishlistGrowth: '+0%'
      };
      
      console.log(`Returning safe stats for user ${userId}:`, safeStats);
      return safeStats;
    }
  }

  async getRecentCards(userId: number, limit: number): Promise<CollectionItem[]> {
    try {
      const results = await db
        .select({
          id: userCollections.id,
          userId: userCollections.userId,
          cardId: userCollections.cardId,
          condition: userCollections.condition,
          acquiredDate: userCollections.acquiredDate,
          personalValue: userCollections.personalValue,
          notes: userCollections.notes,
          card: {
            id: cards.id,
            setId: cards.setId,
            cardNumber: cards.cardNumber,
            name: cards.name,
            variation: cards.variation,
            isInsert: cards.isInsert,
            frontImageUrl: cards.frontImageUrl,
            backImageUrl: cards.backImageUrl,
            description: cards.description,
            rarity: cards.rarity,
            estimatedValue: cards.estimatedValue,
            createdAt: cards.createdAt,
            set: {
              id: cardSets.id,
              name: cardSets.name,
              year: cardSets.year,
              description: cardSets.description,
              totalCards: cardSets.totalCards,
              createdAt: cardSets.createdAt,
            }
          }
        })
        .from(userCollections)
        .innerJoin(cards, eq(userCollections.cardId, cards.id))
        .innerJoin(cardSets, eq(cards.setId, cardSets.id))
        .where(and(visibleCard, eq(userCollections.userId, userId)))
        .orderBy(desc(userCollections.acquiredDate))
        .limit(limit);

      return results.map(row => ({
        id: row.id,
        userId: row.userId,
        cardId: row.cardId,
        condition: row.condition,
        acquiredDate: row.acquiredDate,
        personalValue: row.personalValue,
        notes: row.notes,
        card: row.card
      }));
    } catch (error) {
      console.error('Error getting recent cards:', error);
      return [];
    }
  }

  async getTrendingCards(limit: number): Promise<CardWithSet[]> {
    try {
      // Get trending cards: cards recently added to user collections
      const results = await db
        .select({
          id: cards.id,
          setId: cards.setId,
          cardNumber: cards.cardNumber,
          name: cards.name,
          variation: cards.variation,
          isInsert: cards.isInsert,
          frontImageUrl: cards.frontImageUrl,
          backImageUrl: cards.backImageUrl,
          description: cards.description,
          rarity: cards.rarity,
          estimatedValue: cards.estimatedValue,
          createdAt: cards.createdAt,
          // Set fields with aliases
          setId_alias: cardSets.id,
          setName: cardSets.name,
          setSlug: cardSets.slug,
          setYear: cardSets.year,
          setDescription: cardSets.description,
          setImageUrl: cardSets.imageUrl,
          setTotalCards: cardSets.totalCards,
          setMainSetId: cardSets.mainSetId,
          setCreatedAt: cardSets.createdAt,
          collectionCount: count(userCollections.id).as('collection_count'),
          latestAddition: sql<Date>`MAX(${userCollections.acquiredDate})`.as('latest_addition')
        })
        .from(cards)
        .innerJoin(cardSets, eq(cards.setId, cardSets.id))
        .innerJoin(userCollections, eq(cards.id, userCollections.cardId))
        .where(
          and(
            visibleCard, isNotNull(cards.frontImageUrl), // Only cards with images
            gte(userCollections.acquiredDate, sql`NOW() - INTERVAL '30 days'`) // Added in last 30 days
          )
        )
        .groupBy(
          cards.id,
          cards.setId,
          cards.cardNumber,
          cards.name,
          cards.variation,
          cards.isInsert,
          cards.frontImageUrl,
          cards.backImageUrl,
          cards.description,
          cards.rarity,
          cards.estimatedValue,
          cards.createdAt,
          cardSets.id,
          cardSets.name,
          cardSets.slug,
          cardSets.year,
          cardSets.description,
          cardSets.imageUrl,
          cardSets.totalCards,
          cardSets.mainSetId,
          cardSets.createdAt
        )
        .orderBy(
          desc(sql`collection_count`), // Most collected first
          desc(sql`latest_addition`), // Most recently added
          desc(cards.isInsert), // Prioritize inserts
          desc(cardSets.year) // Newer sets
        )
        .limit(limit);

      return results.map(row => ({
        id: row.id,
        setId: row.setId,
        cardNumber: row.cardNumber,
        name: row.name,
        variation: row.variation,
        isInsert: row.isInsert,
        frontImageUrl: row.frontImageUrl,
        backImageUrl: row.backImageUrl,
        description: row.description,
        rarity: row.rarity,
        estimatedValue: row.estimatedValue,
        createdAt: row.createdAt,
        set: {
          id: row.setId_alias,
          name: row.setName,
          slug: row.setSlug,
          year: row.setYear,
          description: row.setDescription,
          imageUrl: row.setImageUrl,
          totalCards: row.setTotalCards,
          mainSetId: row.setMainSetId,
          createdAt: row.setCreatedAt,
        }
      }));
    } catch (error) {
      console.error('Error getting trending cards:', error);
      return [];
    }
  }

  async getMissingCardsInSet(userId: number, setId: number): Promise<CardWithSet[]> {
    try {
      console.log(`Getting missing cards for user ${userId} in set ${setId}`);
      
      // First get all cards in the set
      const allCardsInSet = await db
        .select({
          id: cards.id,
          setId: cards.setId,
          cardNumber: cards.cardNumber,
          name: cards.name,
          variation: cards.variation,
          isInsert: cards.isInsert,
          frontImageUrl: cards.frontImageUrl,
          backImageUrl: cards.backImageUrl,
          description: cards.description,
          rarity: cards.rarity,
          estimatedValue: cards.estimatedValue,
          createdAt: cards.createdAt,
          set: {
            id: cardSets.id,
            name: cardSets.name,
            year: cardSets.year,
            description: cardSets.description,
            imageUrl: cardSets.imageUrl,
            totalCards: cardSets.totalCards,
            createdAt: cardSets.createdAt,
          }
        })
        .from(cards)
        .innerJoin(cardSets, eq(cards.setId, cardSets.id))
        .where(eq(cards.setId, setId))
        .orderBy(
          cardNumberNaturalSortKey(cards.cardNumber),
          cards.cardNumber,
          cards.id,
        );

      console.log(`Found ${allCardsInSet.length} total cards in set ${setId}`);

      // Get all cards the user owns from this set
      const ownedCardsInSet = await db
        .select({
          cardId: userCollections.cardId,
        })
        .from(userCollections)
        .innerJoin(cards, eq(userCollections.cardId, cards.id))
        .where(and(
          eq(userCollections.userId, userId),
          eq(cards.setId, setId)
        ));

      console.log(`User owns ${ownedCardsInSet.length} cards in set ${setId}`);

      // Create set of owned card IDs
      const ownedCardIds = new Set(ownedCardsInSet.map(owned => owned.cardId));
      
      // Filter to get missing cards
      const missingCards = allCardsInSet.filter(card => !ownedCardIds.has(card.id));
      
      console.log(`User is missing ${missingCards.length} cards in set ${setId}`);
      
      return missingCards as CardWithSet[];
    } catch (error) {
      console.error('Error getting missing cards:', error);
      return [];
    }
  }

  /**
   * Get cards with stale pricing data (older than 24 hours) or no pricing
   */
  async getCardsWithStalePricing(): Promise<number[]> {
    try {
      const twentyFourHoursAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
      
      // Get cards that don't have any pricing cache OR have stale pricing (older than 24 hours)
      const cardsWithoutPricing = await db
        .select({ id: cards.id })
        .from(cards)
        .leftJoin(cardPriceCache, eq(cards.id, cardPriceCache.cardId))
        .where(
          or(
            isNull(cardPriceCache.cardId), // No pricing cache at all
            lt(cardPriceCache.lastFetched, twentyFourHoursAgo) // Stale pricing
          )
        )
        .limit(50); // Conservative limit to respect API limits
      
      return cardsWithoutPricing.map(card => card.id);
    } catch (error) {
      console.error('Error getting cards with stale pricing:', error);
      return [];
    }
  }

  /**
   * Get popular cards from user collections (most collected cards)
   */
  async getPopularCardsFromCollections(): Promise<number[]> {
    try {
      const popularCards = await db
        .select({
          cardId: userCollections.cardId,
          count: sql<number>`count(*)`.as('count')
        })
        .from(userCollections)
        .groupBy(userCollections.cardId)
        .orderBy(sql`count(*) desc`)
        .limit(50); // Get top 50 most collected cards
      
      return popularCards.map(card => card.cardId);
    } catch (error) {
      console.error('Error getting popular cards from collections:', error);
      return [];
    }
  }

  async getCardsWithoutImages(limit: number): Promise<CardWithSet[]> {
    try {
      const results = await db
        .select({
          id: cards.id,
          setId: cards.setId,
          cardNumber: cards.cardNumber,
          name: cards.name,
          variation: cards.variation,
          isInsert: cards.isInsert,
          frontImageUrl: cards.frontImageUrl,
          backImageUrl: cards.backImageUrl,
          description: cards.description,
          rarity: cards.rarity,
          estimatedValue: cards.estimatedValue,
          createdAt: cards.createdAt,
          set: {
            id: cardSets.id,
            name: cardSets.name,
            slug: cardSets.slug,
            year: cardSets.year,
            description: cardSets.description,
            imageUrl: cardSets.imageUrl,
            totalCards: cardSets.totalCards,
            mainSetId: cardSets.mainSetId,
            createdAt: cardSets.createdAt,
          }
        })
        .from(cards)
        .innerJoin(cardSets, eq(cards.setId, cardSets.id))
        .where(
          or(
            isNull(cards.frontImageUrl),
            eq(cards.frontImageUrl, '')
          )
        )
        .orderBy(desc(cards.createdAt))
        .limit(limit);

      return results.map(row => ({
        id: row.id,
        setId: row.setId,
        cardNumber: row.cardNumber,
        name: row.name,
        variation: row.variation,
        isInsert: row.isInsert,
        frontImageUrl: row.frontImageUrl,
        backImageUrl: row.backImageUrl,
        description: row.description,
        rarity: row.rarity,
        estimatedValue: row.estimatedValue,
        createdAt: row.createdAt,
        set: row.set
      }));
    } catch (error) {
      console.error('Error getting cards without images:', error);
      return [];
    }
  }

  // Scan to Add — matching history & feedback
  async createScanUpload(data: InsertScanUpload): Promise<ScanUpload> {
    const [row] = await db.insert(scanUploads).values(data).returning();
    return row;
  }

  async getScanUpload(id: number): Promise<ScanUpload | undefined> {
    const [row] = await db.select().from(scanUploads).where(eq(scanUploads.id, id));
    return row;
  }

  async createScanFeedback(data: InsertScanFeedback): Promise<ScanFeedback> {
    const [row] = await db.insert(scanFeedback).values(data).returning();
    return row;
  }

  // User-Submitted Card Images
  async createPendingCardImage(data: InsertPendingCardImage): Promise<PendingCardImage> {
    const [pendingImage] = await db.insert(pendingCardImages).values(data).returning();
    return pendingImage;
  }

  async getPendingCardImages(): Promise<(PendingCardImage & { user: User; card: CardWithSet })[]> {
    const results = await db
      .select({
        id: pendingCardImages.id,
        userId: pendingCardImages.userId,
        cardId: pendingCardImages.cardId,
        frontImageUrl: pendingCardImages.frontImageUrl,
        backImageUrl: pendingCardImages.backImageUrl,
        status: pendingCardImages.status,
        source: pendingCardImages.source,
        reviewMethod: pendingCardImages.reviewMethod,
        frontDigest: sql<null>`NULL`,
        backDigest: sql<null>`NULL`,
        rejectionReason: pendingCardImages.rejectionReason,
        reviewedBy: pendingCardImages.reviewedBy,
        reviewedAt: pendingCardImages.reviewedAt,
        createdAt: pendingCardImages.createdAt,
        user: {
          id: users.id,
          firebaseUid: users.firebaseUid,
          username: users.username,
          email: users.email,
          displayName: users.displayName,
          photoURL: users.photoURL,
          collectorAvatarKey: users.collectorAvatarKey,
          bio: users.bio,
          location: users.location,
          website: users.website,
          instagramUrl: users.instagramUrl,
          whatnotUrl: users.whatnotUrl,
          ebayUrl: users.ebayUrl,
          address: users.address,
          isAdmin: users.isAdmin,
          plan: users.plan,
          subscriptionStatus: users.subscriptionStatus,
          stripeCustomerId: users.stripeCustomerId,
          stripeSubscriptionId: users.stripeSubscriptionId,
          showEmail: users.showEmail,
          showCollection: users.showCollection,
          showWishlist: users.showWishlist,
          emailUpdates: users.emailUpdates,
          priceAlerts: users.priceAlerts,
          friendActivity: users.friendActivity,
          profileVisibility: users.profileVisibility,
          onboardingComplete: users.onboardingComplete,
          heardAbout: users.heardAbout,
          favoriteSets: users.favoriteSets,
          marketingOptIn: users.marketingOptIn,
          lastLogin: users.lastLogin,
          loginStreak: users.loginStreak,
          totalLogins: users.totalLogins,
          lastInactivityEmailSent: users.lastInactivityEmailSent,
          lastWeeklyDigestSent: users.lastWeeklyDigestSent,
          createdAt: users.createdAt,
        },
        card: {
          id: cards.id,
          setId: cards.setId,
          cardNumber: cards.cardNumber,
          name: cards.name,
          variation: cards.variation,
          isInsert: cards.isInsert,
          frontImageUrl: cards.frontImageUrl,
          backImageUrl: cards.backImageUrl,
          description: cards.description,
          rarity: cards.rarity,
          estimatedValue: cards.estimatedValue,
          createdAt: cards.createdAt,
        },
        cardSet: {
          id: cardSets.id,
          name: cardSets.name,
          slug: cardSets.slug,
          year: cardSets.year,
          description: cardSets.description,
          imageUrl: cardSets.imageUrl,
          totalCards: cardSets.totalCards,
          mainSetId: cardSets.mainSetId,
          createdAt: cardSets.createdAt,
        }
      })
      .from(pendingCardImages)
      .innerJoin(users, eq(pendingCardImages.userId, users.id))
      .innerJoin(cards, eq(pendingCardImages.cardId, cards.id))
      .innerJoin(cardSets, eq(cards.setId, cardSets.id))
      .orderBy(desc(pendingCardImages.createdAt));

    return results.map(row => ({
      ...row,
      card: {
        ...row.card,
        set: row.cardSet
      }
    }));
  }

  async getPendingCardImage(id: number): Promise<PendingCardImage | undefined> {
    const [result] = await db
      .select()
      .from(pendingCardImages)
      .where(eq(pendingCardImages.id, id))
      .limit(1);
    return result;
  }

  async updatePendingCardImage(id: number, updates: Partial<PendingCardImage>): Promise<boolean> {
    const [updated] = await db.update(pendingCardImages).set(updates)
      .where(and(eq(pendingCardImages.id,id),eq(pendingCardImages.status,'pending')))
      .returning({id:pendingCardImages.id});
    return !!updated;
  }

  async getUserApprovedImageCount(userId: number): Promise<number> {
    const result = await db
      .select({ count: sql<number>`count(*)` })
      .from(pendingCardImages)
      .where(
        and(
          eq(pendingCardImages.userId, userId),
          eq(pendingCardImages.status, 'approved')
        )
      );
    return result[0]?.count || 0;
  }

  async getUserCollectionItem(userId: number, cardId: number): Promise<UserCollection | undefined> {
    const [result] = await db
      .select()
      .from(userCollections)
      .where(
        and(
          eq(userCollections.userId, userId),
          eq(userCollections.cardId, cardId)
        )
      )
      .limit(1);
    return result;
  }

  async searchCardSets(query: string): Promise<CardSet[]> {
    try {
      if (!query || query.length < 2) {
        return [];
      }
      
      const sets = await db.select()
        .from(cardSets)
        .where(
          and(
            eq(cardSets.isActive, true),
            or(
              ilike(cardSets.name, `%${query}%`),
              ilike(cardSets.description, `%${query}%`)
            )
          )
        )
        .orderBy(cardSets.name)
        .limit(500);
      
      if (sets.length === 0) return [];

      const setIds = sets.map(s => s.id);
      const countRows = await db
        .select({ setId: cards.setId, count: sql<number>`count(*)::int` })
        .from(cards)
        .where(and(inArray(cards.setId, setIds), isNull(cards.archivedAt)))
        .groupBy(cards.setId);
      
      const countMap = new Map(countRows.map(r => [r.setId, r.count]));
      
      return sets.map(set => ({
        ...set,
        totalCards: countMap.get(set.id) || 0
      }));
    } catch (error) {
      console.error('Error searching card sets:', error);
      return [];
    }
  }

  async clearAllData(): Promise<void> {
    try {
      // Delete in order to respect foreign key constraints
      await db.delete(userWishlists);
      await db.delete(userCollections);
      await db.delete(cardPriceCache);
      await db.delete(cards);
      await db.delete(cardSets);
      await db.delete(mainSets);
      await db.delete(userBadges);
      await db.delete(messages);
      await db.delete(friends);
      await db.delete(users);
    } catch (error) {
      console.error('Error clearing all data:', error);
      throw new Error('Failed to clear all data');
    }
  }

  // Social Features - Friends
  async getFriends(userId: number): Promise<FriendWithUser[]> {
    const requesterAlias = alias(users, 'requester');
    const recipientAlias = alias(users, 'recipient');
    
    const friendships = await db
      .select({
        id: friends.id,
        requesterId: friends.requesterId,
        recipientId: friends.recipientId,
        status: friends.status,
        createdAt: friends.createdAt,
        updatedAt: friends.updatedAt,
        requester: {
          id: requesterAlias.id,
          username: requesterAlias.username,
          displayName: requesterAlias.displayName,
          photoURL: requesterAlias.photoURL,
          collectorAvatarKey: requesterAlias.collectorAvatarKey,
          bio: requesterAlias.bio,
          location: requesterAlias.location,
          profileVisibility: requesterAlias.profileVisibility,
        },
        recipient: {
          id: recipientAlias.id,
          username: recipientAlias.username,
          displayName: recipientAlias.displayName,
          photoURL: recipientAlias.photoURL,
          collectorAvatarKey: recipientAlias.collectorAvatarKey,
          bio: recipientAlias.bio,
          location: recipientAlias.location,
          profileVisibility: recipientAlias.profileVisibility,
        }
      })
      .from(friends)
      .leftJoin(requesterAlias, eq(friends.requesterId, requesterAlias.id))
      .leftJoin(recipientAlias, eq(friends.recipientId, recipientAlias.id))
      .where(
        and(
          eq(friends.status, "accepted"),
          or(
            eq(friends.requesterId, userId),
            eq(friends.recipientId, userId)
          )
        )
      );

    return friendships.map(f => ({
      ...f,
      requester: f.requester as User,
      recipient: f.recipient as User
    }));
  }

  async getFriendRequests(userId: number): Promise<FriendWithUser[]> {
    const requesterTable = alias(users, 'requester');
    const recipientTable = alias(users, 'recipient');
    
    const requests = await db
      .select({
        id: friends.id,
        requesterId: friends.requesterId,
        recipientId: friends.recipientId,
        status: friends.status,
        createdAt: friends.createdAt,
        updatedAt: friends.updatedAt,
        requester: {
          id: requesterTable.id,
          username: requesterTable.username,
          displayName: requesterTable.displayName,
          photoURL: requesterTable.photoURL,
          collectorAvatarKey: requesterTable.collectorAvatarKey,
          bio: requesterTable.bio,
          location: requesterTable.location,
          profileVisibility: requesterTable.profileVisibility,
        },
        recipient: {
          id: recipientTable.id,
          username: recipientTable.username,
          displayName: recipientTable.displayName,
          photoURL: recipientTable.photoURL,
          collectorAvatarKey: recipientTable.collectorAvatarKey,
          bio: recipientTable.bio,
          location: recipientTable.location,
          profileVisibility: recipientTable.profileVisibility,
        }
      })
      .from(friends)
      .leftJoin(requesterTable, eq(friends.requesterId, requesterTable.id))
      .leftJoin(recipientTable, eq(friends.recipientId, recipientTable.id))
      .where(
        and(
          eq(friends.recipientId, userId),
          eq(friends.status, "pending")
        )
      );

    return requests.map(r => ({
      ...r,
      requester: r.requester as User,
      recipient: r.recipient as User
    }));
  }

  async getPendingInvitations(userId: number): Promise<FriendWithUser[]> {
    const requesterTable = alias(users, 'requester');
    const recipientTable = alias(users, 'recipient');
    
    const invitations = await db
      .select({
        id: friends.id,
        requesterId: friends.requesterId,
        recipientId: friends.recipientId,
        status: friends.status,
        createdAt: friends.createdAt,
        updatedAt: friends.updatedAt,
        requester: {
          id: requesterTable.id,
          username: requesterTable.username,
          displayName: requesterTable.displayName,
          photoURL: requesterTable.photoURL,
          collectorAvatarKey: requesterTable.collectorAvatarKey,
          bio: requesterTable.bio,
          location: requesterTable.location,
          profileVisibility: requesterTable.profileVisibility,
        },
        recipient: {
          id: recipientTable.id,
          username: recipientTable.username,
          displayName: recipientTable.displayName,
          photoURL: recipientTable.photoURL,
          collectorAvatarKey: recipientTable.collectorAvatarKey,
          bio: recipientTable.bio,
          location: recipientTable.location,
          profileVisibility: recipientTable.profileVisibility,
        }
      })
      .from(friends)
      .leftJoin(requesterTable, eq(friends.requesterId, requesterTable.id))
      .leftJoin(recipientTable, eq(friends.recipientId, recipientTable.id))
      .where(
        and(
          eq(friends.requesterId, userId),
          eq(friends.status, "pending")
        )
      );

    return invitations.map(r => ({
      ...r,
      requester: r.requester as User,
      recipient: r.recipient as User
    }));
  }

  async sendFriendRequest(requesterId: number, recipientId: number): Promise<Friend> {
    const [friendship] = await db
      .insert(friends)
      .values({
        requesterId,
        recipientId,
        status: "pending"
      })
      .returning();
    return friendship;
  }

  async respondToFriendRequest(friendId: number, status: "accepted" | "declined"): Promise<Friend | undefined> {
    const [updated] = await db
      .update(friends)
      .set({ status, updatedAt: new Date() })
      .where(eq(friends.id, friendId))
      .returning();
    return updated || undefined;
  }

  async getFriendshipStatus(userId1: number, userId2: number): Promise<Friend | undefined> {
    const [friendship] = await db
      .select()
      .from(friends)
      .where(
        or(
          and(eq(friends.requesterId, userId1), eq(friends.recipientId, userId2)),
          and(eq(friends.requesterId, userId2), eq(friends.recipientId, userId1))
        )
      )
      .limit(1);
    return friendship || undefined;
  }

  async removeFriend(friendId: number): Promise<void> {
    await db.delete(friends).where(eq(friends.id, friendId));
  }

  // Social Features - Messages
  async getMessages(userId1: number, userId2: number): Promise<MessageWithUsers[]> {
    const messageList = await db
      .select({
        id: messages.id,
        senderId: messages.senderId,
        recipientId: messages.recipientId,
        content: messages.content,
        imageUrl: messages.imageUrl,
        isRead: messages.isRead,
        createdAt: messages.createdAt,
        sender: {
          id: users.id,
          username: users.username,
          displayName: users.displayName,
          photoURL: users.photoURL,
          collectorAvatarKey: users.collectorAvatarKey,
        },
        recipient: {
          id: users.id,
          username: users.username,
          displayName: users.displayName,
          photoURL: users.photoURL,
          collectorAvatarKey: users.collectorAvatarKey,
        }
      })
      .from(messages)
      .leftJoin(users, eq(messages.senderId, users.id))
      .where(
        or(
          and(eq(messages.senderId, userId1), eq(messages.recipientId, userId2)),
          and(eq(messages.senderId, userId2), eq(messages.recipientId, userId1))
        )
      )
      .orderBy(messages.createdAt, messages.id);

    return messageList.map(m => ({
      ...m,
      sender: m.sender as User,
      recipient: m.recipient as User
    }));
  }

  async sendMessage(senderId: number, recipientId: number, content: string, imageUrl?: string): Promise<Message> {
    const [message] = await db
      .insert(messages)
      .values({
        senderId,
        recipientId,
        content,
        isRead: false,
        imageUrl
      })
      .returning();
    return message;
  }

  async markMessageAsRead(messageId: number, recipientId?: number): Promise<void> {
    await db
      .update(messages)
      .set({ isRead: true })
      .where(and(eq(messages.id, messageId), recipientId === undefined ? undefined : eq(messages.recipientId, recipientId)));
  }

  async getUnreadMessageCount(userId: number): Promise<number> {
    const [result] = await db
      .select({ count: count() })
      .from(messages)
      .where(
        and(
          eq(messages.recipientId, userId),
          eq(messages.isRead, false)
        )
      );
    return result.count;
  }

  async getMessageThreads(userId: number): Promise<{ user: User; lastMessage: Message; unreadCount: number }[]> {
    const result = await db.execute(sql`
      WITH involved AS (
        SELECT *, CASE WHEN sender_id = ${userId} THEN recipient_id ELSE sender_id END AS partner_id
        FROM messages WHERE sender_id = ${userId} OR recipient_id = ${userId}
      ), ranked AS (
        SELECT partner_id, id, created_at,
          row_number() OVER (PARTITION BY partner_id ORDER BY created_at DESC, id DESC) AS rn,
          max(created_at) FILTER (WHERE recipient_id = ${userId}) OVER (PARTITION BY partner_id) AS last_received_at,
          count(*) FILTER (WHERE recipient_id = ${userId} AND NOT is_read) OVER (PARTITION BY partner_id) AS unread_count
        FROM involved
      )
      SELECT * FROM ranked WHERE rn = 1
      ORDER BY last_received_at DESC NULLS LAST, partner_id ASC
    `);
    const rows = result.rows as any[];
    if (!rows.length) return [];
    const [partners, latestMessages] = await Promise.all([
      db.select().from(users).where(inArray(users.id, rows.map(r => Number(r.partner_id)))),
      db.select().from(messages).where(inArray(messages.id, rows.map(r => Number(r.id)))),
    ]);
    const partnerMap = new Map(partners.map(p => [p.id, p]));
    const messageMap = new Map(latestMessages.map(m => [m.id, m]));
    return rows.flatMap(row => {
      const user = partnerMap.get(Number(row.partner_id));
      const lastMessage = messageMap.get(Number(row.id));
      return user && lastMessage ? [{ user, lastMessage, unreadCount: Number(row.unread_count), lastReceivedAt: row.last_received_at }] : [];
    });
  }

  // Social Features - Badges
  async getBadges(): Promise<Badge[]> {
    return await db
      .select()
      .from(badges)
      .where(eq(badges.isActive, true))
      .orderBy(badges.category, badges.name);
  }

  async getUserBadges(userId: number): Promise<(UserBadge & { badge: Badge })[]> {
    const userBadgeList = await db
      .select({
        id: userBadges.id,
        userId: userBadges.userId,
        badgeId: userBadges.badgeId,
        earnedAt: userBadges.earnedAt,
        badge: {
          id: badges.id,
          name: badges.name,
          description: badges.description,
          iconUrl: badges.iconUrl,
          category: badges.category,
          requirement: badges.requirement,
          rarity: badges.rarity,
          points: badges.points,
          unlockHint: badges.unlockHint,
          isActive: badges.isActive,
          createdAt: badges.createdAt,
        }
      })
      .from(userBadges)
      .innerJoin(badges, eq(userBadges.badgeId, badges.id))
      .where(eq(userBadges.userId, userId))
      .orderBy(desc(userBadges.earnedAt));

    return userBadgeList.map(ub => ({
      ...ub,
      badge: ub.badge as Badge
    }));
  }

  async awardBadge(userId: number, badgeId: number): Promise<UserBadge> {
    const [userBadge] = await db
      .insert(userBadges)
      .values({ userId, badgeId })
      .returning();
    if (userBadge) {
      // Feed v1: badge feed event (idempotent, never throws)
      import('./services/feedService').then(m => m.emitBadgeEarned(userId, badgeId)).catch(() => {});
    }
    return userBadge;
  }

  async checkAndAwardBadges(userId: number): Promise<UserBadge[]> {
    const awarded: UserBadge[] = [];
    
    try {
      // Get user's current badges
      const currentBadges = await this.getUserBadges(userId);
      const currentBadgeIds = currentBadges.map(b => b.badgeId);
      
      // Get user's collection stats
      const stats = await this.getCollectionStats(userId);
      const user = await this.getUser(userId);
      
      // Check for badge achievements
      const allBadges = await this.getBadges();
      
      for (const badge of allBadges) {
        // Skip if user already has this badge
        if (currentBadgeIds.includes(badge.id)) continue;
        
        // Parse badge requirement
        const requirement = JSON.parse(badge.requirement);
        let shouldAward = false;
        
        switch (requirement.type) {
          case 'collection_count':
            shouldAward = stats.totalCards >= requirement.value;
            break;
            
          case 'insert_count':
            const insertCount = await db.select({ count: sql`count(*)` })
              .from(userCollections)
              .leftJoin(cards, eq(userCollections.cardId, cards.id))
              .where(and(
                eq(userCollections.userId, userId),
                eq(cards.isInsert, true)
              ));
            shouldAward = Number(insertCount[0].count) >= requirement.value;
            break;
            
          case 'completed_sets':
            // For now, we'll use a simple approximation
            shouldAward = stats.completedSets >= requirement.value;
            break;
            
          case 'friend_count': {
            // Unified model: friends = mutual follows
            const { getFriendIds } = await import('./services/followService');
            shouldAward = (await getFriendIds(userId)).length >= requirement.value;
            break;
          }
            
          case 'message_sent':
          case 'messages_sent':
            const messageCount = await db.select({ count: sql`count(*)` })
              .from(messages)
              .where(eq(messages.senderId, userId));
            shouldAward = Number(messageCount[0].count) >= requirement.value;
            break;
            
          case 'cards_with_notes':
            const notesCount = await db.select({ count: sql`count(*)` })
              .from(userCollections)
              .where(and(
                eq(userCollections.userId, userId),
                isNotNull(userCollections.notes)
              ));
            shouldAward = Number(notesCount[0].count) >= requirement.value;
            break;
            
          case 'login_streak':
            shouldAward = user ? user.loginStreak >= requirement.value : false;
            break;
            
          case 'launch_month':
            if (user) {
              const userCreated = new Date(user.createdAt);
              const launchMonth = new Date('2025-06-01');
              shouldAward = userCreated.getMonth() === launchMonth.getMonth() && 
                           userCreated.getFullYear() === launchMonth.getFullYear();
            }
            break;
            
          case 'user_number':
            shouldAward = user ? user.id <= requirement.value : false;
            break;
            
          case 'cards_added_daily':
            const today = new Date();
            today.setHours(0, 0, 0, 0);
            const tomorrow = new Date(today);
            tomorrow.setDate(tomorrow.getDate() + 1);
            
            const dailyCount = await db.select({ count: sql`count(*)` })
              .from(userCollections)
              .where(and(
                eq(userCollections.userId, userId),
                gte(userCollections.acquiredDate, today),
                lt(userCollections.acquiredDate, tomorrow)
              ));
            shouldAward = Number(dailyCount[0].count) >= requirement.value;
            break;
            
          case 'night_activity':
            const now = new Date();
            const hour = now.getHours();
            shouldAward = hour >= 0 && hour <= 6;
            break;
            
          default:
            console.log(`Unknown badge requirement type: ${requirement.type}`);
            break;
        }
        
        if (shouldAward) {
          try {
            const newBadge = await this.awardBadge(userId, badge.id);
            awarded.push(newBadge);
          } catch (error) {
            console.error('Error awarding badge:', error);
          }
        }
      }
      
      return awarded;
    } catch (error) {
      console.error('Error checking and awarding badges:', error);
      return [];
    }
  }

  async createBadge(insertBadge: InsertBadge): Promise<Badge> {
    const [badge] = await db
      .insert(badges)
      .values(insertBadge)
      .returning();
    return badge;
  }

  // Social Features - Profiles
  async getProfileStats(userId: number): Promise<ProfileStats> {
    const collectionStats = await this.getCollectionStats(userId);
    // Friends = mutual follows (counts come from follows only)
    const { getFriendIds } = await import('./services/followService');
    const friendsCount = (await getFriendIds(userId)).length;
    const badgesCount = (await this.getUserBadges(userId)).length;
    const user = await this.getUser(userId);
    
    return {
      totalCards: collectionStats.totalCards,
      totalValue: collectionStats.totalValue,
      wishlistItems: collectionStats.wishlistItems,
      friendsCount,
      badgesCount,
      completedSets: collectionStats.completedSets,
      loginStreak: user?.loginStreak || 0,
    };
  }

  async updateProfileVisibility(userId: number, visibility: "public" | "friends" | "private"): Promise<void> {
    await db
      .update(users)
      .set({ profileVisibility: visibility })
      .where(eq(users.id, userId));
  }

  async canViewProfile(viewerUserId: number, targetUserId: number): Promise<boolean> {
    // Users can always view their own profile
    if (viewerUserId === targetUserId) return true;
    
    const targetUser = await this.getUser(targetUserId);
    if (!targetUser) return false;
    
    // Check visibility settings
    switch (targetUser.profileVisibility) {
      case "public":
        return true;
      case "private":
        return false;
      case "friends": {
        // Friends = mutual follows (unified model; legacy friends table no
        // longer powers access decisions)
        const { getFollowInfo } = await import('./services/followService');
        return (await getFollowInfo(viewerUserId, targetUserId)).isFriend;
      }
      default:
        return false;
    }
  }

  async canViewCollection(viewerUserId: number, targetUserId: number): Promise<boolean> {
    // User can always view their own collection
    if (viewerUserId === targetUserId) return true;
    
    const targetUser = await this.getUser(targetUserId);
    if (!targetUser) return false;
    
    // Check if collections are visible based on showCollection setting
    if (!targetUser.showCollection) return false;
    
    // Apply same privacy rules as profile
    return this.canViewProfile(viewerUserId, targetUserId);
  }

  async getFriendCollection(viewerUserId: number, friendUserId: number): Promise<CollectionItem[]> {
    // Check if viewer can access friend's collection
    const canView = await this.canViewCollection(viewerUserId, friendUserId);
    if (!canView) {
      throw new Error("You don't have permission to view this collection");
    }
    
    // Get friend's collection with flattened structure
    const collections = await db
      .select()
      .from(userCollections)
      .innerJoin(cards, eq(userCollections.cardId, cards.id))
      .innerJoin(cardSets, eq(cards.setId, cardSets.id))
      .where(eq(userCollections.userId, friendUserId))
      .orderBy(userCollections.acquiredDate);

    return collections.map(row => ({
      id: row.user_collections.id,
      userId: row.user_collections.userId,
      cardId: row.user_collections.cardId,
      condition: row.user_collections.condition,
      acquiredDate: row.user_collections.acquiredDate,
      pricePaid: row.user_collections.salePrice,
      card: {
        id: row.cards.id,
        setId: row.cards.setId,
        cardNumber: row.cards.cardNumber,
        name: row.cards.name,
        variation: row.cards.variation,
        rarity: row.cards.rarity,
        isInsert: row.cards.isInsert,
        description: row.cards.description,
        frontImageUrl: row.cards.frontImageUrl,
        backImageUrl: row.cards.backImageUrl,
        estimatedValue: row.cards.estimatedValue,
        imageUrl: row.cards.frontImageUrl,
        cardSet: {
          id: row.card_sets.id,
          name: row.card_sets.name,
          slug: row.card_sets.slug,
          year: row.card_sets.year,
          manufacturer: null,
          description: row.card_sets.description,
          totalCards: row.card_sets.totalCards,
          imageUrl: row.card_sets.imageUrl,
        }
      }
    }));
  }

  async getFriendWishlist(viewerUserId: number, friendUserId: number): Promise<WishlistItem[]> {
    // Check if viewer can access friend's wishlist
    const canView = await this.canViewCollection(viewerUserId, friendUserId);
    if (!canView) {
      throw new Error("You don't have permission to view this wishlist");
    }
    
    const targetUser = await this.getUser(friendUserId);
    if (!targetUser || !targetUser.showWishlist) {
      throw new Error("Wishlist is not publicly visible");
    }
    
    // Get friend's wishlist with flattened structure
    const wishlists = await db
      .select()
      .from(userWishlists)
      .innerJoin(cards, eq(userWishlists.cardId, cards.id))
      .innerJoin(cardSets, eq(cards.setId, cardSets.id))
      .where(eq(userWishlists.userId, friendUserId))
      .orderBy(userWishlists.priority, userWishlists.addedDate);

    return wishlists.map(row => ({
      id: row.user_wishlists.id,
      userId: row.user_wishlists.userId,
      cardId: row.user_wishlists.cardId,
      priority: row.user_wishlists.priority,
      notes: row.user_wishlists.notes,
      addedDate: row.user_wishlists.addedDate,
      card: {
        id: row.cards.id,
        setId: row.cards.setId,
        cardNumber: row.cards.cardNumber,
        name: row.cards.name,
        variation: row.cards.variation,
        rarity: row.cards.rarity,
        isInsert: row.cards.isInsert,
        description: row.cards.description,
        frontImageUrl: row.cards.frontImageUrl,
        backImageUrl: row.cards.backImageUrl,
        estimatedValue: row.cards.estimatedValue,
        imageUrl: row.cards.frontImageUrl,
        cardSet: {
          id: row.card_sets.id,
          name: row.card_sets.name,
          slug: row.card_sets.slug,
          year: row.card_sets.year,
          manufacturer: null,
          description: row.card_sets.description,
          totalCards: row.card_sets.totalCards,
          imageUrl: row.card_sets.imageUrl,
        }
      }
    }));
  }

  async getFriendProfile(viewerUserId: number, friendUserId: number): Promise<{ user: User; stats: ProfileStats; canViewCollection: boolean; canViewWishlist: boolean; }> {
    // Check if viewer can access friend's profile
    const canView = await this.canViewProfile(viewerUserId, friendUserId);
    if (!canView) {
      throw new Error("You don't have permission to view this profile");
    }
    
    const user = await this.getUser(friendUserId);
    if (!user) {
      throw new Error("User not found");
    }
    
    const stats = await this.getProfileStats(friendUserId);
    const canViewCollection = await this.canViewCollection(viewerUserId, friendUserId);
    const canViewWishlist = canViewCollection && user.showWishlist;
    
    return {
      user,
      stats,
      canViewCollection,
      canViewWishlist,
    };
  }

  async searchUsers(query: string, excludeUserId?: number): Promise<User[]> {
    const searchTerm = `%${query.toLowerCase()}%`;
    
    let searchQuery = db
      .select()
      .from(users)
      .where(
        or(
          ilike(users.username, searchTerm),
          ilike(users.displayName, searchTerm),
          ilike(users.email, searchTerm)
        )
      )
      .limit(20);

    if (excludeUserId) {
      searchQuery = db
        .select()
        .from(users)
        .where(
          and(
            or(
              ilike(users.username, searchTerm),
              ilike(users.displayName, searchTerm),
              ilike(users.email, searchTerm)
            ),
            ne(users.id, excludeUserId)
          )
        )
        .limit(20);
    }

    return await searchQuery;
  }

  // Notification methods
  async getUserNotifications(userId: number, limit: number = 20): Promise<any[]> {
    return await db
      .select()
      .from(notifications)
      .where(eq(notifications.userId, userId))
      .orderBy(desc(notifications.createdAt))
      .limit(limit);
  }

  async getUnreadNotificationCount(userId: number): Promise<number> {
    const result = await db
      .select({ count: count() })
      .from(notifications)
      .where(and(
        eq(notifications.userId, userId),
        eq(notifications.isRead, false)
      ));
    
    return result[0].count;
  }

  async markNotificationAsRead(notificationId: number): Promise<void> {
    await db
      .update(notifications)
      .set({ isRead: true })
      .where(eq(notifications.id, notificationId));
  }

  async markAllNotificationsAsRead(userId: number): Promise<void> {
    await db
      .update(notifications)
      .set({ isRead: true })
      .where(eq(notifications.userId, userId));
  }

  // Market Trends Implementation
  async createMarketTrend(insertMarketTrend: InsertMarketTrend): Promise<MarketTrend> {
    const [marketTrend] = await withDatabaseRetry(
      () => db.insert(marketTrends).values(insertMarketTrend).returning()
    );
    return marketTrend;
  }

  async getMarketTrend(date: string): Promise<MarketTrend | undefined> {
    const [marketTrend] = await db.select().from(marketTrends).where(eq(marketTrends.date, date));
    return marketTrend;
  }

  async getLatestMarketTrend(): Promise<MarketTrend | undefined> {
    const [marketTrend] = await db.select().from(marketTrends)
      .orderBy(desc(marketTrends.createdAt))
      .limit(1);
    return marketTrend;
  }

  async getMarketTrendHistory(days: number): Promise<MarketTrend[]> {
    return await db.select().from(marketTrends)
      .orderBy(desc(marketTrends.date))
      .limit(days);
  }

  async createMarketTrendItem(insertMarketTrendItem: InsertMarketTrendItem): Promise<MarketTrendItem> {
    const [marketTrendItem] = await withDatabaseRetry(
      () => db.insert(marketTrendItems).values(insertMarketTrendItem).returning()
    );
    return marketTrendItem;
  }

  async getMarketTrendItems(trendId: number): Promise<MarketTrendItem[]> {
    return await db.select().from(marketTrendItems)
      .where(eq(marketTrendItems.trendId, trendId))
      .orderBy(desc(marketTrendItems.price));
  }

  // Upcoming Sets methods
  async getUpcomingSets(): Promise<UpcomingSet[]> {
    return await db.select().from(upcomingSets)
      .where(eq(upcomingSets.isActive, true))
      .orderBy(upcomingSets.releaseDateEstimated);
  }

  async getAllUpcomingSets(): Promise<UpcomingSet[]> {
    return await db.select().from(upcomingSets)
      .orderBy(upcomingSets.releaseDateEstimated);
  }

  async getUpcomingSetById(id: number): Promise<UpcomingSet | undefined> {
    const [set] = await db.select().from(upcomingSets)
      .where(eq(upcomingSets.id, id));
    return set;
  }

  async createUpcomingSet(setData: InsertUpcomingSet): Promise<UpcomingSet> {
    const [newSet] = await withDatabaseRetry(
      () => db.insert(upcomingSets).values({
        ...setData,
        lastVerifiedAt: new Date(),
      }).returning()
    );
    return newSet;
  }

  async updateUpcomingSet(id: number, updates: Partial<InsertUpcomingSet>): Promise<UpcomingSet | undefined> {
    const [updatedSet] = await db.update(upcomingSets)
      .set({ ...updates, updatedAt: new Date() })
      .where(eq(upcomingSets.id, id))
      .returning();
    return updatedSet;
  }

  async deleteUpcomingSet(id: number): Promise<void> {
    await db.delete(upcomingSets)
      .where(eq(upcomingSets.id, id));
  }

  async incrementSetInterest(id: number, userId: number): Promise<UpcomingSet | undefined> {
    const [updatedSet] = await db.update(upcomingSets)
      .set({ 
        interestCount: sql`${upcomingSets.interestCount} + 1`,
        updatedAt: new Date()
      })
      .where(eq(upcomingSets.id, id))
      .returning();
    return updatedSet;
  }

  async markSetAsReleased(id: number): Promise<UpcomingSet | undefined> {
    const { upcomingPublicCatchup } = await import('./services/upcomingSetRelease');
    await upcomingPublicCatchup();
    const set = await this.getUpcomingSetById(id);
    if (set && !set.publishedMainSetId) throw new Error('Publication requires a confirmed due date, active upcoming status, and staged checklist');
    return set;
  }

  async trackSetInterest(userId: number, upcomingSetId: number): Promise<boolean> {
    const result = await db.insert(upcomingSetInterests)
      .values({ userId, upcomingSetId })
      .onConflictDoNothing()
      .returning();
    return result.length > 0;
  }

  async getInterestedUserIds(upcomingSetId: number): Promise<number[]> {
    const rows = await db.select({ userId: upcomingSetInterests.userId })
      .from(upcomingSetInterests)
      .where(eq(upcomingSetInterests.upcomingSetId, upcomingSetId));
    return rows.map(r => r.userId);
  }

  async getOrCreateSystemUser(): Promise<User> {
    const systemEmail = 'system@marvelcardvault.com';
    let [systemUser] = await db.select().from(users)
      .where(eq(users.email, systemEmail));
    if (!systemUser) {
      [systemUser] = await db.insert(users).values({
        firebaseUid: 'SYSTEM_USER_MCV',
        username: 'marvelous-card-vault',
        email: systemEmail,
        displayName: 'Marvelous Card Vault',
        plan: 'SUPER_HERO',
        subscriptionStatus: 'active',
        isAdmin: false,
        onboardingComplete: true,
      }).returning();
      console.log('[System] Created system user for automated messages, id:', systemUser.id);
    }
    return systemUser;
  }

  async getUpcomingSetBySourceUrl(sourceUrl: string): Promise<UpcomingSet | undefined> {
    const [set] = await db.select().from(upcomingSets)
      .where(eq(upcomingSets.sourceUrl, sourceUrl));
    return set;
  }

  async getUpcomingSetByName(setName: string): Promise<UpcomingSet | undefined> {
    const [set] = await db.select().from(upcomingSets)
      .where(eq(upcomingSets.setName, setName));
    return set;
  }

  async expireReleasedSets(): Promise<number> {
    const { upcomingPublicCatchup } = await import('./services/upcomingSetRelease');
    return upcomingPublicCatchup();
  }

  // ── Analytics ────────────────────────────────────────────────────────────────
  async logAnalyticsEvent(data: { userId?: number; eventType: string; platform?: string; trigger?: string }): Promise<void> {
    try {
      await db.insert(analyticsEvents).values({
        userId: data.userId ?? null,
        eventType: data.eventType,
        platform: data.platform ?? null,
        trigger: data.trigger ?? null,
      });
    } catch (err) {
      console.error('[Analytics] Failed to log event:', err);
    }
  }

  async recordUserPlatform(userId: number, platform: string): Promise<void> {
    if (!["web", "ios", "android"].includes(platform)) return;
    try {
      await db.execute(sql`
        INSERT INTO user_platforms (user_id, platform)
        VALUES (${userId}, ${platform})
        ON CONFLICT (user_id, platform) DO UPDATE SET last_seen_at = NOW()
      `);
    } catch (err) {
      console.error("[Platforms] Failed to record user platform:", err);
    }
  }

  async getPlatformUsageStats(): Promise<any> {
    // Bucket each user into web-only / ios-only / android-only / multiple /
    // unknown (no platform data yet), with upgrade counts per bucket.
    const result = await db.execute(sql`
      WITH per_user AS (
        SELECT u.id,
               u.plan,
               COUNT(DISTINCT up.platform) AS n_platforms,
               BOOL_OR(up.platform = 'web') AS has_web,
               BOOL_OR(up.platform = 'ios') AS has_ios,
               BOOL_OR(up.platform = 'android') AS has_android
        FROM users u
        LEFT JOIN user_platforms up ON up.user_id = u.id
        WHERE u.firebase_uid IS NULL OR u.firebase_uid != 'SYSTEM_USER_MCV'
        GROUP BY u.id, u.plan
      )
      SELECT CASE
               WHEN n_platforms = 0 THEN 'unknown'
               WHEN n_platforms > 1 THEN 'multiple'
               WHEN has_web THEN 'web'
               WHEN has_ios THEN 'ios'
               ELSE 'android'
             END AS bucket,
             COUNT(*) AS users,
             COUNT(*) FILTER (WHERE plan = 'SUPER_HERO') AS upgraded
      FROM per_user
      GROUP BY bucket
    `);
    const buckets: Record<string, { users: number; upgraded: number }> = {};
    for (const r of result.rows as any[]) {
      buckets[r.bucket] = { users: parseInt(r.users) || 0, upgraded: parseInt(r.upgraded) || 0 };
    }
    return buckets;
  }

  async getAdminFunnelStats(): Promise<any> {
    const r1 = await db.execute(sql`SELECT COUNT(*) AS count FROM users`);
    const r2 = await db.execute(sql`SELECT COUNT(DISTINCT user_id) AS count FROM user_collections`);
    const r3 = await db.execute(sql`SELECT COUNT(*) AS count FROM users WHERE total_logins >= 3`);
    const r4 = await db.execute(sql`SELECT COUNT(*) AS count FROM users WHERE plan = 'SUPER_HERO' AND (firebase_uid IS NULL OR firebase_uid != 'SYSTEM_USER_MCV')`);
    const r5 = await db.execute(sql`
      SELECT COUNT(*) AS count FROM users WHERE plan = 'SIDE_KICK' AND subscription_status = 'cancelled'
    `);

    return {
      signups: parseInt((r1.rows[0] as any).count) || 0,
      addedCard: parseInt((r2.rows[0] as any).count) || 0,
      returningUsers: parseInt((r3.rows[0] as any).count) || 0,
      upgraded: parseInt((r4.rows[0] as any).count) || 0,
      cancelled: parseInt((r5.rows[0] as any).count) || 0,
    };
  }

  async getSignupsByDay(year: number, month: number): Promise<Array<{ date: string; count: number; deleted: number }>> {
    const result = await db.execute(sql`
      WITH account_events AS (
        SELECT created_at AS event_at, 1 AS signups, 0 AS deleted
        FROM users
        WHERE EXTRACT(YEAR FROM created_at) = ${year}
          AND EXTRACT(MONTH FROM created_at) = ${month}
        UNION ALL
        SELECT data_deleted_at AS event_at, 0 AS signups, 1 AS deleted
        FROM account_deletion_jobs
        WHERE status = 'completed'
          AND data_deleted_at IS NOT NULL
          AND EXTRACT(YEAR FROM data_deleted_at) = ${year}
          AND EXTRACT(MONTH FROM data_deleted_at) = ${month}
      )
      SELECT
        TO_CHAR(event_at, 'YYYY-MM-DD') AS date,
        SUM(signups) AS count,
        SUM(deleted) AS deleted
      FROM account_events
      GROUP BY date
      ORDER BY date ASC
    `);
    return result.rows.map((r: any) => ({
      date: r.date as string,
      count: parseInt(r.count) || 0,
      deleted: parseInt(r.deleted) || 0,
    }));
  }

  async getActivityStats(range: 'day' | 'month' | 'year' | 'total'): Promise<Array<{ label: string; count: number; users: number }>> {
    // "Activity" = timestamped user actions we already record: card adds
    // (user_collections.acquired_date), card scans (user_scan_logs), and
    // upgrade-modal analytics events. Buckets are zero-filled and rendered
    // in America/Chicago local time.
    const events = (cutoff: string) => sql`
      SELECT acquired_date AT TIME ZONE 'UTC' AT TIME ZONE 'America/Chicago' AS ts, user_id
        FROM user_collections WHERE acquired_date >= NOW() - ${sql.raw(`INTERVAL '${cutoff}'`)}
      UNION ALL
      SELECT created_at AT TIME ZONE 'UTC' AT TIME ZONE 'America/Chicago', user_id
        FROM user_scan_logs WHERE created_at >= NOW() - ${sql.raw(`INTERVAL '${cutoff}'`)}
      UNION ALL
      SELECT created_at AT TIME ZONE 'UTC' AT TIME ZONE 'America/Chicago', user_id
        FROM analytics_events WHERE created_at >= NOW() - ${sql.raw(`INTERVAL '${cutoff}'`)}
    `;

    let result;
    if (range === 'day') {
      result = await db.execute(sql`
        WITH events AS (${events('24 hours')}),
        buckets AS (
          SELECT generate_series(
            date_trunc('hour', NOW() AT TIME ZONE 'America/Chicago') - INTERVAL '23 hours',
            date_trunc('hour', NOW() AT TIME ZONE 'America/Chicago'), INTERVAL '1 hour') AS bucket)
        SELECT to_char(b.bucket, 'FMHH12AM') AS label,
               COUNT(e.ts) AS count, COUNT(DISTINCT e.user_id) AS users
        FROM buckets b LEFT JOIN events e ON date_trunc('hour', e.ts) = b.bucket
        GROUP BY b.bucket ORDER BY b.bucket
      `);
    } else if (range === 'month') {
      result = await db.execute(sql`
        WITH events AS (${events('30 days')}),
        buckets AS (
          SELECT generate_series(
            date_trunc('day', NOW() AT TIME ZONE 'America/Chicago') - INTERVAL '29 days',
            date_trunc('day', NOW() AT TIME ZONE 'America/Chicago'), INTERVAL '1 day') AS bucket)
        SELECT to_char(b.bucket, 'FMMM/FMDD') AS label,
               COUNT(e.ts) AS count, COUNT(DISTINCT e.user_id) AS users
        FROM buckets b LEFT JOIN events e ON date_trunc('day', e.ts) = b.bucket
        GROUP BY b.bucket ORDER BY b.bucket
      `);
    } else if (range === 'year') {
      result = await db.execute(sql`
        WITH events AS (${events('12 months')}),
        buckets AS (
          SELECT generate_series(
            date_trunc('month', NOW() AT TIME ZONE 'America/Chicago') - INTERVAL '11 months',
            date_trunc('month', NOW() AT TIME ZONE 'America/Chicago'), INTERVAL '1 month') AS bucket)
        SELECT to_char(b.bucket, 'Mon') AS label,
               COUNT(e.ts) AS count, COUNT(DISTINCT e.user_id) AS users
        FROM buckets b LEFT JOIN events e ON date_trunc('month', e.ts) = b.bucket
        GROUP BY b.bucket ORDER BY b.bucket
      `);
    } else {
      result = await db.execute(sql`
        WITH events AS (${events('100 years')})
        SELECT to_char(date_trunc('month', ts), 'Mon YYYY') AS label,
               COUNT(ts) AS count, COUNT(DISTINCT user_id) AS users
        FROM events
        GROUP BY date_trunc('month', ts) ORDER BY date_trunc('month', ts)
      `);
    }
    return (result.rows as any[]).map((r) => ({
      label: r.label as string,
      count: parseInt(r.count) || 0,
      users: parseInt(r.users) || 0,
    }));
  }

  async getUpgradeModalStats(): Promise<any> {
    const r1 = await db.execute(sql`SELECT COUNT(*) AS count FROM analytics_events WHERE event_type = 'upgrade_modal_shown'`);
    const r2 = await db.execute(sql`SELECT COUNT(*) AS count FROM analytics_events WHERE event_type = 'upgrade_clicked'`);
    const r3 = await db.execute(sql`SELECT COUNT(*) AS count FROM analytics_events WHERE event_type = 'upgrade_dismissed'`);
    const byPlatform = await db.execute(sql`
      SELECT platform, event_type, COUNT(*) AS count
      FROM analytics_events
      WHERE event_type IN ('upgrade_modal_shown', 'upgrade_clicked')
      GROUP BY platform, event_type
    `);
    const byTrigger = await db.execute(sql`
      SELECT trigger, COUNT(*) AS count
      FROM analytics_events
      WHERE event_type = 'upgrade_modal_shown' AND trigger IS NOT NULL
      GROUP BY trigger
      ORDER BY count DESC
    `);

    const shownCount = parseInt((r1.rows[0] as any).count) || 0;
    const clickedCount = parseInt((r2.rows[0] as any).count) || 0;

    return {
      shown: shownCount,
      clicked: clickedCount,
      dismissed: parseInt((r3.rows[0] as any).count) || 0,
      conversionRate: shownCount > 0 ? Math.round((clickedCount / shownCount) * 100) : 0,
      byPlatform: byPlatform.rows,
      byTrigger: byTrigger.rows,
    };
  }
}

export const storage = new DatabaseStorage();