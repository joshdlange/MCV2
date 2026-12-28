import { checkChristmas, catchUpChristmas } from './holiday/badge';
import { holidayName, inChristmas } from '../shared/holiday';
import { registerHoliday } from './holiday/routes';
import type { Express } from "express";
import { catalogReadCache } from "./catalogReadCache";
import { suppressAutomaticCatalogMutations } from "./devCatalogSnapshot";
import { upcomingPublicCatchup } from './services/upcomingSetRelease';
import { ensureDiscoveryFresh } from './services/upcomingSetsSync';
import { centralReleaseDate } from '../shared/upcomingRelease';
import { publicUpcomingSet } from '../shared/upcomingAdmin';
import { saveUpcomingSet } from './services/upcomingAdmin';
import express from "express";
import { createServer, type Server } from "http";
import { CollectionLimitExceededError, storage } from "./storage";
import { cardNumberNaturalSortKey } from "./cardNumberSort";
import { getCachedUser, invalidateUserById, setCachedUser } from "./user-cache";
import { insertCardSetSchema, insertCardSchema, insertUserCollectionSchema, insertUserWishlistSchema, insertUserSchema, insertMainSetSchema, insertFriendSchema, insertMessageSchema, insertBadgeSchema, insertUserBadgeSchema } from "../shared/schema";
import { z } from "zod";
import multer from "multer";
import csv from "csv-parser";
import { Readable } from "stream";
import fs from "fs";
import path from "path";
import crypto from "crypto";
import { fileURLToPath } from "url";
import Stripe from "stripe";
import { ebayPricingService } from "./ebay-pricing";
import admin from "firebase-admin";
import { proxyImage } from "./image-proxy";
import { uploadImage } from "./cloudinary";
import { db, pool } from "./db";
import { SoldgraphCache, soldgraphEnabled, ebayCacheLabel } from "./pricing/soldgraph-cache";
import { awardValueScout } from "./pricing/value-scout";
import { allowPriceRefresh } from "./pricing/refresh-throttle";
const soldPricing = new SoldgraphCache(pool);
import { cards, cardSets, mainSets, emailLogs, pendingCardImages, insertPendingCardImageSchema, userCollections, userWishlists, badges, userBadges, migrationLogs, migrationLogCards, adminAuditLogs, users, shareLinks, blocks, friends, userScanLogs, pcBinders, pcBinderCards, pcBinderShareLinks, wishlistShareLinks, PC_BINDER_CATEGORIES, SIDE_KICK_CARD_LIMIT, upcomingSetCandidates, upcomingSets as upcomingSetsTable } from "../shared/schema";
import { imageContributionXp, computeXpProgress } from "../shared/xp";
import { getInitialUsernameSeed, resolveFirebaseUserForSync } from "./services/firebaseUserSync";
import {
  AuthDatabaseAvailabilityTracker,
  DATABASE_UNAVAILABLE_RESPONSE,
  isDatabaseUnavailableError,
} from "./services/authDatabaseAvailability";
import {
  FirebaseDirectoryIdentityError,
  FirebaseDirectoryUnavailableError,
  FirebaseSyncAuthError,
  loadCanonicalFirebaseIdentity,
  verifyFirebaseSyncIdentity,
} from "./services/verifiedFirebaseIdentity";
import {
  InvalidAppleIdentityTokenError,
  verifyAppleIdentityToken,
} from "./services/appleIdentityToken";
import { saveEmailChoice } from "./services/emailChoice";
import { toAuthUser, toPrivateProfileUser, toPublicProfileUser } from "./services/userResponses";
import { normalizeExternalProfileUrl } from "../shared/externalProfileUrl";
import { normalizeTrustedAvatarUrl } from "../shared/trustedAvatarUrl";
import {
  computeUserXp,
  getRecentXpEvents,
  backfillCardAddedXpIfEmpty,
  backfillCardAddedXp,
  awardBinderShareXp,
} from "./services/xpService";
import { sql, eq, ne, ilike, like, and, or, isNull, count, exists, desc, inArray } from "drizzle-orm";
import { findAndUpdateCardImage, batchUpdateCardImages } from "./ebay-image-finder";
import { registerPerformanceRoutes } from "./performance-routes";
import { badgeService } from "./badge-service";
import { recordNativeMobileLogin } from "./services/nativeMobileLogin";
import { marketTrendsService } from "./market-trends-service";
import { binderExportEnabled, registerPcBinderExport } from "./pcBinderExport";
import { registerPcBinderSubsetRoutes } from "./pcBinderSubsetRoutes";
import { registerEbayApiStatusRoute } from "./ebay-api-status-route";
import { ebayBrowseApi } from "./ebay-browse-api";
import { ebayMarketplaceInsights } from "./ebay-marketplace-insights";
import { sendEmail } from "./email";
import { sendResendEmail, sendPasswordResetEmail, verifyUnsubscribeToken } from "./services/emailService";
import * as emailTriggers from "./services/emailTriggers";
import { deleteImageAdminUpload, downloadPublicImage, uploadImageAdminUrl } from "./services/imageMigration";
import { vaultUpgradeAnnouncementTemplate } from "./services/emailTemplates";
import { startEmailCronJobs, startVaultUpgradeDripCron, runVaultUpgradeDripNow, getVaultUpgradeDripStatus } from "./jobs/emailCron";
import { LIFECYCLE_EMAILS, getLifecycleEmail, getLifecycleStatus, getReactivationResults, sendLifecycleWelcome, runFirstCardNudgeNow, startLifecycleEmailCron } from "./jobs/lifecycleEmails";
import { initializeUpcomingSets, syncRSSFeed, expireReleasedSets } from "./services/upcomingSetsSync";
import { verifyRcEntitlement, reconcileRevenueCatSubscriptions, startRevenueCatReconcileCron, SYSTEM_USER_FIREBASE_UID } from "./services/revenueCatSync";
import { hasComplimentaryAccess, setComplimentaryAccess, getComplimentaryAccessHistory } from "./services/complimentaryAccess";
import {
  getSubscriptionTruthOverview,
  finalizePaidStripeRecovery,
  hasActiveStripeRecovery,
  isStripeRecoveryDeadline,
  recordSubscriptionTransition,
  processStripePaymentFailure,
  startStripeRecoveryCron,
  stopStripeRecovery,
  stripeRecoveryEndedByDecline,
} from "./services/subscriptionTruth";
import { uploadUserCardImage, uploadMainSetThumbnail, downloadAndUploadToCloudinary, isCloudinaryUrl } from "./cloudinary";
import { registerMarketplaceRoutes } from "./marketplace-routes";
import { registerScanReviewRoutes } from "./scan-review-routes";
import { registerDevScanRoutes } from "./devScanRoutes";
import { registerVaultCoverRoutes } from "./vaultCoverRoutes";
import { registerFavoriteSetRoutes } from "./favoriteSetRoutes";
import { registerDashboardAnalyticsRoutes } from "./dashboardAnalytics";
import { publicVaultCoverId } from "./services/vaultCoverService";
import { registerDevImageReviewRoutes } from "./devImageReviewRoutes";
import { isDevScanVisualEnabled } from "./services/devScanVisual";
import { canAutoApproveCardPhoto, imageReviewDetails } from "./services/cardPhotoReviewPolicy";
import { approveDevCardImage } from "./services/devApproveCardImage";
import { optimizedStorage, tokenizeSearch } from "./optimized-storage";
import {
  AccountDeletionPendingError,
  AccountNotFoundError,
  deleteAccountPermanently,
  shouldSuppressAccountDeletionEmailEvent,
  startAccountDeletionRetryWorker,
} from "./services/accountDeletion";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function stripeSubscriptionCurrentlyGrantsAccess(subscriptionId: string | null | undefined): Promise<boolean> {
  if (!subscriptionId) return false;
  try {
    const subscription = await stripe.subscriptions.retrieve(subscriptionId);
    return ['active', 'trialing', 'past_due', 'unpaid'].includes(subscription.status);
  } catch (error) {
    console.error(`[Subscription Truth] Could not verify Stripe subscription ${subscriptionId}:`, error);
    throw error;
  }
}

// Configure multer for file uploads
const upload = multer({ storage: multer.memoryStorage() });

// Initialize Firebase Admin
if (!admin.apps.length) {
  const serviceAccountKey = process.env.FIREBASE_SERVICE_ACCOUNT_KEY;
  if (!serviceAccountKey) {
    throw new Error("Missing required secret: FIREBASE_SERVICE_ACCOUNT_KEY");
  }
  let serviceAccount: object;
  try {
    serviceAccount = JSON.parse(serviceAccountKey);
  } catch (e) {
    throw new Error("FIREBASE_SERVICE_ACCOUNT_KEY is not valid JSON");
  }
  admin.initializeApp({
    credential: admin.credential.cert(serviceAccount as admin.ServiceAccount),
  });
}

// Initialize Stripe
if (!process.env.STRIPE_SECRET_KEY) {
  throw new Error('Missing required Stripe secret: STRIPE_SECRET_KEY');
}
const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);

// Middleware to authenticate Firebase users
// Throttle user-platform writes to at most once per user+platform per hour.
// Swept periodically so it can't grow unbounded in a long-lived process.
const platformSeenCache = new Map<string, number>();
const authDatabaseAvailability = new AuthDatabaseAvailabilityTracker();
setInterval(() => {
  const cutoff = Date.now() - 60 * 60 * 1000;
  for (const [key, ts] of platformSeenCache) {
    if (ts < cutoff) platformSeenCache.delete(key);
  }
}, 30 * 60 * 1000).unref();

const authenticateUser = async (req: any, res: any, next: any) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ message: 'No authorization token provided' });
  }

  const token = authHeader.substring(7);
  
  try {
    const decodedToken = await admin.auth().verifyIdToken(token);

    // Short-lived cache (30s) avoids a DB round trip on every authenticated request;
    // invalidated in storage.updateUser/deleteUser so plan/admin changes stay fresh.
    let user = getCachedUser(decodedToken.uid);
    if (!user) {
      user = await storage.getUserByFirebaseUid(decodedToken.uid);
      if (user) setCachedUser(decodedToken.uid, user);
    }

    if (!user) {
      return res.status(404).json({ message: 'User not found in database' });
    }
    
    req.user = user;

    // Record which platform this user is on (fire-and-forget, throttled).
    const platform = req.headers["x-app-platform"];
    if (!req.path.startsWith("/api/admin/scan-review") &&
        typeof platform === "string" && ["web", "ios", "android"].includes(platform)) {
      const key = `${user.id}:${platform}`;
      const now = Date.now();
      const last = platformSeenCache.get(key);
      if (!last || now - last > 60 * 60 * 1000) {
        platformSeenCache.set(key, now);
        storage.recordUserPlatform(user.id, platform).catch(() => {
          // Failed write (e.g. table not ready yet at boot) — allow retry on next request.
          platformSeenCache.delete(key);
        });
      }
    }

    next();
  } catch (error) {
    console.error('Token verification failed');
    res.status(401).json({ message: 'Invalid authorization token' });
  }
};

function validateCriticalDependencies() {
  const missing: string[] = [];
  
  if (typeof users === 'undefined') missing.push('users (schema table)');
  if (typeof userCollections === 'undefined') missing.push('userCollections (schema table)');
  if (typeof cards === 'undefined') missing.push('cards (schema table)');
  if (typeof cardSets === 'undefined') missing.push('cardSets (schema table)');
  if (typeof mainSets === 'undefined') missing.push('mainSets (schema table)');
  if (typeof db === 'undefined') missing.push('db (database connection)');
  if (typeof eq === 'undefined') missing.push('eq (drizzle operator)');
  if (typeof sql === 'undefined') missing.push('sql (drizzle operator)');
  if (typeof storage === 'undefined') missing.push('storage (storage interface)');
  if (typeof insertUserCollectionSchema === 'undefined') missing.push('insertUserCollectionSchema');
  if (typeof insertUserWishlistSchema === 'undefined') missing.push('insertUserWishlistSchema');
  if (typeof badgeService === 'undefined') missing.push('badgeService');
  
  if (!users?.plan) missing.push('users.plan (column reference)');
  if (!users?.id) missing.push('users.id (column reference)');
  if (!users?.shippingAddressJson) missing.push('users.shippingAddressJson (column reference)');
  if (!userCollections?.userId) missing.push('userCollections.userId (column reference)');
  if (!userCollections?.cardId) missing.push('userCollections.cardId (column reference)');
  
  if (typeof storage?.addToCollection !== 'function') missing.push('storage.addToCollection()');
  if (typeof storage?.removeFromCollection !== 'function') missing.push('storage.removeFromCollection()');
  if (typeof storage?.updateCollectionItem !== 'function') missing.push('storage.updateCollectionItem()');
  if (typeof storage?.addToWishlist !== 'function') missing.push('storage.addToWishlist()');
  if (typeof storage?.removeFromWishlist !== 'function') missing.push('storage.removeFromWishlist()');
  if (typeof storage?.getUserCollection !== 'function') missing.push('storage.getUserCollection()');
  if (typeof storage?.getUserWishlist !== 'function') missing.push('storage.getUserWishlist()');

  if (missing.length > 0) {
    const errorMsg = `CRITICAL STARTUP ERROR: Missing dependencies for core collection/wishlist functionality:\n  - ${missing.join('\n  - ')}`;
    console.error(errorMsg);
    throw new Error(errorMsg);
  }
  
  console.log('Core dependency validation passed: collection & wishlist endpoints ready');
}

export async function registerRoutes(app: Express, existingServer?: Server): Promise<Server> {
  registerHoliday(app, authenticateUser);
  catchUpChristmas().catch(() => console.error('Christmas visit catch-up failed'));
  // Catalog writes invalidate local metadata immediately. Other instances expire
  // within 15 seconds; no collector/account responses enter this cache.
  app.use((req, res, next) => {
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) &&
      /^\/api\/(?:main-sets|card-sets|cards|admin)(?:\/|$)/.test(req.path)) {
      res.on('finish', () => {
        if (res.statusCode < 400) catalogReadCache.invalidate();
      });
    }
    next();
  });
  // Reads catch up even on an autoscaled instance that slept through midnight.
  app.use(['/api/main-sets', '/api/card-sets', '/api/cards', '/api/upcoming-sets'], async (_req, res, next) => {
    try {
      if (await upcomingPublicCatchup()) catalogReadCache.invalidate();
      void ensureDiscoveryFresh().catch(error => console.error('[Upcoming discovery catchup]', error));
      res.setHeader('Cache-Control', 'no-store');
      next();
    } catch (error) {
      console.error('[Upcoming catalog catchup]', error);
      res.status(503).json({ message: 'Catalog release checks temporarily unavailable. Please retry.' });
    }
  });
  
  validateCriticalDependencies();
  
  app.get("/.well-known/assetlinks.json", (req, res) => {
    const assetLinks = [
      {
        relation: ["delegate_permission/common.handle_all_urls"],
        target: {
          namespace: "android_app",
          package_name: "com.marvelcardvault.app",
          sha256_cert_fingerprints: [process.env.ANDROID_SHA256_FINGERPRINT || ""]
        }
      }
    ];
    res.setHeader("Content-Type", "application/json");
    res.setHeader("Cache-Control", "no-store");
    res.status(200).json(assetLinks);
  });

  // Create admin user endpoint (legacy initial-setup tool — now admin-only)
  app.post("/api/admin/create-user", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        console.warn(`[Security] Denied /api/admin/create-user attempt by user ${req.user.id} (not admin)`);
        return res.status(403).json({ message: 'Admin access required' });
      }

      const adminData = {
        firebaseUid: 'admin-system',
        username: 'admin',
        email: 'admin@marvelcardvault.com',
        displayName: 'Admin User',
        isAdmin: true,
        plan: 'SUPER_HERO',
        subscriptionStatus: 'active'
      };

      // Idempotent: match by stable email (the old check used a timestamped
      // firebaseUid that never matched, so every call created a new admin row)
      const existingUser = await storage.getUserByEmail(adminData.email);
      if (existingUser) {
        return res.json({ message: 'Admin user already exists', user: existingUser });
      }

      const user = await storage.createUser(adminData);
      console.log(`[Security] Admin user created via /api/admin/create-user by user ${req.user.id}`);
      res.json({ message: 'Admin user created', user });
    } catch (error) {
      console.error('Error creating admin user:', error);
      res.status(500).json({ message: 'Failed to create admin user' });
    }
  });

  // Auth Routes - Sync Firebase user with backend
  app.post("/api/auth/sync", async (req, res) => {
    const suppliedRequestId = req.headers["x-request-id"];
    const requestId =
      typeof suppliedRequestId === "string" &&
      suppliedRequestId.length <= 128 &&
      /^[a-zA-Z0-9._-]+$/.test(suppliedRequestId)
        ? suppliedRequestId
        : crypto.randomUUID();
    res.setHeader("X-Request-Id", requestId);
    let verifiedFirebaseUid: string | undefined;
    try {
      const { refShareToken } = req.body;
      const nativeLogin = z.object({
        sessionId: z.string().min(8).max(128).regex(/^[a-zA-Z0-9-]+$/),
        platform: z.enum(["android", "ios"]),
      }).safeParse(req.body?.nativeLogin);
      const verifiedIdentity = await verifyFirebaseSyncIdentity(
        admin.auth(),
        req.headers.authorization,
      );
      const firebaseUid = verifiedIdentity.uid;
      verifiedFirebaseUid = firebaseUid;

      const syncResult = await resolveFirebaseUserForSync(firebaseUid, async () => {
        const identity = await loadCanonicalFirebaseIdentity(
          admin.auth(),
          verifiedIdentity,
        );
        const email = identity.email;
        const displayName = identity.displayName;
        // UID, email, name and photo are all sourced from Firebase Admin above,
        // never from the request body.
        const isAdminEmail = email === 'joshdlange045@gmail.com';
        const fallbackEmail = email || `${firebaseUid}@apple.local`;
        const userData = {
          firebaseUid,
          username: getInitialUsernameSeed(displayName, fallbackEmail),
          email: fallbackEmail,
          displayName: displayName || fallbackEmail.split('@')[0],
          photoURL: normalizeTrustedAvatarUrl(identity.photoURL),
          isAdmin: isAdminEmail,
          plan: 'SIDE_KICK',
          subscriptionStatus: 'active'
        };
        return userData;
      });
      let user = syncResult.user;

      if (syncResult.created) {
        console.log('Created new user:', user.id, 'isAdmin:', user.isAdmin);

        // Organic-funnel attribution: if this signup arrived via a shared PC
        // binder link, stamp the token on the new account (creation only —
        // never updatable later). Validated against real tokens; failures
        // never block signup.
        if (syncResult.created && refShareToken && typeof refShareToken === 'string' && refShareToken.length <= 64) {
          try {
            const [refLink] = await db
              .select({ id: pcBinderShareLinks.id })
              .from(pcBinderShareLinks)
              .where(eq(pcBinderShareLinks.token, refShareToken))
              .limit(1);
            if (refLink) {
              await db.update(users).set({ signupShareToken: refShareToken }).where(eq(users.id, user.id));
              console.log('Attributed signup', user.id, 'to PC binder share token');
            }
          } catch (err) {
            console.error('Share-token attribution failed (non-blocking):', err);
          }
        }
        
        // Note: Welcome email is now sent after onboarding is complete
        // so we have their actual chosen username, not just email prefix
        
        // Auto-friend new users with Joshua (admin user ID: 337)
        if (!user.isAdmin && user.id !== 337) {
          // Follow system: instant mutual follow so every new collector starts
          // with 1 follower and 1 friend (the creator). Legacy friends row is
          // still written below for the older Social surfaces.
          try {
            const { makeFriends } = await import('./services/followService');
            await makeFriends(337, user.id);
          } catch (error) {
            console.error('Error auto-following new user:', error);
          }
          try {
            console.log('Attempting to auto-friend user', user.id, 'with Joshua (337)');
            // Check if friendship already exists
            const existingFriendship = await storage.getFriendshipStatus(337, user.id);
            console.log('Existing friendship check result:', existingFriendship);
            if (!existingFriendship) {
              // Create friendship - Joshua as requester, new user as recipient, auto-accepted
              console.log('Creating friend request from Joshua (337) to user', user.id);
              await storage.sendFriendRequest(337, user.id);
              const friendship = await storage.getFriendshipStatus(337, user.id);
              console.log('Friendship created:', friendship);
              if (friendship) {
                console.log('Accepting friendship with ID:', friendship.id);
                await storage.respondToFriendRequest(friendship.id, 'accepted');
                console.log('Auto-friended new user', user.id, 'with Joshua (337)');
              }
            } else {
              console.log('Friendship already exists, skipping auto-friend');
            }
          } catch (error) {
            console.error('Error auto-friending new user:', error);
            // Don't fail the user creation if auto-friending fails
          }

          // Welcome DM from Josh. Deliberately bypasses the message push
          // (notifyNewMessage is only wired to the send routes) so there is no
          // notification buzz — just the unread red bubble in the app.
          try {
            await storage.sendMessage(
              337,
              user.id,
              "Hey, I'm Josh, the creator of MCV. Thank you for checking it out and joining our community. If you need anything, have questions or feedback, shoot me a note. Welcome to the Vault."
            );
            console.log('Welcome message sent to new user', user.id);
          } catch (error) {
            console.error('Error sending welcome message (non-blocking):', error);
          }
        }
      } else {
        console.log('Found existing user:', user.id, 'isAdmin:', user.isAdmin);
        
        // Ensure admin status is correct for known admin users
        if (user && verifiedIdentity.email === 'joshdlange045@gmail.com' && !user.isAdmin) {
          await storage.updateUser(user.id, { isAdmin: true });
          user = await storage.getUserByFirebaseUid(firebaseUid);
          console.log('Updated user admin status:', user?.isAdmin);
        }
      }
      
      // Track login and check badges on sync
      if (user) {
        // Capture the PRE-login lastLogin before recordUserLogin overwrites it,
        // so dormant-return badge checks compare against the real prior visit.
        const priorLastLogin = user.lastLogin;
        const wasFirstLogin = !user.lastLogin;
        try {
          const totalLogins = await storage.recordUserLogin(firebaseUid);
          if (totalLogins !== undefined) {
            user = { ...user, totalLogins };
          }
        } catch (error) {
          console.error('Failed to track login:', error);
        }
        if (inChristmas()) await checkChristmas(user.id).catch(() => console.warn('Christmas sync unavailable'));
        await badgeService.checkBadgesOnLogin(user.id, priorLastLogin);
        
        // Run retroactive badge checks for new users
        if (wasFirstLogin) {
          await badgeService.runRetroactiveBadgeChecks(user.id);
        }

        // Native launches are a separate, idempotent ledger. Web syncs and
        // foreground refreshes do not include this payload and never count.
        if (nativeLogin.success) {
          const nativeResult = await recordNativeMobileLogin(
            user.id,
            nativeLogin.data.sessionId,
            nativeLogin.data.platform,
          );
          // Return the just-recorded count, not the pre-launch user snapshot.
          user = { ...user, nativeMobileLogins: nativeResult.loginNumber };
          await badgeService.checkVaultRegular(
            user.id,
            nativeResult.loginNumber,
          );
        }
      }
      
      if (!user) {
        throw new Error("User synchronization did not produce a user");
      }
      authDatabaseAvailability.recovery(requestId, firebaseUid);
      res.json({ user: toAuthUser(user) });
    } catch (error) {
      if (error instanceof FirebaseSyncAuthError) {
        return res.status(error.status).json({
          message: error.message,
          code: error.code,
        });
      }
      if (error instanceof FirebaseDirectoryUnavailableError) {
        res.setHeader("Cache-Control", "no-store");
        res.setHeader("Retry-After", "2");
        return res.status(error.status).json({
          message: error.message,
          code: error.code,
          retryable: error.retryable,
        });
      }
      if (error instanceof FirebaseDirectoryIdentityError) {
        res.setHeader("Cache-Control", "no-store");
        return res.status(error.status).json({
          message: error.message,
          code: error.code,
          retryable: error.retryable,
        });
      }
      if (
        verifiedFirebaseUid &&
        isDatabaseUnavailableError(error)
      ) {
        authDatabaseAvailability.failure(requestId, verifiedFirebaseUid, error);
        res.setHeader("Cache-Control", "no-store");
        res.setHeader("Retry-After", "2");
        return res.status(503).json(DATABASE_UNAVAILABLE_RESPONSE);
      }
      console.error('Auth sync error:', error);
      res.status(500).json({ message: 'Failed to sync user' });
    }
  });

  app.post("/api/auth/apple-sign-in", async (req, res) => {
    try {
      const { identityToken, rawNonce } = req.body;
      if (
        typeof identityToken !== "string" ||
        typeof rawNonce !== "string" ||
        identityToken.length > 10_000 ||
        rawNonce.length < 16 ||
        rawNonce.length > 256
      ) {
        return res.status(400).json({ error: "identityToken and rawNonce are required" });
      }

      const {
        appleUserId: appleSub,
        email: appleEmail,
      } = await verifyAppleIdentityToken(identityToken, rawNonce);

      // Resolve the account this Apple sub should sign into
      // Priority: 1) already mapped by appleUserId, 2) email match with existing account, 3) new Apple account
      let linkedUser = await storage.getUserByAppleUserId(appleSub);

      if (!linkedUser && appleEmail) {
        linkedUser = await storage.getUserByEmail(appleEmail);
        if (linkedUser) {
          console.log(`Apple sign-in: linking verified Apple identity to existing account ${linkedUser.id}`);
        }
      }

      // Persist the apple sub on the user record so subsequent sign-ins (no email) still work
      if (linkedUser && !linkedUser.appleUserId) {
        await storage.updateUser(linkedUser.id, { appleUserId: appleSub } as any);
      }

      const linkedFirebaseUid = linkedUser ? linkedUser.firebaseUid : `apple_${appleSub}`;

      // Ensure Firebase Auth user exists for the resolved UID
      let existingFirebaseUser;
      try {
        existingFirebaseUser = await admin.auth().getUser(linkedFirebaseUid);
      } catch (_e) {
        existingFirebaseUser = null;
      }

      if (!existingFirebaseUser) {
        const createParams: admin.auth.CreateRequest = { uid: linkedFirebaseUid };
        if (appleEmail) createParams.email = appleEmail;
        try {
          await admin.auth().createUser(createParams);
        } catch (createError: any) {
          if (createError.code === "auth/email-already-exists") {
            await admin.auth().createUser({ uid: linkedFirebaseUid });
          } else {
            throw createError;
          }
        }
      }

      const customToken = await admin.auth().createCustomToken(linkedFirebaseUid, {
        provider: "apple.com",
        appleUserId: appleSub,
      });

      return res.json({ customToken });
    } catch (error: any) {
      if (error instanceof InvalidAppleIdentityTokenError) {
        return res.status(401).json({ error: "Invalid Apple identity token" });
      }
      console.error("Apple sign-in error:", error);
      return res.status(500).json({ error: "Failed to process Apple sign-in" });
    }
  });

  // Get current user
  app.get("/api/auth/me", authenticateUser, async (req: any, res) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      // Authentication may cache identity; entitlements must be fresh.
      const user = await storage.getUser(req.user.id);
      if (!user) return res.status(401).json({ message: "Account no longer exists" });
      res.json({ user: toAuthUser(user) });
    } catch {
      res.status(503).json({ message: "Account refresh temporarily unavailable" });
    }
  });

  // Simple in-memory rate limiter for the public forgot-password endpoint.
  // Limits: 5 requests per hour per IP, and 3 per hour per email address.
  const passwordResetAttempts = new Map<string, { count: number; windowStart: number }>();
  const PASSWORD_RESET_WINDOW_MS = 60 * 60 * 1000; // 1 hour
  function isPasswordResetRateLimited(key: string, maxPerWindow: number): boolean {
    const now = Date.now();
    const entry = passwordResetAttempts.get(key);
    if (!entry || now - entry.windowStart > PASSWORD_RESET_WINDOW_MS) {
      passwordResetAttempts.set(key, { count: 1, windowStart: now });
      return false;
    }
    entry.count++;
    return entry.count > maxPerWindow;
  }
  // Periodically evict stale entries so the map doesn't grow unbounded
  setInterval(() => {
    const now = Date.now();
    passwordResetAttempts.forEach((entry, key) => {
      if (now - entry.windowStart > PASSWORD_RESET_WINDOW_MS) {
        passwordResetAttempts.delete(key);
      }
    });
  }, 15 * 60 * 1000).unref();

  // Request a password reset email (sent via Resend).
  // Firebase Auth generates the reset link — token generation, expiration,
  // and validation are fully handled by Firebase. This endpoint only wraps
  // the link in the branded template and delivers it via Resend.
  app.post("/api/auth/forgot-password", async (req, res) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!email || !emailRegex.test(email)) {
      return res.status(400).json({
        code: 'auth/invalid-email',
        message: 'Please enter a valid email address.',
      });
    }

    const clientIp = (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() || req.ip || 'unknown';
    if (
      isPasswordResetRateLimited(`ip:${clientIp}`, 5) ||
      isPasswordResetRateLimited(`email:${email}`, 3)
    ) {
      return res.status(429).json({
        code: 'auth/too-many-requests',
        message: 'Too many password reset requests. Please try again later.',
      });
    }

    // Always return the same generic response whether or not the account
    // exists — and even if the send fails — to prevent email enumeration
    // (matches Firebase's own email-enumeration-protection behavior).
    const genericResponse = {
      success: true,
      message: 'If an account exists for that email, a password reset link has been sent.',
    };

    try {
      // Check account existence first — generatePasswordResetLink throws an
      // opaque auth/internal-error for unknown emails, so this gives us a
      // clean signal without masking genuine internal failures.
      try {
        await admin.auth().getUserByEmail(email);
      } catch (error: any) {
        if (error?.code === 'auth/user-not-found') {
          console.log(`[Password Reset] No account found for requested email — no email sent`);
          return res.json(genericResponse);
        }
        throw error;
      }

      const resetLink = await admin.auth().generatePasswordResetLink(email);
      await sendPasswordResetEmail({ to: email, resetUrl: resetLink });
    } catch (error) {
      // Log internally but never surface a failure — a 500 here would let an
      // attacker distinguish existing accounts from unknown ones during
      // provider outages, and federated-only accounts (Google/Apple sign-in)
      // may not support password reset links at all.
      console.error('[Password Reset] Failed to generate/send reset email:', error);
    }
    return res.json(genericResponse);
  });

  // Onboarding routes
  app.get("/api/onboarding/check-username", authenticateUser, async (req: any, res) => {
    try {
      const username = req.query.username as string;
      
      // Validate username format (3-20 chars, lowercase, underscores only)
      const usernameRegex = /^[a-z0-9_]{3,20}$/;
      if (!usernameRegex.test(username)) {
        return res.status(400).json({ 
          available: false,
          message: 'Username must be 3-20 characters, lowercase letters, numbers, and underscores only' 
        });
      }
      
      // Check if username is already taken by another user
      const existingUser = await storage.getUserByUsername(username);
      // Allow current user to keep their own username
      const isAvailable = !existingUser || existingUser.id === req.user.id;
      
      res.json({ 
        available: isAvailable,
        message: isAvailable ? 'Username is available' : 'Username is already taken'
      });
    } catch (error) {
      console.error('Check username error:', error);
      res.status(500).json({ message: 'Failed to check username availability' });
    }
  });

  app.post("/api/onboarding/complete", authenticateUser, async (req: any, res) => {
    try {
      const { username, heardAbout, favoriteSets, pushEnabled } = req.body;
      
      // Validate username format
      const usernameRegex = /^[a-z0-9_]{3,20}$/;
      if (!usernameRegex.test(username)) {
        return res.status(400).json({ 
          message: 'Invalid username format' 
        });
      }
      
      // "How did you hear about us?" is now deferred to a later sign-in
      // (HeardAboutPrompt); accept it here if provided, but never require it.

      // Check if username is taken by another user
      const existingUser = await storage.getUserByUsername(username);
      if (existingUser && existingUser.id !== req.user.id) {
        return res.status(400).json({ 
          message: 'Username is already taken' 
        });
      }
      
      // Update user with onboarding data
      const updatedUser = await storage.updateUser(req.user.id, {
        username,
        ...(typeof heardAbout === 'string' && heardAbout.trim()
          ? { heardAbout: heardAbout.trim().slice(0, 200) }
          : {}),
        favoriteSets: favoriteSets ? [favoriteSets] : [],
        // New accounts default on at creation. Never reset a saved preference
        // on onboarding. Honor an explicit opt-out from pre-update clients.
        ...(req.body.marketingOptIn === false ? { marketingOptIn: false, emailUpdates: false } : {}),
        pushEnabled: pushEnabled === true,
        onboardingComplete: true
      });
      
      // Send lifecycle welcome email (fire-and-forget: never blocks signup,
      // launch-date-gated so existing users are never emailed retroactively,
      // deduped via email_logs so it can never send twice).
      sendLifecycleWelcome({
        id: req.user.id,
        email: req.user.email,
        createdAt: req.user.createdAt || updatedUser.createdAt,
      }).catch(error => {
        console.error('Failed to send welcome email:', error);
      });
      
      res.json({ user: toAuthUser(updatedUser) });
    } catch (error) {
      console.error('Complete onboarding error:', error);
      res.status(500).json({ message: 'Failed to complete onboarding' });
    }
  });

  // Get all users (admin only)
  app.get("/api/users", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: 'Admin access required' });
      }
      
      const users = await storage.getAllUsers();
      res.json(users.map((user) => ({
        ...user,
        photoURL: normalizeTrustedAvatarUrl(user.photoURL),
      })));
    } catch (error) {
      console.error('Get users error:', error);
      res.status(500).json({ message: "Failed to fetch users" });
    }
  });

  // Admin users endpoint - matches frontend expectation
  app.get("/api/admin/users", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: 'Admin access required' });
      }
      
      // All aggregates are set-based (GROUP BY user_id) so this stays fast
      // regardless of user count — no per-user queries.
      const { getLifecycleUserRows } = await import('./services/lifecycleIntelligence');
      const [users, cardCountsResult, badgeXpResult, imageCountResult, ledgerXpResult, lifecycleMap] = await Promise.all([
        storage.getAllUsers(),
        db.execute(sql`
          SELECT user_id, COUNT(*) as card_count 
          FROM user_collections 
          GROUP BY user_id
        `),
        db.execute(sql`
          SELECT ub.user_id, SUM(
            COALESCE(b.points, CASE LOWER(COALESCE(b.rarity, 'bronze'))
              WHEN 'bronze' THEN 10
              WHEN 'silver' THEN 25
              WHEN 'gold' THEN 50
              WHEN 'platinum' THEN 100
              WHEN 'special' THEN 250
              ELSE 10 END)
          ) as badge_xp
          FROM user_badges ub
          JOIN badges b ON ub.badge_id = b.id
          GROUP BY ub.user_id
        `),
        db.execute(sql`
          SELECT user_id, COUNT(*) as approved_count
          FROM pending_card_images
          WHERE status = 'approved'
          GROUP BY user_id
        `),
        db.execute(sql`
          SELECT user_id, SUM(points) as ledger_xp
          FROM xp_events
          WHERE event_type IN ('card_added', 'subset_binder_share_first', 'subset_binder_share_daily')
          GROUP BY user_id
        `),
        getLifecycleUserRows(),
      ]);

      const cardCountMap = new Map<number, number>();
      for (const row of cardCountsResult.rows as any[]) {
        cardCountMap.set(row.user_id, parseInt(row.card_count));
      }
      const badgeXpMap = new Map<number, number>();
      for (const row of badgeXpResult.rows as any[]) {
        badgeXpMap.set(row.user_id, parseInt(row.badge_xp) || 0);
      }
      const imageXpMap = new Map<number, number>();
      for (const row of imageCountResult.rows as any[]) {
        imageXpMap.set(row.user_id, imageContributionXp(parseInt(row.approved_count) || 0));
      }
      const ledgerXpMap = new Map<number, number>();
      for (const row of ledgerXpResult.rows as any[]) {
        ledgerXpMap.set(row.user_id, parseInt(row.ledger_xp) || 0);
      }
      
      const usersWithCounts = users.map(user => {
        const totalXp = (badgeXpMap.get(user.id) || 0)
          + (imageXpMap.get(user.id) || 0)
          + (ledgerXpMap.get(user.id) || 0);
        const lc = lifecycleMap.get(user.id);
        return {
          ...user,
          photoURL: normalizeTrustedAvatarUrl(user.photoURL),
          cardsInCollection: cardCountMap.get(user.id) || 0,
          totalXp,
          collectorLevel: computeXpProgress(totalXp).level,
          lifecycleStage: lc?.stage || null,
          pcBinderCount: lc?.pcBinderCount || 0,
          wishlistCount: lc?.wishlistCount || 0,
          imagesUploaded: lc?.imagesUploaded || 0,
          sharedBinders: lc?.sharedBinders || 0,
          platforms: lc?.platforms || [],
          platformFirstSeen: lc?.platformFirstSeen || null,
        };
      });
      
      res.json(usersWithCounts);
    } catch (error) {
      console.error('Get admin users error:', error);
      res.status(500).json({ message: "Failed to fetch users" });
    }
  });

  // Image Admins are a narrow role: they may only replace card image URLs.
  // Full admins are included so their image-edit totals are visible too.
  app.get("/api/admin/image-admins", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) return res.status(403).json({ message: 'Admin access required' });
      const result = await db.execute(sql`
        SELECT
          u.id,
          u.username,
          u.display_name,
          u.is_admin,
          u.image_admin,
          COUNT(DISTINCT aal.entity_id) FILTER (
            WHERE aal.action_type = 'card_image_update' AND aal.entity_type = 'card'
          ) AS cards_edited,
          COUNT(aal.id) FILTER (
            WHERE aal.action_type = 'card_image_update' AND aal.entity_type = 'card'
          ) AS total_edits,
          MAX(aal.created_at) FILTER (
            WHERE aal.action_type = 'card_image_update' AND aal.entity_type = 'card'
          ) AS last_edit_at
        FROM users u
        LEFT JOIN admin_audit_logs aal ON aal.admin_user_id = u.id
        WHERE u.is_admin = true
          OR u.image_admin = true
          OR EXISTS (
            SELECT 1 FROM admin_audit_logs history
            WHERE history.admin_user_id = u.id
              AND history.action_type = 'card_image_update'
              AND history.entity_type = 'card'
          )
        GROUP BY u.id, u.username, u.display_name, u.is_admin, u.image_admin
        ORDER BY u.is_admin DESC, u.username ASC
      `);
      res.json(result.rows.map((row: any) => ({
        id: row.id,
        username: row.username,
        displayName: row.display_name,
        isAdmin: row.is_admin,
        imageAdmin: row.image_admin,
        cardsEdited: parseInt(row.cards_edited) || 0,
        totalEdits: parseInt(row.total_edits) || 0,
        lastEditAt: row.last_edit_at || null,
      })));
    } catch (error) {
      console.error('Get image admins error:', error);
      res.status(500).json({ message: 'Failed to fetch Image Admins' });
    }
  });

  app.get("/api/admin/image-admins/:id/activity", authenticateUser, async (req: any, res) => {
    if (!req.user.isAdmin) return res.status(403).json({ message: 'Admin access required' });
    const id = Number(req.params.id);
    const interval = req.query.interval ?? "day";
    if (!/^[1-9]\d*$/.test(req.params.id) || !Number.isSafeInteger(id) || id > 2147483647 ||
        (interval !== "day" && interval !== "week")) {
      return res.status(400).json({ message: "Invalid editor ID or interval" });
    }
    try {
      const target = await storage.getUser(id);
      if (!target) return res.status(404).json({ message: "User not found" });
      const { getImageAdminActivity } = await import("./services/imageAdminActivity");
      res.json(await getImageAdminActivity(id, interval));
    } catch (error) {
      console.error("Get image activity error:", error);
      res.status(500).json({ message: "Failed to fetch image activity" });
    }
  });

  app.post("/api/admin/image-admins", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) return res.status(403).json({ message: 'Admin access required' });
      const { username } = z.object({ username: z.string().trim().min(1).max(100) }).strict().parse(req.body);
      const [target] = await db.select().from(users).where(ilike(users.username, username)).limit(1);
      if (!target) return res.status(404).json({ message: 'Username not found' });

      if (!target.imageAdmin) {
        await db.transaction(async (tx) => {
          await tx.update(users).set({ imageAdmin: true }).where(eq(users.id, target.id));
          await tx.insert(adminAuditLogs).values({
            adminUserId: req.user.id,
            actionType: 'image_admin_assignment',
            entityType: 'user',
            entityId: target.id,
            entityName: target.username,
            notes: 'Image Admin access granted',
          });
        });
        invalidateUserById(target.id);
      }
      res.json({ id: target.id, username: target.username, imageAdmin: true });
    } catch (error) {
      console.error('Add image admin error:', error);
      if (error instanceof z.ZodError) return res.status(400).json({ message: 'A valid username is required' });
      res.status(500).json({ message: 'Failed to add Image Admin' });
    }
  });

  app.delete("/api/admin/image-admins/:id", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) return res.status(403).json({ message: 'Admin access required' });
      const targetId = parseInt(req.params.id);
      if (!Number.isInteger(targetId)) return res.status(400).json({ message: 'Invalid user ID' });
      const [target] = await db.select().from(users).where(eq(users.id, targetId)).limit(1);
      if (!target) return res.status(404).json({ message: 'User not found' });

      if (target.imageAdmin) {
        await db.transaction(async (tx) => {
          await tx.update(users).set({ imageAdmin: false }).where(eq(users.id, target.id));
          await tx.insert(adminAuditLogs).values({
            adminUserId: req.user.id,
            actionType: 'image_admin_assignment',
            entityType: 'user',
            entityId: target.id,
            entityName: target.username,
            notes: 'Image Admin access removed',
          });
        });
        invalidateUserById(target.id);
      }
      res.json({ success: true });
    } catch (error) {
      console.error('Remove image admin error:', error);
      res.status(500).json({ message: 'Failed to remove Image Admin' });
    }
  });

  // ── Lifecycle Intelligence v1 (admin-only, read-only, calculated) ──────────
  app.get("/api/admin/lifecycle-overview", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) return res.status(403).json({ message: 'Admin access required' });
      const { getLifecycleOverview } = await import('./services/lifecycleIntelligence');
      res.json(await getLifecycleOverview());
    } catch (error) {
      console.error('Lifecycle overview error:', error);
      res.status(500).json({ message: "Failed to compute lifecycle overview" });
    }
  });

  app.get("/api/admin/days-to-upgrade", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) return res.status(403).json({ message: 'Admin access required' });
      const { getDaysToUpgrade } = await import('./services/lifecycleIntelligence');
      res.json(await getDaysToUpgrade());
    } catch (error) {
      console.error('Days-to-upgrade error:', error);
      res.status(500).json({ message: "Failed to compute days to upgrade" });
    }
  });

  app.get("/api/admin/activity-heatmap", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) return res.status(403).json({ message: 'Admin access required' });
      const weeks = Math.min(Math.max(parseInt(req.query.weeks as string) || 8, 1), 52);
      const { getActivityHeatmap } = await import('./services/lifecycleIntelligence');
      res.json(await getActivityHeatmap(weeks));
    } catch (error) {
      console.error('Activity heatmap error:', error);
      res.status(500).json({ message: "Failed to compute activity heatmap" });
    }
  });

  // Admin quick stats - real-time data
  // ── Analytics event ingestion (authenticated users) ─────────────────────────
  app.post("/api/analytics/event", authenticateUser, async (req: any, res) => {
    try {
      const { eventType, platform, trigger } = req.body;
      if (!eventType) return res.status(400).json({ message: 'eventType required' });
      await storage.logAnalyticsEvent({
        userId: req.user?.id,
        eventType,
        platform,
        trigger,
      });
      res.json({ ok: true });
    } catch (err) {
      console.error('[Analytics] event error:', err);
      res.status(500).json({ message: 'Failed to log event' });
    }
  });

  // ── Admin: "How did you hear about us" breakdown (from onboarding) ─────────────
  app.get("/api/admin/heard-about-stats", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: 'Admin access required' });
      }
      const { sql } = await import('drizzle-orm');
      const { db } = await import('./db');
      const result = await db.execute(sql`
        SELECT COALESCE(NULLIF(TRIM(heard_about), ''), '(not answered)') AS raw, COUNT(*)::int AS n
        FROM users GROUP BY 1
      `);
      // Normalize free-typed "Other" answers into sensible buckets
      const normalize = (raw: string): string => {
        const v = raw.toLowerCase();
        if (raw === '(not answered)') return 'Not Answered';
        if (v.includes('chatgpt') || v.includes('chat gpt') || v.includes('hat gpt') || v.includes('gemini') || v.includes('grok') || v.includes('gork') || v.includes('claude') || v.includes('copilot') || v === 'gpt' || v === 'ai' || v.startsWith('ai ')) return 'AI Chatbot';
        if (v.includes('app store') || v.includes('appstore') || v.includes('play store') || v.includes('playstore') || v.includes('google play') || v.includes('apple store') || v === 'apple' || v === 'app' || v.includes('on play')) return 'App Store';
        if (v === 'search engine' || v.includes('google') || v === 'online' || v === 'internet' || v === 'web' || v.includes('web search') || v.includes('search')) return 'Search Engine';
        if (v === 'social media' || v.includes('facebook') || v.includes('instagram') || v.includes('tiktok')) return 'Social Media';
        if (v === 'reddit/forum' || v.includes('reddit')) return 'Reddit/Forum';
        if (v === 'friend recommendation' || v.includes('friend')) return 'Friend Recommendation';
        if (v === 'youtube/streamer' || v.includes('youtube') || v.includes('stream') || v.includes('whatnot')) return 'YouTube/Streamer';
        return 'Other';
      };
      const buckets = new Map<string, number>();
      for (const row of result.rows as any[]) {
        const key = normalize(String(row.raw));
        buckets.set(key, (buckets.get(key) ?? 0) + (Number(row.n) || 0));
      }
      const sources = Array.from(buckets.entries())
        .map(([source, count]) => ({ source, count }))
        .sort((a, b) => b.count - a.count);
      res.json({ sources, total: sources.reduce((s, r) => s + r.count, 0) });
    } catch (err) {
      console.error('[Admin] heard-about-stats error:', err);
      res.status(500).json({ message: 'Failed to fetch heard-about stats' });
    }
  });

  // ── Admin: Funnel stats ───────────────────────────────────────────────────────
  app.get("/api/admin/funnel-stats", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) return res.status(403).json({ message: 'Admin access required' });
      const [stats, truth] = await Promise.all([
        storage.getAdminFunnelStats(),
        getSubscriptionTruthOverview(),
      ]);
      res.json({
        ...stats,
        upgraded: truth.summary.paying + truth.summary.paymentDeclined,
        cancelled: truth.summary.churnedCanceled + truth.summary.churnedDeclined,
        complimentary: truth.summary.complimentary,
        subscriptionUnknown: truth.summary.unknown,
      });
    } catch (err) {
      console.error('[Admin] funnel-stats error:', err);
      res.status(500).json({ message: 'Failed to fetch funnel stats' });
    }
  });

  // ── Admin: User activity over time (day/month/year/total) ────────────────────
  app.get("/api/admin/activity-stats", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) return res.status(403).json({ message: 'Admin access required' });
      const range = String(req.query.range || 'month');
      if (!['day', 'month', 'year', 'total'].includes(range)) {
        return res.status(400).json({ message: 'range must be day, month, year, or total' });
      }
      const data = await storage.getActivityStats(range as any);
      res.json(data);
    } catch (err) {
      console.error('[Admin] activity-stats error:', err);
      res.status(500).json({ message: 'Failed to fetch activity stats' });
    }
  });

  // ── Admin: Platform usage stats (web vs ios vs android vs multiple) ──────────
  app.get("/api/admin/platform-usage-stats", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) return res.status(403).json({ message: 'Admin access required' });
      const stats = await storage.getPlatformUsageStats();
      res.json(stats);
    } catch (err) {
      console.error('[Admin] platform-usage-stats error:', err);
      res.status(500).json({ message: 'Failed to fetch platform usage stats' });
    }
  });

  // ── Admin: Daily signup stats ─────────────────────────────────────────────────
  app.get("/api/admin/signup-stats", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) return res.status(403).json({ message: 'Admin access required' });
      const year = parseInt(req.query.year as string) || new Date().getFullYear();
      const month = parseInt(req.query.month as string) || new Date().getMonth() + 1;
      const data = await storage.getSignupsByDay(year, month);
      res.json(data);
    } catch (err) {
      console.error('[Admin] signup-stats error:', err);
      res.status(500).json({ message: 'Failed to fetch signup stats' });
    }
  });

  // ── Admin: Upgrade modal stats ────────────────────────────────────────────────
  app.get("/api/admin/upgrade-modal-stats", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) return res.status(403).json({ message: 'Admin access required' });
      const stats = await storage.getUpgradeModalStats();
      res.json(stats);
    } catch (err) {
      console.error('[Admin] upgrade-modal-stats error:', err);
      res.status(500).json({ message: 'Failed to fetch modal stats' });
    }
  });

  app.get("/api/admin/stats", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: 'Admin access required' });
      }

      // Get total users
      const usersResult = await db.execute(sql`SELECT COUNT(*) as total FROM users`);
      const totalUsers = parseInt((usersResult.rows[0] as any).total) || 0;

      // Get monthly active users (last 30 days)
      const mauResult = await db.execute(sql`
        SELECT COUNT(*) as total FROM users 
        WHERE last_login >= NOW() - INTERVAL '30 days'
      `);
      const monthlyActiveUsers = parseInt((mauResult.rows[0] as any).total) || 0;

      // Get total card sets
      const setsResult = await db.execute(sql`
        SELECT COUNT(*) as total FROM card_sets WHERE is_active = true
      `);
      const totalSets = parseInt((setsResult.rows[0] as any).total) || 0;

      // Get total cards
      const cardsResult = await db.execute(sql`SELECT COUNT(*) as total FROM cards`);
      const totalCards = parseInt((cardsResult.rows[0] as any).total) || 0;

      // Get cards without images
      const cardsWithoutImagesResult = await db.execute(sql`
        SELECT COUNT(*) as total FROM cards 
        WHERE front_image_url IS NULL 
           OR front_image_url = '' 
           OR front_image_url = 'https://res.cloudinary.com/dlwfuryyz/image/upload/v1748442577/card-placeholder_ysozlo.png'
      `);
      const cardsWithoutImages = parseInt((cardsWithoutImagesResult.rows[0] as any).total) || 0;

      // Calculate MAU percentage
      const mauPercent = totalUsers > 0 ? Math.round((monthlyActiveUsers / totalUsers) * 100) : 0;

      // Exact, reconciling subscriber breakdown (cached; RC only for no-Stripe group)
      const truth = await getSubscriptionTruthOverview();
      const breakdown = {
        payingTotal: truth.summary.paying,
        comped: truth.summary.complimentary,
        cancellationScheduled: truth.summary.cancellationScheduled,
        paymentDeclined: truth.summary.paymentDeclined,
        churnedCanceled: truth.summary.churnedCanceled,
        churnedDeclined: truth.summary.churnedDeclined,
        unknown: truth.summary.unknown,
      };

      res.json({
        totalUsers,
        monthlyActiveUsers,
        mauPercent,
        paidUsers: truth.summary.paying, // legacy field, now honest provider-verified payers
        totalSets,
        totalCards,
        cardsWithoutImages,
        breakdown,
      });
    } catch (error) {
      console.error('Admin stats error:', error);
      res.status(500).json({ message: "Failed to fetch stats" });
    }
  });

  app.get("/api/admin/subscription-truth", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) return res.status(403).json({ message: "Admin access required" });
      res.json(await getSubscriptionTruthOverview());
    } catch (error) {
      console.error("[Subscription Truth] overview error:", error);
      res.status(500).json({ message: "Failed to fetch subscription truth" });
    }
  });

  app.patch("/api/admin/users/:id", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: 'Admin access required' });
      }

      const userId = parseInt(req.params.id);
      const { username, email, isAdmin, plan } = req.body;

      const updateData: any = {};
      if (username !== undefined) updateData.username = username;
      if (email !== undefined) updateData.email = email;
      if (isAdmin !== undefined) updateData.isAdmin = isAdmin;

      // The edit form always re-sends the current plan. Only an actual plan
      // change may touch billing fields, so editing a subscriber's name or
      // email never unlinks their live Stripe subscription.
      const existingUser = await storage.getUser(userId);
      if (!existingUser) {
        return res.status(404).json({ message: "User not found" });
      }
      if (plan !== undefined && plan !== existingUser.plan) {
        if (hasComplimentaryAccess(existingUser) && plan !== 'SUPER_HERO') {
          return res.status(409).json({
            message: 'This account has complimentary Super Hero access. Remove complimentary access before changing the plan.',
          });
        }
        updateData.plan = plan;
        updateData.subscriptionStatus = 'active';
        if (plan === 'SUPER_HERO') {
          updateData.stripeSubscriptionId = null;
        }
      }

      const updatedUser = await storage.updateUser(userId, updateData);
      if (!updatedUser) {
        return res.status(404).json({ message: "User not found" });
      }

      console.log(`Admin ${req.user.id} updated user ${userId}: plan=${plan}, isAdmin=${isAdmin}`);
      res.json(toPrivateProfileUser(updatedUser));
    } catch (error) {
      console.error('Admin update user error:', error);
      res.status(500).json({ message: "Failed to update user" });
    }
  });

  // Complimentary Super Hero access (admin only). Separate from paid billing
  // state; every grant/removal is written to admin_audit_logs.
  app.get("/api/admin/users/:id/complimentary-access", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) return res.status(403).json({ message: 'Admin access required' });
      const userId = parseInt(req.params.id);
      if (!Number.isInteger(userId)) return res.status(400).json({ message: 'Invalid user id' });
      const user = await storage.getUser(userId);
      if (!user) return res.status(404).json({ message: 'User not found' });
      res.json({
        active: hasComplimentaryAccess(user),
        grantedAt: user.complimentaryAccessGrantedAt,
        note: user.complimentaryAccessNote,
        plan: user.plan,
        history: await getComplimentaryAccessHistory(userId),
      });
    } catch (error) {
      console.error('Complimentary access read error:', error);
      res.status(500).json({ message: 'Failed to load complimentary access' });
    }
  });

  app.post("/api/admin/users/:id/complimentary-access", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) return res.status(403).json({ message: 'Admin access required' });
      const userId = parseInt(req.params.id);
      if (!Number.isInteger(userId)) return res.status(400).json({ message: 'Invalid user id' });
      const action = req.body?.action;
      if (action !== 'grant' && action !== 'remove') {
        return res.status(400).json({ message: "action must be 'grant' or 'remove'" });
      }
      const note = typeof req.body?.note === 'string' ? req.body.note : null;
      const result = await setComplimentaryAccess({ userId, adminUserId: req.user.id, action, note });
      if (!result.ok) return res.status(result.status).json({ message: result.message });
      console.log(`[Complimentary Access] Admin ${req.user.id} ${action} for user ${userId} (changed=${result.changed}, priorPlan=${result.priorPlan})`);
      res.json({
        changed: result.changed,
        active: hasComplimentaryAccess(result.user),
        plan: result.user.plan,
      });
    } catch (error) {
      console.error('Complimentary access update error:', error);
      res.status(500).json({ message: 'Failed to update complimentary access' });
    }
  });

  // Update user
  app.put("/api/users/:id", authenticateUser, async (req: any, res) => {
    try {
      const userId = parseInt(req.params.id);

      // Users can only update their own profile, unless they're admin
      if (!req.user.isAdmin && req.user.id !== userId) {
        return res.status(403).json({ message: 'Can only update your own profile' });
      }

      // Allowlist of self-service profile/preference fields. Privileged fields
      // (isAdmin, imageAdmin, trustedUploader, plan, subscriptionStatus, stripe/apple IDs)
      // can only be changed through the dedicated admin routes.
      const SELF_SERVICE_FIELDS = [
        'username', 'displayName', 'bio', 'location', 'website',
        'instagramUrl', 'whatnotUrl', 'ebayUrl', 'address',
        'showEmail', 'showCollection', 'showWishlist', 'showImageAttribution',
        'priceAlerts', 'friendActivity', 'profileVisibility',
        'onboardingComplete', 'heardAbout', 'favoriteSets',
        'shippingAddressJson',
        // Collector Profile Customization v1 (all self-service, non-privileged)
        'collectorAvatarKey', 'collectorFocus', 'allowFollowers', 'showActivityInFeed',
      ];
      const updates: any = {};
      for (const key of SELF_SERVICE_FIELDS) {
        if (req.body[key] !== undefined) updates[key] = req.body[key];
      }

      const profileUrlDomains: Record<string, readonly string[] | undefined> = {
        website: undefined,
        instagramUrl: ["instagram.com"],
        whatnotUrl: ["whatnot.com"],
        ebayUrl: ["ebay.com"],
      };
      for (const [key, domains] of Object.entries(profileUrlDomains)) {
        if (updates[key] === undefined) continue;
        if (updates[key] === null || String(updates[key]).trim() === "") {
          updates[key] = null;
          continue;
        }
        const normalized = normalizeExternalProfileUrl(updates[key], domains);
        if (!normalized) {
          return res.status(400).json({ message: `Invalid ${key}` });
        }
        updates[key] = normalized;
      }

      // Validate avatar key against the server-side registry (defined below,
      // initialized lazily — safe because handlers run after registration).
      if (updates.collectorAvatarKey !== undefined && updates.collectorAvatarKey !== null && updates.collectorAvatarKey !== '') {
        const k = String(updates.collectorAvatarKey);
        if (!isValidCollectorAvatarKey(k) || (k.startsWith('reserved-') && !req.user.isAdmin)) {
          return res.status(400).json({ message: 'Invalid avatar selection' });
        }
        updates.collectorAvatarKey = k;
      } else if (updates.collectorAvatarKey === '') {
        updates.collectorAvatarKey = null;
      }

      const updatedUser = await storage.updateUser(userId, updates);
      if (!updatedUser) {
        return res.status(404).json({ message: "User not found" });
      }
      
      res.json(toPrivateProfileUser(updatedUser));
    } catch (error) {
      console.error('Update user error:', error);
      res.status(500).json({ message: "Failed to update user" });
    }
  });

  // Collector Profile Customization v1: server-side avatar key validation.
  // Valid keys are the webp filenames in client/src/assets/avatars (the same
  // registry the client builds via import.meta.glob). Cached at first use.
  let VALID_AVATAR_KEYS: Set<string> | null = null;
  const isValidCollectorAvatarKey = (key: string): boolean => {
    if (!/^[a-z0-9-]{1,64}$/.test(key)) return false;
    if (!VALID_AVATAR_KEYS) {
      try {
        const dir = path.resolve(process.cwd(), 'client', 'src', 'assets', 'avatars');
        VALID_AVATAR_KEYS = new Set(
          fs.readdirSync(dir)
            .filter((f: string) => f.endsWith('.webp'))
            .map((f: string) => f.replace(/\.webp$/, ''))
        );
      } catch (e) {
        // Fail closed: if the registry can't be read we reject rather than
        // accept arbitrary keys (retry on next call instead of caching).
        console.error('Avatar key validation: could not read avatars dir, rejecting key', e);
        return false;
      }
    }
    return VALID_AVATAR_KEYS.has(key);
  };

  // Collector Profile Customization v1: mark the skippable customization step
  // as completed or dismissed (timestamps are server-set, never client-supplied).
  app.post("/api/profile-customization/:action", authenticateUser, async (req: any, res) => {
    try {
      const action = req.params.action;
      if (action !== "complete" && action !== "dismiss") {
        return res.status(400).json({ message: "Invalid action" });
      }
      const updates =
        action === "complete"
          ? { profileCustomizationCompletedAt: new Date() }
          : {
              profileCustomizationDismissedAt: new Date(),
              // Skips are counted: the modal re-shows once after the first
              // skip, then never again after the second.
              profileCustomizationSkips:
                ((await storage.getUser(req.user.id))?.profileCustomizationSkips ?? 0) + 1,
            };
      const updated = await storage.updateUser(req.user.id, updates as any);
      if (!updated) return res.status(404).json({ message: "User not found" });
      res.json({ ok: true });
    } catch (error) {
      console.error("Profile customization state error:", error);
      res.status(500).json({ message: "Failed to save" });
    }
  });

  const deleteStripeSubscriptionForAccount = async (subscriptionId: string) => {
    try {
      await stripe.subscriptions.cancel(subscriptionId);
    } catch (error: any) {
      if (error?.code === "resource_missing") return;
      throw error;
    }
  };

  // Delete user (admin only). Both paths use the same complete cleanup service.
  app.delete(["/api/admin/users/:id", "/api/users/:id"], authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: 'Admin access required' });
      }

      const userId = parseInt(req.params.id);
      if (!Number.isInteger(userId) || userId <= 0) {
        return res.status(400).json({ message: "Invalid user id" });
      }
      if (userId === req.user.id) {
        return res.status(400).json({
          message: "Use Account Settings to delete your own account",
        });
      }

      const result = await deleteAccountPermanently({
        userId,
        source: "admin",
        actorUserId: req.user.id,
        actorEmail: req.user.email,
        dependencies: {
          cancelStripeSubscription: deleteStripeSubscriptionForAccount,
        },
      });
      res.json({
        message: "User and associated account data deleted successfully",
        status: result.status,
        notifications: result.notifications,
      });
    } catch (error) {
      console.error('Delete user error:', error);
      if (error instanceof AccountNotFoundError) {
        return res.status(404).json({ message: "User not found" });
      }
      if (error instanceof AccountDeletionPendingError) {
        return res.status(202).json({
          message: "Account deletion is pending and will retry automatically",
          status: "pending",
          authDeleted: error.authDeleted,
        });
      }
      res.status(500).json({ message: "Failed to delete user" });
    }
  });

  // Get user profile
  app.get("/api/user/profile", authenticateUser, async (req: any, res) => {
    try {
      const user = await storage.getUser(req.user.id);
      if (!user) {
        return res.status(404).json({ message: "User not found" });
      }
      res.json(toPrivateProfileUser(user));
    } catch (error) {
      console.error('Get user profile error:', error);
      res.status(500).json({ message: "Failed to fetch user profile" });
    }
  });

  // Resolve the legacy split preference once, without overriding newer changes.
  app.post('/api/user/email-choice', authenticateUser, async (req: any, res) => {
    const enabled = req.body?.enabled;
    if (typeof enabled !== 'boolean') return res.status(400).json({ message: 'Choose yes or no' });
    try {
      await saveEmailChoice(db, req.user.id, enabled);
      res.json({ ok: true });
    } catch {
      res.status(500).json({ message: 'Could not save email preference' });
    }
  });

  // Update user profile - includes shipping address sync
  app.patch("/api/user/profile", authenticateUser, async (req: any, res) => {
    try {
      const { displayName, bio, location, website, address, privacySettings, notifications,
        collectorAvatarKey, collectorFocus, allowFollowers, showActivityInFeed } = req.body;
      
      const updates: any = {};
      
      if (displayName !== undefined) updates.displayName = displayName;
      if (bio !== undefined) updates.bio = bio;
      if (location !== undefined) updates.location = location;
      if (website !== undefined) {
        if (website === null || String(website).trim() === "") {
          updates.website = null;
        } else {
          const normalizedWebsite = normalizeExternalProfileUrl(website);
          if (!normalizedWebsite) {
            return res.status(400).json({ message: "Invalid website" });
          }
          updates.website = normalizedWebsite;
        }
      }

      // Collector Profile Customization v1
      if (collectorAvatarKey !== undefined) {
        if (collectorAvatarKey === null || collectorAvatarKey === '') {
          updates.collectorAvatarKey = null;
        } else {
          const k = String(collectorAvatarKey);
          // "reserved-" keys are exclusive (owner/admin only)
          if (!isValidCollectorAvatarKey(k) || (k.startsWith('reserved-') && !req.user.isAdmin)) {
            return res.status(400).json({ message: 'Invalid avatar selection' });
          }
          updates.collectorAvatarKey = k;
        }
      }
      if (collectorFocus !== undefined) updates.collectorFocus = collectorFocus === null ? null : String(collectorFocus).slice(0, 200);
      if (allowFollowers !== undefined) updates.allowFollowers = !!allowFollowers;
      if (showActivityInFeed !== undefined) updates.showActivityInFeed = !!showActivityInFeed;
      
      // Privacy settings
      if (privacySettings) {
        if (privacySettings.showEmail !== undefined) updates.showEmail = privacySettings.showEmail;
        if (privacySettings.showCollection !== undefined) updates.showCollection = privacySettings.showCollection;
        if (privacySettings.showWishlist !== undefined) updates.showWishlist = privacySettings.showWishlist;
        if (privacySettings.showImageAttribution !== undefined) updates.showImageAttribution = privacySettings.showImageAttribution;
        if (privacySettings.profileVisibility !== undefined && ['public', 'friends', 'private'].includes(privacySettings.profileVisibility)) {
          updates.profileVisibility = privacySettings.profileVisibility;
        }
      }
      
      // Notification settings
      if (notifications) {
        if (notifications.priceAlerts !== undefined) updates.priceAlerts = notifications.priceAlerts;
        if (notifications.friendActivity !== undefined) updates.friendActivity = notifications.friendActivity;
        // Legacy forms submit both values even on unrelated saves. Only the
        // single-switch payload may turn email back on; always honor an off.
        if (notifications.marketingEmails === false || notifications.emailUpdates === false) {
          updates.marketingOptIn = updates.emailUpdates = false;
        } else if (notifications.marketingEmails === true && notifications.emailUpdates === undefined) {
          updates.marketingOptIn = updates.emailUpdates = true;
        }
      }
      
      // Convert address to shippingAddressJson for marketplace compatibility
      if (address && (address.street || address.city || address.state || address.postalCode)) {
        const shippingAddress = {
          name: displayName || req.user.displayName || '',
          street1: address.street || '',
          street2: '',
          city: address.city || '',
          state: address.state || '',
          zip: address.postalCode || '',
          country: address.country || 'US',
          phone: ''
        };
        updates.shippingAddressJson = JSON.stringify(shippingAddress);
      }
      
      const updatedUser = await storage.updateUser(req.user.id, updates);
      if (!updatedUser) {
        return res.status(500).json({ message: "Failed to update user profile" });
      }
      res.json(toPrivateProfileUser(updatedUser));
    } catch (error) {
      console.error('Update user profile error:', error);
      res.status(500).json({ message: "Failed to update user profile" });
    }
  });

  // PUBLIC one-click unsubscribe from marketing emails (token-signed, no login).
  // Handles both GET (link click → confirmation page) and POST (RFC 8058 one-click).
  const renderUnsubPage = (title: string, message: string) =>
    `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title></head>` +
    `<body style="margin:0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;background:#f5f7fa;color:#0f172a;">` +
    `<div style="max-width:520px;margin:60px auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;padding:32px;text-align:center;">` +
    `<h1 style="font-size:22px;margin:0 0 12px;color:#0f172a;">${title}</h1>` +
    `<p style="font-size:15px;color:#475569;line-height:1.6;margin:0 0 20px;">${message}</p>` +
    `<a href="https://app.marvelcardvault.com" style="display:inline-block;background:#dc2626;color:#ffffff;text-decoration:none;padding:10px 20px;border-radius:8px;font-weight:600;">Back to Marvel Card Vault</a>` +
    `</div></body></html>`;

  const handleUnsubscribe = async (req: any, res: any) => {
    try {
      const email = String(req.query.e || req.body?.e || '').trim().toLowerCase();
      const token = String(req.query.t || req.body?.t || '').trim();
      if (!email || !verifyUnsubscribeToken(email, token)) {
        if (req.method === 'POST') return res.status(400).json({ ok: false });
        return res.status(400).send(renderUnsubPage('Invalid link', 'This unsubscribe link is invalid or has expired. You can manage your email preferences from your account settings.'));
      }
      await db.update(users).set({ marketingOptIn: false, emailUpdates: false }).where(sql`lower(trim(${users.email})) = ${email}`);
      console.log('Marketing email unsubscribe processed');
      if (req.method === 'POST') return res.status(200).json({ ok: true });
      return res.status(200).send(renderUnsubPage("You're unsubscribed", "You won't receive any more marketing or product-update emails. You can turn them back on anytime in your account settings."));
    } catch (error) {
      console.error('Unsubscribe error:', error);
      if (req.method === 'POST') return res.status(500).json({ ok: false });
      return res.status(500).send(renderUnsubPage('Something went wrong', 'We could not process your request. Please try again from your account settings.'));
    }
  };
  app.get('/api/unsubscribe', handleUnsubscribe);
  app.post('/api/unsubscribe', handleUnsubscribe);

  // PUBLIC optional cancellation feedback (signed link from the
  // cancellation-feedback email, no login). Never changes the subscription.
  app.get('/api/cancellation-feedback', async (req: any, res) => {
    const fb = await import('./services/cancellationFeedback');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Robots-Tag', 'noindex');
    try {
      const token = String(req.query.t || '');
      const claims = fb.verifyFeedbackToken(token);
      if (!claims) return res.status(400).send(fb.renderFeedbackInvalid());
      const existing = await fb.getExistingFeedback(claims.userId);
      res.send(fb.renderFeedbackForm(token, { selected: existing?.reason, details: existing?.details, updating: !!existing }));
    } catch (error) {
      console.error('Cancellation feedback page error:', error);
      res.status(500).send(fb.renderFeedbackInvalid());
    }
  });
  app.post('/api/cancellation-feedback', async (req: any, res) => {
    const fb = await import('./services/cancellationFeedback');
    res.setHeader('Cache-Control', 'no-store');
    try {
      const token = String(req.body?.t || '');
      const claims = fb.verifyFeedbackToken(token);
      if (!claims) return res.status(400).send(fb.renderFeedbackInvalid());
      const v = fb.validateSubmission(req.body?.reason, req.body?.details);
      if ('error' in v) {
        return res.status(400).send(fb.renderFeedbackForm(token, {
          selected: String(req.body?.reason || ''), details: String(req.body?.details || '').slice(0, fb.DETAILS_MAX), error: v.error,
        }));
      }
      await fb.saveFeedback(claims.userId, claims.provider, v.reason, v.details);
      res.send(fb.renderFeedbackThanks());
    } catch (error) {
      console.error('Cancellation feedback submit error:', error);
      res.status(500).send(fb.renderFeedbackInvalid());
    }
  });

  app.get('/api/admin/cancellation-feedback', authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) return res.status(403).json({ message: 'Admin access required' });
      const { getFeedbackSummary } = await import('./services/cancellationFeedback');
      res.json(await getFeedbackSummary());
    } catch (error) {
      console.error('Cancellation feedback admin error:', error);
      res.status(500).json({ message: 'Failed to load cancellation feedback' });
    }
  });

  // Main Sets Routes
  // PUBLIC: Only return CANONICAL main sets that are active and have actual cards
  app.get("/api/main-sets", async (req, res) => {
    try {
      // Filter by:
      // 1. isActive = true (not archived)
      // 2. isCanonical = true (from CSV import, not legacy duplicates)
      // 3. Has at least one card in database
      const populatedMainSets = await catalogReadCache.get('main-sets', () => db
        .select()
        .from(mainSets)
        .where(
          and(
            eq(mainSets.isActive, true),
            eq(mainSets.isCanonical, true),
            exists(
              db.select({ one: sql`1` })
                .from(cards)
                .innerJoin(cardSets, eq(cards.setId, cardSets.id))
                .where(eq(cardSets.mainSetId, mainSets.id))
            )
          )
        )
        .orderBy(desc(mainSets.createdAt)));
      
      res.json(populatedMainSets);
    } catch (error) {
      console.error('Get main sets error:', error);
      res.status(500).json({ message: "Failed to fetch main sets" });
    }
  });

  // Still Populating: Canonical main sets with zero cards across all subsets
  // These are NOT shown in the active Master Sets section (which requires actual cards)
  // OPTIMIZED: Uses aggregation with LEFT JOIN instead of scalar subqueries
  app.get("/api/main-sets/still-populating", async (req, res) => {
    try {
      // Optimized query using aggregation with JOINs to find main sets where:
      // 1. Has at least one canonical subset
      // 2. Total cards across ALL subsets = 0
      const stillPopulatingMainSets = await db.execute(sql`
        WITH card_counts AS (
          SELECT set_id, COUNT(*) as card_count
          FROM cards
          GROUP BY set_id
        ),
        main_set_stats AS (
          SELECT 
            cs.main_set_id,
            MAX(cs.year) as max_year,
            SUM(CASE WHEN cs.canonical_source = 'csv_master' OR cs.is_canonical = true THEN 1 ELSE 0 END) as canonical_count,
            COALESCE(SUM(cc.card_count), 0) as total_cards
          FROM card_sets cs
          LEFT JOIN card_counts cc ON cc.set_id = cs.id
          WHERE cs.main_set_id IS NOT NULL
            AND cs.is_active = true
          GROUP BY cs.main_set_id
          HAVING SUM(CASE WHEN cs.canonical_source = 'csv_master' OR cs.is_canonical = true THEN 1 ELSE 0 END) > 0
        )
        SELECT ms.*, COALESCE(mss.max_year, 0) as sort_year
        FROM main_sets ms
        INNER JOIN main_set_stats mss ON mss.main_set_id = ms.id
        WHERE mss.total_cards = 0
          AND ms.is_active = true
        ORDER BY mss.max_year DESC, ms.name ASC
      `);
      
      res.json(stillPopulatingMainSets.rows);
    } catch (error) {
      console.error('Get still-populating main sets error:', error);
      res.status(500).json({ message: "Failed to fetch still-populating main sets" });
    }
  });

  app.get("/api/main-sets/:identifier", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: "Admin access required" });
      }
      
      const identifier = req.params.identifier;
      let mainSet;
      
      // Check if identifier is numeric (ID) or slug
      if (/^\d+$/.test(identifier)) {
        const id = parseInt(identifier);
        mainSet = await storage.getMainSet(id);
      } else {
        mainSet = await storage.getMainSetBySlug(identifier);
      }
      
      if (!mainSet) {
        return res.status(404).json({ message: "Main set not found" });
      }
      
      res.json(mainSet);
    } catch (error) {
      console.error('Get main set error:', error);
      res.status(500).json({ message: "Failed to fetch main set" });
    }
  });

  app.post("/api/main-sets", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: "Admin access required" });
      }
      
      const validatedData = insertMainSetSchema.parse(req.body);
      const mainSet = await storage.createMainSet(validatedData);
      
      // Auto-suggest and assign matching base sets
      const matchingBaseSets = await storage.findMatchingBaseSets(validatedData.name);
      let suggestedAssignments = [];
      let conflictingSets = [];
      
      if (matchingBaseSets.length > 0) {
        console.log(`Found ${matchingBaseSets.length} potential base sets for "${validatedData.name}":`, 
          matchingBaseSets.map(set => ({ id: set.id, name: set.name, mainSetId: set.mainSetId })));
        
        // Auto-assign exact matches that are unassigned
        for (const baseSet of matchingBaseSets) {
          const isExactMatch = baseSet.name.toLowerCase().trim() === validatedData.name.toLowerCase().trim();
          
          if (isExactMatch && !baseSet.mainSetId) {
            await storage.updateCardSet(baseSet.id, { mainSetId: mainSet.id });
            suggestedAssignments.push(baseSet);
            console.log(`AUTO-ASSIGNED: Base set "${baseSet.name}" (ID: ${baseSet.id}) to main set "${mainSet.name}" (ID: ${mainSet.id})`);
          } else if (isExactMatch && baseSet.mainSetId) {
            conflictingSets.push({ ...baseSet, reason: `Already assigned to main set ID ${baseSet.mainSetId}` });
            console.warn(`CONFLICT: Base set "${baseSet.name}" (ID: ${baseSet.id}) already assigned to main set ID ${baseSet.mainSetId}`);
          }
        }
      } else {
        console.log(`No matching base sets found for main set: "${validatedData.name}"`);
      }
      
      res.status(201).json({ 
        mainSet, 
        suggestedAssignments,
        conflictingSets,
        matchingBaseSets: matchingBaseSets.filter(set => set.mainSetId !== null)
      });
    } catch (error) {
      console.error('Create main set error:', error);
      res.status(500).json({ message: "Failed to create main set" });
    }
  });

  const updateMainSetHandler = async (req: any, res: any) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: "Admin access required" });
      }
      
      const id = parseInt(req.params.id);
      const validatedData = insertMainSetSchema.partial().parse(req.body);
      
      // Prevent empty thumbnailImageUrl from overwriting existing values
      // Only update thumbnail if it's actually provided with a non-empty value
      if (validatedData.thumbnailImageUrl !== undefined) {
        if (!validatedData.thumbnailImageUrl || validatedData.thumbnailImageUrl.trim() === '') {
          // Empty value - remove from update to preserve existing thumbnail
          delete validatedData.thumbnailImageUrl;
          console.log(`Ignoring empty thumbnailImageUrl for main set ${id} to preserve existing value`);
        } else if (!isCloudinaryUrl(validatedData.thumbnailImageUrl)) {
          // External URL - download and upload to Cloudinary
          console.log(`Downloading external thumbnail for main set ${id}: ${validatedData.thumbnailImageUrl}`);
          try {
            const cloudinaryUrl = await downloadAndUploadToCloudinary(validatedData.thumbnailImageUrl, id);
            validatedData.thumbnailImageUrl = cloudinaryUrl;
            console.log(`Successfully converted external URL to Cloudinary: ${cloudinaryUrl}`);
          } catch (downloadError) {
            console.error('Rejected external main-set thumbnail:', downloadError);
            return res.status(400).json({ message: 'Thumbnail URL could not be safely imported' });
          }
        }
      }
      
      const mainSet = await storage.updateMainSet(id, validatedData);
      
      if (!mainSet) {
        return res.status(404).json({ message: "Main set not found" });
      }
      
      res.json(mainSet);
    } catch (error) {
      console.error('Update main set error:', error);
      res.status(500).json({ message: "Failed to update main set" });
    }
  };
  
  app.put("/api/main-sets/:id", authenticateUser, updateMainSetHandler);
  app.patch("/api/main-sets/:id", authenticateUser, updateMainSetHandler);

  app.delete("/api/main-sets/:id", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: "Admin access required" });
      }
      
      const id = parseInt(req.params.id);
      await storage.deleteMainSet(id);
      res.json({ message: "Main set deleted successfully" });
    } catch (error) {
      console.error('Delete main set error:', error);
      res.status(500).json({ message: "Failed to delete main set" });
    }
  });

  // Debug endpoint to analyze set assignment exclusions
  app.get("/api/main-sets/:id/assignable-debug", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: "Admin access required" });
      }
      
      const mainSetId = parseInt(req.params.id);
      const { search } = req.query;
      
      const allSets = await storage.getCardSets();
      const mainSet = await storage.getMainSet(mainSetId);
      
      if (!mainSet) {
        return res.status(404).json({ message: "Main set not found" });
      }
      
      console.log(`\n=== ASSIGNMENT DEBUG for Main Set: "${mainSet.name}" (ID: ${mainSetId}) ===`);
      
      const analysis = allSets.map(set => {
        const isExactMatch = set.name.toLowerCase().trim() === mainSet.name.toLowerCase().trim();
        const matchesSearch = !search || set.name.toLowerCase().includes((search as string).toLowerCase());
        
        const status = !set.mainSetId ? 'unassigned' : 
                      set.mainSetId === mainSetId ? 'assigned_to_this' : 'assigned_to_other';
        
        const exclusionReasons = [];
        if (!matchesSearch) exclusionReasons.push('search_filter');
        if (set.mainSetId && set.mainSetId !== mainSetId) exclusionReasons.push('assigned_elsewhere');
        
        const result = {
          id: set.id,
          name: set.name,
          mainSetId: set.mainSetId,
          status,
          isExactMatch,
          matchesSearch,
          exclusionReasons,
          isBaseSetsCandidate: isExactMatch || (
            set.name.toLowerCase().includes(mainSet.name.toLowerCase()) && 
            set.name.length <= mainSet.name.length + 20
          )
        };
        
        // Log exact matches and their status
        if (isExactMatch) {
          console.log(`EXACT MATCH: "${set.name}" (ID: ${set.id}) - Status: ${status.toUpperCase()}${exclusionReasons.length > 0 ? ` - Excluded: ${exclusionReasons.join(', ')}` : ''}`);
        }
        
        return result;
      });
      
      const exactMatches = analysis.filter(s => s.isExactMatch);
      const availableForAssignment = analysis.filter(s => s.status === 'unassigned' && s.matchesSearch);
      
      console.log(`Total sets: ${allSets.length}`);
      console.log(`Exact name matches: ${exactMatches.length}`);
      console.log(`Available for assignment: ${availableForAssignment.length}`);
      console.log(`=== END DEBUG ===\n`);
      
      res.json({
        mainSet,
        searchTerm: search || null,
        totalSets: allSets.length,
        exactMatches: exactMatches.length,
        unassigned: analysis.filter(s => s.status === 'unassigned').length,
        assignedToThis: analysis.filter(s => s.status === 'assigned_to_this').length,
        assignedToOther: analysis.filter(s => s.status === 'assigned_to_other').length,
        availableForAssignment: availableForAssignment.length,
        baseSetsCandidate: analysis.filter(s => s.isBaseSetsCandidate),
        analysis
      });
    } catch (error) {
      console.error('Debug assignable sets error:', error);
      res.status(500).json({ message: "Failed to analyze assignable sets" });
    }
  });

  // Update card set assignments to main set
  app.patch("/api/main-sets/:id/assign-sets", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: "Admin access required" });
      }
      
      const mainSetId = parseInt(req.params.id);
      const { cardSetIds } = req.body;
      
      if (!Array.isArray(cardSetIds)) {
        return res.status(400).json({ message: "cardSetIds must be an array" });
      }
      
      // Update all provided card sets to reference this main set
      for (const cardSetId of cardSetIds) {
        await storage.updateCardSet(cardSetId, { mainSetId });
      }
      
      res.json({ message: "Card sets assigned successfully" });
    } catch (error) {
      console.error('Assign sets error:', error);
      res.status(500).json({ message: "Failed to assign sets" });
    }
  });

  // Remove card set assignments from main set
  app.patch("/api/main-sets/:id/unassign-sets", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: "Admin access required" });
      }
      
      const { cardSetIds } = req.body;
      
      if (!Array.isArray(cardSetIds)) {
        return res.status(400).json({ message: "cardSetIds must be an array" });
      }
      
      // Remove main set reference from provided card sets
      for (const cardSetId of cardSetIds) {
        await storage.updateCardSet(cardSetId, { mainSetId: null });
      }
      
      res.json({ message: "Card sets unassigned successfully" });
    } catch (error) {
      console.error('Unassign sets error:', error);
      res.status(500).json({ message: "Failed to unassign sets" });
    }
  });

  // Upload main set thumbnail image
  app.post("/api/main-sets/:id/upload-thumbnail", authenticateUser, upload.single('image'), async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: "Admin access required" });
      }
      
      const mainSetId = parseInt(req.params.id);
      
      if (!req.file) {
        return res.status(400).json({ message: "No image file provided" });
      }
      
      // Upload to Cloudinary
      const cloudinaryUrl = await uploadMainSetThumbnail(req.file.buffer, mainSetId);
      
      // Update main set with new thumbnail URL
      const updatedMainSet = await storage.updateMainSet(mainSetId, { 
        thumbnailImageUrl: cloudinaryUrl 
      });
      
      if (!updatedMainSet) {
        return res.status(404).json({ message: "Main set not found" });
      }
      
      console.log(`Uploaded thumbnail for main set ${mainSetId}: ${cloudinaryUrl}`);
      res.json({ 
        message: "Thumbnail uploaded successfully", 
        thumbnailImageUrl: cloudinaryUrl,
        mainSet: updatedMainSet
      });
    } catch (error) {
      console.error('Upload main set thumbnail error:', error);
      res.status(500).json({ message: "Failed to upload thumbnail" });
    }
  });

  // ADMIN: Get all main sets including archived and legacy (for admin tools)
  app.get("/api/admin/main-sets", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: "Admin access required" });
      }
      
      const allMainSets = await storage.getMainSets();
      res.json(allMainSets);
    } catch (error) {
      console.error('Get admin main sets error:', error);
      res.status(500).json({ message: "Failed to fetch main sets" });
    }
  });

  // Get all card sets with optimized counting
  app.get("/api/card-sets", async (req, res) => {
    try {
      const rawMainSetId = req.query.mainSetId;
      if (rawMainSetId !== undefined &&
          (typeof rawMainSetId !== "string" || !/^[1-9]\d*$/.test(rawMainSetId) || !Number.isSafeInteger(Number(rawMainSetId)))) {
        return res.status(400).json({ message: "Invalid mainSetId" });
      }
      const cardSets = await catalogReadCache.get('card-sets', () => storage.getCardSets());
      // Reuse the public catalog cache, but do not send thousands of unrelated subsets.
      res.json(rawMainSetId === undefined ? cardSets : cardSets.filter(set => set.mainSetId === Number(rawMainSetId)));
    } catch (error) {
      console.error('Get card sets error:', error);
      res.status(500).json({ message: "Failed to fetch card sets" });
    }
  });

  // Get first card images for multiple sets (for thumbnails)
  app.get("/api/card-sets/first-images", async (req, res) => {
    try {
      const setIdsParam = req.query.setIds as string;
      if (!setIdsParam) {
        return res.json({});
      }
      const setIds = setIdsParam.split(',').map(id => parseInt(id)).filter(id => !isNaN(id));
      if (setIds.length === 0) {
        return res.json({});
      }
      
      const result = await db.execute(sql`
        SELECT DISTINCT ON (set_id) 
          set_id as "setId", 
          front_image_url as "frontImageUrl"
        FROM cards 
        WHERE set_id = ANY(${sql.raw(`ARRAY[${setIds.join(',')}]::int[]`)}) 
          AND front_image_url IS NOT NULL 
          AND front_image_url != ''
          AND front_image_url NOT LIKE '%placeholder%'
          AND front_image_url NOT LIKE '%superhero-fallback%'
        ORDER BY set_id,
          ${cardNumberNaturalSortKey(sql`card_number`)},
          lower(card_number), id
      `);
      
      const imageMap: Record<number, string> = {};
      for (const row of result.rows as any[]) {
        imageMap[row.setId] = row.frontImageUrl;
      }
      
      res.json(imageMap);
    } catch (error) {
      console.error('Get first card images error:', error);
      res.status(500).json({ message: "Failed to fetch first card images" });
    }
  });

  // Get card sets by main set ID (for edit dialog - only loads assigned sets)
  app.get("/api/card-sets/by-main-set/:mainSetId", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: "Admin access required" });
      }
      
      const mainSetId = parseInt(req.params.mainSetId);
      const assignedSets = await db.select()
        .from(cardSets)
        .where(eq(cardSets.mainSetId, mainSetId))
        .orderBy(desc(cardSets.year), cardSets.name);
      
      res.json(assignedSets);
    } catch (error) {
      console.error('Get card sets by main set error:', error);
      res.status(500).json({ message: "Failed to fetch card sets" });
    }
  });

  // Search card sets with pagination for assignment (admin only)
  app.get("/api/card-sets/search-for-assignment", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: "Admin access required" });
      }
      
      const { q, limit = "50" } = req.query as { q?: string; limit?: string };
      
      if (!q || q.length < 2) {
        return res.json([]);
      }
      
      const searchPattern = `%${q}%`;
      const searchResults = await db.select()
        .from(cardSets)
        .where(
          or(
            ilike(cardSets.name, searchPattern),
            sql`${cardSets.year}::text LIKE ${searchPattern}`
          )
        )
        .orderBy(desc(cardSets.year), cardSets.name)
        .limit(parseInt(limit));
      
      res.json(searchResults);
    } catch (error) {
      console.error('Search card sets for assignment error:', error);
      res.status(500).json({ message: "Failed to search card sets" });
    }
  });

  // Get unassigned card sets (mainSetId IS NULL)
  app.get("/api/card-sets/unassigned", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: "Admin access required" });
      }
      
      const unassignedSets = await storage.getUnassignedCardSets();
      console.log(`DEBUG: Found ${unassignedSets.length} unassigned sets:`, unassignedSets.slice(0, 5).map(s => ({id: s.id, name: s.name, year: s.year})));
      res.json(unassignedSets);
    } catch (error) {
      console.error('Get unassigned card sets error:', error);
      res.status(500).json({ message: "Failed to fetch unassigned card sets" });
    }
  });

  // Debug endpoint to check set assignments by name pattern
  app.get("/api/debug/sets-by-name/:pattern", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: "Admin access required" });
      }
      
      const pattern = req.params.pattern;
      const sets = await db.select({
        id: cardSets.id,
        name: cardSets.name,
        year: cardSets.year,
        mainSetId: cardSets.mainSetId,
        totalCards: sql<number>`COALESCE(COUNT(${cards.id}), 0)`
      })
      .from(cardSets)
      .leftJoin(cards, eq(cardSets.id, cards.setId))
      .where(ilike(cardSets.name, `%${pattern}%`))
      .groupBy(cardSets.id, cardSets.name, cardSets.year, cardSets.mainSetId)
      .orderBy(cardSets.name);
      
      res.json(sets);
    } catch (error) {
      console.error('Debug sets by name error:', error);
      res.status(500).json({ message: "Failed to fetch sets by name" });
    }
  });

  // Search card sets
  app.get("/api/card-sets/search", async (req, res) => {
    try {
      const query = req.query.q as string;
      if (!query) {
        return res.status(400).json({ message: "Query parameter 'q' is required" });
      }
      
      const cardSets = await storage.searchCardSets(query);
      res.json(cardSets);
    } catch (error) {
      console.error('Search card sets error:', error);
      res.status(500).json({ message: "Failed to search card sets" });
    }
  });

  // Get card set by ID or slug
  app.get("/api/card-sets/:identifier", async (req, res) => {
    try {
      const identifier = req.params.identifier;
      let cardSet;
      
      // Check if identifier is numeric (ID) or slug
      if (/^\d+$/.test(identifier)) {
        const id = parseInt(identifier);
        cardSet = await storage.getCardSet(id);
      } else {
        cardSet = await storage.getCardSetBySlug(identifier);
      }
      
      if (!cardSet) {
        return res.status(404).json({ message: "Card set not found" });
      }
      
      res.json(cardSet);
    } catch (error) {
      console.error('Get card set error:', error);
      res.status(500).json({ message: "Failed to fetch card set" });
    }
  });

  // Create card set (admin only)
  app.post("/api/card-sets", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: 'Admin access required' });
      }
      
      const validatedData = insertCardSetSchema.parse(req.body);
      const cardSet = await storage.createCardSet(validatedData);
      res.status(201).json(cardSet);
    } catch (error) {
      console.error('Create card set error:', error);
      if (error instanceof z.ZodError) {
        return res.status(400).json({ message: "Invalid data", errors: error.errors });
      }
      res.status(500).json({ message: "Failed to create card set" });
    }
  });

  // Update card set (admin only) - supports both PUT and PATCH
  const updateCardSetHandler = async (req: any, res: any) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: 'Admin access required' });
      }
      
      const id = parseInt(req.params.id);
      const updates = req.body;
      
      const updatedCardSet = await storage.updateCardSet(id, updates);
      if (!updatedCardSet) {
        return res.status(404).json({ message: "Card set not found" });
      }
      
      res.json(updatedCardSet);
    } catch (error) {
      console.error('Update card set error:', error);
      res.status(500).json({ message: "Failed to update card set" });
    }
  };
  
  app.put("/api/card-sets/:id", authenticateUser, updateCardSetHandler);
  app.patch("/api/card-sets/:id", authenticateUser, updateCardSetHandler);

  // Get all cards with filters - ULTRA-OPTIMIZED
  app.get("/api/cards", async (req, res) => {
    const startTime = Date.now();
    try {
      
      const page = parseInt(req.query.page as string) || 1;
      const pageSize = Math.min(parseInt(req.query.pageSize as string) || 50, 100);
      
      const filters: any = {};
      if (req.query.setId) filters.setId = parseInt(req.query.setId as string);
      if (req.query.rarity) filters.rarity = req.query.rarity as string;
      if (req.query.isInsert) filters.isInsert = req.query.isInsert === 'true';
      if (req.query.hasImage !== undefined) filters.hasImage = req.query.hasImage === 'true';
      if (req.query.search) filters.search = req.query.search as string;
      
      const result = await optimizedStorage.getCardsPaginated(page, pageSize, filters);
      
      // Add performance header
      const duration = Date.now() - startTime;
      res.set('X-Query-Time', `${duration}ms`);
      
      res.json(result);
    } catch (error) {
      console.error('Get cards error:', error);
      res.status(500).json({ message: "Failed to fetch cards" });
    }
  });

  // Admin: manually trigger / check the external → Cloudinary image migration
  // (a background worker also runs it automatically — see services/imageMigration.ts).
  app.post("/api/admin/run-image-migration", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: 'Admin access required' });
      }
      const { runImageMigrationBatch, getImageMigrationStatus } = await import('./services/imageMigration');
      const status = getImageMigrationStatus();
      if (status.running) {
        return res.status(409).json({ message: 'Migration already running', status });
      }
      const rawMax = req.body?.maxCards;
      const maxCards = rawMax === undefined ? Number.POSITIVE_INFINITY : parseInt(rawMax);
      if (rawMax !== undefined && (!Number.isInteger(maxCards) || maxCards < 1)) {
        return res.status(400).json({ message: 'maxCards must be a positive integer (omit to run to completion)' });
      }
      // Fire and forget — the run paces itself over many minutes
      runImageMigrationBatch(maxCards).catch(err =>
        console.error('[ImageMigration] Manual run failed:', err)
      );
      res.json({ message: Number.isFinite(maxCards) ? `Image migration started (up to ${maxCards} cards)` : 'Image migration started (runs to completion)' });
    } catch (error) {
      console.error('Trigger image migration error:', error);
      res.status(500).json({ message: 'Failed to start image migration' });
    }
  });

  app.get("/api/admin/image-migration-status", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: 'Admin access required' });
      }
      const { getImageMigrationStatus } = await import('./services/imageMigration');
      res.json(getImageMigrationStatus());
    } catch (error) {
      console.error('Image migration status error:', error);
      res.status(500).json({ message: 'Failed to get migration status' });
    }
  });

  app.get("/api/admin/scan-image-index/status", authenticateUser, async (req: any, res) => {
    if (!req.user.isAdmin) {
      return res.status(403).json({ message: 'Admin access required' });
    }
    try {
      const { getCatalogVisualStatus } = await import('./services/catalogVisual');
      res.json(await getCatalogVisualStatus());
    } catch (error) {
      console.error('Scan image index status error:', error);
      res.status(503).json({ message: 'Scan image index status is unavailable' });
    }
  });

  registerScanReviewRoutes(app, authenticateUser);
  if (process.env.NODE_ENV === 'development') {
    const { registerPhaseBCornerRoutes } = await import('./dev-phase-b-corners');
    registerPhaseBCornerRoutes(app, authenticateUser);
    const { registerPhaseC0PhotoRoutes } = await import('./dev-phase-c0-photos');
    registerPhaseC0PhotoRoutes(app, authenticateUser);
  }

  // Retired connector: keep legacy endpoints explicit, without loading Drive code
  // or touching the preserved Cloudinary images and import history.
  app.all("/api/admin/drive-sync/*", authenticateUser, (req: any, res) => {
    if (!req.user.isAdmin) {
      return res.status(403).json({ message: 'Admin access required' });
    }
    return res.status(410).json({ message: 'Google Drive image sync has been retired. Manage images in Image Admin.' });
  });

  // Lightweight first-card-image lookup for set thumbnails.
  // Single indexed LIMIT 1 query (no COUNT), cached in memory for 10 minutes —
  // browse pages fire one of these per placeholder set tile.
  const firstCardImageCache = new Map<number, { url: string | null; at: number }>();
  const FIRST_CARD_IMAGE_TTL = 10 * 60 * 1000;
  app.get("/api/card-sets/:id/first-card-image", async (req, res) => {
    try {
      const setId = parseInt(req.params.id);
      if (isNaN(setId)) {
        return res.status(400).json({ message: "Invalid set id" });
      }
      const cached = firstCardImageCache.get(setId);
      if (cached && Date.now() - cached.at < FIRST_CARD_IMAGE_TTL) {
        res.set('Cache-Control', 'public, max-age=600');
        return res.json({ imageUrl: cached.url });
      }
      const [row] = await db
        .select({ frontImageUrl: cards.frontImageUrl })
        .from(cards)
        .where(and(
          eq(cards.setId, setId),
          sql`${cards.frontImageUrl} IS NOT NULL AND ${cards.frontImageUrl} != ''`
        ))
        .limit(1);
      const url = row?.frontImageUrl ?? null;
      firstCardImageCache.set(setId, { url, at: Date.now() });
      // Keep the cache bounded
      if (firstCardImageCache.size > 5000) {
        const oldest = firstCardImageCache.keys().next().value;
        if (oldest !== undefined) firstCardImageCache.delete(oldest);
      }
      res.set('Cache-Control', 'public, max-age=600');
      res.json({ imageUrl: url });
    } catch (error) {
      console.error('First card image error:', error);
      res.status(500).json({ message: "Failed to fetch first card image" });
    }
  });

  // Get cards by set ID
  app.get("/api/sets/:setId/cards", async (req, res) => {
    try {
      const setId = parseInt(req.params.setId);
      const page = parseInt(req.query.page as string) || 1;
      const limit = Math.min(parseInt(req.query.limit as string) || 36, 100); // Max 100
      const offset = (page - 1) * limit;
      
      // Use paginated query for performance with large sets
      const result = await db.execute(sql`
        SELECT 
          c.id, c.set_id as "setId", c.card_number as "cardNumber", c.name, 
          c.variation, c.is_insert as "isInsert", c.front_image_url as "frontImageUrl",
          c.back_image_url as "backImageUrl", c.description, c.rarity, 
          c.estimated_value as "estimatedValue", c.created_at as "createdAt",
          cs.name as "setName", cs.slug as "setSlug", cs.year as "setYear",
          cs.description as "setDescription", cs.image_url as "setImageUrl",
          cs.main_set_id as "setMainSetId"
        FROM cards c
        JOIN card_sets cs ON c.set_id = cs.id
        WHERE c.set_id = ${setId}
          AND c.archived_at IS NULL
          AND cs.is_active = true AND cs.archived_at IS NULL
        ORDER BY
          ${cardNumberNaturalSortKey(sql`c.card_number`)},
          lower(c.card_number), c.id
        LIMIT ${limit} OFFSET ${offset}
      `);
      
      const countResult = await db.execute(sql`
        SELECT COUNT(*)::int as total
        FROM cards c
        JOIN card_sets cs ON c.set_id = cs.id
        WHERE c.set_id = ${setId} AND c.archived_at IS NULL
          AND cs.is_active = true AND cs.archived_at IS NULL
      `);
      
      const cards = result.rows.map((row: any) => ({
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
          totalCards: countResult.rows[0].total,
          mainSetId: row.setMainSetId
        }
      }));
      
      res.json({
        cards,
        total: countResult.rows[0].total,
        page,
        limit,
        totalPages: Math.ceil(countResult.rows[0].total / limit)
      });
    } catch (error) {
      console.error('Get cards by set error:', error);
      res.status(500).json({ message: "Failed to fetch cards for set" });
    }
  });

  // Get single card
  app.get("/api/cards/:id", async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      const card = await storage.getCard(id);
      
      if (!card) {
        return res.status(404).json({ message: "Card not found" });
      }
      
      res.json(card);
    } catch (error) {
      console.error('Get card error:', error);
      res.status(500).json({ message: "Failed to fetch card" });
    }
  });

  // Create card (admin only)
  app.post("/api/cards", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: 'Admin access required' });
      }
      
      const validatedData = insertCardSchema.parse(req.body);

      // Data quality guard: warn when this subset already has a card with the
      // same number but a different name. Requires explicit override to proceed.
      const allowDuplicateNumber = req.body?.allowDuplicateNumber === true;
      if (!allowDuplicateNumber && validatedData.setId && validatedData.cardNumber) {
        const existing = await db
          .select({ id: cards.id, name: cards.name })
          .from(cards)
          .where(and(
            eq(cards.setId, validatedData.setId),
            eq(cards.cardNumber, validatedData.cardNumber),
            isNull(cards.archivedAt),
          ))
          .limit(5);
        const conflict = existing.find(c => c.name.trim().toLowerCase() !== validatedData.name.trim().toLowerCase());
        if (conflict) {
          return res.status(409).json({
            message: `A different card ("${conflict.name}", id ${conflict.id}) already uses number "${validatedData.cardNumber}" in this subset. Pass allowDuplicateNumber: true to override (e.g. for parallels).`,
            code: "DUPLICATE_CARD_NUMBER",
            existing,
          });
        }
      }

      const card = await storage.createCard(validatedData);
      
      res.status(201).json(card);
    } catch (error) {
      console.error('Create card error:', error);
      if (error instanceof z.ZodError) {
        return res.status(400).json({ message: "Invalid data", errors: error.errors });
      }
      res.status(500).json({ message: "Failed to create card" });
    }
  });

  // CSV Upload for cards (admin only)
  app.post("/api/cards/upload-csv", authenticateUser, upload.single('file'), async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: 'Admin access required' });
      }

      if (!req.file) {
        return res.status(400).json({ message: 'No CSV file provided' });
      }

      const setId = parseInt(req.body.setId);
      if (!setId) {
        return res.status(400).json({ message: 'Set ID is required' });
      }

      // Use csv-parser with streams for proper CSV handling
      const rows: any[] = [];
      const errors: string[] = [];
      
      // Strip BOM if present
      let csvBuffer = req.file.buffer;
      if (csvBuffer[0] === 0xEF && csvBuffer[1] === 0xBB && csvBuffer[2] === 0xBF) {
        csvBuffer = csvBuffer.slice(3);
      }
      
      await new Promise<void>((resolve, reject) => {
        const stream = Readable.from(csvBuffer);
        stream
          .pipe(csv({
            mapHeaders: ({ header }: { header: string }) => {
              // Normalize header: trim, lowercase, remove spaces/underscores
              const normalized = header.trim().toLowerCase().replace(/[\s_-]/g, '');
              console.log(`CSV Header mapping: "${header}" -> "${normalized}"`);
              return normalized;
            },
            skipEmptyLines: true
          }))
          .on('data', (row: any) => {
            rows.push(row);
          })
          .on('error', (error: Error) => {
            reject(error);
          })
          .on('end', () => {
            resolve();
          });
      });

      console.log(`CSV parsed ${rows.length} rows`);
      if (rows.length > 0) {
        console.log('First row keys:', Object.keys(rows[0]));
        console.log('First row data:', rows[0]);
      }

      if (rows.length === 0) {
        return res.status(400).json({ message: 'CSV file is empty or has no data rows' });
      }

      // Check required columns - try multiple variations
      const firstRow = rows[0];
      const keys = Object.keys(firstRow);
      
      // Find name column (could be 'name', 'cardname', etc)
      const nameKey = keys.find(k => k === 'name' || k === 'cardname');
      // Find card number column (could be 'cardnumber', 'number', 'card_number', etc)
      const cardNumberKey = keys.find(k => k === 'cardnumber' || k === 'number' || k === 'card#' || k === 'no');

      console.log(`Found name column: "${nameKey}", card number column: "${cardNumberKey}"`);

      if (!nameKey || !cardNumberKey) {
        return res.status(400).json({ 
          message: `CSV must have name and cardNumber columns. Found columns: ${keys.join(', ')}` 
        });
      }

      let successCount = 0;

      for (let i = 0; i < rows.length; i++) {
        try {
          const row = rows[i];
          
          const name = row[nameKey]?.trim();
          const cardNumber = row[cardNumberKey]?.trim();
          
          if (!name || !cardNumber) {
            errors.push(`Row ${i + 2}: Missing name or cardNumber`);
            continue;
          }

          const isInsert = (row.isinsert || row.insert)?.toLowerCase() === 'true';
          const rarity = (row.rarity)?.trim() || 'Common';
          const frontImageUrl = (row.frontimageurl || row.frontimage || row.imageurl || row.image)?.trim() || null;
          const backImageUrl = (row.backimageurl || row.backimage)?.trim() || null;
          const description = (row.description || row.desc)?.trim() || null;

          const cardData = {
            name,
            cardNumber,
            setId,
            isInsert,
            rarity,
            frontImageUrl,
            backImageUrl,
            description,
          };

          await storage.createCard(cardData);
          successCount++;
        } catch (rowError: any) {
          console.error(`Row ${i + 2} error:`, rowError);
          errors.push(`Row ${i + 2}: ${rowError.message || 'Unknown error'}`);
        }
      }

      // Log errors before response
      if (errors.length > 0) {
        console.log(`CSV upload had ${errors.length} errors. First 5:`, errors.slice(0, 5));
      }

      // Update the card count for the set
      try {
        const cardCount = await db
          .select({ count: sql<number>`count(*)::int` })
          .from(cards)
          .where(eq(cards.setId, setId));
        
        await db
          .update(cardSets)
          .set({ totalCards: cardCount[0]?.count || 0 })
          .where(eq(cardSets.id, setId));
        
        console.log(`Updated set ${setId} card count to ${cardCount[0]?.count}`);
      } catch (e) {
        console.log('Card count update skipped:', e);
      }

      res.json({
        message: `Successfully uploaded ${successCount} cards`,
        successCount,
        errors: errors.length > 0 ? errors : undefined
      });
    } catch (error) {
      console.error('CSV upload error:', error);
      res.status(500).json({ message: "Failed to process CSV upload" });
    }
  });

  // BULK CATALOG IMPORT - Batched processing for large imports (200k+ cards)
  // Processes in batches to avoid blocking the event loop and allows resuming
  app.post("/api/admin/bulk-card-import", authenticateUser, upload.single('file'), async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: 'Admin access required' });
      }

      if (!req.file) {
        return res.status(400).json({ message: 'No CSV file provided' });
      }

      const BATCH_SIZE = parseInt(req.body.batchSize) || 2000;
      const startOffset = parseInt(req.body.startOffset) || 0;
      const dryRun = req.body.dryRun === 'true';

      console.log(`[BULK IMPORT] Starting. Batch size: ${BATCH_SIZE}, Start offset: ${startOffset}, Dry run: ${dryRun}`);

      // Parse CSV
      const rows: any[] = [];
      let csvBuffer = req.file.buffer;
      if (csvBuffer[0] === 0xEF && csvBuffer[1] === 0xBB && csvBuffer[2] === 0xBF) {
        csvBuffer = csvBuffer.slice(3);
      }

      await new Promise<void>((resolve, reject) => {
        const stream = Readable.from(csvBuffer);
        stream
          .pipe(csv({
            mapHeaders: ({ header }: { header: string }) => header.trim().toLowerCase().replace(/[\s_-]/g, ''),
            skipEmptyLines: true
          }))
          .on('data', (row: any) => rows.push(row))
          .on('error', reject)
          .on('end', resolve);
      });

      console.log(`[BULK IMPORT] Parsed ${rows.length} total rows`);

      if (rows.length === 0) {
        return res.status(400).json({ message: 'CSV file is empty' });
      }

      // Find column mappings
      const keys = Object.keys(rows[0]);
      const nameKey = keys.find(k => k === 'name' || k === 'cardname' || k === 'cardtitle');
      const cardNumberKey = keys.find(k => k === 'cardnumber' || k === 'number' || k === 'card#' || k === 'no');
      const setIdKey = keys.find(k => k === 'setid' || k === 'set');
      const subsetKey = keys.find(k => k === 'subsetid' || k === 'subset' || k === 'subsetname');
      const fullComboKey = keys.find(k => k === 'fullcombo');
      const mainSetKey = keys.find(k => k === 'mainset');
      const yearKey = keys.find(k => k === 'year');

      if (!nameKey || !cardNumberKey) {
        return res.status(400).json({ 
          message: `CSV must have name/cardtitle and cardNumber columns. Found: ${keys.join(', ')}` 
        });
      }

      // If no setId column, we need fullCombo or mainset+subset to lookup sets
      const useSetLookup = !setIdKey && (fullComboKey || (mainSetKey && subsetKey));
      
      console.log(`[BULK IMPORT] Columns: name="${nameKey}", cardNumber="${cardNumberKey}", setId="${setIdKey || 'N/A'}", fullCombo="${fullComboKey || 'N/A'}", mainSet="${mainSetKey || 'N/A'}", subset="${subsetKey || 'N/A'}"`);
      console.log(`[BULK IMPORT] Set lookup mode: ${useSetLookup ? 'by name' : 'by ID'}`);

      // Pre-build set lookup cache if using name-based matching
      let setCache: Map<string, number> = new Map();
      if (useSetLookup) {
        console.log(`[BULK IMPORT] Building set name lookup cache...`);
        const allSets = await db.select({ id: cardSets.id, name: cardSets.name }).from(cardSets).where(eq(cardSets.isActive, true));
        for (const set of allSets) {
          // Normalize: lowercase, trim, remove extra spaces
          const normalizedName = set.name.toLowerCase().trim().replace(/\s+/g, ' ');
          setCache.set(normalizedName, set.id);
        }
        console.log(`[BULK IMPORT] Cached ${setCache.size} active sets for lookup`);
      }

      // Process rows in batches starting from offset
      const rowsToProcess = rows.slice(startOffset);
      let successCount = 0;
      let errorCount = 0;
      const errors: string[] = [];
      const setIdsUpdated = new Set<number>();

      for (let batchStart = 0; batchStart < rowsToProcess.length; batchStart += BATCH_SIZE) {
        const batchEnd = Math.min(batchStart + BATCH_SIZE, rowsToProcess.length);
        const batch = rowsToProcess.slice(batchStart, batchEnd);
        const batchNum = Math.floor(batchStart / BATCH_SIZE) + 1;
        const totalBatches = Math.ceil(rowsToProcess.length / BATCH_SIZE);

        console.log(`[BULK IMPORT] Processing batch ${batchNum}/${totalBatches} (rows ${startOffset + batchStart + 1}-${startOffset + batchEnd})`);

        if (dryRun) {
          // Just validate, don't insert
          for (const row of batch) {
            const name = row[nameKey]?.trim();
            const cardNumber = row[cardNumberKey]?.trim();
            if (name && cardNumber) successCount++;
            else errorCount++;
          }
        } else {
          // Prepare batch insert data
          const insertData: any[] = [];
          
          for (let i = 0; i < batch.length; i++) {
            try {
              const row = batch[i];
              const name = row[nameKey]?.trim();
              const cardNumber = row[cardNumberKey]?.trim();
              
              // Determine setId - either from direct ID column or by name lookup
              let setId: number | null = null;
              
              if (setIdKey && row[setIdKey]?.trim()) {
                setId = parseInt(row[setIdKey]);
              } else if (useSetLookup) {
                // Try fullCombo first, then construct from mainset + subset
                let lookupName = '';
                if (fullComboKey && row[fullComboKey]?.trim()) {
                  lookupName = row[fullComboKey].trim();
                } else if (mainSetKey && row[mainSetKey]?.trim()) {
                  const mainSet = row[mainSetKey].trim();
                  const subset = subsetKey && row[subsetKey]?.trim() ? row[subsetKey].trim() : 'Base';
                  lookupName = `${mainSet} - ${subset}`;
                }
                
                if (lookupName) {
                  const normalized = lookupName.toLowerCase().trim().replace(/\s+/g, ' ');
                  setId = setCache.get(normalized) || null;
                  
                  if (!setId) {
                    // Log first 10 missing sets to help debug
                    if (errors.length < 10) {
                      errors.push(`Row ${startOffset + batchStart + i + 2}: Set not found: "${lookupName}"`);
                    }
                    errorCount++;
                    continue;
                  }
                }
              }

              if (!name || !cardNumber) {
                errors.push(`Row ${startOffset + batchStart + i + 2}: Missing name or cardNumber`);
                errorCount++;
                continue;
              }

              if (!setId) {
                if (errors.length < 10) {
                  errors.push(`Row ${startOffset + batchStart + i + 2}: Missing setId`);
                }
                errorCount++;
                continue;
              }

              setIdsUpdated.add(setId);

              insertData.push({
                name,
                cardNumber,
                setId,
                isInsert: (row.isinsert || row.insert)?.toLowerCase() === 'true',
                rarity: row.rarity?.trim() || 'Common',
                frontImageUrl: (row.frontimageurl || row.frontimage || row.imageurl || row.image)?.trim() || null,
                backImageUrl: (row.backimageurl || row.backimage)?.trim() || null,
                description: (row.description || row.desc)?.trim() || null,
                variation: row.variation?.trim() || null,
              });
            } catch (rowError: any) {
              errors.push(`Row ${startOffset + batchStart + i + 2}: ${rowError.message}`);
              errorCount++;
            }
          }

          // Batch insert using Drizzle
          if (insertData.length > 0) {
            try {
              await db.insert(cards).values(insertData);
              successCount += insertData.length;
              console.log(`[BULK IMPORT] Batch ${batchNum} committed: ${insertData.length} cards`);
            } catch (batchError: any) {
              console.error(`[BULK IMPORT] Batch ${batchNum} failed:`, batchError.message);
              // Fall back to individual inserts for this batch
              for (const cardData of insertData) {
                try {
                  await storage.createCard(cardData);
                  successCount++;
                } catch (e: any) {
                  errors.push(`Card ${cardData.cardNumber} "${cardData.name}": ${e.message}`);
                  errorCount++;
                }
              }
            }
          }
        }

        // Yield to event loop between batches to keep server responsive
        await new Promise(resolve => setImmediate(resolve));
      }

      // Update card counts for affected sets
      if (!dryRun && setIdsUpdated.size > 0) {
        console.log(`[BULK IMPORT] Updating card counts for ${setIdsUpdated.size} sets`);
        for (const setId of setIdsUpdated) {
          try {
            const cardCount = await db
              .select({ count: sql<number>`count(*)::int` })
              .from(cards)
              .where(eq(cards.setId, setId));
            
            await db
              .update(cardSets)
              .set({ totalCards: cardCount[0]?.count || 0 })
              .where(eq(cardSets.id, setId));
          } catch (e) {
            console.log(`[BULK IMPORT] Failed to update count for set ${setId}`);
          }
        }
      }


      console.log(`[BULK IMPORT] Complete. Success: ${successCount}, Errors: ${errorCount}`);

      res.json({
        message: dryRun ? 'Dry run complete' : `Imported ${successCount} cards`,
        successCount,
        errorCount,
        totalRows: rows.length,
        processedFrom: startOffset,
        processedTo: startOffset + rowsToProcess.length,
        errors: errors.slice(0, 50), // First 50 errors only
        resumeOffset: errorCount > 0 ? startOffset + successCount + errorCount : null
      });
    } catch (error: any) {
      console.error('[BULK IMPORT] Fatal error:', error);
      res.status(500).json({ message: `Bulk import failed: ${error.message}` });
    }
  });

  // BULK IMAGE IMPORT - Update card images from CSV with image_url column
  // Matches cards by FULL COMBO (set name) + card number, only updates cards without images
  app.post("/api/admin/bulk-image-import", authenticateUser, upload.single('file'), async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: 'Admin access required' });
      }

      if (!req.file) {
        return res.status(400).json({ message: 'No CSV file provided' });
      }

      const BATCH_SIZE = parseInt(req.body.batchSize) || 500;
      const dryRun = req.body.dryRun === 'true';
      const forceUpdate = req.body.forceUpdate === 'true'; // Update even if card already has image

      console.log(`[BULK IMAGE IMPORT] Starting. Batch size: ${BATCH_SIZE}, Dry run: ${dryRun}, Force update: ${forceUpdate}`);

      // Parse CSV
      const rows: any[] = [];
      let csvBuffer = req.file.buffer;
      if (csvBuffer[0] === 0xEF && csvBuffer[1] === 0xBB && csvBuffer[2] === 0xBF) {
        csvBuffer = csvBuffer.slice(3);
      }

      await new Promise<void>((resolve, reject) => {
        const stream = Readable.from(csvBuffer);
        stream
          .pipe(csv({
            mapHeaders: ({ header }: { header: string }) => header.trim().toLowerCase().replace(/[\s_-]/g, ''),
            skipEmptyLines: true
          }))
          .on('data', (row: any) => rows.push(row))
          .on('error', reject)
          .on('end', resolve);
      });

      console.log(`[BULK IMAGE IMPORT] Parsed ${rows.length} total rows`);

      // Find column mappings
      const keys = Object.keys(rows[0] || {});
      const cardNumberKey = keys.find(k => k === 'cardnumber' || k === 'number' || k === 'card#' || k === 'no');
      const imageUrlKey = keys.find(k => k === 'imageurl' || k === 'image' || k === 'frontimageurl');
      const fullComboKey = keys.find(k => k === 'fullcombo');

      console.log(`[BULK IMAGE IMPORT] Columns found: cardNumber="${cardNumberKey}", imageUrl="${imageUrlKey}", fullCombo="${fullComboKey}"`);

      if (!cardNumberKey || !imageUrlKey || !fullComboKey) {
        return res.status(400).json({ 
          message: `CSV must have Card Number, image_url, and FULL COMBO columns. Found: ${keys.join(', ')}` 
        });
      }

      // Filter only rows with image URLs
      const rowsWithImages = rows.filter(row => {
        const url = row[imageUrlKey]?.trim();
        return url && url.startsWith('http');
      });

      console.log(`[BULK IMAGE IMPORT] Found ${rowsWithImages.length} rows with image URLs`);

      if (rowsWithImages.length === 0) {
        return res.json({ message: 'No rows with image URLs found', successCount: 0 });
      }

      // Build set name lookup cache
      console.log(`[BULK IMAGE IMPORT] Building set name lookup cache...`);
      const allSets = await db.select({ id: cardSets.id, name: cardSets.name }).from(cardSets).where(eq(cardSets.isActive, true));
      const setCache: Map<string, number> = new Map();
      for (const set of allSets) {
        const normalizedName = set.name.toLowerCase().trim().replace(/\s+/g, ' ');
        setCache.set(normalizedName, set.id);
      }
      console.log(`[BULK IMAGE IMPORT] Cached ${setCache.size} active sets`);

      let successCount = 0;
      let skippedCount = 0;
      let notFoundCount = 0;
      let alreadyHasImageCount = 0;
      const errors: string[] = [];

      // Process in batches
      for (let batchStart = 0; batchStart < rowsWithImages.length; batchStart += BATCH_SIZE) {
        const batchEnd = Math.min(batchStart + BATCH_SIZE, rowsWithImages.length);
        const batch = rowsWithImages.slice(batchStart, batchEnd);
        const batchNum = Math.floor(batchStart / BATCH_SIZE) + 1;
        const totalBatches = Math.ceil(rowsWithImages.length / BATCH_SIZE);

        console.log(`[BULK IMAGE IMPORT] Processing batch ${batchNum}/${totalBatches} (${batchStart + 1}-${batchEnd})`);

        for (const row of batch) {
          try {
            const fullCombo = row[fullComboKey]?.trim();
            const cardNumber = row[cardNumberKey]?.toString().trim();
            const imageUrl = row[imageUrlKey]?.trim();

            if (!fullCombo || !cardNumber || !imageUrl) {
              skippedCount++;
              continue;
            }

            // Normalize full combo to match set name
            const normalizedCombo = fullCombo.toLowerCase().trim().replace(/\s+/g, ' ');
            const setId = setCache.get(normalizedCombo);

            if (!setId) {
              notFoundCount++;
              if (errors.length < 20) {
                errors.push(`Set not found: "${fullCombo}"`);
              }
              continue;
            }

            // Find card by set ID and card number
            const existingCards = await db.select()
              .from(cards)
              .where(and(
                eq(cards.setId, setId),
                eq(cards.cardNumber, cardNumber)
              ))
              .limit(1);

            if (existingCards.length === 0) {
              notFoundCount++;
              if (errors.length < 50) {
                errors.push(`Card not found: ${fullCombo} #${cardNumber}`);
              }
              continue;
            }

            const card = existingCards[0];

            // Check if card already has an image (unless force update)
            const PLACEHOLDER_URL = 'https://res.cloudinary.com/dlwfuryyz/image/upload/v1748442577/card-placeholder_ysozlo.png';
            if (!forceUpdate && card.frontImageUrl && card.frontImageUrl !== PLACEHOLDER_URL) {
              alreadyHasImageCount++;
              continue;
            }

            // Update card with new image URL
            if (!dryRun) {
              await db.update(cards)
                .set({ frontImageUrl: imageUrl })
                .where(eq(cards.id, card.id));
            }

            successCount++;
          } catch (e: any) {
            if (errors.length < 50) {
              errors.push(`Error: ${e.message}`);
            }
          }
        }

        // Yield to event loop
        await new Promise(resolve => setTimeout(resolve, 10));
      }

      console.log(`[BULK IMAGE IMPORT] Complete. Updated: ${successCount}, Skipped: ${skippedCount}, Not found: ${notFoundCount}, Already has image: ${alreadyHasImageCount}`);

      res.json({
        message: dryRun ? 'Dry run complete' : `Updated ${successCount} card images`,
        successCount,
        skippedCount,
        notFoundCount,
        alreadyHasImageCount,
        totalRowsWithImages: rowsWithImages.length,
        errors: errors.slice(0, 50)
      });
    } catch (error: any) {
      console.error('[BULK IMAGE IMPORT] Fatal error:', error);
      res.status(500).json({ message: `Bulk image import failed: ${error.message}` });
    }
  });

  // Update card (admin only)
  app.put("/api/cards/:id", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: 'Admin access required' });
      }
      
      const id = parseInt(req.params.id);
      const validatedData = insertCardSchema.parse(req.body);
      const { frontImageUrl: _frontImageUrl, backImageUrl: _backImageUrl, ...cardDetails } = validatedData;
      const updatedCard = await storage.updateCard(id, cardDetails);
      if (!updatedCard) {
        return res.status(404).json({ message: "Card not found" });
      }

      res.json(updatedCard);
    } catch (error) {
      console.error('Update card error:', error);
      if (error instanceof z.ZodError) {
        return res.status(400).json({ message: "Invalid data", errors: error.errors });
      }
      res.status(500).json({ message: "Failed to update card" });
    }
  });

  // Patch card (admin only) - partial update
  app.patch("/api/cards/:id", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: 'Admin access required' });
      }
      if ('frontImageUrl' in req.body || 'backImageUrl' in req.body) {
        return res.status(400).json({ message: 'Use the dedicated Edit Images action to change card images' });
      }
      
      const id = parseInt(req.params.id);
      const existingCard = await storage.getCard(id);
      if (!existingCard) {
        return res.status(404).json({ message: "Card not found" });
      }
      
      const updatedCard = await storage.updateCard(id, req.body);
      if (!updatedCard) {
        return res.status(404).json({ message: "Card not found" });
      }

      res.json(updatedCard);
    } catch (error) {
      console.error('Patch card error:', error);
      res.status(500).json({ message: "Failed to update card" });
    }
  });

  const cardImageUrlUpdateSchema = z.object({
    frontImageUrl: z.string().trim().url().max(2048).optional(),
    backImageUrl: z.string().trim().url().max(2048).optional(),
  }).strict().refine(
    (value) => value.frontImageUrl !== undefined || value.backImageUrl !== undefined,
    { message: 'At least one image URL is required' },
  );

  // Dedicated Image Admin workflow. This route can only change image URLs,
  // uploads every submitted source to Cloudinary before the database commit,
  // and records one auditable edit operation per successful request.
  app.patch("/api/cards/:id/images", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin && !req.user.imageAdmin) {
        return res.status(403).json({ message: 'Image Admin access required' });
      }
      const id = parseInt(req.params.id);
      if (!Number.isInteger(id)) return res.status(400).json({ message: 'Invalid card ID' });
      const input = cardImageUrlUpdateSchema.parse(req.body);
      const existingCard = await storage.getCard(id);
      if (!existingCard) return res.status(404).json({ message: 'Card not found' });

      const changedSides = (['front', 'back'] as const).filter((side) => {
        const key = side === 'front' ? 'frontImageUrl' : 'backImageUrl';
        return input[key] !== undefined && input[key] !== existingCard[key];
      });
      if (changedSides.length === 0) {
        return res.status(400).json({ message: 'Enter a new front or back image URL' });
      }

      const uploadResults = await Promise.allSettled(changedSides.map(async (side) => {
        const key = side === 'front' ? 'frontImageUrl' : 'backImageUrl';
        const sourceUrl = input[key]!;
        const uploaded = await uploadImageAdminUrl(sourceUrl, id, side);
        return { key, ...uploaded };
      }));
      const successfulUploads = uploadResults
        .filter((result): result is PromiseFulfilledResult<Awaited<ReturnType<typeof uploadImageAdminUrl>> & { key: string }> => result.status === 'fulfilled')
        .map((result) => result.value);
      const failedUpload = uploadResults.find((result): result is PromiseRejectedResult => result.status === 'rejected');
      if (failedUpload) {
        await Promise.all(successfulUploads.map((upload) => deleteImageAdminUpload(upload.publicId)));
        throw failedUpload.reason;
      }
      const imageUpdates = Object.fromEntries(successfulUploads.map((upload) => [upload.key, upload.url]));

      try {
        const { prepareDevScanReference, saveDevScanReference } = await import("./services/devScanReferenceSave");
        const scanReference = await prepareDevScanReference(imageUpdates.frontImageUrl);
        const updatedCard = await db.transaction(async (tx) => {
          const expectedConditions = [eq(cards.id, id)];
          if (changedSides.includes('front')) {
            expectedConditions.push(existingCard.frontImageUrl
              ? eq(cards.frontImageUrl, existingCard.frontImageUrl)
              : isNull(cards.frontImageUrl));
          }
          if (changedSides.includes('back')) {
            expectedConditions.push(existingCard.backImageUrl
              ? eq(cards.backImageUrl, existingCard.backImageUrl)
              : isNull(cards.backImageUrl));
          }
          const [updated] = await tx.update(cards)
            .set(imageUpdates)
            .where(and(...expectedConditions))
            .returning();
          if (!updated) {
            const conflict = new Error('This card changed while the images were uploading. Reopen it and try again.');
            (conflict as any).statusCode = 409;
            throw conflict;
          }
          await tx.insert(adminAuditLogs).values({
            adminUserId: req.user.id,
            actionType: 'card_image_update',
            entityType: 'card',
            entityId: id,
            entityName: `${existingCard.name} #${existingCard.cardNumber}`,
            notes: JSON.stringify({ sides: changedSides }),
          });
          await saveDevScanReference(tx, id, scanReference);
          return updated;
        });
        res.json(updatedCard);
      } catch (error) {
        await Promise.all(successfulUploads.map((upload) => deleteImageAdminUpload(upload.publicId)));
        throw error;
      }
    } catch (error: any) {
      console.error('Image Admin card update error:', error);
      if (error instanceof z.ZodError) {
        return res.status(400).json({ message: error.errors[0]?.message || 'Invalid image URL' });
      }
      res.status(error?.statusCode || 502).json({ message: error?.message || 'Failed to import image to Cloudinary' });
    }
  });

  // Delete card (admin only)
  app.delete("/api/cards/:id", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: 'Admin access required' });
      }
      
      const id = parseInt(req.params.id);
      await storage.deleteCard(id);
      
      res.json({ message: "Card deleted successfully" });
    } catch (error) {
      console.error('Delete card error:', error);
      res.status(500).json({ message: "Failed to delete card" });
    }
  });

  // User collection routes - FIXED to use proper nested structure
  app.get("/api/collection", authenticateUser, async (req: any, res) => {
    try {
      const collection = await storage.getUserCollection(req.user.id);
      res.json(collection);
    } catch (error) {
      console.error('Get collection error:', error);
      res.status(500).json({ message: "Failed to fetch collection" });
    }
  });

  // Lightweight ownership check — used by Scan to Add confirmed stage
  app.get("/api/collection/check/:cardId", authenticateUser, async (req: any, res) => {
    try {
      const cardId = parseInt(req.params.cardId);
      const [row] = await db
        .select({ quantity: userCollections.quantity })
        .from(userCollections)
        .where(and(eq(userCollections.userId, req.user.id), eq(userCollections.cardId, cardId)))
        .limit(1);
      res.json({ owned: !!row, quantity: row?.quantity ?? 0 });
    } catch (e) {
      res.status(500).json({ message: "Check failed" });
    }
  });

  app.post("/api/collection", authenticateUser, async (req: any, res) => {
    try {
      const COLLECTION_LIMIT = SIDE_KICK_CARD_LIMIT;
      
      const [userData] = await db.select({ plan: users.plan }).from(users).where(eq(users.id, req.user.id)).limit(1);

      const validatedData = insertUserCollectionSchema.parse({
        ...req.body,
        userId: req.user.id
      });
      
      const collectionItem = await storage.addToCollection(validatedData, {
        incrementExisting: req.body?.incrementExisting !== false,
        distinctCardLimit: userData?.plan !== 'SUPER_HERO' ? COLLECTION_LIMIT : undefined,
      });
      
      // Invalidate stats cache and check badges (fire-and-forget)
      
      optimizedStorage.invalidateUserStatsCache(req.user.id);
      badgeService.checkBadgesOnCollectionChange(req.user.id).catch(err => 
        console.error('Background badge check failed:', err)
      );
      
      res.status(201).json(collectionItem);
    } catch (error) {
      console.error('Add to collection error:', error);
      if (error instanceof z.ZodError) {
        return res.status(400).json({ message: "Invalid data", errors: error.errors });
      }
      if (error instanceof CollectionLimitExceededError) {
        return res.status(403).json({
          message: `You've reached the ${error.limit} card limit for Side Kick plans. Upgrade to Super Hero for unlimited cards.`,
          code: error.code,
          currentCount: error.currentCount,
          limit: error.limit,
        });
      }
      if (error instanceof Error && (error.message.includes('retired') || error.message === 'Card not found')) {
        return res.status(400).json({ message: error.message });
      }
      res.status(500).json({ message: "Failed to add card to collection" });
    }
  });

  // Add every card in a set the collector doesn't own yet — one request, one transaction.
  app.post("/api/collection/add-set", authenticateUser, async (req: any, res) => {
    const setId = Number(req.body?.setId);
    if (!Number.isInteger(setId) || setId <= 0) {
      return res.status(400).json({ message: "Invalid set" });
    }
    try {
      const [userData] = await db.select({ plan: users.plan }).from(users).where(eq(users.id, req.user.id)).limit(1);
      const result = await storage.addSetToCollection(req.user.id, setId, {
        distinctCardLimit: userData?.plan !== 'SUPER_HERO' ? SIDE_KICK_CARD_LIMIT : undefined,
      });
      if (result.addedCount > 0) {
        optimizedStorage.invalidateUserStatsCache(req.user.id);
        badgeService.checkBadgesOnCollectionChange(req.user.id).catch(err =>
          console.error('Background badge check failed:', err)
        );
      }
      res.json({ addedCount: result.addedCount, alreadyOwned: result.alreadyOwned, totalCards: result.totalCards });
    } catch (error) {
      if (error instanceof CollectionLimitExceededError) {
        const left = Math.max(0, error.limit - error.currentCount);
        return res.status(403).json({
          message: `This set needs ${error.requested ?? 'more'} free spots, but your Side Kick plan has ${left} of ${error.limit} left. Upgrade to Super Hero for unlimited cards.`,
          code: error.code,
          currentCount: error.currentCount,
          limit: error.limit,
        });
      }
      if (error instanceof Error && error.message === 'Set not found') {
        return res.status(404).json({ message: "Set not found" });
      }
      console.error('Add set to collection error:', error);
      res.status(500).json({ message: "Couldn't add this set right now. Please try again." });
    }
  });

  // Shared guard for collection item updates: ownership + quantity validation.
  // Returns null if OK, otherwise sends the error response and returns res.
  async function guardCollectionUpdate(req: any, res: any, id: number, updates: any) {
    if (isNaN(id)) {
      res.status(400).json({ message: "Invalid collection item id" });
      return res;
    }
    const [existing] = await db.select({ userId: userCollections.userId })
      .from(userCollections).where(eq(userCollections.id, id)).limit(1);
    if (!existing) {
      res.status(404).json({ message: "Collection item not found" });
      return res;
    }
    if (existing.userId !== req.user.id && !req.user.isAdmin) {
      res.status(403).json({ message: "You can only update your own collection items" });
      return res;
    }
    if ('quantity' in updates) {
      const q = updates.quantity;
      if (typeof q !== 'number' || !Number.isInteger(q) || q < 1 || q > 9999) {
        res.status(400).json({ message: "Quantity must be a whole number of at least 1" });
        return res;
      }
    }
    return null;
  }

  app.patch("/api/collection/:id", authenticateUser, async (req: any, res) => {
    try {
      const id = parseInt(req.params.id);
      const updates = req.body;
      
      console.log('PATCH /api/collection/:id - updating collection item:', id, 'with:', updates);
      if (await guardCollectionUpdate(req, res, id, updates)) return;
      
      // Check if user is trying to list for sale - require shipping address
      if (updates.isForSale === true) {
        const [user] = await db.select({ shippingAddressJson: users.shippingAddressJson })
          .from(users).where(eq(users.id, req.user.id)).limit(1);
        if (!user?.shippingAddressJson) {
          return res.status(400).json({ 
            message: "Please add your shipping address in your profile before listing items for sale",
            requiresShippingAddress: true
          });
        }
      }
      
      const updatedItem = await storage.updateCollectionItem(id, updates);
      if (!updatedItem) {
        return res.status(404).json({ message: "Collection item not found" });
      }
      
      // Award First Listing badge if item was successfully listed for sale
      if (updatedItem.isForSale === true) {
        badgeService.checkBadgesOnMarketplaceListing(req.user.id).catch(err => 
          console.error('Background marketplace badge check failed:', err)
        );
      }
      
      console.log('Collection item updated successfully:', updatedItem);
      res.json(updatedItem);
    } catch (error) {
      console.error('Update collection item error:', error);
      res.status(500).json({ message: "Failed to update collection item" });
    }
  });
  
  // Also support PUT for backwards compatibility
  app.put("/api/collection/:id", authenticateUser, async (req: any, res) => {
    try {
      const id = parseInt(req.params.id);
      const updates = req.body;
      if (await guardCollectionUpdate(req, res, id, updates)) return;
      
      // Check if user is trying to list for sale - require shipping address
      if (updates.isForSale === true) {
        const [user] = await db.select({ shippingAddressJson: users.shippingAddressJson })
          .from(users).where(eq(users.id, req.user.id)).limit(1);
        if (!user?.shippingAddressJson) {
          return res.status(400).json({ 
            message: "Please add your shipping address in your profile before listing items for sale",
            requiresShippingAddress: true
          });
        }
      }
      
      const updatedItem = await storage.updateCollectionItem(id, updates);
      if (!updatedItem) {
        return res.status(404).json({ message: "Collection item not found" });
      }
      
      // Award First Listing badge if item was successfully listed for sale
      if (updatedItem.isForSale === true) {
        badgeService.checkBadgesOnMarketplaceListing(req.user.id).catch(err => 
          console.error('Background marketplace badge check failed:', err)
        );
      }
      
      res.json(updatedItem);
    } catch (error) {
      console.error('Update collection item error:', error);
      res.status(500).json({ message: "Failed to update collection item" });
    }
  });

  app.delete("/api/collection/:id", authenticateUser, async (req: any, res) => {
    try {
      const id = parseInt(req.params.id);
      if (isNaN(id)) {
        return res.status(400).json({ message: "Invalid collection item id" });
      }
      const removed = await storage.removeFromCollection(id, req.user.id);
      if (!removed) {
        return res.status(404).json({ message: "Collection item not found" });
      }
      
      // Invalidate stats cache and check badges (fire-and-forget)
      
      optimizedStorage.invalidateUserStatsCache(req.user.id);
      badgeService.checkBadgesOnCollectionChange(req.user.id).catch(err => 
        console.error('Background badge check failed:', err)
      );
      
      res.json({ message: "Card removed from collection" });
    } catch (error) {
      console.error('Remove from collection error:', error);
      res.status(500).json({ message: "Failed to remove card from collection" });
    }
  });

  // Get missing cards for a specific set (paginated)
  app.get("/api/missing-cards/:setId", authenticateUser, async (req: any, res) => {
    try {
      const setId = parseInt(req.params.setId);
      const userId = req.user.id;
      const page = parseInt(req.query.page as string) || 1;
      const limit = Math.min(parseInt(req.query.limit as string) || 36, 100); // Max 100
      const offset = (page - 1) * limit;
      
      const result = await db.execute(sql`
        SELECT 
          cards.id,
          cards.name,
          cards.card_number,
          cards.front_image_url,
          cards.estimated_value,
          cards.is_insert,
          cards.rarity,
          cards.description,
          card_sets.name as set_name,
          card_sets.year,
          card_sets.id as set_id
        FROM cards
        JOIN card_sets ON cards.set_id = card_sets.id
        WHERE cards.set_id = ${setId}
        AND cards.archived_at IS NULL
        AND cards.id NOT IN (
          SELECT card_id FROM user_collections WHERE user_id = ${userId} AND quantity > 0
        )
        ORDER BY
          ${cardNumberNaturalSortKey(sql`cards.card_number`)},
          lower(cards.card_number),
          cards.id
        LIMIT ${limit} OFFSET ${offset}
      `);
      
      const countResult = await db.execute(sql`
        SELECT COUNT(*)::int as total
        FROM cards
        WHERE cards.set_id = ${setId}
        AND cards.archived_at IS NULL
        AND cards.id NOT IN (
          SELECT card_id FROM user_collections WHERE user_id = ${userId} AND quantity > 0
        )
      `);
      
      const missingCards = result.rows.map((row: any) => ({
        id: row.id,
        name: row.name,
        cardNumber: row.card_number,
        frontImageUrl: row.front_image_url,
        estimatedValue: row.estimated_value,
        isInsert: row.is_insert,
        rarity: row.rarity,
        description: row.description,
        set: {
          id: row.set_id,
          name: row.set_name,
          year: row.year
        }
      }));
      
      res.json({
        cards: missingCards,
        total: countResult.rows[0].total,
        page,
        limit,
        totalPages: Math.ceil(countResult.rows[0].total / limit)
      });
    } catch (error) {
      console.error('Missing cards fetch error:', error);
      res.status(500).json({ message: "Failed to fetch missing cards" });
    }
  });

  // User wishlist routes - OPTIMIZED  
  app.get("/api/wishlist", authenticateUser, async (req: any, res) => {
    try {
      const wishlist = await storage.getUserWishlist(req.user.id);
      res.json(wishlist);
    } catch (error) {
      console.error('Get wishlist error:', error);
      res.status(500).json({ message: "Failed to fetch wishlist" });
    }
  });

  app.post("/api/wishlist", authenticateUser, async (req: any, res) => {
    try {
      const validatedData = insertUserWishlistSchema.parse({
        ...req.body,
        userId: req.user.id
      });
      
      const wishlistItem = await storage.addToWishlist(validatedData);
      
      optimizedStorage.invalidateUserStatsCache(req.user.id);
      res.status(201).json(wishlistItem);
    } catch (error) {
      console.error('Add to wishlist error:', error);
      if (error instanceof z.ZodError) {
        return res.status(400).json({ message: "Invalid data", errors: error.errors });
      }
      res.status(500).json({ message: "Failed to add card to wishlist" });
    }
  });

  app.delete("/api/wishlist/:id", authenticateUser, async (req: any, res) => {
    try {
      const id = parseInt(req.params.id);
      if (isNaN(id)) {
        return res.status(400).json({ message: "Invalid wishlist item id" });
      }
      const removed = await storage.removeFromWishlist(id, req.user.id);
      if (!removed) {
        return res.status(404).json({ message: "Wishlist item not found" });
      }
      
      optimizedStorage.invalidateUserStatsCache(req.user.id);
      res.json({ message: "Card removed from wishlist" });
    } catch (error) {
      console.error('Remove from wishlist error:', error);
      res.status(500).json({ message: "Failed to remove card from wishlist" });
    }
  });

  // Stats and analytics - OPTIMIZED
  app.get("/api/stats", authenticateUser, async (req: any, res) => {
    const performanceStart = Date.now();
    
    try {
      
      const stats = await optimizedStorage.getUserStatsOptimized(req.user.id);
      
      const performanceDuration = Date.now() - performanceStart;
      res.setHeader('X-Performance-Time', performanceDuration.toString());
      res.json(stats);
    } catch (error) {
      console.error('Get stats error:', error);
      res.status(500).json({ message: "Failed to fetch stats" });
    }
  });

  app.get("/api/recent-cards", authenticateUser, async (req: any, res) => {
    try {
      const limit = parseInt(req.query.limit as string) || 24;
      
      
      const recentCards = await optimizedStorage.getRecentCardsOptimized(req.user.id, limit);
      
      res.json(recentCards);
    } catch (error) {
      console.error('Get recent cards error:', error);
      // Return empty array instead of error to prevent UI breaking
      res.json([]);
    }
  });

  app.get("/api/trending-cards", async (req, res) => {
    try {
      const limit = parseInt(req.query.limit as string) || 10;
      
      // Use optimized storage with pricing data
      try {
        
        const trendingCards = await optimizedStorage.getTrendingCardsOptimized(limit);
        
        // Attach cached prices to trending cards
        const cardIds = trendingCards.map((c: any) => c.id);
        if (cardIds.length > 0) {
          const priceRows = await db.execute(sql`
            SELECT card_id, avg_price FROM card_price_cache 
            WHERE card_id = ANY(${sql.raw(`ARRAY[${cardIds.join(',')}]::int[]`)})
          `);
          const priceMap = new Map<number, string>();
          for (const row of priceRows.rows as any[]) {
            priceMap.set(row.card_id, row.avg_price);
          }
          for (const card of trendingCards as any[]) {
            card.avgPrice = priceMap.get(card.id) || null;
          }
        }
        
        res.json(trendingCards);
      } catch (dbError) {
        console.error('Database connection failed for trending cards:', dbError);
        
        // Temporary sample data while database connection is being fixed
        const sampleTrendingCards = [
          {
            id: 1,
            setId: 1,
            cardNumber: "001",
            name: "Spider-Man Origin",
            variation: null,
            isInsert: false,
            frontImageUrl: "https://via.placeholder.com/200x280/DC143C/FFFFFF?text=Spider-Man",
            backImageUrl: null,
            description: "The amazing origin story of Spider-Man",
            rarity: "Common",
            estimatedValue: "2.50",
            createdAt: new Date(),
            set: {
              id: 1,
              name: "Amazing Spider-Man 1990",
              year: 1990,
              mainSetId: 1,
              slug: "amazing-spider-man-1990"
            }
          },
          {
            id: 2,
            setId: 1,
            cardNumber: "002",
            name: "Green Goblin",
            variation: null,
            isInsert: false,
            frontImageUrl: "https://via.placeholder.com/200x280/228B22/FFFFFF?text=Green+Goblin",
            backImageUrl: null,
            description: "Spider-Man's greatest enemy",
            rarity: "Rare",
            estimatedValue: "8.50",
            createdAt: new Date(),
            set: {
              id: 1,
              name: "Amazing Spider-Man 1990",
              year: 1990,
              mainSetId: 1,
              slug: "amazing-spider-man-1990"
            }
          },
          {
            id: 3,
            setId: 1,
            cardNumber: "003",
            name: "Spider-Man Hologram",
            variation: "Foil Variant",
            isInsert: true,
            frontImageUrl: "https://via.placeholder.com/200x280/4169E1/FFFFFF?text=Hologram",
            backImageUrl: null,
            description: "Rare holographic Spider-Man card",
            rarity: "Insert",
            estimatedValue: "25.00",
            createdAt: new Date(),
            set: {
              id: 1,
              name: "Amazing Spider-Man 1990",
              year: 1990,
              mainSetId: 1,
              slug: "amazing-spider-man-1990"
            }
          },
          {
            id: 4,
            setId: 2,
            cardNumber: "001",
            name: "Wolverine",
            variation: null,
            isInsert: false,
            frontImageUrl: "https://via.placeholder.com/200x280/FFD700/000000?text=Wolverine",
            backImageUrl: null,
            description: "The best there is at what he does",
            rarity: "Rare",
            estimatedValue: "12.50",
            createdAt: new Date(),
            set: {
              id: 2,
              name: "Uncanny X-Men 1991",
              year: 1991,
              mainSetId: 2,
              slug: "uncanny-x-men-1991"
            }
          }
        ].slice(0, limit);
        
        res.json(sampleTrendingCards);
      }
    } catch (error) {
      console.error('Get trending cards error:', error);
      res.status(500).json({ message: "Failed to fetch trending cards" });
    }
  });

  // Marketplace - requires SUPER_HERO plan
  app.get("/api/marketplace", authenticateUser, async (req: any, res) => {
    try {
      // Check if user has SUPER_HERO plan
      if (req.user.plan !== 'SUPER_HERO') {
        return res.status(403).json({ 
          message: "Marketplace access requires SUPER_HERO subscription",
          upgradeRequired: true
        });
      }
      
      const marketplaceItems = await storage.getMarketplaceItems();
      res.json(marketplaceItems.map((item: any) => ({
        ...item,
        seller: item.seller ? {
          ...item.seller,
          photoURL: normalizeTrustedAvatarUrl(item.seller.photoURL),
        } : item.seller,
      })));
    } catch (error) {
      console.error('Get marketplace error:', error);
      res.status(500).json({ message: "Failed to fetch marketplace items" });
    }
  });

  // Missing cards in set
  app.get("/api/sets/:setId/missing", authenticateUser, async (req: any, res) => {
    try {
      const setId = parseInt(req.params.setId);
      const missingCards = await storage.getMissingCardsInSet(req.user.id, setId);
      res.json(missingCards);
    } catch (error) {
      console.error('Get missing cards error:', error);
      res.status(500).json({ message: "Failed to fetch missing cards" });
    }
  });

  // Image proxy for CORS bypass
  app.get("/api/proxy-image", async (req, res) => {
    try {
      const imageUrl = req.query.url as string;
      if (!imageUrl) {
        return res.status(400).json({ message: "URL parameter is required" });
      }
      
      await proxyImage(req, res);
    } catch (error) {
      console.error('Image proxy error:', error);
      res.status(500).json({ message: "Failed to proxy image" });
    }
  });

  // Card pricing endpoint
  app.get("/api/card-pricing/:cardId", async (req, res) => {
    try {
      const cardId = parseInt(req.params.cardId);
      if (isNaN(cardId)) {
        return res.status(400).json({ message: "Invalid card ID" });
      }

      if (soldgraphEnabled()) return res.json(await soldPricing.read(cardId));
      const pricing = await storage.getCardPricing(cardId);
      if (!pricing) {
        return res.json({ provider: "legacy", source: "LEGACY_ACTIVE_ESTIMATE", avgPrice: null,
          salesCount: 0, confidence: "unavailable", lastFetched: null });
      }

      const label = ebayCacheLabel(pricing);
      const value = Number(pricing.avgPrice)>0 ? Number(pricing.avgPrice) : null;
      res.json({
        provider: "legacy", basis: "asking_price", source: label.source, method: label.method,
        confidence: value == null ? "unavailable" : label.confidence,
        avgPrice: value,
        salesCount: pricing.salesCount || 0,
        lastFetched: pricing.lastFetched || new Date()
      });
    } catch (error) {
      console.error("Error fetching card pricing:", error);
      res.status(500).json({ message: "Failed to fetch pricing data" });
    }
  });

  // Refresh card pricing endpoint
  app.post("/api/card-pricing/:cardId/refresh", (req, res, next) => {
    return authenticateUser(req, res, next);
  }, async (req, res) => {
    try {
      const cardId = parseInt(req.params.cardId);
      if (isNaN(cardId)) {
        return res.status(400).json({ message: "Invalid card ID" });
      }

      console.log(`Refreshing pricing for card ${cardId}`);
      if (!await allowPriceRefresh((req as any).user.id,req.ip ?? "unknown")) {
        return res.status(429).json({message:"Please wait a moment before checking again."});
      }
      // A small pricing-demand signal, not view analytics. Failure must not break legacy pricing.
      await soldPricing.recordDemand(cardId).catch(() => console.warn("Pricing demand recording unavailable"));
      if (soldgraphEnabled()) {
        const price=await soldPricing.refreshWithFallback(cardId,(req as any).user.id);
        await awardValueScout((req as any).user.id,price);
        return res.json(price);
      }
      const result = await ebayPricingService.forceRefreshCardPricing(cardId);
      await awardValueScout((req as any).user.id,result);
      
      if (result) {
        const label = ebayCacheLabel(result);
        res.json({
          provider: "legacy", basis: "asking_price", source: label.source, method: label.method,
          confidence: result.avgPrice>0 ? label.confidence : "unavailable",
          avgPrice: result.avgPrice>0 ? result.avgPrice : null,
          salesCount: result.avgPrice>0 ? result.salesCount : 0,
          lastFetched: result.lastFetched, stale: !!result.preserved
        });
      } else {
        res.json({
          provider: "legacy", source: "LEGACY_ACTIVE_ESTIMATE", confidence: "unavailable",
          avgPrice: null,
          salesCount: 0,
          lastFetched: new Date()
        });
      }
    } catch (error) {
      console.error("Error refreshing card pricing:", error);
      res.status(500).json({ message: "Failed to refresh pricing data" });
    }
  });

  // Batch pricing endpoint for performance optimization
  app.post("/api/card-pricing/batch", async (req, res) => {
    try {
      const { cardIds } = req.body;
      
      if (!Array.isArray(cardIds) || cardIds.length === 0) {
        return res.status(400).json({ message: "cardIds array is required" });
      }

      if (cardIds.length > 50) {
        return res.status(400).json({ message: "Maximum 50 cards per batch request" });
      }

      const pricingResults: Record<number, any> = {};
      
      // Process all pricing requests in parallel
      await Promise.all(
        cardIds.map(async (cardId: number) => {
          try {
            if (soldgraphEnabled()) {
              pricingResults[cardId] = await soldPricing.read(cardId);
              return;
            }
            const pricing = await storage.getCardPricing(cardId);
            const label = ebayCacheLabel(pricing);
            const value = Number(pricing?.avgPrice)>0 ? Number(pricing?.avgPrice) : null;
            pricingResults[cardId] = {
              provider: "legacy", basis: "asking_price", source: label.source, method: label.method,
              confidence: value == null ? "unavailable" : label.confidence,
              avgPrice: value,
              salesCount: pricing?.salesCount || 0,
              lastFetched: pricing?.lastFetched || new Date()
            };
          } catch (error) {
            console.error(`Error fetching pricing for card ${cardId}:`, error);
            if (soldgraphEnabled()) {
              pricingResults[cardId] = { provider: "soldgraph", avgPrice: null, salesCount: 0, confidence: "unavailable", error: "cache_unavailable" };
              return;
            }
            pricingResults[cardId] = {
              avgPrice: 0,
              salesCount: 0,
              lastFetched: new Date()
            };
          }
        })
      );

      res.json(pricingResults);
    } catch (error) {
      console.error("Error in batch pricing:", error);
      res.status(500).json({ message: "Failed to fetch batch pricing data" });
    }
  });

  // Find and update card image endpoint (admin-only)
  app.post("/api/admin/find-card-image/:cardId", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        console.warn(`[Security] Denied /api/admin/find-card-image attempt by user ${req.user.id} (not admin)`);
        return res.status(403).json({ message: 'Admin access required' });
      }
      const cardId = parseInt(req.params.cardId);
      if (isNaN(cardId)) {
        return res.status(400).json({ message: "Invalid card ID" });
      }

      // Get card details
      const card = await storage.getCard(cardId);
      if (!card) {
        return res.status(404).json({ message: "Card not found" });
      }

      console.log(`Finding image for card ${cardId}: ${card.name}`);
      
      const result = await findAndUpdateCardImage(
        cardId,
        card.set.name,
        card.name,
        card.cardNumber,
        card.description || undefined
      );

      res.json({ 
        success: result.success,
        message: result.success ? "Image updated successfully" : "Failed to find image",
        result 
      });
    } catch (error) {
      console.error('Find card image error:', error);
      res.status(500).json({ message: "Failed to find card image" });
    }
  });

  // Test eBay integration with simplified logic (admin-only)
  app.post("/api/admin/test-ebay-integration", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        console.warn(`[Security] Denied /api/admin/test-ebay-integration attempt by user ${req.user.id} (not admin)`);
        return res.status(403).json({ message: 'Admin access required' });
      }
      const { testSingleCard, checkConfiguration } = await import('./ebay-image-finder');
      
      // Check configuration first
      checkConfiguration();
      
      // Run the test
      const result = await testSingleCard();
      
      res.json({
        success: result.success,
        message: result.success ? "eBay integration test successful" : "eBay integration test failed",
        details: result
      });
    } catch (error) {
      console.error('eBay integration test error:', error);
      res.status(500).json({ 
        success: false,
        message: "eBay integration test failed with error",
        error: error instanceof Error ? error.message : String(error)
      });
    }
  });

  // Optimized API endpoints - v2
  
  // Paginated cards with lightweight payload
  app.get("/api/v2/cards", async (req, res) => {
    const performanceStart = Date.now();
    
    try {
      const page = parseInt(req.query.page as string) || 1;
      const pageSize = Math.min(parseInt(req.query.pageSize as string) || 50, 100);
      const setId = req.query.setId ? parseInt(req.query.setId as string) : undefined;
      const rarity = req.query.rarity as string;
      const isInsert = req.query.isInsert ? req.query.isInsert === 'true' : undefined;
      const hasImage = req.query.hasImage ? req.query.hasImage === 'true' : undefined;
      const search = req.query.search as string;

      
      const result = await optimizedStorage.getCardsPaginated(page, pageSize, {
        setId,
        rarity,
        isInsert,
        hasImage,
        search
      });

      const performanceDuration = Date.now() - performanceStart;
      
      res.setHeader('X-Performance-Time', performanceDuration.toString());
      res.json(result);
    } catch (error) {
      console.error('Get cards v2 error:', error);
      res.status(500).json({ message: "Failed to fetch cards" });
    }
  });

  // Optimized user collection with pagination
  app.get("/api/v2/collection", authenticateUser, async (req: any, res) => {
    const performanceStart = Date.now();
    
    try {
      const page = parseInt(req.query.page as string) || 1;
      const pageSize = Math.min(parseInt(req.query.pageSize as string) || 50, 100);

      
      const result = await optimizedStorage.getUserCollectionPaginated(
        req.user.id,
        page,
        pageSize
      );

      const performanceDuration = Date.now() - performanceStart;
      
      res.setHeader('X-Performance-Time', performanceDuration.toString());
      res.json(result);
    } catch (error) {
      console.error('Get collection v2 error:', error);
      res.status(500).json({ message: "Failed to fetch collection" });
    }
  });

  // Optimized dashboard stats
  app.get("/api/v2/stats", authenticateUser, async (req: any, res) => {
    const performanceStart = Date.now();
    
    try {
      
      
      const stats = await optimizedStorage.getUserStatsOptimized(req.user.id);

      const performanceDuration = Date.now() - performanceStart;
      
      res.setHeader('X-Performance-Time', performanceDuration.toString());
      res.json(stats);
    } catch (error) {
      console.error('Get stats v2 error:', error);
      res.status(500).json({ message: "Failed to fetch stats" });
    }
  });

  // Main search endpoint (for frontend compatibility)
  app.get("/api/search", async (req, res) => {
    try {
      const query = req.query.q as string;
      
      if (!query || query.length < 2) {
        return res.json({ sets: [], cards: [] });
      }

      // Search card sets
      const sets = await storage.searchCardSets(query);
      
      // Enhanced search with fuzzy matching for space/dash variations
      const baseCards = await storage.getCards({ search: query });
      
      // Additional search with space-dash variations
      let additionalCards: any[] = [];
      const normalizedQuery = query.toLowerCase().trim();
      
      // If query has spaces, also search with dashes
      if (normalizedQuery.includes(' ')) {
        const dashQuery = normalizedQuery.replace(/\s+/g, '-');
        additionalCards = await storage.getCards({ search: dashQuery });
      }
      // If query has dashes, also search with spaces
      else if (normalizedQuery.includes('-')) {
        const spaceQuery = normalizedQuery.replace(/-/g, ' ');
        additionalCards = await storage.getCards({ search: spaceQuery });
      }
      
      // Combine and deduplicate results
      const allCards = [...baseCards, ...additionalCards];
      const uniqueCards = allCards.filter((card, index, self) => 
        index === self.findIndex(c => c.id === card.id)
      );
      
      const limitedCards = uniqueCards.slice(0, 100); // Show up to 100 results for better UX

      res.json({ sets, cards: limitedCards });
    } catch (error) {
      console.error('Search error:', error);
      res.status(500).json({ message: "Failed to search" });
    }
  });

  // Optimized search endpoint
  app.get("/api/v2/search", async (req, res) => {
    const performanceStart = Date.now();
    
    try {
      const query = req.query.q as string;
      const limit = Math.min(parseInt(req.query.limit as string) || 20, 50);
      const setId = req.query.setId ? parseInt(req.query.setId as string) : undefined;
      const isInsert = req.query.isInsert ? req.query.isInsert === 'true' : undefined;

      if (!query || query.length < 2) {
        return res.json([]);
      }

      
      const results = await optimizedStorage.searchCardsOptimized(query, limit, {
        setId,
        isInsert
      });

      const performanceDuration = Date.now() - performanceStart;
      
      res.setHeader('X-Performance-Time', performanceDuration.toString());
      res.json(results);
    } catch (error) {
      console.error('Search v2 error:', error);
      res.status(500).json({ message: "Failed to search cards" });
    }
  });

  // Optimized trending cards
  app.get("/api/v2/trending", async (req, res) => {
    const performanceStart = Date.now();
    
    try {
      const limit = Math.min(parseInt(req.query.limit as string) || 10, 20);

      
      const results = await optimizedStorage.getTrendingCardsOptimized(limit);

      const performanceDuration = Date.now() - performanceStart;
      
      res.setHeader('X-Performance-Time', performanceDuration.toString());
      res.json(results);
    } catch (error) {
      console.error('Trending v2 error:', error);
      res.status(500).json({ message: "Failed to fetch trending cards" });
    }
  });

  // Optimized recent cards for user
  app.get("/api/v2/recent", authenticateUser, async (req: any, res) => {
    const performanceStart = Date.now();
    
    try {
      const limit = Math.min(parseInt(req.query.limit as string) || 10, 20);

      
      const results = await optimizedStorage.getRecentCardsOptimized(req.user.id, limit);

      const performanceDuration = Date.now() - performanceStart;
      
      res.setHeader('X-Performance-Time', performanceDuration.toString());
      res.json(results);
    } catch (error) {
      console.error('Recent v2 error:', error);
      res.status(500).json({ message: "Failed to fetch recent cards" });
    }
  });

  // PriceCharting background import endpoints
  app.post("/api/admin/pricecharting-import/start", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: "Admin access required" });
      }

      // Background import module temporarily disabled
      // const { priceChartingImporter } = await import('./background-pricecharting-import');
      
      // await priceChartingImporter.startImport();
      
      res.json({ 
        message: "PriceCharting import temporarily disabled", 
        status: "disabled" 
      });
    } catch (error) {
      console.error('Start PriceCharting import error:', error);
      res.status(500).json({ 
        message: "Failed to start import", 
        error: error instanceof Error ? error.message : String(error)
      });
    }
  });

  app.post("/api/admin/pricecharting-import/stop", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: "Admin access required" });
      }

      // Background import module temporarily disabled
      // const { priceChartingImporter } = await import('./background-pricecharting-import');
      
      // priceChartingImporter.stopImport();
      
      res.json({ 
        message: "PriceCharting import stopped successfully", 
        status: "stopped" 
      });
    } catch (error) {
      console.error('Stop PriceCharting import error:', error);
      res.status(500).json({ message: "Failed to stop import" });
    }
  });

  app.get("/api/admin/pricecharting-import/status", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: "Admin access required" });
      }

      // Background import module temporarily disabled
      // const { priceChartingImporter } = await import('./background-pricecharting-import');
      
      const progress = { isRunning: false, message: "Import disabled", setsProcessed: 0, totalSets: 0 };
      
      res.json(progress);
    } catch (error) {
      console.error('Get PriceCharting import status error:', error);
      res.status(500).json({ message: "Failed to get import status" });
    }
  });

  // Price refresh endpoint for users to trigger price updates
  app.post("/api/cards/:id/refresh-price", authenticateUser, async (req: any, res) => {
    try {
      const cardId = parseInt(req.params.id);
      
      // Trigger price refresh (this would normally call eBay API)
      // For now, we'll just award the badge for the action
      await badgeService.checkBadgesOnPriceRefresh(req.user.id);
      
      res.json({ message: "Price refresh triggered", cardId });
    } catch (error) {
      console.error('Price refresh error:', error);
      res.status(500).json({ message: "Failed to refresh price" });
    }
  });

  // Background image processing endpoints
  app.post("/api/admin/background-images/start", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: "Admin access required" });
      }

      const { batchUpdateCardImages } = await import('./ebay-image-finder');
      
      // Start background processing with limit of 2000 cards
      console.log('Starting background image processing for up to 2000 cards...');
      
      // Run asynchronously
      batchUpdateCardImages(2000).then((results) => {
        console.log(`Background processing complete: ${results.length} cards processed`);
        console.log(`Successful: ${results.filter(r => r.success).length}`);
        console.log(`Failed: ${results.filter(r => !r.success).length}`);
      }).catch((error) => {
        console.error('Background processing error:', error);
      });
      
      res.json({ 
        message: "Background image processing started", 
        maxCards: 2000,
        status: "running" 
      });
    } catch (error) {
      console.error('Start background processing error:', error);
      res.status(500).json({ message: "Failed to start background processing" });
    }
  });

  app.get("/api/admin/background-images/status", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: "Admin access required" });
      }

      // Check current status by querying missing images
      const missingImagesResult = await db.execute(sql`
        SELECT COUNT(*) as count 
        FROM cards 
        WHERE front_image_url IS NULL OR front_image_url = ''
      `);
      
      const missingCount = missingImagesResult.rows[0]?.count || 0;
      
      res.json({
        missingImages: missingCount,
        totalCards: await db.execute(sql`SELECT COUNT(*) as count FROM cards`).then(r => r.rows[0]?.count || 0),
        status: "Available for processing"
      });
    } catch (error) {
      console.error('Background status error:', error);
      res.status(500).json({ message: "Failed to get processing status" });
    }
  });

  // Bulk image update endpoints
  app.post("/api/admin/update-missing-images", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: "Admin access required" });
      }

      console.log(`[DEBUG] Admin check passed, importing COMC finder...`);
      const { searchCOMCForCard } = await import('./comc-image-finder');
      
      // Check COMC configuration
      const ebayAppId = process.env.EBAY_APP_ID;
      const cloudinaryUrl = process.env.CLOUDINARY_URL;
      console.log(`[DEBUG] Environment check - EBAY_APP_ID: ${!!ebayAppId}, CLOUDINARY_URL: ${!!cloudinaryUrl}`);
      
      if (!ebayAppId || !cloudinaryUrl) {
        console.log(`[DEBUG] Missing config detected`);
        return res.status(400).json({ 
          message: "Configuration error", 
          missingConfig: ['EBAY_APP_ID', 'CLOUDINARY_URL'].filter(key => !process.env[key])
        });
      }

      const { limit, rateLimitMs, skipRecentlyFailed = true, randomOrder = false } = req.body;
      console.log(`[DEBUG] Request parameters - limit: ${limit}, rateLimitMs: ${rateLimitMs}, skipRecentlyFailed: ${skipRecentlyFailed}, randomOrder: ${randomOrder}`);
      const actualLimit = limit ? Math.min(parseInt(limit), 1000) : 50; // Max 1000 cards per request
      const actualRateLimit = rateLimitMs ? Math.max(parseInt(rateLimitMs), 500) : 1000; // Min 500ms
      
      console.log(`[DEBUG] Starting COMC bulk image update with limit: ${actualLimit}, rate limit: ${actualRateLimit}ms`);
      
      // Smart ordering logic: never-searched first, then oldest attempts
      let orderClause = 'ORDER BY c.last_image_search_attempt ASC NULLS FIRST, c.id DESC';
      if (randomOrder) {
        orderClause = 'ORDER BY RANDOM()'; // Random order to avoid failed card clusters
        console.log(`[DEBUG] Using random order`);
      } else {
        console.log(`[DEBUG] Using smart priority: never-searched first, then oldest attempts`);
      }
      
      // Get cards needing images - SKIP RECENTLY PROCESSED CARDS
      console.log(`[DEBUG] Executing database query for cards needing images (skipping recently processed)...`);
      let whereClause = `WHERE (c.front_image_url IS NULL OR c.front_image_url = '' OR c.front_image_url = 'https://res.cloudinary.com/dlwfuryyz/image/upload/v1748442577/card-placeholder_ysozlo.png')`;
      
      if (skipRecentlyFailed) {
        // Skip cards that have been processed recently using a different approach
        // Use the last_image_search_attempt field instead of updated_at to avoid auto-update issues
        whereClause += ` AND (c.last_image_search_attempt IS NULL OR c.last_image_search_attempt < NOW() - INTERVAL '30 days')`;
        console.log(`[DEBUG] Skipping cards with image search attempts in the last 30 days`);
      }
      
      const cardsNeedingImages = await db.execute(sql`
        SELECT c.id, c.name, c.card_number, cs.name as set_name
        FROM cards c
        JOIN card_sets cs ON c.set_id = cs.id  
        ${sql.raw(whereClause)}
        ${sql.raw(orderClause)}
        LIMIT ${actualLimit}
      `);
      
      const totalCards = cardsNeedingImages.rows.length;
      console.log(`[DEBUG] Database query completed. Found ${totalCards} cards needing images`);
      console.log(`[DEBUG] Raw SQL query executed:`, whereClause + ' ' + orderClause);
      console.log(`[DEBUG] First few results:`, cardsNeedingImages.rows.slice(0, 3));
      
      if (totalCards === 0) {
        console.log(`[DEBUG] No cards found, returning early`);
        return res.json({
          totalProcessed: 0,
          successCount: 0,
          failureCount: 0,
          message: "No cards found needing images"
        });
      }
      
      
      let successCount = 0;
      let failureCount = 0;
      
      console.log(`[DEBUG] Starting to process ${totalCards} cards sequentially...`);
      
      // Process cards sequentially with rate limiting
      for (let i = 0; i < totalCards; i++) {
        const card = cardsNeedingImages.rows[i];
        
        try {
          console.log(`Processing card ${i + 1}/${totalCards}: ${card.name} (${card.card_number}) from ${card.set_name}`);
          
          const result = await searchCOMCForCard(
            Number(card.id),
            card.set_name,
            card.name,
            card.card_number
          );
          
          // Always update the last_image_search_attempt timestamp, regardless of success/failure
          await db.execute(sql`
            UPDATE cards 
            SET last_image_search_attempt = NOW() 
            WHERE id = ${Number(card.id)}
          `);
          
          if (result.success) {
            successCount++;
            console.log(`✅ Success: Found image for ${card.name}`);
          } else {
            failureCount++;
            console.log(`❌ Failed: ${result.error} for ${card.name}`);
          }
          
        } catch (error) {
          failureCount++;
          console.error(`❌ Error processing ${card.name}:`, error);
        }
        
        // Rate limiting delay
        if (i < totalCards - 1) {
          await new Promise(resolve => setTimeout(resolve, actualRateLimit));
        }
      }
      
      const result = {
        totalProcessed: totalCards,
        successCount,
        failureCount,
        message: `Processed ${totalCards} cards. ${successCount} images found, ${failureCount} failures.`
      };
      
      console.log('COMC bulk update complete:', result);
      res.json(result);
      
    } catch (error) {
      console.error('[DEBUG] FATAL ERROR in bulk update endpoint:', {
        error: error,
        message: error instanceof Error ? error.message : 'Unknown error',
        stack: error instanceof Error ? error.stack : 'No stack trace',
        name: error instanceof Error ? error.name : 'Unknown error type'
      });
      res.status(500).json({ 
        message: "Failed to update missing images",
        error: error instanceof Error ? error.message : 'Unknown error'
      });
    }
  });

  // Migrate comc.com images to Cloudinary in batches
  app.post("/api/admin/migrate-comc-to-cloudinary", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: "Admin access required" });
      }

      const batchSize = Math.min(req.body.batchSize || 50, 100);
      
      // Get cards with comc.com images
      const cardsToMigrate = await db
        .select({ id: cards.id, frontImageUrl: cards.frontImageUrl })
        .from(cards)
        .where(like(cards.frontImageUrl, '%comc.com%'))
        .limit(batchSize);

      if (cardsToMigrate.length === 0) {
        return res.json({ message: "No comc.com images remaining", migrated: 0, failed: 0, remaining: 0 });
      }

      const { v2: cloudinary } = await import('cloudinary');
      
      let migrated = 0;
      let failed = 0;

      for (const card of cardsToMigrate) {
        try {
          const { contentType, buffer } = await downloadPublicImage(card.frontImageUrl!);

          const result = await cloudinary.uploader.upload(
            `data:${contentType};base64,${buffer.toString('base64')}`,
            {
              folder: 'marvel-cards',
              public_id: `card_${card.id}_${Date.now()}`,
              resource_type: 'image',
              transformation: [
                { width: 800, height: 1120, crop: 'fit', quality: 'auto' },
                { format: 'auto' }
              ]
            }
          );

          await db.update(cards)
            .set({ frontImageUrl: result.secure_url })
            .where(eq(cards.id, card.id));
          
          migrated++;
        } catch (error) {
          failed++;
          console.error(`[COMC MIGRATE] Card ${card.id} failed:`, error);
        }
      }

      // Count remaining
      const [{ count }] = await db
        .select({ count: sql<number>`count(*)` })
        .from(cards)
        .where(like(cards.frontImageUrl, '%comc.com%'));

      console.log(`[COMC MIGRATE] Batch complete: ${migrated} migrated, ${failed} failed, ${count} remaining`);
      
      res.json({ 
        message: "Batch complete", 
        migrated, 
        failed, 
        remaining: count,
        batchSize
      });
    } catch (error) {
      console.error('[COMC MIGRATE] Error:', error);
      res.status(500).json({ 
        message: "Migration failed",
        error: error instanceof Error ? error.message : 'Unknown error'
      });
    }
  });

  // Add stop endpoint for bulk update
  app.post("/api/admin/stop-bulk-update", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: "Admin access required" });
      }
      
      console.log('[DEBUG] Stop bulk update request received');
      // For now, just acknowledge the stop request
      // In a production system, you'd set a global stop flag
      res.json({ message: "Stop request received" });
    } catch (error) {
      console.error('Stop bulk update error:', error);
      res.status(500).json({ message: "Failed to stop bulk update" });
    }
  });

  // Process images for a specific set
  app.post("/api/admin/sets/:setId/process-images", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: "Admin access required" });
      }

      const setId = parseInt(req.params.setId);
      if (isNaN(setId)) {
        return res.status(400).json({ message: "Invalid set ID" });
      }

      // Get set details
      const cardSet = await storage.getCardSet(setId);
      if (!cardSet) {
        return res.status(404).json({ message: "Card set not found" });
      }

      // Get cards in this set that are missing images
      const cardsInSet = await db
        .select({
          id: cards.id,
          name: cards.name,
          cardNumber: cards.cardNumber,
          frontImageUrl: cards.frontImageUrl,
          description: cards.description
        })
        .from(cards)
        .where(
          and(
            eq(cards.setId, setId),
            or(
              isNull(cards.frontImageUrl),
              eq(cards.frontImageUrl, ''),
              eq(cards.frontImageUrl, '/images/image-coming-soon.png'),
              eq(cards.frontImageUrl, '/images/placeholder.png')
            )
          )
        );

      if (cardsInSet.length === 0) {
        return res.json({ 
          message: "All cards in this set already have images",
          setName: cardSet.name,
          totalCards: 0,
          processed: 0
        });
      }

      console.log(`Starting image processing for set ${cardSet.name} (${cardsInSet.length} cards need images)`);

      // Import the image finder
      const { findAndUpdateCardImage } = await import('./ebay-image-finder');
      
      // Process cards (start async, return immediately)
      const processCards = async () => {
        let successCount = 0;
        let failCount = 0;
        
        for (const card of cardsInSet) {
          try {
            const result = await findAndUpdateCardImage(
              card.id,
              cardSet.name,
              card.name,
              card.cardNumber,
              card.description || undefined
            );
            
            if (result.success) {
              successCount++;
              console.log(`✅ Image found for ${card.name} (#${card.cardNumber})`);
            } else {
              failCount++;
              console.log(`❌ No image for ${card.name}: ${result.error}`);
            }
            
            // Rate limiting - wait 2 seconds between requests
            await new Promise(resolve => setTimeout(resolve, 2000));
          } catch (error) {
            failCount++;
            console.error(`Error processing ${card.name}:`, error);
          }
        }
        
        console.log(`Image processing complete for set ${cardSet.name}: ${successCount} success, ${failCount} failed`);
      };

      // Start processing in background
      processCards().catch(console.error);

      res.json({ 
        message: `Image processing started for ${cardSet.name}`,
        setName: cardSet.name,
        setId: setId,
        totalCards: cardsInSet.length,
        status: "processing"
      });
    } catch (error) {
      console.error('Set image processing error:', error);
      res.status(500).json({ message: "Failed to start image processing for set" });
    }
  });

  // Process pricing for a specific set  
  app.post("/api/admin/sets/:setId/process-pricing", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: "Admin access required" });
      }

      const setId = parseInt(req.params.setId);
      if (isNaN(setId)) {
        return res.status(400).json({ message: "Invalid set ID" });
      }

      // Get set details
      const cardSet = await storage.getCardSet(setId);
      if (!cardSet) {
        return res.status(404).json({ message: "Card set not found" });
      }

      // Get all cards in this set
      const cardsInSet = await db
        .select({ id: cards.id, name: cards.name })
        .from(cards)
        .where(eq(cards.setId, setId));

      if (cardsInSet.length === 0) {
        return res.json({ 
          message: "No cards found in this set",
          setName: cardSet.name,
          totalCards: 0
        });
      }

      console.log(`Starting pricing update for set ${cardSet.name} (${cardsInSet.length} cards)`);

      // Import the pricing service
      const { ebayPricingService } = await import('./ebay-pricing');
      
      // Get card IDs
      const cardIds = cardsInSet.map(c => c.id);
      
      // Start processing in background
      ebayPricingService.updatePricingForCards(cardIds)
        .then(() => {
          console.log(`Pricing update complete for set ${cardSet.name}`);
        })
        .catch((error) => {
          console.error(`Pricing update failed for set ${cardSet.name}:`, error);
        });

      res.json({ 
        message: `Pricing update started for ${cardSet.name}`,
        setName: cardSet.name,
        setId: setId,
        totalCards: cardsInSet.length,
        status: "processing"
      });
    } catch (error) {
      console.error('Set pricing processing error:', error);
      res.status(500).json({ message: "Failed to start pricing update for set" });
    }
  });

  app.get("/api/admin/missing-images-count", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: "Admin access required" });
      }

      const { findCardsNeedingImages, checkBulkUpdateConfiguration } = await import('./bulk-image-updater');
      
      const config = checkBulkUpdateConfiguration();
      const cardsNeedingImages = await findCardsNeedingImages();
      
      res.json({
        count: cardsNeedingImages.length,
        configReady: config.ready,
        missingConfig: config.missingConfig,
        rateLimitMs: config.rateLimitMs,
        sampleCards: cardsNeedingImages.slice(0, 5).map(card => ({
          id: card.id,
          name: card.name,
          setName: card.setName,
          cardNumber: card.cardNumber
        }))
      });
    } catch (error) {
      console.error('Missing images count error:', error);
      res.status(500).json({ message: "Failed to get missing images count" });
    }
  });

  // Background scheduler endpoints
  app.get("/api/admin/scheduler/status", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: "Admin access required" });
      }

      const { backgroundScheduler } = await import('./background-scheduler');
      const status = backgroundScheduler.getStatus();
      res.json(status);
    } catch (error) {
      console.error('Scheduler status error:', error);
      res.status(500).json({ message: "Failed to get scheduler status" });
    }
  });

  app.post("/api/admin/scheduler/config", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: "Admin access required" });
      }

      const { backgroundScheduler } = await import('./background-scheduler');
      const config = req.body;
      
      backgroundScheduler.updateConfig(config);
      res.json({ success: true, message: "Scheduler configuration updated" });
    } catch (error) {
      console.error('Scheduler config error:', error);
      res.status(500).json({ message: "Failed to update scheduler configuration" });
    }
  });

  app.post("/api/admin/scheduler/stop", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: "Admin access required" });
      }

      const { backgroundScheduler } = await import('./background-scheduler');
      backgroundScheduler.stopAllJobs();
      res.json({ success: true, message: "All scheduled jobs stopped" });
    } catch (error) {
      console.error('Scheduler stop error:', error);
      res.status(500).json({ message: "Failed to stop scheduler" });
    }
  });

  // Nightly eBay pricing: admin-only status (run history, coverage, backlog,
  // quota). Never exposed to collectors.
  app.get("/api/admin/pricing/nightly-status", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) return res.status(403).json({ message: "Admin access required" });
      const { pricingAdminStatus } = await import('./pricing/pricing-state');
      const { getNightlyBackfillStatus } = await import('./ebay-pricing');
      const status = await pricingAdminStatus(pool);
      res.json({ ...status, running: getNightlyBackfillStatus().running });
    } catch (error) {
      console.error('Nightly pricing status error:', error);
      res.status(500).json({ message: "Failed to load nightly pricing status" });
    }
  });

  // Owner-approved invalidation of a demonstrably wrong eBay value. The
  // original value is preserved in card_price_invalidations for auditing.
  app.post("/api/admin/pricing/invalidations", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) return res.status(403).json({ message: "Admin access required" });
      const cardId = Number(req.body?.cardId);
      const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 500) : '';
      const evidence = typeof req.body?.evidence === 'string' ? req.body.evidence.trim().slice(0, 2000) : null;
      if (!Number.isSafeInteger(cardId) || cardId < 1 || reason.length < 10) {
        return res.status(400).json({ message: "cardId and a specific reason (10+ characters) are required" });
      }
      const { invalidateCardPrice } = await import('./pricing/pricing-state');
      const result = await invalidateCardPrice(pool, cardId, reason, evidence, `admin:${req.user.id}`);
      res.json(result);
    } catch (error) {
      console.error('Price invalidation error:', error);
      res.status(500).json({ message: "Failed to invalidate price" });
    }
  });

  // Flag a value as suspect: queued first for a fresh check, display unchanged.
  app.post("/api/admin/pricing/review-flags", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) return res.status(403).json({ message: "Admin access required" });
      const cardId = Number(req.body?.cardId);
      const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 500) : '';
      if (!Number.isSafeInteger(cardId) || cardId < 1 || reason.length < 5) {
        return res.status(400).json({ message: "cardId and a reason are required" });
      }
      const { flagForReview } = await import('./pricing/pricing-state');
      await flagForReview(pool, cardId, reason);
      res.json({ flagged: true });
    } catch (error) {
      console.error('Price review flag error:', error);
      res.status(500).json({ message: "Failed to flag price" });
    }
  });

  // PriceCharting import endpoint
  app.post("/api/admin/import-pricecharting", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: "Admin access required" });
      }

      const { limit = 50, rateLimitMs = 2000 } = req.body;
      
      // Validate parameters
      if (typeof limit !== 'number' || limit < 1 || limit > 1000) {
        return res.status(400).json({ message: "Limit must be between 1 and 1000" });
      }
      
      if (typeof rateLimitMs !== 'number' || rateLimitMs < 1000) {
        return res.status(400).json({ message: "Rate limit must be at least 1000ms" });
      }

      // Import the complete PriceCharting module
      // const { importPriceChartingCards } = await import('../scripts/complete-pricecharting-import.ts');
      
      // Execute the import for ALL sets
      // const result = await importPriceChartingCards();
      const result = { message: "Import temporarily disabled" };

      res.json({
        success: true,
        message: "PriceCharting import completed",
        result
      });

    } catch (error) {
      console.error('PriceCharting import error:', error);
      res.status(500).json({ 
        message: "Failed to import PriceCharting data",
        error: error instanceof Error ? error.message : 'Unknown error'
      });
    }
  });

  // PriceCharting import status endpoint
  app.get("/api/admin/pricecharting-config", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: "Admin access required" });
      }

      const missingConfig = [];
      
      if (!process.env.PRICECHARTING_API_TOKEN) {
        missingConfig.push('PRICECHARTING_API_TOKEN');
      }
      
      if (!process.env.CLOUDINARY_CLOUD_NAME) {
        missingConfig.push('CLOUDINARY_CLOUD_NAME');
      }
      
      if (!process.env.CLOUDINARY_API_KEY) {
        missingConfig.push('CLOUDINARY_API_KEY');
      }
      
      if (!process.env.CLOUDINARY_API_SECRET) {
        missingConfig.push('CLOUDINARY_API_SECRET');
      }

      res.json({
        ready: missingConfig.length === 0,
        missingConfig,
        hasToken: !!process.env.PRICECHARTING_API_TOKEN,
        hasCloudinary: !!(process.env.CLOUDINARY_CLOUD_NAME && process.env.CLOUDINARY_API_KEY && process.env.CLOUDINARY_API_SECRET)
      });

    } catch (error) {
      console.error('PriceCharting config error:', error);
      res.status(500).json({ message: "Failed to check PriceCharting configuration" });
    }
  });

  // ========== BREVO EMAIL & CONTACT SYNC ROUTES ==========

  // Admin-only: Test email sending (routes through Resend)
  app.post("/api/test-email", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: "Admin access required" });
      }

      const { to, subject, html } = req.body;

      if (!to || !subject || !html) {
        return res.status(400).json({ 
          message: "Missing required fields: to, subject, html" 
        });
      }

      await sendEmail(to, subject, html);
      res.json({ 
        success: true, 
        message: `Email sent successfully to ${to}` 
      });
    } catch (error) {
      console.error('Test email error:', error);
      res.status(500).json({ 
        message: "Failed to send test email",
        error: error instanceof Error ? error.message : 'Unknown error'
      });
    }
  });

  // Admin-only: Send a test email via Resend (new provider)
  app.post("/api/admin/test-resend-email", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: "Admin access required" });
      }

      const to = typeof req.body?.to === 'string' && req.body.to.trim()
        ? req.body.to.trim()
        : req.user.email;

      const messageId = await sendResendEmail({
        to,
        subject: 'Marvelous Card Vault — Resend Test Email',
        html: '<p>This is a test email sent through <strong>Resend</strong> from Marvelous Card Vault. If you received this, the Resend integration is working.</p>',
        text: 'This is a test email sent through Resend from Marvelous Card Vault. If you received this, the Resend integration is working.',
        template: 'resend-test',
      });

      res.json({
        success: true,
        message: `Test email sent via Resend to ${to}`,
        messageId,
      });
    } catch (error) {
      console.error('Resend test email error:', error);
      res.status(500).json({
        message: "Failed to send test email via Resend",
        error: error instanceof Error ? error.message : 'Unknown error'
      });
    }
  });

  // Brevo retired (Aug 2026): all email goes through Resend. The old
  // /api/admin/sync-contacts Firebase→Brevo contact sync has been removed.

  // Admin-only: all email activity (every job in email_logs, incl. campaigns & transactional)
  app.get("/api/admin/email-activity", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: "Admin access required" });
      }
      const { getAllEmailActivity } = await import("./jobs/lifecycleEmails");
      res.json({ jobs: await getAllEmailActivity() });
    } catch (error) {
      console.error('Email activity error:', error);
      res.status(500).json({ message: "Failed to load email activity" });
    }
  });

  // ========== CAMPAIGN: VAULT UPGRADE ANNOUNCEMENT ==========

  // Admin-only: Send test campaign email to a single address (default: caller's email)
  app.post("/api/admin/campaigns/vault-upgrade/test", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: "Admin access required" });
      }

      const to = typeof req.body?.to === 'string' && req.body.to.trim()
        ? req.body.to.trim()
        : req.user.email;

      const { html, text } = vaultUpgradeAnnouncementTemplate();

      const messageId = await sendResendEmail({
        to,
        subject: 'Your Vault Just Got Bigger',
        html,
        text,
        template: 'vault-upgrade-announcement',
        jobName: 'campaign-vault-upgrade-test',
      });

      console.log(`[Campaign] Vault upgrade test sent — message ID: ${messageId}`);
      res.json({ success: true, message: `Test email sent to ${to}`, messageId });
    } catch (error) {
      console.error('[Campaign] Vault upgrade test email error:', error);
      res.status(500).json({
        message: 'Failed to send test email',
        error: error instanceof Error ? error.message : 'Unknown error',
      });
    }
  });

  // Admin-only: Full campaign send to all opted-in users.
  // Requires { "confirm": "SEND_TO_ALL" } in body to prevent accidental triggers.
  app.post("/api/admin/campaigns/vault-upgrade/send", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: "Admin access required" });
      }

      // Retired campaign: the full send is permanently blocked so it can never
      // be re-sent by accident (it ignores the 14-day cap). Preview still works.
      const { VAULT_UPGRADE_DRIP_PAUSED } = await import('./jobs/emailCron');
      if (VAULT_UPGRADE_DRIP_PAUSED) {
        return res.status(410).json({
          message: '"Your Vault Just Got Bigger" is retired. Sending is disabled.',
          retired: true,
        });
      }

      if (req.body?.confirm !== 'SEND_TO_ALL') {
        return res.status(400).json({
          message: 'Include { "confirm": "SEND_TO_ALL" } in the request body to confirm the full campaign send. Do not send until you have approved the test email.',
        });
      }

      const eligibleUsers = await db
        .select({ id: users.id, email: users.email, displayName: users.displayName })
        .from(users)
        .where(and(eq(users.marketingOptIn, true), ne(users.email, '')));

      const { html, text } = vaultUpgradeAnnouncementTemplate();
      const subject = 'Your Vault Just Got Bigger';

      let sent = 0;
      let failed = 0;
      const errors: string[] = [];

      console.log(`[Campaign] Starting vault upgrade send to ${eligibleUsers.length} opted-in users`);

      for (const user of eligibleUsers) {
        if (!user.email) { failed++; continue; }
        try {
          await sendResendEmail({
            to: user.email,
            subject,
            html,
            text,
            template: 'vault-upgrade-announcement',
            jobName: 'campaign-vault-upgrade-send',
          });
          sent++;
          // Respect Resend rate limits — 2 emails/second max on free tier
          await new Promise(resolve => setTimeout(resolve, 500));
        } catch (err) {
          failed++;
          const msg = err instanceof Error ? err.message : 'Unknown error';
          errors.push(`${user.email}: ${msg}`);
          console.error(`[Campaign] Failed to send to user ${user.id}:`, err);
        }
      }

      console.log(`[Campaign] Vault upgrade send complete — sent: ${sent}, failed: ${failed}`);
      res.json({ success: true, total: eligibleUsers.length, sent, failed, errors: errors.slice(0, 20) });
    } catch (error) {
      console.error('[Campaign] Vault upgrade full send error:', error);
      res.status(500).json({
        message: 'Campaign send failed',
        error: error instanceof Error ? error.message : 'Unknown error',
      });
    }
  });

  // Admin-only: Preview email templates
  app.get("/api/admin/email-preview", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: "Admin access required" });
      }

      const { template } = req.query;
      const templates = await import('./services/emailTemplates');
      
      // Mock data for each template type
      const mockUser = { displayName: 'John Collector', username: 'johncollector' };
      const mockBadge = { name: 'First Card', description: 'Added your first card to the collection' };
      const mockTrade = { 
        id: 123, 
        offeredCards: ['Iron Man #1', 'Spider-Man #2', 'Hulk #3'],
        requestedCards: ['Captain America #1'],
        partnerUsername: 'traderbob'
      };
      const mockCard = { name: 'Iron Man #1', imageUrl: 'https://via.placeholder.com/200' };
      const mockSet = { name: 'Marvel Masterpieces 2024', releaseDate: 'December 2024', imageUrl: 'https://via.placeholder.com/600x300' };
      const mockMilestone = { count: 100, type: 'Cards' };
      const mockSets = [
        { name: 'Marvel Masterpieces 2024', cardCount: 150 },
        { name: 'Topps Chrome 2024', cardCount: 200 }
      ];

      // Retired templates still preview, but always carry a visible banner.
      const RETIRED_BANNER = (msg: string) =>
        `<div style="background:#fef3c7;border:2px solid #d97706;color:#78350f;font:600 14px sans-serif;padding:12px 16px;text-align:center">RETIRED: ${msg}</div>`;
      const TRADE_RETIRED = 'Trade emails are retired. Trading is not part of MCV and nothing sends this email.';

      let html: string;
      
      switch (template) {
        case 'welcome':
          html = templates.welcomeTemplate(mockUser);
          break;
        case 'password-reset':
          html = templates.passwordResetTemplate({ email: 'user@example.com' }, 'https://marvelcardvault.com/reset');
          break;
        case 'password-reset-confirmation':
          html = templates.passwordResetConfirmationTemplate(mockUser);
          break;
        case 'badge-unlocked':
          html = templates.badgeUnlockedTemplate(mockUser, mockBadge);
          break;
        case 'vault-upgrade-announcement':
          html = RETIRED_BANNER('"Your Vault Just Got Bigger" is retired. Sending is disabled.') + templates.vaultUpgradeAnnouncementTemplate().html;
          break;
        case 'trade-proposed':
          html = RETIRED_BANNER(TRADE_RETIRED) + templates.tradeProposedTemplate(
            { displayName: 'Bob Trader', username: 'traderbob' },
            mockUser,
            mockTrade
          );
          break;
        case 'trade-accepted':
          html = RETIRED_BANNER(TRADE_RETIRED) + templates.tradeAcceptedTemplate(mockUser, mockTrade);
          break;
        case 'trade-declined':
          html = RETIRED_BANNER(TRADE_RETIRED) + templates.tradeDeclinedTemplate(mockUser, mockTrade);
          break;
        case 'card-image-approved':
          html = templates.cardImageApprovedTemplate(mockUser, mockCard);
          break;
        case 'card-image-rejected':
          html = templates.cardImageRejectedTemplate(mockUser, { ...mockCard, reason: 'Image quality too low' });
          break;
        case 'new-set-notification':
          html = templates.newSetNotificationTemplate(mockUser, mockSet);
          break;
        case 'add-first-card':
          html = templates.addFirstCardTemplate(mockUser);
          break;
        case 'finish-setup':
          html = templates.finishSetupTemplate(mockUser);
          break;
        case 'inactive-user':
          html = templates.inactiveUserTemplate(mockUser);
          break;
        case 'collection-milestone':
          html = templates.collectionMilestoneTemplate(mockUser, mockMilestone);
          break;
        case 'weekly-digest':
          html = templates.weeklyDigestTemplate(mockUser, mockSets);
          break;
        default:
          return res.status(400).json({ 
            message: "Invalid template name. Available templates: welcome, vault-upgrade-announcement (retired), password-reset, password-reset-confirmation, badge-unlocked, trade-proposed, trade-accepted, trade-declined, card-image-approved, card-image-rejected, new-set-notification, add-first-card, finish-setup, inactive-user, collection-milestone, weekly-digest"
          });
      }

      res.setHeader('Content-Type', 'text/html');
      res.send(html);
    } catch (error) {
      console.error('Email preview error:', error);
      res.status(500).json({ 
        message: "Failed to generate email preview",
        error: error instanceof Error ? error.message : 'Unknown error'
      });
    }
  });

  // ============================================================
  // LIFECYCLE EMAIL SYSTEM v1 — admin tools (see server/jobs/lifecycleEmails.ts)
  // Active: welcome + 24h first-card nudge. Everything else is DRAFT.
  // These endpoints NEVER send to real users — preview, admin-only test
  // sends, and eligibility counts only. Any real campaign send requires a
  // separate explicit build with its own confirmation flow.
  // ============================================================

  // Status: every lifecycle email, active/draft, eligible-user counts, cap info
  app.get("/api/admin/lifecycle/status", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: "Admin access required" });
      }
      res.json(await getLifecycleStatus());
    } catch (error) {
      console.error('Lifecycle status error:', error);
      res.status(500).json({ message: "Failed to load lifecycle status" });
    }
  });

  // Win-back results: clicks, returns and card adds after each reactivation email
  app.get("/api/admin/lifecycle/reactivation-results", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) return res.status(403).json({ message: "Admin access required" });
      res.json(await getReactivationResults());
    } catch (error) {
      console.error('Reactivation results error:', error);
      res.status(500).json({ message: "Failed to load reactivation results" });
    }
  });

  // HTML preview of any lifecycle template (active or draft)
  app.get("/api/admin/lifecycle/preview", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: "Admin access required" });
      }
      const def = getLifecycleEmail(String(req.query.key || ''));
      if (!def) {
        return res.status(404).json({
          message: `Unknown lifecycle email. Valid keys: ${LIFECYCLE_EMAILS.map(e => e.key).join(', ')}`
        });
      }
      const { html } = def.render({ displayName: req.user.displayName });
      res.setHeader('Content-Type', 'text/html');
      // Show the unsubscribe link target in previews without a real token
      res.send(html.split('{{UNSUBSCRIBE_URL}}').join('#unsubscribe-link-injected-at-send'));
    } catch (error) {
      console.error('Lifecycle preview error:', error);
      res.status(500).json({ message: "Failed to render lifecycle preview" });
    }
  });

  // Test send — ALWAYS to the requesting admin's own email, never to users.
  app.post("/api/admin/lifecycle/test", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: "Admin access required" });
      }
      const def = getLifecycleEmail(String(req.body?.key || ''));
      if (!def) {
        return res.status(404).json({
          message: `Unknown lifecycle email. Valid keys: ${LIFECYCLE_EMAILS.map(e => e.key).join(', ')}`
        });
      }
      const to = req.user.email; // hard-locked to the admin — no override
      const { html, text } = def.render({ displayName: req.user.displayName });
      const messageId = await sendResendEmail({
        to,
        subject: `[TEST] ${def.subject}`,
        html,
        text,
        template: `${def.jobName}-test`,
        jobName: `${def.jobName}-test`, // '-test' suffix: excluded from cap + dedupe
      });
      res.json({ success: true, sentTo: to, key: def.key, messageId });
    } catch (error) {
      console.error('Lifecycle test send error:', error);
      res.status(500).json({
        message: "Failed to send lifecycle test email",
        error: error instanceof Error ? error.message : 'Unknown error'
      });
    }
  });

  // Resend engagement webhook (Svix-signed). Captures email.opened /
  // email.clicked (+ bounces/complaints) into email_events for the admin
  // panel's per-template open/click rates. Raw body is preserved via the
  // express.raw() mount in server/index.ts.
  app.post('/api/resend-webhook', async (req, res) => {
    try {
      const secret = process.env.RESEND_WEBHOOK_SECRET;
      if (!secret) return res.status(503).json({ message: 'RESEND_WEBHOOK_SECRET not configured' });
      const payload = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : JSON.stringify(req.body);
      const svixId = req.headers['svix-id'] as string;
      const svixTimestamp = req.headers['svix-timestamp'] as string;
      const svixSignature = req.headers['svix-signature'] as string;
      if (!svixId || !svixTimestamp || !svixSignature) return res.status(400).json({ message: 'Missing signature headers' });
      // Reject stale timestamps (replay protection, 5 min tolerance)
      const ts = Number(svixTimestamp);
      if (!Number.isFinite(ts) || Math.abs(Date.now() / 1000 - ts) > 300) return res.status(400).json({ message: 'Stale timestamp' });
      const crypto = await import('crypto');
      const secretBytes = Buffer.from(secret.startsWith('whsec_') ? secret.slice(6) : secret, 'base64');
      const expected = crypto.createHmac('sha256', secretBytes).update(`${svixId}.${svixTimestamp}.${payload}`).digest('base64');
      const candidates = svixSignature.split(' ').map(s => s.split(',')[1]).filter(Boolean);
      const valid = candidates.some(c => {
        try {
          return c.length === expected.length && crypto.timingSafeEqual(Buffer.from(c), Buffer.from(expected));
        } catch { return false; }
      });
      if (!valid) return res.status(401).json({ message: 'Invalid signature' });

      const event = JSON.parse(payload);
      const type = String(event?.type || '');
      const messageId = event?.data?.email_id;
      if (messageId && ['email.opened', 'email.clicked', 'email.bounced', 'email.complained', 'email.delivered'].includes(type)) {
        const { recordEmailEvent } = await import('./jobs/lifecycleEmails');
        const to = Array.isArray(event?.data?.to) ? event.data.to[0] : event?.data?.to;
        const recipient = typeof to === 'string' ? to : undefined;
        if (!(await shouldSuppressAccountDeletionEmailEvent(recipient))) {
          await recordEmailEvent(String(messageId), type.replace('email.', ''), recipient);
        }
      }
      res.json({ received: true });
    } catch (error) {
      console.error('Resend webhook error:', error);
      res.status(500).json({ message: 'Webhook processing failed' });
    }
  });

  // Activate / deactivate a lifecycle template from the admin panel.
  // Activation requires the exact typed confirmation `ACTIVATE <key>` so a
  // stray click can never start a campaign; deactivation is instant.
  app.post("/api/admin/lifecycle/activate", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: "Admin access required" });
      }
      const { setLifecycleActive, getLifecycleEmail: getDef } = await import('./jobs/lifecycleEmails');
      const key = String(req.body?.key || '');
      const active = !!req.body?.active;
      const def = getDef(key);
      if (!def) {
        return res.status(404).json({ message: `Unknown lifecycle email: ${key}` });
      }
      if (def.transactional || key === 'welcome') {
        return res.status(400).json({ message: `"${key}" is transactional/billing-critical and cannot be toggled from the panel.` });
      }
      if (active && req.body?.confirm !== `ACTIVATE ${key}`) {
        return res.status(400).json({
          message: `Activating "${key}" lets it email real users. To proceed, POST again with body {"confirm": "ACTIVATE ${key}"}.`,
          requiresConfirmation: true,
        });
      }
      const result = await setLifecycleActive(key, active);
      res.json({ success: true, ...result });
    } catch (error) {
      console.error('Lifecycle activate error:', error);
      res.status(500).json({ message: "Failed to update lifecycle activation" });
    }
  });

  // Manual trigger of the first-card nudge batch (same logic as the hourly cron)
  app.post("/api/admin/lifecycle/first-card-nudge/run", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: "Admin access required" });
      }
      const result = await runFirstCardNudgeNow();
      res.json(result);
    } catch (error) {
      console.error('First-card nudge manual run error:', error);
      res.status(500).json({ message: "Failed to run first-card nudge" });
    }
  });

  // Manual trigger of any ACTIVE batch journey.
  // - v2 journeys (empty-vault, collection-momentum): run as the cron does.
  // - Long-tail dormant/win-back journeys: ADDITIONALLY require the exact
  //   typed confirmation `SEND <key>` in the request body — these target the
  //   existing dormant backlog and must never fire from a stray click.
  // All paths keep full eligibility, launch gates, 14-day cap, once-per-user
  // claim, 50/batch limit, and the 150/day dormant cap. Nothing is bypassed.
  app.post("/api/admin/lifecycle/run/:key", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: "Admin access required" });
      }
      const { runLifecycleJourneyNow, LONGTAIL_JOURNEY_KEYS } = await import('./jobs/lifecycleEmails');
      const key = req.params.key;
      const isLongTail = LONGTAIL_JOURNEY_KEYS.includes(key);
      if (isLongTail && req.body?.confirm !== `SEND ${key}`) {
        return res.status(400).json({
          message: `This is a dormant win-back batch send to existing users. To proceed, POST again with body {"confirm": "SEND ${key}"}.`,
          requiresConfirmation: true,
        });
      }
      const result = await runLifecycleJourneyNow(key, undefined, { confirmedByAdmin: isLongTail });
      res.json(result);
    } catch (error) {
      console.error('Lifecycle journey manual run error:', error);
      res.status(500).json({ message: "Failed to run lifecycle journey" });
    }
  });

  // Admin-only: Email cron status and statistics
  app.get("/api/admin/email-cron-status", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: "Admin access required" });
      }

      const { getEmailCronStatus } = await import('./jobs/emailCron');
      const cronStatus = getEmailCronStatus();

      // Get email stats from last 7 days
      const sevenDaysAgo = new Date();
      sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);

      const recentEmails = await db
        .select({
          template: emailLogs.template,
          count: sql<number>`count(*)`,
        })
        .from(emailLogs)
        .where(sql`${emailLogs.sentAt} >= ${sevenDaysAgo}`)
        .groupBy(emailLogs.template);

      const totalEmailsLast7Days = recentEmails.reduce(
        (sum, row) => sum + Number(row.count),
        0
      );

      const emailsByTemplate = recentEmails.map(row => ({
        template: row.template,
        count: Number(row.count)
      }));

      res.json({
        cron: cronStatus,
        stats: {
          totalEmailsLast7Days,
          emailsByTemplate,
          period: '7 days'
        }
      });
    } catch (error) {
      console.error('Email cron status error:', error);
      res.status(500).json({ 
        message: "Failed to get email cron status",
        error: error instanceof Error ? error.message : 'Unknown error'
      });
    }
  });

  // ── Admin: Vault Upgrade drip status ──────────────────────────────────────────
  app.get("/api/admin/campaigns/vault-upgrade/drip-status", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) return res.status(403).json({ message: 'Admin access required' });
      const status = await getVaultUpgradeDripStatus();
      res.json(status);
    } catch (err) {
      console.error('[Admin] vault-upgrade drip-status error:', err);
      res.status(500).json({ message: 'Failed to get drip status' });
    }
  });

  // ── Admin: Vault Upgrade drip manual trigger ──────────────────────────────────
  // Sends today's batch immediately (default 90, override with { "limit": N }).
  // Self-dedupes off email_logs, so it never re-sends to anyone already reached.
  app.post("/api/admin/campaigns/vault-upgrade/drip-now", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) return res.status(403).json({ message: 'Admin access required' });
      const rawLimit = Number(req.body?.limit);
      const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.floor(rawLimit) : undefined;
      console.log('[Admin] Manual vault-upgrade drip triggered by admin', req.user.id, 'limit:', limit ?? 'default');
      const result = await runVaultUpgradeDripNow(limit);
      res.json({ success: true, ...result });
    } catch (err) {
      console.error('[Admin] vault-upgrade drip-now error:', err);
      res.status(500).json({ message: 'Failed to send drip batch' });
    }
  });

  // The former "opt everyone into marketing" admin endpoint was removed on
  // purpose (Dec 2026): marketing consent is individual and must only change
  // through the collector's own settings or unsubscribe.

  // ── Admin: THANKS2U blast status ──────────────────────────────────────────────
  app.get("/api/admin/thanks2u-status", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) return res.status(403).json({ message: 'Admin access required' });
      const { getThanks2uStatus } = await import('./jobs/emailCron');
      const status = getThanks2uStatus();
      // Count eligible recipients
      const result = await db.select({ count: sql<number>`count(*)` })
        .from(users)
        .where(and(sql`plan != 'SUPER_HERO'`, eq(users.marketingOptIn, true)));
      const recipientCount = Number(result[0]?.count || 0);
      res.json({ ...status, recipientCount });
    } catch (err) {
      console.error('[Admin] thanks2u-status error:', err);
      res.status(500).json({ message: 'Failed to get status' });
    }
  });

  // ── Admin: THANKS2U manual trigger ────────────────────────────────────────────
  app.post("/api/admin/thanks2u-send-now", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) return res.status(403).json({ message: 'Admin access required' });
      const { runThanks2uBlastNow } = await import('./jobs/emailCron');
      console.log('[Admin] Manual THANKS2U blast triggered by admin', req.user.id);
      const result = await runThanks2uBlastNow();
      res.json({ success: true, ...result });
    } catch (err) {
      console.error('[Admin] thanks2u-send-now error:', err);
      res.status(500).json({ message: 'Failed to send blast' });
    }
  });

  // ── Admin: THANKS2U follow-up manual trigger ──────────────────────────────────
  app.post("/api/admin/thanks2u-followup-send-now", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) return res.status(403).json({ message: 'Admin access required' });
      const { runThanks2uFollowUpNow } = await import('./jobs/emailCron');
      console.log('[Admin] Manual THANKS2U follow-up triggered by admin', req.user.id);
      const result = await runThanks2uFollowUpNow();
      res.json({ success: true, ...result });
    } catch (err) {
      console.error('[Admin] thanks2u-followup-send-now error:', err);
      res.status(500).json({ message: 'Failed to send follow-up' });
    }
  });

  // ── Admin: THANKS2U email preview ─────────────────────────────────────────────
  app.get("/api/admin/thanks2u-preview", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) return res.status(403).json({ message: 'Admin access required' });
      const { thanks2uCouponTemplate } = await import('./services/emailTemplates');
      const html = thanks2uCouponTemplate({ displayName: req.user.displayName || 'Collector' });
      res.setHeader('Content-Type', 'text/html');
      res.send(html);
    } catch (err) {
      res.status(500).json({ message: 'Preview failed' });
    }
  });

  // ========== SOCIAL FEATURES API ROUTES ==========
  
  // Friends API
  // ── Unified follow-based social model (Aug 2026) ─────────────────────────
  // Friends = mutual follows. The old request/approve workflow is retired:
  // legacy endpoints below stay for old mobile builds but map onto follows.

  // Followers / Following / Friends lists for the Social Hub
  app.get("/api/social/relationships", authenticateUser, async (req: any, res) => {
    try {
      const { getRelationshipLists } = await import('./services/followService');
      res.json(await getRelationshipLists(req.user.id));
    } catch (error) {
      console.error('Get relationships error:', error);
      res.status(500).json({ message: "Failed to fetch relationships" });
    }
  });

  // Follow / unfollow by user id (Social Hub buttons)
  app.post("/api/social/follow/:userId", authenticateUser, async (req: any, res) => {
    try {
      const targetId = parseInt(req.params.userId);
      if (!Number.isFinite(targetId)) return res.status(400).json({ message: "Invalid user" });
      const { followUser } = await import('./services/followService');
      const result = await followUser(req.user.id, targetId);
      if (!result.ok) return res.status(result.status).json({ message: result.message });
      res.json({ success: true });
    } catch (error) {
      console.error('Follow error:', error);
      res.status(500).json({ message: "Failed to follow" });
    }
  });

  app.delete("/api/social/follow/:userId", authenticateUser, async (req: any, res) => {
    try {
      const targetId = parseInt(req.params.userId);
      if (!Number.isFinite(targetId)) return res.status(400).json({ message: "Invalid user" });
      const { unfollowUser } = await import('./services/followService');
      await unfollowUser(req.user.id, targetId);
      res.json({ success: true });
    } catch (error) {
      console.error('Unfollow error:', error);
      res.status(500).json({ message: "Failed to unfollow" });
    }
  });

  // Legacy (kept for old mobile builds): friends list now derives from follows
  app.get("/api/social/friends", authenticateUser, async (req: any, res) => {
    try {
      const { getRelationshipLists } = await import('./services/followService');
      const { friends: friendRows } = await getRelationshipLists(req.user.id);
      // Legacy shape for old builds: requester = caller, recipient = friend
      const me = { id: req.user.id, username: req.user.username, displayName: req.user.displayName, photoURL: normalizeTrustedAvatarUrl(req.user.photoURL) };
      res.json(friendRows.map(f => ({
        id: f.id, // friend's user id doubles as row id in the unified model
        status: 'accepted',
        requester: me,
        recipient: { id: f.id, username: f.username, displayName: f.displayName, photoURL: normalizeTrustedAvatarUrl(f.photoURL), collectorAvatarKey: f.collectorAvatarKey },
      })));
    } catch (error) {
      console.error('Get friends error:', error);
      res.status(500).json({ message: "Failed to fetch friends" });
    }
  });

  // Legacy: the request/approve workflow is gone — nothing pending, ever.
  app.get("/api/social/friend-requests", authenticateUser, async (_req: any, res) => {
    res.json([]);
  });

  app.get("/api/social/pending-invitations", authenticateUser, async (_req: any, res) => {
    res.json([]);
  });

  // Legacy: old builds' "Add Friend" now just follows the person.
  app.post("/api/social/friend-request", authenticateUser, async (req: any, res) => {
    try {
      const { recipientId } = req.body;
      if (!recipientId || recipientId === req.user.id) {
        return res.status(400).json({ message: "Invalid recipient ID" });
      }
      const { followUser } = await import('./services/followService');
      const result = await followUser(req.user.id, parseInt(recipientId));
      if (!result.ok) return res.status(result.status).json({ message: result.message });
      await badgeService.checkBadgesOnFriendChange(req.user.id);
      res.status(201).json({ status: 'following' });
    } catch (error) {
      console.error('Send friend request error:', error);
      res.status(500).json({ message: "Failed to follow" });
    }
  });

  // Legacy: accepting a request = following back (requests no longer exist,
  // but an old build could still have one rendered).
  app.post("/api/social/friend-request/:id/respond", authenticateUser, async (req: any, res) => {
    try {
      const friendId = parseInt(req.params.id);
      const { status } = req.body;
      if (!["accepted", "declined"].includes(status)) {
        return res.status(400).json({ message: "Invalid status" });
      }
      const friendship = await storage.respondToFriendRequest(friendId, status);
      if (!friendship) return res.status(404).json({ message: "Friend request not found" });
      if (status === 'accepted') {
        await badgeService.checkBadgesOnFriendChange(req.user.id);
        try {
          const { makeFriends } = await import('./services/followService');
          await makeFriends(friendship.requesterId, friendship.recipientId);
        } catch (e) {
          console.error('Error mirroring accepted friendship into follows:', e);
        }
      }
      res.json(friendship);
    } catch (error) {
      console.error('Respond to friend request error:', error);
      res.status(500).json({ message: "Failed to respond to friend request" });
    }
  });

  // Legacy: "remove friend" = unfollow. Old builds pass a friendship ROW id,
  // so resolve a row owned by the caller first; only fall back to treating
  // the value as a user id when no such row exists (new unified clients).
  app.delete("/api/social/friend/:id", authenticateUser, async (req: any, res) => {
    try {
      const rawId = parseInt(req.params.id);
      if (!Number.isFinite(rawId)) return res.status(400).json({ message: "Invalid id" });
      let otherUserId = rawId;
      const [row] = await db.select().from(friends)
        .where(and(
          eq(friends.id, rawId),
          or(eq(friends.requesterId, req.user.id), eq(friends.recipientId, req.user.id))
        )).limit(1);
      if (row) {
        otherUserId = row.requesterId === req.user.id ? row.recipientId : row.requesterId;
      }
      const { unfollowUser } = await import('./services/followService');
      await unfollowUser(req.user.id, otherUserId);
      res.json({ message: "Unfollowed" });
    } catch (error) {
      console.error('Remove friend error:', error);
      res.status(500).json({ message: "Failed to remove friend" });
    }
  });

  // Messages API
  app.get("/api/social/message-users", authenticateUser, async (req: any, res) => {
    const q = req.query.q ?? "";
    if (typeof q !== "string" || q.length > 100) {
      return res.status(400).json({ message: "Search must be at most 100 characters" });
    }
    try {
      const { searchMessageUsers } = await import("./services/messageNavigation");
      res.setHeader("Cache-Control", "no-store");
      res.json(await searchMessageUsers(req.user.id, q));
    } catch (error) {
      console.error("Message user search failed:", error);
      res.status(500).json({ message: "Unable to search message recipients" });
    }
  });

  app.get("/api/social/messages/:userId", authenticateUser, async (req: any, res) => {
    try {
      const otherUserId = parseInt(req.params.userId);
      const messages = await storage.getMessages(req.user.id, otherUserId);
      const unreadFromOther = messages.filter((m: any) => m.senderId === otherUserId && !m.isRead);
      if (unreadFromOther.length > 0) {
        await Promise.all(unreadFromOther.map((m: any) => storage.markMessageAsRead(m.id)));
      }
      res.json(messages);
    } catch (error) {
      console.error('Get messages error:', error);
      res.status(500).json({ message: "Failed to fetch messages" });
    }
  });

  app.post("/api/social/messages", authenticateUser, async (req: any, res) => {
    try {
      const { recipientId, content } = req.body;
      
      if (!recipientId || !content || content.trim().length === 0) {
        return res.status(400).json({ message: "Recipient ID and content are required" });
      }

      const [msgBlockExists] = await db
        .select({ id: blocks.id })
        .from(blocks)
        .where(or(
          and(eq(blocks.blockerId, req.user.id), eq(blocks.blockedUserId, recipientId)),
          and(eq(blocks.blockerId, recipientId), eq(blocks.blockedUserId, req.user.id))
        ))
        .limit(1);

      if (msgBlockExists) {
        return res.status(403).json({ message: "Unable to send messages to this user" });
      }

      const message = await storage.sendMessage(req.user.id, recipientId, content.trim());
      
      // Check badge unlocks when user sends a message
      await badgeService.checkBadgesOnMessage(req.user.id, content.trim());

      // Fire-and-forget push to the recipient (throttled + bundled server-side).
      import("./pushNotifications")
        .then((push) => push.notifyNewMessage(
          recipientId,
          req.user.id,
          req.user.displayName || req.user.username || "Marvel Card Vault",
        ))
        .catch((e) => console.error("Message push failed (non-fatal):", e));

      res.status(201).json(message);
    } catch (error) {
      console.error('Send message error:', error);
      res.status(500).json({ message: "Failed to send message" });
    }
  });

  // Image upload for messages
  app.post("/api/social/messages/image", authenticateUser, upload.single('image'), async (req: any, res) => {
    try {
      if (!req.file) {
        return res.status(400).json({ message: "No image file provided" });
      }

      const recipientId = parseInt(req.body.recipientId);
      if (!recipientId) {
        return res.status(400).json({ message: "Recipient ID is required" });
      }

      const [imgMsgBlockExists] = await db
        .select({ id: blocks.id })
        .from(blocks)
        .where(or(
          and(eq(blocks.blockerId, req.user.id), eq(blocks.blockedUserId, recipientId)),
          and(eq(blocks.blockerId, recipientId), eq(blocks.blockedUserId, req.user.id))
        ))
        .limit(1);

      if (imgMsgBlockExists) {
        return res.status(403).json({ message: "Unable to send messages to this user" });
      }

      // Upload to Cloudinary so the image persists across deploys/instances
      // (local disk is ephemeral in production — files vanish on every publish)
      const imageUrl = await uploadImage(req.file.buffer, 'message_images');

      const message = await storage.sendMessage(req.user.id, recipientId, `[Image: ${req.file.originalname}]`, imageUrl);

      // Fire-and-forget push to the recipient (throttled + bundled server-side).
      import("./pushNotifications")
        .then((push) => push.notifyNewMessage(
          recipientId,
          req.user.id,
          req.user.displayName || req.user.username || "Marvel Card Vault",
        ))
        .catch((e) => console.error("Message push failed (non-fatal):", e));

      res.status(201).json({ ...message, imageUrl });
    } catch (error) {
      console.error('Send image message error:', error);
      res.status(500).json({ message: "Failed to send image message" });
    }
  });

  app.post("/api/social/messages/:id/read", authenticateUser, async (req: any, res) => {
    try {
      const messageId = parseInt(req.params.id);
      await storage.markMessageAsRead(messageId, req.user.id);
      res.json({ message: "Message marked as read" });
    } catch (error) {
      console.error('Mark message as read error:', error);
      res.status(500).json({ message: "Failed to mark message as read" });
    }
  });

  app.get("/api/social/message-threads", authenticateUser, async (req: any, res) => {
    try {
      const threads = await storage.getMessageThreads(req.user.id);
      res.json(threads.map(thread => ({
        ...thread,
        user: {
          id: thread.user.id,
          username: thread.user.username,
          displayName: thread.user.displayName,
          photoURL: normalizeTrustedAvatarUrl(thread.user.photoURL),
          collectorAvatarKey: thread.user.collectorAvatarKey,
        },
      })));
    } catch (error) {
      console.error('Get message threads error:', error);
      res.status(500).json({ message: "Failed to fetch message threads" });
    }
  });

  app.get("/api/social/unread-count", authenticateUser, async (req: any, res) => {
    try {
      const count = await storage.getUnreadMessageCount(req.user.id);
      res.json({ count });
    } catch (error) {
      console.error('Get unread count error:', error);
      res.status(500).json({ message: "Failed to fetch unread count" });
    }
  });

  // Badges API
  app.get("/api/social/badges", async (req, res) => {
    try {
      const badges = await storage.getBadges();
      res.json(inChristmas() ? badges : badges.filter(b => b.name !== holidayName));
    } catch (error) {
      console.error('Get badges error:', error);
      res.status(500).json({ message: "Failed to fetch badges" });
    }
  });

  // Device-local milestone claim, never tied to a store request or review result.
  // The authenticated account is authoritative; client-supplied account IDs are ignored.
  app.post("/api/badges/returning-collector-milestone", authenticateUser, async (req: any, res) => {
    if (!Number.isSafeInteger(req.body?.sessionCount) || req.body.sessionCount < 4) {
      return res.status(400).json({ message: "Session milestone not reached" });
    }
    try {
      const { awardReturningCollectorMilestone } = await import("./services/returningCollectorMilestone");
      const awarded = await awardReturningCollectorMilestone(req.user.id);
      return res.json({ awarded });
    } catch {
      return res.status(503).json({ message: "Milestone temporarily unavailable" });
    }
  });

  app.get("/api/badges", authenticateUser, async (req, res) => {
    try {
      const badges = await storage.getBadges();
      const holiday = badges.find(b => b.name === holidayName);
      const include = !holiday || inChristmas() || await badgeService.hasUserEarnedBadge((req as any).user.id,holiday.id);
      res.json(include ? badges : badges.filter(b => b.name !== holidayName));
    } catch (error) {
      console.error('Get badges error:', error);
      res.status(500).json({ message: "Failed to fetch badges" });
    }
  });

  app.get("/api/social/user-badges", authenticateUser, async (req: any, res) => {
    try {
      const userBadges = await storage.getUserBadges(req.user.id);
      res.json(userBadges);
    } catch (error) {
      console.error('Get user badges error:', error);
      res.status(500).json({ message: "Failed to fetch user badges" });
    }
  });

  app.post("/api/social/check-badges", authenticateUser, async (req: any, res) => {
    try {
      const newBadges = await storage.checkAndAwardBadges(req.user.id);
      res.json({ newBadges });
    } catch (error) {
      console.error('Check badges error:', error);
      res.status(500).json({ message: "Failed to check badges" });
    }
  });

  // Profiles API
  app.get("/api/social/profile/:userId", authenticateUser, async (req: any, res) => {
    try {
      const targetUserId = parseInt(req.params.userId);

      const [profileBlockExists] = await db
        .select({ id: blocks.id })
        .from(blocks)
        .where(or(
          and(eq(blocks.blockerId, req.user.id), eq(blocks.blockedUserId, targetUserId)),
          and(eq(blocks.blockerId, targetUserId), eq(blocks.blockedUserId, req.user.id))
        ))
        .limit(1);

      if (profileBlockExists) {
        return res.status(403).json({ message: "This profile is not available" });
      }

      // Check if user can view this profile
      const canView = await storage.canViewProfile(req.user.id, targetUserId);
      if (!canView) {
        return res.status(403).json({ message: "You don't have permission to view this profile" });
      }

      const stats = await storage.getProfileStats(targetUserId);
      res.json(stats);
    } catch (error) {
      console.error('Get profile stats error:', error);
      res.status(500).json({ message: "Failed to fetch profile stats" });
    }
  });

  app.put("/api/social/profile/visibility", authenticateUser, async (req: any, res) => {
    try {
      const { visibility } = req.body;
      
      if (!["public", "friends", "private"].includes(visibility)) {
        return res.status(400).json({ message: "Invalid visibility setting" });
      }

      await storage.updateProfileVisibility(req.user.id, visibility);
      res.json({ message: "Profile visibility updated successfully" });
    } catch (error) {
      console.error('Update profile visibility error:', error);
      res.status(500).json({ message: "Failed to update profile visibility" });
    }
  });

  // Friend Collection Sharing API
  app.get("/api/social/friends/:friendId/profile", authenticateUser, async (req: any, res) => {
    try {
      const friendId = parseInt(req.params.friendId);

      const [fpBlockExists] = await db
        .select({ id: blocks.id })
        .from(blocks)
        .where(or(
          and(eq(blocks.blockerId, req.user.id), eq(blocks.blockedUserId, friendId)),
          and(eq(blocks.blockerId, friendId), eq(blocks.blockedUserId, req.user.id))
        ))
        .limit(1);

      if (fpBlockExists) {
        return res.status(403).json({ message: "This profile is not available" });
      }

      const profile = await storage.getFriendProfile(req.user.id, friendId);
      res.json({
        ...profile,
        user: toPublicProfileUser(profile.user),
      });
    } catch (error) {
      console.error('Get friend profile error:', error);
      res.status(500).json({ message: error.message || "Failed to fetch friend profile" });
    }
  });

  app.get("/api/social/friends/:friendId/collection", authenticateUser, async (req: any, res) => {
    try {
      const friendId = parseInt(req.params.friendId);

      const [colBlockExists] = await db
        .select({ id: blocks.id })
        .from(blocks)
        .where(or(
          and(eq(blocks.blockerId, req.user.id), eq(blocks.blockedUserId, friendId)),
          and(eq(blocks.blockerId, friendId), eq(blocks.blockedUserId, req.user.id))
        ))
        .limit(1);

      if (colBlockExists) {
        return res.status(403).json({ message: "This content is not available" });
      }

      const collection = await storage.getFriendCollection(req.user.id, friendId);
      res.json(collection);
    } catch (error) {
      console.error('Get friend collection error:', error);
      res.status(500).json({ message: error.message || "Failed to fetch friend collection" });
    }
  });

  app.get("/api/social/friends/:friendId/wishlist", authenticateUser, async (req: any, res) => {
    try {
      const friendId = parseInt(req.params.friendId);

      const [wlBlockExists] = await db
        .select({ id: blocks.id })
        .from(blocks)
        .where(or(
          and(eq(blocks.blockerId, req.user.id), eq(blocks.blockedUserId, friendId)),
          and(eq(blocks.blockerId, friendId), eq(blocks.blockedUserId, req.user.id))
        ))
        .limit(1);

      if (wlBlockExists) {
        return res.status(403).json({ message: "This content is not available" });
      }

      const wishlist = await storage.getFriendWishlist(req.user.id, friendId);
      res.json(wishlist);
    } catch (error) {
      console.error('Get friend wishlist error:', error);
      res.status(500).json({ message: error.message || "Failed to fetch friend wishlist" });
    }
  });

  app.get("/api/social/friends/:friendId/badges", authenticateUser, async (req: any, res) => {
    try {
      const friendId = parseInt(req.params.friendId);

      const [bdgBlockExists] = await db
        .select({ id: blocks.id })
        .from(blocks)
        .where(or(
          and(eq(blocks.blockerId, req.user.id), eq(blocks.blockedUserId, friendId)),
          and(eq(blocks.blockerId, friendId), eq(blocks.blockedUserId, req.user.id))
        ))
        .limit(1);

      if (bdgBlockExists) {
        return res.status(403).json({ message: "This content is not available" });
      }
      
      // Check if user can view this friend's badges
      const canView = await storage.canViewProfile(req.user.id, friendId);
      if (!canView) {
        return res.status(403).json({ message: "You don't have permission to view this friend's badges" });
      }
      
      const badges = await storage.getUserBadges(friendId);
      res.json(badges);
    } catch (error) {
      console.error('Get friend badges error:', error);
      res.status(500).json({ message: "Failed to fetch friend badges" });
    }
  });

  // ─── Collector Profile Public Endpoints ───────────────────────────────────

  // Shared access guard for public collector endpoints.
  // Returns { ok: false, status, message } to block, or { ok: true, targetUser, isOwnProfile } to allow.
  const { resolveCollectorAccess } = await import('./services/collectorAccess');

  const { registerCollectionValueRoutes } = await import('./collection-value-routes');
  registerCollectionValueRoutes(app, authenticateUser, resolveCollectorAccess);
  registerVaultCoverRoutes(app, authenticateUser);
  registerFavoriteSetRoutes(app, authenticateUser);
  registerDashboardAnalyticsRoutes(app, authenticateUser);
  const { registerVaultIntelRoutes } = await import('./vault-intel-routes');
  registerVaultIntelRoutes(app, authenticateUser);
  const { canViewTopCards } = await import('./services/collectionValue');

  // GET /api/collectors/:username — public profile by username
  app.get("/api/collectors/:username", authenticateUser, async (req: any, res) => {
    try {
      const { username } = req.params;
      const callerId: number | undefined = req.user?.id;

      const [targetUser] = await db
        .select()
        .from(users)
        .where(eq(users.username, username))
        .limit(1);

      if (!targetUser) return res.status(404).json({ message: "Collector not found" });

      const isOwnProfile = callerId === targetUser.id;

      // Bidirectional block check
      if (callerId && !isOwnProfile) {
        const [blockExists] = await db
          .select({ id: blocks.id })
          .from(blocks)
          .where(or(
            and(eq(blocks.blockerId, callerId), eq(blocks.blockedUserId, targetUser.id)),
            and(eq(blocks.blockerId, targetUser.id), eq(blocks.blockedUserId, callerId))
          ))
          .limit(1);
        if (blockExists) return res.status(403).json({ message: "This profile is not available" });
      }

      // Relationship (unified model: friends = mutual follows)
      const { getFollowInfo } = await import('./services/followService');
      const followInfo = callerId && !isOwnProfile
        ? await getFollowInfo(callerId, targetUser.id)
        : null;
      const friendStatus = followInfo?.isFriend ? "accepted" : "none";
      const friendRequestId: number | null = null;

      // Profile visibility enforcement — owner always sees their own profile.
      // Unauthorized viewers get a LIMITED locked card (not a 403) so search
      // results and links still resolve to something sensible.
      if (!isOwnProfile) {
        const visibility = (targetUser.profileVisibility || 'public').toLowerCase();
        if (visibility === 'private' || (visibility === 'friends' && !followInfo?.isFriend)) {
          return res.json({
            limited: true,
            visibility,
            user: {
              id: targetUser.id,
              username: targetUser.username,
              displayName: targetUser.displayName,
              photoURL: normalizeTrustedAvatarUrl(targetUser.photoURL),
            },
            relationship: followInfo ? {
              isFollowing: followInfo.isFollowing,
              followsYou: followInfo.followsYou,
              isFriend: followInfo.isFriend,
            } : null,
          });
        }
      }

      const stats = await storage.getProfileStats(targetUser.id);

      // Approved image contributions
      const [approvedRes] = await db
        .select({ count: count() })
        .from(pendingCardImages)
        .where(and(eq(pendingCardImages.userId, targetUser.id), eq(pendingCardImages.status, 'approved')));

      const approvedContributions = Number(approvedRes?.count ?? 0);

      // XP — single source of truth (badge + image derived, card_added from the
      // xp_events ledger). Shared with the dashboard via computeUserXp().
      const xp = (await computeUserXp(targetUser.id)).progress;

      const canViewCollection = targetUser.showCollection || isOwnProfile;
      const canViewWishlist = targetUser.showWishlist || isOwnProfile;

      // Strip unreliable stats (completedSets is hardcoded 0; loginStreak flagged unreliable)
      const { completedSets: _cs, loginStreak: _ls, ...publicStats } = stats as any;
      const canViewValues = canViewTopCards(targetUser, isOwnProfile);
      if (!canViewValues) publicStats.totalValue = null;

      res.json({
        user: {
          id: targetUser.id,
          username: targetUser.username,
          displayName: targetUser.displayName,
          photoURL: normalizeTrustedAvatarUrl(targetUser.photoURL),
          bio: targetUser.bio,
          location: targetUser.location,
          website: targetUser.website,
          instagramUrl: targetUser.instagramUrl,
          whatnotUrl: targetUser.whatnotUrl,
          isAdmin: targetUser.isAdmin,
          plan: targetUser.plan,
          createdAt: targetUser.createdAt,
          sellerRating: targetUser.sellerRating,
          collectorAvatarKey: targetUser.collectorAvatarKey,
          collectorFocus: targetUser.collectorFocus,
          vaultCoverId: publicVaultCoverId(targetUser.vaultCoverId),
        },
        stats: publicStats,
        xp,
        isOwnProfile,
        canViewCollection,
        canViewTopCards: canViewValues,
        canViewWishlist,
        friendStatus,
        friendRequestId,
        approvedContributions,
      });
    } catch (error) {
      console.error('[Collectors] profile error:', error);
      res.status(500).json({ message: "Failed to fetch collector profile" });
    }
  });

  // GET /api/user/xp-summary — dashboard XP module. Same source of truth as the
  // collector profile (computeUserXp) plus a recent-activity feed.
  app.get("/api/user/xp-summary", authenticateUser, async (req: any, res) => {
    try {
      const userId = req.user?.id;
      if (!userId) return res.status(401).json({ message: "Not authenticated" });
      if (inChristmas()) await checkChristmas(userId).catch(() => console.warn('Christmas dashboard check unavailable'));
      const { badgeXp, imageXp, cardXp, shareXp, feedXp, totalXp, progress } = await computeUserXp(userId);
      const recentXpEvents = await getRecentXpEvents(userId, 10);
      res.json({
        ...progress,
        breakdown: { badgeXp, imageXp, cardXp, shareXp, feedXp, totalXp },
        recentXpEvents,
      });
    } catch (error) {
      console.error('[XP] xp-summary error:', error);
      res.status(500).json({ message: "Failed to fetch XP summary" });
    }
  });

  // POST /api/admin/xp/backfill — admin-only manual re-run of the card_added
  // backfill (idempotent; safe to call repeatedly).
  app.post("/api/admin/xp/backfill", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user?.isAdmin) return res.status(403).json({ message: 'Admin access required' });
      const inserted = await backfillCardAddedXp();
      res.json({ success: true, inserted });
    } catch (error) {
      console.error('[XP] backfill error:', error);
      res.status(500).json({ message: "Failed to backfill XP" });
    }
  });

  // ==========================================================================
  // Feed v1 — activity feed, reactions, leaderboards, admin tools
  // ==========================================================================

  // Simple in-memory rate limit for reaction writes (30 per minute per user).
  const reactionRateBuckets = new Map<number, number[]>();
  const reactionRateLimited = (userId: number): boolean => {
    const now = Date.now();
    const bucket = (reactionRateBuckets.get(userId) ?? []).filter(t => now - t < 60_000);
    if (bucket.length >= 30) { reactionRateBuckets.set(userId, bucket); return true; }
    bucket.push(now);
    reactionRateBuckets.set(userId, bucket);
    return false;
  };

  // GET /api/feed?filter=everyone|me&before=<ISO>&limit=25
  app.get("/api/feed", authenticateUser, async (req: any, res) => {
    try {
      const feed = await import('./services/feedService');
      const allowedFilters = ['everyone', 'following', 'friends', 'me'] as const;
      const allowedTypes = ['all', 'badges', 'cards', 'activity'] as const;
      const type = allowedTypes.find(value => value === req.query.type) ?? 'all';
      const filter = (allowedFilters as readonly string[]).includes(String(req.query.filter))
        ? (String(req.query.filter) as (typeof allowedFilters)[number])
        : 'everyone';
      // Composite cursor "<ISO>_<id>" so same-timestamp rows are never skipped
      let before: Date | undefined;
      let beforeId: number | undefined;
      if (req.query.before) {
        const raw = String(req.query.before);
        const sep = raw.lastIndexOf('_');
        const iso = sep > 0 ? raw.slice(0, sep) : raw;
        const idPart = sep > 0 ? parseInt(raw.slice(sep + 1)) : NaN;
        const d = new Date(iso);
        if (!isNaN(d.getTime())) {
          before = d;
          if (!isNaN(idPart)) beforeId = idPart;
        }
      }
      const limit = Math.min(parseInt(String(req.query.limit || '25')) || 25, 50);
      const events = await feed.getFeedPage({ viewerId: req.user.id, filter, type, before, beforeId, limit });
      const last = events[events.length - 1];
      res.json({
        events,
        nextCursor: events.length === limit && last
          ? `${new Date(last.createdAt).toISOString()}_${last.id}`
          : null,
      });
    } catch (error) {
      console.error('[Feed] list error:', error);
      res.status(500).json({ message: "Failed to load feed" });
    }
  });

  // POST /api/feed/:id/react { reaction }
  app.post("/api/feed/:id/react", authenticateUser, async (req: any, res) => {
    try {
      if (reactionRateLimited(req.user.id)) {
        return res.status(429).json({ message: "Slow down a little — try again in a minute" });
      }
      const feed = await import('./services/feedService');
      const result = await feed.setReaction(req.user.id, parseInt(req.params.id), String(req.body?.reaction || ''));
      if (!result.ok) return res.status(result.status).json({ message: result.message });
      res.json({ reactions: result.reactions, myReaction: result.myReaction, xpAwarded: result.xpAwarded ?? 0 });
    } catch (error) {
      console.error('[Feed] react error:', error);
      res.status(500).json({ message: "Failed to save reaction" });
    }
  });

  // DELETE /api/feed/:id/react
  app.delete("/api/feed/:id/react", authenticateUser, async (req: any, res) => {
    try {
      const feed = await import('./services/feedService');
      const result = await feed.removeReaction(req.user.id, parseInt(req.params.id));
      if (!result.ok) return res.status(result.status).json({ message: result.message });
      res.json({ reactions: result.reactions, myReaction: result.myReaction });
    } catch (error) {
      console.error('[Feed] unreact error:', error);
      res.status(500).json({ message: "Failed to remove reaction" });
    }
  });

  // GET /api/feed/leaderboards — weekly XP + weekly image contributors
  app.get("/api/feed/leaderboards", authenticateUser, async (_req: any, res) => {
    try {
      const feed = await import('./services/feedService');
      res.json(await feed.getWeeklyLeaderboards());
    } catch (error) {
      console.error('[Feed] leaderboards error:', error);
      res.status(500).json({ message: "Failed to load leaderboards" });
    }
  });

  // ---------------------------------------------------------------------
  // Follow / Friends system v1
  // ---------------------------------------------------------------------

  // GET /api/collectors/:username/follow-info — counts + viewer relationship.
  // Runs the shared access guard so private/blocked profiles reveal nothing.
  app.get("/api/collectors/:username/follow-info", authenticateUser, async (req: any, res) => {
    try {
      const access = await resolveCollectorAccess(req.params.username, req.user?.id);
      if (!access.ok) return res.status(access.status).json({ message: access.message });
      const followSvc = await import('./services/followService');
      const info = await followSvc.getFollowInfo(req.user.id, access.targetUser.id);
      res.json({
        ...info,
        canFollow: !access.isOwnProfile && followSvc.isFollowableUser(access.targetUser),
      });
    } catch (error) {
      console.error('[Follow] info error:', error);
      res.status(500).json({ message: "Failed to load follow info" });
    }
  });

  // POST /api/collectors/:username/follow — follow a collector.
  // Deliberately NOT gated by resolveCollectorAccess: private/friends-only
  // profiles must still be followable (that's how a mutual follow — and thus
  // friendship — gets established). followUser itself enforces blocks and
  // the target's allowFollowers/followability rules.
  app.post("/api/collectors/:username/follow", authenticateUser, async (req: any, res) => {
    try {
      const [target] = await db.select().from(users)
        .where(eq(users.username, req.params.username)).limit(1);
      if (!target) return res.status(404).json({ message: "Collector not found" });
      const followSvc = await import('./services/followService');
      const result = await followSvc.followUser(req.user.id, target.id);
      if (!result.ok) return res.status(result.status).json({ message: result.message });
      res.json(await followSvc.getFollowInfo(req.user.id, target.id));
    } catch (error) {
      console.error('[Follow] follow error:', error);
      res.status(500).json({ message: "Failed to follow" });
    }
  });

  // DELETE /api/collectors/:username/follow — unfollow
  app.delete("/api/collectors/:username/follow", authenticateUser, async (req: any, res) => {
    try {
      // Unfollow always works (even if the target went private or blocked you
      // afterwards — otherwise follows get stuck), but target data (counts,
      // relationship state) is only returned when the access guard passes.
      const [target] = await db.select({ id: users.id }).from(users)
        .where(eq(users.username, req.params.username)).limit(1);
      if (!target) return res.status(404).json({ message: "Collector not found" });
      const followSvc = await import('./services/followService');
      await followSvc.unfollowUser(req.user.id, target.id);
      const access = await resolveCollectorAccess(req.params.username, req.user?.id);
      if (!access.ok) return res.json({ isFollowing: false, isFriend: false });
      res.json(await followSvc.getFollowInfo(req.user.id, target.id));
    } catch (error) {
      console.error('[Follow] unfollow error:', error);
      res.status(500).json({ message: "Failed to unfollow" });
    }
  });

  // GET /api/feed/following — ids the viewer follows (feed follow-button state)
  app.get("/api/feed/following", authenticateUser, async (req: any, res) => {
    try {
      const followSvc = await import('./services/followService');
      res.json({ viewerId: req.user.id, ids: await followSvc.getFollowingIds(req.user.id) });
    } catch (error) {
      console.error('[Follow] following-ids error:', error);
      res.status(500).json({ message: "Failed to load following" });
    }
  });

  // GET /api/feed/discover — public collectors to follow (excludes private,
  // feed-hidden, admins, blocked, and already-followed users).
  app.get("/api/feed/discover", authenticateUser, async (req: any, res) => {
    try {
      const followSvc = await import('./services/followService');
      res.json({ collectors: await followSvc.getSuggestedCollectors(req.user.id, 12) });
    } catch (error) {
      console.error('[Follow] discover error:', error);
      res.status(500).json({ message: "Failed to load collectors" });
    }
  });

  // Admin: follow stats (totals, top followed, recent follows)
  app.get("/api/admin/feed/follows", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user?.isAdmin) return res.status(403).json({ message: 'Admin access required' });
      const followSvc = await import('./services/followService');
      res.json(await followSvc.getAdminFollowStats());
    } catch (error) {
      console.error('[Follow] admin stats error:', error);
      res.status(500).json({ message: "Failed to load follow stats" });
    }
  });

  // Admin: remove an abusive follow
  app.delete("/api/admin/feed/follows/:id", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user?.isAdmin) return res.status(403).json({ message: 'Admin access required' });
      const followSvc = await import('./services/followService');
      await followSvc.adminRemoveFollow(parseInt(req.params.id));
      res.json({ ok: true });
    } catch (error) {
      console.error('[Follow] admin remove error:', error);
      res.status(500).json({ message: "Failed to remove follow" });
    }
  });

  // Admin: feed stats
  app.get("/api/admin/feed/stats", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user?.isAdmin) return res.status(403).json({ message: 'Admin access required' });
      const feed = await import('./services/feedService');
      res.json(await feed.getFeedAdminStats());
    } catch (error) {
      console.error('[Feed] admin stats error:', error);
      res.status(500).json({ message: "Failed to load feed stats" });
    }
  });

  // Admin: recent feed events (includes hidden + private users, for moderation)
  app.get("/api/admin/feed/recent", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user?.isAdmin) return res.status(403).json({ message: 'Admin access required' });
      const feed = await import('./services/feedService');
      res.json(await feed.getRecentFeedEventsAdmin(parseInt(String(req.query.limit || '50')) || 50));
    } catch (error) {
      console.error('[Feed] admin recent error:', error);
      res.status(500).json({ message: "Failed to load recent feed events" });
    }
  });

  // Admin: backfill (dry run by default; writes only with confirm: true)
  app.post("/api/admin/feed/backfill", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user?.isAdmin) return res.status(403).json({ message: 'Admin access required' });
      const confirm = req.body?.confirm === true;
      const feed = await import('./services/feedService');
      const results = await feed.runFeedBackfill(!confirm);
      res.json({ dryRun: !confirm, results });
    } catch (error) {
      console.error('[Feed] backfill error:', error);
      res.status(500).json({ message: "Failed to run feed backfill" });
    }
  });

  // Admin: hide/unhide a feed event
  app.post("/api/admin/feed/:id/hide", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user?.isAdmin) return res.status(403).json({ message: 'Admin access required' });
      const feed = await import('./services/feedService');
      const hidden = req.body?.hidden !== false;
      const ok = await feed.setFeedEventHidden(parseInt(req.params.id), hidden);
      if (!ok) return res.status(404).json({ message: 'Feed event not found' });
      res.json({ success: true, hidden });
    } catch (error) {
      console.error('[Feed] hide error:', error);
      res.status(500).json({ message: "Failed to update feed event" });
    }
  });

  // GET /api/collectors/:username/trade-block — Phase 1 placeholder
  app.get("/api/collectors/:username/trade-block", authenticateUser, async (req: any, res) => {
    res.json({ cards: [], total: 0 });
  });

  // GET /api/collectors/:username/wishlist — public wishlist respecting privacy
  app.get("/api/collectors/:username/wishlist", authenticateUser, async (req: any, res) => {
    try {
      const { username } = req.params;
      const callerId: number | undefined = req.user?.id;

      const access = await resolveCollectorAccess(username, callerId);
      if (!access.ok) return res.status(access.status).json({ message: access.message });
      const { targetUser, isOwnProfile } = access;

      if (!targetUser.showWishlist && !isOwnProfile) {
        return res.json({ cards: [], private: true });
      }

      const items = await db
        .select({
          id: userWishlists.id,
          cardId: userWishlists.cardId,
          priority: userWishlists.priority,
          maxPrice: userWishlists.maxPrice,
          cardName: cards.name,
          cardNumber: cards.cardNumber,
          setName: cardSets.name,
          rarity: cards.rarity,
          frontImageUrl: cards.frontImageUrl,
          estimatedValue: cards.estimatedValue,
        })
        .from(userWishlists)
        .innerJoin(cards, eq(userWishlists.cardId, cards.id))
        .innerJoin(cardSets, eq(cards.setId, cardSets.id))
        .where(eq(userWishlists.userId, targetUser.id))
        .orderBy(desc(userWishlists.id))
        .limit(100);

      res.json({ cards: items, private: false });
    } catch (error) {
      console.error('[Collectors] wishlist error:', error);
      res.status(500).json({ message: "Failed to fetch wishlist" });
    }
  });

  // GET /api/collectors/:username/badges — public badges
  app.get("/api/collectors/:username/badges", authenticateUser, async (req: any, res) => {
    try {
      const { username } = req.params;
      const callerId: number | undefined = req.user?.id;

      const access = await resolveCollectorAccess(username, callerId);
      if (!access.ok) return res.status(access.status).json({ message: access.message });

      const earnedBadges = await storage.getUserBadges(access.targetUser.id);
      res.json(earnedBadges);
    } catch (error) {
      console.error('[Collectors] badges error:', error);
      res.status(500).json({ message: "Failed to fetch badges" });
    }
  });

  // GET /api/badges/unlock-stats — % of users who earned each badge (for badge detail modals)
  app.get("/api/badges/unlock-stats", authenticateUser, async (_req: any, res) => {
    try {
      const result = await db.execute(sql`
        SELECT b.id AS badge_id,
               COUNT(DISTINCT ub.user_id)::int AS earned_count,
               (SELECT COUNT(*)::int FROM users) AS total_users
        FROM badges b
        LEFT JOIN user_badges ub ON ub.badge_id = b.id
        WHERE b.is_active = true
        GROUP BY b.id
      `);
      const stats: Record<number, { earnedCount: number; percent: number }> = {};
      for (const row of result.rows as any[]) {
        const total = Number(row.total_users) || 1;
        stats[Number(row.badge_id)] = {
          earnedCount: Number(row.earned_count),
          percent: Math.round((Number(row.earned_count) / total) * 1000) / 10,
        };
      }
      res.json(stats);
    } catch (error) {
      console.error('[Badges] unlock-stats error:', error);
      res.status(500).json({ message: "Failed to fetch badge stats" });
    }
  });

  // GET /api/collectors/:username/pc-binders — personal collections (PC binders) on public profile.
  // Owner always sees their own; other viewers respect the showCollection privacy flag.
  app.get("/api/collectors/:username/pc-binders", authenticateUser, async (req: any, res) => {
    try {
      const { username } = req.params;
      const callerId: number | undefined = req.user?.id;

      const access = await resolveCollectorAccess(username, callerId);
      if (!access.ok) return res.status(access.status).json({ message: access.message });
      const { targetUser, isOwnProfile } = access;

      if (!targetUser.showCollection && !isOwnProfile) {
        return res.json({ binders: [], private: true });
      }

      const binders = await db
        .select({
          id: pcBinders.id,
          name: pcBinders.name,
          description: pcBinders.description,
          category: pcBinders.category,
          createdAt: pcBinders.createdAt,
          totalCards: sql<number>`count(${pcBinderCards.id})::int`,
          coverImageUrl: sql<string | null>`(
            SELECT c.front_image_url FROM pc_binder_cards pbc
            JOIN cards c ON c.id = pbc.card_id
            WHERE pbc.binder_id = ${pcBinders.id}
              AND c.front_image_url IS NOT NULL
              AND c.front_image_url != ''
              AND c.front_image_url != 'https://res.cloudinary.com/dlwfuryyz/image/upload/v1748442577/card-placeholder_ysozlo.png'
            ORDER BY pbc.added_at, pbc.id
            LIMIT 1
          )`,
        })
        .from(pcBinders)
        .leftJoin(pcBinderCards, eq(pcBinderCards.binderId, pcBinders.id))
        .where(eq(pcBinders.userId, targetUser.id))
        .groupBy(pcBinders.id)
        .orderBy(desc(pcBinders.createdAt));

      res.json({ binders, private: false });
    } catch (error) {
      console.error('[Collectors] pc-binders error:', error);
      res.status(500).json({ message: "Failed to fetch personal collections" });
    }
  });

  // GET /api/collectors/:username/pc-binders/:binderId — view a collector's PC
  // binder contents. Respects showCollection privacy (owner always allowed).
  app.get("/api/collectors/:username/pc-binders/:binderId", authenticateUser, async (req: any, res) => {
    try {
      const { username } = req.params;
      const binderId = parseInt(req.params.binderId, 10);
      if (!Number.isInteger(binderId)) return res.status(400).json({ message: "Invalid binder id" });
      const callerId: number | undefined = req.user?.id;

      const access = await resolveCollectorAccess(username, callerId);
      if (!access.ok) return res.status(access.status).json({ message: access.message });
      const { targetUser, isOwnProfile } = access;

      if (!targetUser.showCollection && !isOwnProfile) {
        return res.status(403).json({ message: "This collector keeps their collections private", private: true });
      }

      const [binder] = await db
        .select()
        .from(pcBinders)
        .where(and(eq(pcBinders.id, binderId), eq(pcBinders.userId, targetUser.id)))
        .limit(1);
      if (!binder) return res.status(404).json({ message: "Binder not found" });

      // Card list with the BINDER OWNER's owned flag (matches share-page UX);
      // no prices or private data are exposed.
      const binderCards = await db
        .select({
          id: cards.id,
          name: cards.name,
          cardNumber: cards.cardNumber,
          frontImageUrl: cards.frontImageUrl,
          isInsert: cards.isInsert,
          setName: cardSets.name,
          owned: sql<boolean>`(${userCollections.id} IS NOT NULL)`,
        })
        .from(pcBinderCards)
        .innerJoin(cards, eq(cards.id, pcBinderCards.cardId))
        .leftJoin(cardSets, eq(cardSets.id, cards.setId))
        .leftJoin(userCollections, and(
          eq(userCollections.cardId, pcBinderCards.cardId),
          eq(userCollections.userId, targetUser.id)
        ))
        .where(eq(pcBinderCards.binderId, binder.id))
        .orderBy(pcBinderCards.addedAt, pcBinderCards.id);

      const ownedCardIds = binderCards.filter(c => c.owned).map(c => c.id);
      res.json({
        ownerName: targetUser.username || "A collector",
        ownerUsername: targetUser.username,
        isOwnProfile,
        binder: { id: binder.id, name: binder.name, description: binder.description, category: binder.category },
        cards: binderCards.map(({ owned, ...card }) => card),
        ownedCardIds,
        stats: { totalCards: binderCards.length, ownedCount: ownedCardIds.length },
      });
    } catch (error) {
      console.error('[Collectors] pc-binder detail error:', error);
      res.status(500).json({ message: "Failed to fetch binder" });
    }
  });

  // GET /api/collectors/:username/contributions — image contribution stats (approved only)
  app.get("/api/collectors/:username/contributions", authenticateUser, async (req: any, res) => {
    try {
      const { username } = req.params;
      const callerId: number | undefined = req.user?.id;

      const access = await resolveCollectorAccess(username, callerId);
      if (!access.ok) return res.status(access.status).json({ message: access.message });
      const { targetUser, isOwnProfile } = access;

      const [approvedRes] = await db
        .select({ count: count() })
        .from(pendingCardImages)
        .where(and(eq(pendingCardImages.userId, targetUser.id), eq(pendingCardImages.status, 'approved')));

      const [pendingRes] = await db
        .select({ count: count() })
        .from(pendingCardImages)
        .where(and(eq(pendingCardImages.userId, targetUser.id), eq(pendingCardImages.status, 'pending')));

      const approved = Number(approvedRes?.count ?? 0);
      const pending = Number(pendingRes?.count ?? 0);

      res.json({
        approved,
        // Pending contributions are private to the owner
        pending: isOwnProfile ? pending : 0,
        xpEarned: imageContributionXp(approved),
        showAttribution: targetUser.showImageAttribution,
      });
    } catch (error) {
      console.error('[Collectors] contributions error:', error);
      res.status(500).json({ message: "Failed to fetch contributions" });
    }
  });

  // Notification API endpoints
  app.get("/api/notifications", authenticateUser, async (req: any, res) => {
    try {
      const limit = parseInt(req.query.limit) || 20;
      const notifications = await storage.getUserNotifications(req.user.id, limit);
      res.json(notifications);
    } catch (error) {
      console.error('Get notifications error:', error);
      res.status(500).json({ message: "Failed to fetch notifications" });
    }
  });

  app.get("/api/notifications/unread-count", authenticateUser, async (req: any, res) => {
    try {
      const count = await storage.getUnreadNotificationCount(req.user.id);
      res.json({ count });
    } catch (error) {
      console.error('Get unread notification count error:', error);
      res.status(500).json({ message: "Failed to fetch unread notification count" });
    }
  });

  app.put("/api/notifications/:id/read", authenticateUser, async (req: any, res) => {
    try {
      const notificationId = parseInt(req.params.id);
      await storage.markNotificationAsRead(notificationId);
      res.json({ message: "Notification marked as read" });
    } catch (error) {
      console.error('Mark notification as read error:', error);
      res.status(500).json({ message: "Failed to mark notification as read" });
    }
  });

  app.put("/api/notifications/mark-all-read", authenticateUser, async (req: any, res) => {
    try {
      await storage.markAllNotificationsAsRead(req.user.id);
      res.json({ message: "All notifications marked as read" });
    } catch (error) {
      console.error('Mark all notifications as read error:', error);
      res.status(500).json({ message: "Failed to mark all notifications as read" });
    }
  });

  // User Search API
  app.get("/api/social/search-users", authenticateUser, async (req: any, res) => {
    try {
      const { q } = req.query;
      
      if (!q || typeof q !== 'string' || q.trim().length < 2) {
        return res.status(400).json({ message: "Search query must be at least 2 characters long" });
      }

      const searchResults = await storage.searchUsers(q.trim(), req.user.id);

      const blockedByMe = await db
        .select({ blockedUserId: blocks.blockedUserId })
        .from(blocks)
        .where(eq(blocks.blockerId, req.user.id));

      const blockedMe = await db
        .select({ blockerId: blocks.blockerId })
        .from(blocks)
        .where(eq(blocks.blockedUserId, req.user.id));

      const blockedIds = new Set([
        ...blockedByMe.map(b => b.blockedUserId),
        ...blockedMe.map(b => b.blockerId),
      ]);

      const filteredUsers = searchResults.filter((u: any) => !blockedIds.has(u.id));

      // Annotate with viewer's relationship so the UI can render
      // Follow / Following / Friends button state directly.
      const { getRelationshipMap } = await import('./services/followService');
      const rel = await getRelationshipMap(req.user.id, filteredUsers.map((u: any) => u.id));
      res.json(filteredUsers.map((u: any) => ({
        ...u,
        photoURL: normalizeTrustedAvatarUrl(u.photoURL),
        isFollowing: rel[u.id]?.isFollowing ?? false,
        followsYou: rel[u.id]?.followsYou ?? false,
        isFriend: rel[u.id]?.isFriend ?? false,
      })));
    } catch (error) {
      console.error('Search users error:', error);
      res.status(500).json({ message: "Failed to search users" });
    }
  });

  // ========== BLOCK / UNBLOCK API ROUTES ==========

  app.post("/api/social/block", authenticateUser, async (req: any, res) => {
    try {
      const { blockedUserId, reason } = req.body;

      if (!blockedUserId) {
        return res.status(400).json({ message: "User to block is required" });
      }

      if (blockedUserId === req.user.id) {
        return res.status(400).json({ message: "You cannot block yourself" });
      }

      const [targetUser] = await db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.id, blockedUserId))
        .limit(1);

      if (!targetUser) {
        return res.status(404).json({ message: "User not found" });
      }

      const existing = await db
        .select()
        .from(blocks)
        .where(and(
          eq(blocks.blockerId, req.user.id),
          eq(blocks.blockedUserId, blockedUserId)
        ))
        .limit(1);

      if (existing.length) {
        return res.status(400).json({ message: "User already blocked" });
      }

      const [newBlock] = await db.insert(blocks).values({
        blockerId: req.user.id,
        blockedUserId,
        reason: reason || null,
      }).returning();

      await db
        .delete(friends)
        .where(
          or(
            and(eq(friends.userId, req.user.id), eq(friends.friendId, blockedUserId)),
            and(eq(friends.userId, blockedUserId), eq(friends.friendId, req.user.id))
          )
        );

      res.status(201).json(newBlock);
    } catch (error) {
      console.error('Block user error:', error);
      res.status(500).json({ message: "Failed to block user" });
    }
  });

  app.delete("/api/social/block/:userId", authenticateUser, async (req: any, res) => {
    try {
      const blockedUserId = parseInt(req.params.userId);

      await db
        .delete(blocks)
        .where(and(
          eq(blocks.blockerId, req.user.id),
          eq(blocks.blockedUserId, blockedUserId)
        ));

      res.json({ message: "User unblocked" });
    } catch (error) {
      console.error('Unblock user error:', error);
      res.status(500).json({ message: "Failed to unblock user" });
    }
  });

  app.get("/api/social/blocked-users", authenticateUser, async (req: any, res) => {
    try {
      const blockedList = await db
        .select({
          id: blocks.id,
          blockedUserId: blocks.blockedUserId,
          reason: blocks.reason,
          createdAt: blocks.createdAt,
          username: users.username,
          displayName: users.displayName,
          photoURL: users.photoURL,
          collectorAvatarKey: users.collectorAvatarKey,
        })
        .from(blocks)
        .innerJoin(users, eq(blocks.blockedUserId, users.id))
        .where(eq(blocks.blockerId, req.user.id));

      res.json(blockedList.map((user) => ({
        ...user,
        photoURL: normalizeTrustedAvatarUrl(user.photoURL),
      })));
    } catch (error) {
      console.error('Get blocked users error:', error);
      res.status(500).json({ message: "Failed to fetch blocked users" });
    }
  });

  app.get("/api/social/block-status/:userId", authenticateUser, async (req: any, res) => {
    try {
      const targetUserId = parseInt(req.params.userId);

      const [iBlockedThem] = await db
        .select({ id: blocks.id })
        .from(blocks)
        .where(and(
          eq(blocks.blockerId, req.user.id),
          eq(blocks.blockedUserId, targetUserId)
        ))
        .limit(1);

      const [theyBlockedMe] = await db
        .select({ id: blocks.id })
        .from(blocks)
        .where(and(
          eq(blocks.blockerId, targetUserId),
          eq(blocks.blockedUserId, req.user.id)
        ))
        .limit(1);

      res.json({
        iBlockedThem: !!iBlockedThem,
        theyBlockedMe: !!theyBlockedMe,
      });
    } catch (error) {
      console.error('Check block status error:', error);
      res.status(500).json({ message: "Failed to check block status" });
    }
  });

  // Admin Badge Management
  app.post("/api/admin/badges", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: "Admin access required" });
      }

      const validatedData = insertBadgeSchema.parse(req.body);
      const badge = await storage.createBadge(validatedData);
      res.status(201).json(badge);
    } catch (error) {
      console.error('Create badge error:', error);
      if (error instanceof z.ZodError) {
        return res.status(400).json({ message: "Invalid data", errors: error.errors });
      }
      res.status(500).json({ message: "Failed to create badge" });
    }
  });

  app.post("/api/admin/badges/:badgeId/award/:userId", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: "Admin access required" });
      }

      const badgeId = parseInt(req.params.badgeId);
      const userId = parseInt(req.params.userId);
      
      const userBadge = await storage.awardBadge(userId, badgeId);
      
      // Send badge achievement email (non-blocking)
      const user = await storage.getUserById(userId);
      const badge = await storage.getBadgeById(badgeId);
      if (user && badge) {
        emailTriggers.onBadgeUnlocked(
          {
            email: user.email,
            displayName: user.displayName || user.username,
          },
          {
            name: badge.name,
            description: badge.description,
            icon: badge.icon || undefined
          }
        ).catch(error => {
          console.error('Failed to send badge achievement email:', error);
        });
      }
      
      res.status(201).json(userBadge);
    } catch (error) {
      console.error('Award badge error:', error);
      res.status(500).json({ message: "Failed to award badge" });
    }
  });

  // Admin retroactive badge check for all users
  app.post("/api/admin/badges/retroactive-check", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: "Admin access required" });
      }

      // Get all users with at least one card
      const usersWithCards = await db.select({ userId: userCollections.userId })
        .from(userCollections)
        .groupBy(userCollections.userId);

      let processed = 0;
      let badgesAwarded = 0;

      for (const { userId } of usersWithCards) {
        try {
          // Count badges before
          const beforeBadges = await db.select({ count: count() })
            .from(userBadges)
            .where(eq(userBadges.userId, userId));
          
          await badgeService.runRetroactiveBadgeChecks(userId);
          
          // Count badges after
          const afterBadges = await db.select({ count: count() })
            .from(userBadges)
            .where(eq(userBadges.userId, userId));
          
          badgesAwarded += Number(afterBadges[0].count) - Number(beforeBadges[0].count);
          processed++;
        } catch (error) {
          console.error(`Failed to check badges for user ${userId}:`, error);
        }
      }

      console.log(`[ADMIN] Retroactive badge check complete: ${processed} users processed, ${badgesAwarded} badges awarded`);
      res.json({ 
        message: `Retroactive badge check complete`,
        usersProcessed: processed,
        badgesAwarded
      });
    } catch (error) {
      console.error('Retroactive badge check error:', error);
      res.status(500).json({ message: "Failed to run retroactive badge check" });
    }
  });

  // Performance testing and cache management endpoints
  app.get("/api/admin/cache/clear", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: 'Admin access required' });
      }
      
      res.json({ message: "Cache cleared successfully" });
    } catch (error) {
      console.error('Cache clear error:', error);
      res.status(500).json({ message: "Failed to clear cache" });
    }
  });

  // Performance benchmark endpoint
  app.get("/api/admin/performance/benchmark", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: 'Admin access required' });
      }
      
      
      const results = [];
      
      // Test 1: Cold performance
      const coldStart = Date.now();
      await optimizedStorage.getCardsPaginated(1, 50, {});
      const coldTime = Date.now() - coldStart;
      results.push({ test: "Cold query (page 1)", time: coldTime });
      
      // Test 2: Warm performance
      const warmStart = Date.now();
      await optimizedStorage.getCardsPaginated(1, 50, {});
      const warmTime = Date.now() - warmStart;
      results.push({ test: "Warm query (page 1)", time: warmTime });
      
      // Test 3: Filtered query
      const filterStart = Date.now();
      await optimizedStorage.getCardsPaginated(1, 50, { hasImage: true });
      const filterTime = Date.now() - filterStart;
      results.push({ test: "Filtered query (has image)", time: filterTime });
      
      const summary = {
        totalTests: results.length,
        averageTime: Math.round(results.reduce((sum, r) => sum + r.time, 0) / results.length),
        fastest: Math.min(...results.map(r => r.time)),
        slowest: Math.max(...results.map(r => r.time)),
        results
      };
      
      res.json(summary);
    } catch (error) {
      console.error('Performance benchmark error:', error);
      res.status(500).json({ message: "Failed to run performance benchmark" });
    }
  });

  // Firebase User Recovery Endpoint
  app.get("/api/admin/firebase-users", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: "Admin access required" });
      }

      console.log('Fetching Firebase users for comparison...');
      
      // Get all Firebase users
      const firebaseUsers = [];
      let nextPageToken;
      
      do {
        const listUsersResult = await admin.auth().listUsers(1000, nextPageToken);
        firebaseUsers.push(...listUsersResult.users);
        nextPageToken = listUsersResult.pageToken;
      } while (nextPageToken);

      // Get all database users
      const dbUsers = await storage.getAllUsers();
      
      // Compare Firebase vs Database
      const firebaseUIDs = firebaseUsers.map(u => u.uid);
      const dbUIDs = dbUsers.map(u => u.firebaseUid);
      
      const missingInDB = firebaseUsers.filter(u => !dbUIDs.includes(u.uid));
      const missingInFirebase = dbUsers.filter(u => !firebaseUIDs.includes(u.firebaseUid));
      
      const comparison = {
        firebaseCount: firebaseUsers.length,
        databaseCount: dbUsers.length,
        missingInDatabase: missingInDB.length,
        missingInFirebase: missingInFirebase.length,
        missingUsers: missingInDB.map(u => ({
          uid: u.uid,
          email: u.email || 'No email',
          displayName: u.displayName || 'No display name',
          createdTime: u.metadata.creationTime,
          lastSignInTime: u.metadata.lastSignInTime || 'Never'
        })),
        dbUsers: dbUsers.map(u => ({
          id: u.id,
          firebaseUid: u.firebaseUid,
          email: u.email,
          displayName: u.displayName,
          createdAt: u.createdAt
        }))
      };
      
      res.json(comparison);
    } catch (error) {
      console.error('Firebase users fetch error:', error);
      res.status(500).json({ message: "Failed to fetch Firebase users" });
    }
  });

  app.post("/api/admin/update-firebase-password", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: "Admin access required" });
      }
      const { email, newPassword } = req.body;
      if (!email || !newPassword) {
        return res.status(400).json({ message: "email and newPassword required" });
      }
      const userRecord = await admin.auth().getUserByEmail(email);
      await admin.auth().updateUser(userRecord.uid, { password: newPassword });
      res.json({ message: `Password updated for ${email}` });
    } catch (error: any) {
      console.error('Update Firebase password error:', error);
      res.status(500).json({ message: error.message || "Failed to update password" });
    }
  });

  // Restore Missing Firebase Users Endpoint
  app.post("/api/admin/restore-firebase-users", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: "Admin access required" });
      }

      console.log('Starting Firebase user restoration...');
      
      // Get all Firebase users
      const firebaseUsers = [];
      let nextPageToken;
      
      do {
        const listUsersResult = await admin.auth().listUsers(1000, nextPageToken);
        firebaseUsers.push(...listUsersResult.users);
        nextPageToken = listUsersResult.pageToken;
      } while (nextPageToken);

      // Get current database users
      const dbUsers = await storage.getAllUsers();
      const dbUIDs = dbUsers.map(u => u.firebaseUid);
      
      // Find users missing from database
      const missingUsers = firebaseUsers.filter(u => !dbUIDs.includes(u.uid));
      
      console.log(`Found ${missingUsers.length} Firebase users missing from database`);
      
      const restoredUsers = [];
      const errors = [];
      
      for (const firebaseUser of missingUsers) {
        try {
          const isAdminEmail = firebaseUser.email === 'joshdlange045@gmail.com';
          const userData = {
            firebaseUid: firebaseUser.uid,
            username: firebaseUser.email ? firebaseUser.email.split('@')[0] : `user_${firebaseUser.uid.slice(0, 8)}`,
            email: firebaseUser.email || `${firebaseUser.uid}@unknown.com`,
            displayName: firebaseUser.displayName || firebaseUser.email?.split('@')[0] || 'Restored User',
            isAdmin: isAdminEmail,
            plan: 'SIDE_KICK',
            subscriptionStatus: 'active'
          };
          
          const user = await storage.createUser(userData);
          restoredUsers.push({
            id: user.id,
            email: user.email,
            displayName: user.displayName,
            firebaseUid: user.firebaseUid
          });
          
          console.log(`Restored user ID ${user.id}`);
        } catch (error) {
          console.error(`Failed to restore user ${firebaseUser.uid}:`, error);
          errors.push({
            uid: firebaseUser.uid,
            email: firebaseUser.email || 'No email',
            error: error instanceof Error ? error.message : 'Unknown error'
          });
        }
      }
      
      const result = {
        firebaseTotal: firebaseUsers.length,
        databaseBefore: dbUsers.length,
        missingFound: missingUsers.length,
        restored: restoredUsers.length,
        errors: errors.length,
        restoredUsers,
        errorDetails: errors.slice(0, 5) // Only show first 5 errors
      };
      
      console.log('Firebase user restoration complete:', result);
      res.json(result);
    } catch (error) {
      console.error('Firebase user restoration error:', error);
      res.status(500).json({ 
        message: "Failed to restore Firebase users",
        error: error instanceof Error ? error.message : 'Unknown error'
      });
    }
  });

  // Market Trends API
  app.get("/api/market-trends", async (req, res) => {
    try {
      const trendsData = await marketTrendsService.getMarketTrendsResponse();
      res.json(trendsData);
    } catch (error) {
      console.error('Get market trends error:', error);
      res.status(500).json({ message: "Failed to fetch market trends" });
    }
  });

  // Admin route to manually trigger market trends update
  app.post("/api/admin/market-trends/update", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: 'Admin access required' });
      }
      
      // Records today's (Central) snapshot if it isn't stored yet; never overwrites an existing day.
      const { runMarketTrendsSnapshot } = await import('./market-trends-snapshot');
      const result = await runMarketTrendsSnapshot({ trigger: 'manual', recentSample: marketTrendsService.recentSample });
      res.json({ message: result.status === 'recorded' ? 'Market trends snapshot recorded' : `Snapshot ${result.status}${'reason' in result ? `: ${result.reason}` : ''}`, result });
    } catch (error) {
      console.error('Update market trends error:', error);
      res.status(500).json({ message: "Failed to update market trends" });
    }
  });

  // Market Trends snapshot status for admins (last attempt/success, next run, API calls, exclusions).
  app.get("/api/admin/market-trends/status", authenticateUser, async (req: any, res) => {
    if (!req.user?.isAdmin) return res.status(403).json({ message: 'Admin access required' });
    try {
      const { marketTrendsSnapshotStatus } = await import('./market-trends-snapshot');
      res.json(await marketTrendsSnapshotStatus());
    } catch (error) {
      console.error('Market trends status error:', error);
      res.status(500).json({ message: 'Failed to load market trends status' });
    }
  });

  // Check eBay API access status (admin-only; it makes live eBay calls)
  registerEbayApiStatusRoute(app, {
    authenticate: authenticateUser,
    checkBrowse: () => ebayBrowseApi.getMarvelCardTrends(),
    checkInsights: () => ebayMarketplaceInsights.checkApiAccess(),
  });

  // Get historical Marvel card sales data (requires Marketplace Insights API)
  app.get("/api/market-trends/historical", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: 'Admin access required for historical data' });
      }

      const historicalData = await ebayMarketplaceInsights.getMarvelCardSalesHistory();
      
      res.json({
        dataSource: 'eBay Marketplace Insights API',
        timeWindow: 'Last 90 days',
        totalSales: historicalData.totalSales,
        averagePrice: historicalData.averagePrice,
        priceRange: historicalData.priceRange,
        dailySales: historicalData.salesByDate,
        topSellers: historicalData.topSellers.slice(0, 5), // Limit to top 5
        note: historicalData.totalSales === 0 ? 
          'No historical data available. This requires Marketplace Insights API access from eBay.' : 
          'Historical sales data from eBay Marketplace Insights API'
      });
    } catch (error) {
      console.error('Historical data error:', error);
      res.status(500).json({ 
        message: "Failed to fetch historical data",
        note: "This feature requires eBay Marketplace Insights API access"
      });
    }
  });

  // Public: Get active upcoming sets
  app.get("/api/upcoming-sets", async (req, res) => {
    try {
      const limit = req.query.limit ? parseInt(req.query.limit as string) : undefined;
      let sets = await storage.getUpcomingSets();
      
      // Filter to only upcoming and delayed (not released)
      sets = sets.filter(set => set.status === 'upcoming' || set.status === 'delayed');
      
      // Sort by release date
      sets.sort((a, b) => {
        if (!a.releaseDateEstimated) return 1;
        if (!b.releaseDateEstimated) return -1;
        return new Date(a.releaseDateEstimated).getTime() - new Date(b.releaseDateEstimated).getTime();
      });
      
      // Apply limit if specified
      if (limit) {
        sets = sets.slice(0, limit);
      }
      
      const sanitized = sets.map(publicUpcomingSet);
      res.json(sanitized);
    } catch (error) {
      console.error('Get upcoming sets error:', error);
      res.status(500).json({ message: "Failed to fetch upcoming sets" });
    }
  });

  // Public: Express interest in an upcoming set
  app.post("/api/upcoming-sets/:id/interest", authenticateUser, async (req: any, res) => {
    try {
      const setId = parseInt(req.params.id);
      const userId = req.user.id;

      const existingSet = await storage.getUpcomingSetById(setId);
      if (!existingSet) {
        return res.status(404).json({ message: "Upcoming set not found" });
      }

      const isNew = await storage.trackSetInterest(userId, setId);

      if (!isNew) {
        return res.json({ message: "Already tracking this set", alreadyTracking: true });
      }

      const updatedSet = await storage.incrementSetInterest(setId, userId);

      res.json({ 
        message: "Interest recorded successfully",
        interestCount: updatedSet?.interestCount ?? existingSet.interestCount + 1
      });
    } catch (error) {
      console.error('Record interest error:', error);
      res.status(500).json({ message: "Failed to record interest" });
    }
  });

  // Admin: Get all upcoming sets
  app.get("/api/admin/upcoming-sets", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: 'Admin access required' });
      }
      
      const sets = await storage.getAllUpcomingSets();
      res.json(sets.map(set => ({ ...set, name: set.setName })));
    } catch (error) {
      console.error('Get admin upcoming sets error:', error);
      res.status(500).json({ message: "Failed to fetch upcoming sets" });
    }
  });

  app.post("/api/admin/upcoming-sets", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: 'Admin access required' });
      }
      
      const newSet = await saveUpcomingSet(req.body);
      res.json(newSet);
    } catch (error) {
      console.error('Create upcoming set error:', error);
      res.status(400).json({ message: error instanceof Error ? error.message : "Failed to create upcoming set" });
    }
  });

  app.patch("/api/admin/upcoming-sets/:id", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: 'Admin access required' });
      }
      
      const setId = z.coerce.number().int().positive().parse(req.params.id);
      const updatedSet = await saveUpcomingSet(req.body, setId);
      
      if (!updatedSet) {
        return res.status(404).json({ message: "Upcoming set not found" });
      }
      
      res.json(updatedSet);
    } catch (error) {
      console.error('Update upcoming set error:', error);
      res.status(400).json({ message: error instanceof Error ? error.message : "Failed to update upcoming set" });
    }
  });

  // Admin: Trigger RSS sync manually
  app.post("/api/admin/upcoming-sets/sync", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: 'Admin access required' });
      }
      const result = await syncRSSFeed();
      res.json(result);
    } catch (error) {
      console.error('RSS sync error:', error);
      res.status(500).json({ message: "Failed to run RSS sync" });
    }
  });

  // Admin: Trigger expire check manually
  app.post("/api/admin/upcoming-sets/expire", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: 'Admin access required' });
      }
      const expired = await expireReleasedSets();
      res.json({ expired });
    } catch (error) {
      console.error('Expire check error:', error);
      res.status(500).json({ message: "Failed to run expire check" });
    }
  });

  // Admin: Import upcoming set from URL (OpenGraph scraping)
  app.post("/api/admin/upcoming-sets/import", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: 'Admin access required' });
      }

      const { sourceUrl } = req.body;
      
      if (!sourceUrl) {
        return res.status(400).json({ message: 'sourceUrl is required' });
      }

      // Import the scraper utilities
      const { scrapeSetDataFromUrl } = await import('./utils/openGraphScraper');
      const { cacheImageToCloudinary } = await import('./utils/imageCacher');

      // Scrape the URL for metadata
      const scrapedData = await scrapeSetDataFromUrl(sourceUrl);

      // If there's an image, cache it to Cloudinary
      if (scrapedData.thumbnailUrl) {
        try {
          scrapedData.thumbnailUrl = await cacheImageToCloudinary(scrapedData.thumbnailUrl);
        } catch (imageError) {
          console.error('Failed to safely cache imported thumbnail:', imageError);
          scrapedData.thumbnailUrl = undefined;
        }
      }

      // Return the scraped data as a preview for admin to confirm/edit
      res.json({
        preview: scrapedData,
        message: 'Successfully scraped metadata. Please review and confirm before saving.'
      });
    } catch (error) {
      console.error('Import URL error:', error);
      res.status(500).json({ 
        message: error instanceof Error ? error.message : 'Failed to import from URL'
      });
    }
  });

  // Admin: Mark upcoming set as released
  app.post("/api/admin/upcoming-sets/:id/mark-released", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: 'Admin access required' });
      }

      const setId = parseInt(req.params.id);
      const updatedSet = await storage.markSetAsReleased(setId);

      if (!updatedSet) {
        return res.status(404).json({ message: "Upcoming set not found" });
      }

      res.json(updatedSet);
    } catch (error) {
      console.error('Mark set as released error:', error);
      res.status(409).json({ message: error instanceof Error ? error.message : "Failed to mark set as released" });
    }
  });

  app.delete("/api/admin/upcoming-sets/:id", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: 'Admin access required' });
      }
      
      const setId = parseInt(req.params.id);
      await storage.deleteUpcomingSet(setId);
      res.json({ message: "Upcoming set deleted successfully" });
    } catch (error) {
      console.error('Delete upcoming set error:', error);
      res.status(500).json({ message: "Failed to delete upcoming set" });
    }
  });

  // =========================================================================
  // Upcoming Set Intelligence (admin-only): multi-source detection of upcoming
  // Marvel card releases into pending candidates. Candidates are NEVER
  // user-facing — approval copies them into upcoming_sets after admin review.
  // =========================================================================

  app.get("/api/admin/set-intel/candidates", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) return res.status(403).json({ message: 'Admin access required' });
      const status = typeof req.query.status === 'string' ? req.query.status : null;
      const rows = await db.select().from(upcomingSetCandidates)
        .where(status ? eq(upcomingSetCandidates.status, status as any) : undefined)
        .orderBy(desc(upcomingSetCandidates.confidence), desc(upcomingSetCandidates.detectedAt))
        .limit(300);
      res.json(rows);
    } catch (error) {
      console.error('Set intel candidates error:', error);
      res.status(500).json({ message: 'Failed to load candidates' });
    }
  });

  app.get("/api/admin/set-intel/stats", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) return res.status(403).json({ message: 'Admin access required' });
      const { getSetIntelStats } = await import('./services/setIntelligence');
      res.json(await getSetIntelStats());
    } catch (error) {
      console.error('Set intel stats error:', error);
      res.status(500).json({ message: 'Failed to load stats' });
    }
  });

  // Manual "Run scan now" — body { dryRun?: boolean }. Dry-run writes nothing.
  app.post("/api/admin/set-intel/scan", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) return res.status(403).json({ message: 'Admin access required' });
      const dryRun = req.body?.dryRun === true;
      const { runSetIntelScan } = await import('./services/setIntelligence');
      const report = await runSetIntelScan({ dryRun, trigger: 'manual' });
      res.json(report);
    } catch (error: any) {
      console.error('Set intel scan error:', error);
      res.status(500).json({ message: error?.message || 'Scan failed' });
    }
  });

  // Manual quick-add: best-effort metadata fetch for a pasted URL (never required)
  app.post("/api/admin/set-intel/fetch-metadata", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) return res.status(403).json({ message: 'Admin access required' });
      const url = String(req.body?.url || '').trim();
      if (!/^https?:\/\//i.test(url)) return res.status(400).json({ message: 'A valid http/https URL is required' });
      const { fetchUrlMetadata } = await import('./services/setIntelligence');
      res.json(await fetchUrlMetadata(url));
    } catch (error) {
      console.error('Set intel metadata fetch error:', error);
      res.json({ ok: false, error: 'Fetch failed' });
    }
  });

  // Manual quick-add: save an admin-entered candidate (pending only, same dedupe as scans)
  app.post("/api/admin/set-intel/candidates", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) return res.status(403).json({ message: 'Admin access required' });
      const { createManualCandidate } = await import('./services/setIntelligence');
      const created = await createManualCandidate({
        detectedSetName: req.body.detectedSetName,
        sourceUrl: req.body.sourceUrl,
        sourceName: req.body.sourceName,
        manufacturer: req.body.manufacturer,
        year: req.body.year ? parseInt(req.body.year) : null,
        estimatedReleaseDate: req.body.estimatedReleaseDate || null,
        checklistUrl: req.body.checklistUrl,
        imageUrl: req.body.imageUrl,
        description: req.body.description,
        adminNotes: req.body.adminNotes,
        usedUrlMetadata: req.body.usedUrlMetadata === true,
      });
      res.status(201).json(created);
    } catch (error: any) {
      const msg = error?.message || 'Failed to create candidate';
      const isValidation = /required|already exists/i.test(msg);
      if (!isValidation) console.error('Set intel manual create error:', error);
      res.status(isValidation ? 400 : 500).json({ message: msg });
    }
  });

  // Review actions: update status (ignored/duplicate/needs_review/pending) and notes
  app.patch("/api/admin/set-intel/candidates/:id", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) return res.status(403).json({ message: 'Admin access required' });
      const id = parseInt(req.params.id);
      const allowedStatuses = ['pending', 'ignored', 'duplicate', 'needs_review'];
      const updates: any = { updatedAt: new Date() };
      if (req.body.status !== undefined) {
        if (!allowedStatuses.includes(req.body.status)) {
          return res.status(400).json({ message: `Status must be one of ${allowedStatuses.join(', ')} (use the approve endpoint to approve)` });
        }
        updates.status = req.body.status;
      }
      if (req.body.adminNotes !== undefined) updates.adminNotes = String(req.body.adminNotes).slice(0, 2000);
      const [row] = await db.update(upcomingSetCandidates).set(updates)
        .where(eq(upcomingSetCandidates.id, id)).returning();
      if (!row) return res.status(404).json({ message: 'Candidate not found' });
      res.json(row);
    } catch (error) {
      console.error('Set intel update error:', error);
      res.status(500).json({ message: 'Failed to update candidate' });
    }
  });

  // Approve a candidate into Upcoming Sets (with optional edits applied first)
  app.post("/api/admin/set-intel/candidates/:id/approve", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) return res.status(403).json({ message: 'Admin access required' });
      const id = parseInt(req.params.id);
      // Atomic approval: claim the candidate (conditional status transition),
      // create the upcoming set, and record its ID all in ONE transaction —
      // two concurrent approvals cannot create duplicate upcoming sets, and a
      // failure after creation rolls the claim back too.
      const result = await db.transaction(async (tx) => {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('upcoming-candidate-approval'))`);
        const [claimed] = await tx.update(upcomingSetCandidates)
          .set({ status: 'approved', adminNotes: req.body.adminNotes ?? undefined, updatedAt: new Date() })
          .where(and(eq(upcomingSetCandidates.id, id), ne(upcomingSetCandidates.status, 'approved')))
          .returning();
        if (!claimed) return null;

        const setName = String(req.body.setName || claimed.detectedSetName).trim();
        if (!setName) throw new Error('Set name cannot be empty');
        const duplicates = await tx.select().from(upcomingSetsTable).where(or(
          eq(upcomingSetsTable.sourceUrl, claimed.sourceUrl),
          sql`lower(trim(${upcomingSetsTable.setName})) = lower(trim(${setName}))`
        ));
        if (duplicates.length) throw new Error('This product already has an upcoming entry');
        if (req.body.dateConfidence === 'confirmed' && !req.body.releaseDateEstimated) throw new Error('Enter the verified release date to confirm it');
        const [created] = await tx.insert(upcomingSetsTable).values({
          setName,
          manufacturer: req.body.manufacturer ?? claimed.manufacturer,
          releaseDateEstimated: req.body.releaseDateEstimated ? centralReleaseDate(req.body.releaseDateEstimated) : claimed.estimatedReleaseDate,
          dateConfidence: req.body.dateConfidence === 'confirmed' ? 'confirmed' : 'estimated',
          keyHighlights: req.body.keyHighlights ?? claimed.description,
          checklistUrl: claimed.checklistUrl,
          sourceUrl: claimed.sourceUrl,
          thumbnailUrl: claimed.imageUrl,
          status: 'upcoming',
          isActive: true,
        }).returning();
        const [updated] = await tx.update(upcomingSetCandidates)
          .set({ approvedUpcomingSetId: created.id })
          .where(eq(upcomingSetCandidates.id, id)).returning();
        return { candidate: updated, upcomingSet: created };
      });
      if (!result) {
        const [existing] = await db.select().from(upcomingSetCandidates).where(eq(upcomingSetCandidates.id, id));
        return res.status(existing ? 400 : 404).json({ message: existing ? 'Already approved' : 'Candidate not found' });
      }
      res.json(result);
    } catch (error) {
      console.error('Set intel approve error:', error);
      res.status(500).json({ message: 'Failed to approve candidate' });
    }
  });

  // Stripe Subscription Routes
  app.post("/api/create-checkout-session", authenticateUser, async (req: any, res) => {
    try {
      const user = req.user;
      
      // Don't allow already subscribed users to create new sessions
      if (user.plan === 'SUPER_HERO' && user.subscriptionStatus === 'active') {
        return res.status(400).json({ message: "User already has an active subscription" });
      }

      // Guard against double-charging: if this email already has an active Stripe
      // subscription that just never got linked (missed webhook), link it and
      // upgrade instead of letting them pay a second time (July 2026 duplicate cluster).
      try {
        const existingCustomers = await stripe.customers.list({ email: user.email, limit: 5 });
        for (const customer of existingCustomers.data) {
          const subs = await stripe.subscriptions.list({ customer: customer.id, status: 'active', limit: 5 });
          if (subs.data.length) {
            await storage.updateUser(user.id, {
              plan: 'SUPER_HERO',
              subscriptionStatus: 'active',
              stripeCustomerId: customer.id,
              stripeSubscriptionId: subs.data[0].id,
            });
            console.log(`Checkout blocked: user ${user.id} already had active sub ${subs.data[0].id}; linked instead of re-charging`);
            return res.status(409).json({
              alreadySubscribed: true,
              message: "You already have an active subscription — your account has been upgraded. No new charge was made.",
            });
          }
        }
      } catch (guardErr) {
        // Never block checkout on a guard failure; worst case is the old behavior.
        console.error('Pre-checkout duplicate-subscription guard failed:', guardErr);
      }

      // Use the actual Stripe Price ID for Super Hero Plan ($5/month)
      const SUPER_HERO_PRICE_ID = 'price_1ShZCvHUwjq8stIzSBgrMa10';
      
      const session = await stripe.checkout.sessions.create({
        payment_method_types: ['card'],
        line_items: [
          {
            price: SUPER_HERO_PRICE_ID, // Use pre-defined Stripe price
            quantity: 1,
          },
        ],
        mode: 'subscription',
        allow_promotion_codes: true, // Enable promo codes at checkout
        success_url: `https://app.marvelcardvault.com/subscription-success?from_ios=true&session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${req.headers.origin}/subscription-cancelled`,
        // Redundant identification so the webhook can always link the payment:
        // session metadata, client_reference_id, AND metadata on the subscription
        // object itself (survives even if the checkout session is lost).
        client_reference_id: user.id.toString(),
        metadata: {
          userId: user.id.toString(),
          userEmail: user.email,
        },
        subscription_data: {
          metadata: {
            userId: user.id.toString(),
            userEmail: user.email,
          },
        },
      });

      res.json({ sessionId: session.id, url: session.url });
    } catch (error: any) {
      console.error('Error creating checkout session:', error);
      res.status(500).json({ message: 'Failed to create checkout session' });
    }
  });

  // Diagnostic endpoint to test if webhook route is reachable
  app.get('/api/stripe/webhook', (req, res) => {
    console.log('🔍 Stripe webhook route test (GET)');
    res.json({ status: 'ok', message: 'Stripe webhook route is reachable', timestamp: new Date().toISOString() });
  });
  
  app.get('/api/stripe-webhook', (req, res) => {
    console.log('🔍 Stripe webhook route test (GET)');
    res.json({ status: 'ok', message: 'Stripe webhook route is reachable', timestamp: new Date().toISOString() });
  });

  // Stripe webhook endpoint to handle successful payments.
  // Registered under BOTH paths: the Stripe dashboard has historically pointed at
  // /api/stripe/webhook, which only had a GET diagnostic — POSTs 404'd and payments
  // completed without the user ever being upgraded (July 2026 unlinked-sub cluster).
  app.post(['/api/stripe-webhook', '/api/stripe/webhook'], async (req, res) => {
    console.log(`🔔 Stripe webhook received at ${req.path}`);
    const sig = req.headers['stripe-signature'];
    let event;

    if (!sig) {
      console.error('❌ Webhook Error: Missing stripe-signature header');
      return res.status(400).send('Webhook Error: Missing signature');
    }

    if (!process.env.STRIPE_WEBHOOK_SECRET) {
      console.error('❌ Webhook Error: STRIPE_WEBHOOK_SECRET not configured');
      return res.status(500).send('Webhook Error: Server configuration issue');
    }

    try {
      event = stripe.webhooks.constructEvent(req.body, sig as string, process.env.STRIPE_WEBHOOK_SECRET);
      console.log(`✅ Webhook verified - Event type: ${event.type}`);
    } catch (err: any) {
      console.error('❌ Webhook signature verification failed:', err.message);
      return res.status(400).send(`Webhook Error: ${err.message}`);
    }

    try {
      switch (event.type) {
        case 'checkout.session.completed':
          const session = event.data.object as Stripe.Checkout.Session;
          const userId = parseInt(session.metadata?.userId || '0');
          
          // Check if this is a marketplace purchase
          if (session.metadata?.type === 'marketplace_purchase') {
            // Handle marketplace payment confirmation directly (no HTTP call for reliability)
            try {
              const { orders, listings, userCollections, notifications } = await import('../shared/schema');
              const { eq } = await import('drizzle-orm');
              
              const order = await db.select().from(orders)
                .where(eq(orders.stripeCheckoutSessionId, session.id))
                .limit(1);
              
              if (order.length) {
                // Race condition protection: check if item already sold
                const listing = await db.select().from(listings).where(eq(listings.id, order[0].listingId)).limit(1);
                if (listing.length && listing[0].status === 'sold') {
                  console.log(`Race condition: Item already sold, refunding order ${order[0].orderNumber}`);
                  if (session.payment_intent) {
                    try {
                      await stripe.refunds.create({ payment_intent: session.payment_intent as string });
                      console.log(`Refund issued for payment intent ${session.payment_intent}`);
                    } catch (refundErr) {
                      console.error('Failed to issue refund:', refundErr);
                    }
                  }
                  await db.update(orders).set({
                    status: 'cancelled',
                    paymentStatus: 'refunded',
                    updatedAt: new Date(),
                  }).where(eq(orders.id, order[0].id));
                } else {
                  // Normal flow: update order and mark as sold
                  let shippingAddress = order[0].shippingAddress;
                  if (session.shipping_details?.address) {
                    const addr = session.shipping_details.address;
                    shippingAddress = JSON.stringify({
                      name: session.shipping_details.name || '',
                      street1: addr.line1 || '',
                      street2: addr.line2 || '',
                      city: addr.city || '',
                      state: addr.state || '',
                      zip: addr.postal_code || '',
                      country: addr.country || 'US',
                    });
                  }
                  
                  await db.update(orders).set({
                    status: 'needs_shipping',
                    paymentStatus: 'succeeded',
                    stripePaymentIntentId: session.payment_intent as string,
                    shippingAddress,
                    updatedAt: new Date(),
                  }).where(eq(orders.id, order[0].id));
                  
                  if (listing.length) {
                    await db.update(listings).set({ quantityAvailable: 0, status: 'sold', updatedAt: new Date() }).where(eq(listings.id, order[0].listingId));
                    if (listing[0].userCollectionId) {
                      await db.update(userCollections).set({ isForSale: false }).where(eq(userCollections.id, listing[0].userCollectionId));
                    }
                  }
                  
                  await db.insert(notifications).values({
                    userId: order[0].sellerId,
                    type: 'sale_made',
                    title: 'You made a sale!',
                    message: `Order #${order[0].orderNumber} is ready to ship.`,
                    data: JSON.stringify({ orderId: order[0].id, orderNumber: order[0].orderNumber, total: order[0].total }),
                    isRead: false,
                  });
                  console.log(`✅ Marketplace payment confirmed for order ${order[0].orderNumber}`);
                }
              }
            } catch (err) {
              console.error('Failed to confirm marketplace payment:', err);
            }
          } else if (session.mode === 'subscription' && session.subscription) {
            // Resolve the user robustly: metadata userId → client_reference_id → customer email.
            // A completed subscription payment must NEVER be silently dropped.
            let resolvedUserId = userId || parseInt(session.client_reference_id || '0');
            let resolvedVia = userId ? 'metadata' : (resolvedUserId ? 'client_reference_id' : '');
            if (!resolvedUserId) {
              const email = session.customer_details?.email || session.metadata?.userEmail;
              if (email) {
                const byEmail = await storage.getUserByEmail(email);
                if (byEmail) {
                  resolvedUserId = byEmail.id;
                  resolvedVia = `email match (${email})`;
                }
              }
            }
            if (!resolvedUserId) {
              console.error(`Stripe subscription ${session.subscription} completed but could not be linked to a user (customer ${session.customer})`);
              try {
                await sendEmail(
                  'josh@marvelcardvault.com',
                  '🚨 Stripe payment completed but NOT linked to any account',
                  `<p>A subscription checkout completed but no user account could be identified. This payer is stuck on the free plan until fixed.</p>
                   <ul>
                     <li><strong>Subscription:</strong> ${session.subscription}</li>
                     <li><strong>Stripe Customer:</strong> ${session.customer}</li>
                     <li><strong>Checkout email:</strong> ${session.customer_details?.email || 'unknown'}</li>
                     <li><strong>Session:</strong> ${session.id}</li>
                   </ul>
                   <p>The daily Stripe reconciliation will also keep flagging this until it is linked.</p>`
                );
              } catch (notifyErr) {
                console.error('Failed to send unlinked-subscription alert:', notifyErr);
              }
              break;
            }
            const linkUserId = resolvedUserId;
            console.log(`Linking subscription ${session.subscription} to user ${linkUserId} via ${resolvedVia}`);
            const checkoutSubscription = await stripe.subscriptions.retrieve(session.subscription as string);
            if (!['active', 'trialing'].includes(checkoutSubscription.status) || checkoutSubscription.cancel_at_period_end || checkoutSubscription.cancel_at) {
              console.log(`Checkout ${session.id} is no longer an active renewing subscription; not granting access`);
              break;
            }
            const transition = await recordSubscriptionTransition({
              provider: 'stripe',
              providerEventId: event.id,
              userId: linkUserId,
              type: 'activated',
              status: 'paying',
              reason: 'Stripe checkout completed and subscription verified active',
              occurredAt: new Date(event.created * 1000),
            });
            if (!transition.applied) break;
            // Update user to Super Hero plan
            await storage.updateUser(linkUserId, {
              plan: 'SUPER_HERO',
              subscriptionStatus: 'active',
              stripeCustomerId: session.customer as string,
              stripeSubscriptionId: session.subscription as string
            });
            console.log(`User ${linkUserId} upgraded to Super Hero plan`);
            try {
              const upgradedUser = await storage.getUser(linkUserId);
              await sendEmail(
                'josh@marvelcardvault.com',
                '🎉 New Super Hero Subscriber!',
                `<p>A user just upgraded to Super Hero via <strong>Stripe (web/Android)</strong>.</p>
                 <ul>
                   <li><strong>User ID:</strong> ${linkUserId}${resolvedVia !== 'metadata' ? ` (linked via ${resolvedVia})` : ''}</li>
                   <li><strong>Name:</strong> ${upgradedUser?.displayName || upgradedUser?.username || 'Unknown'}</li>
                   <li><strong>Email:</strong> ${upgradedUser?.email || 'Unknown'}</li>
                   <li><strong>Stripe Customer:</strong> ${session.customer}</li>
                 </ul>`
              );
            } catch (notifyErr) {
              console.error('Failed to send upgrade notification email:', notifyErr);
            }
          }
          break;

        case 'checkout.session.expired':
          const expiredSession = event.data.object as Stripe.Checkout.Session;
          // Handle expired marketplace checkout sessions
          if (expiredSession.metadata?.type === 'marketplace_purchase') {
            const collectionItemId = parseInt(expiredSession.metadata.collectionItemId || '0');
            if (collectionItemId) {
              // Release the reservation
              try {
                const { listings, orders, userCollections } = await import('../shared/schema');
                const { eq, and } = await import('drizzle-orm');
                
                // Find and cancel the pending order
                const pendingOrder = await db
                  .select({ order: orders, listing: listings })
                  .from(orders)
                  .innerJoin(listings, eq(orders.listingId, listings.id))
                  .where(and(
                    eq(orders.stripeCheckoutSessionId, expiredSession.id),
                    eq(orders.status, 'payment_pending')
                  ))
                  .limit(1);
                
                if (pendingOrder.length) {
                  await db.update(orders).set({
                    status: 'cancelled',
                    paymentStatus: 'expired',
                    updatedAt: new Date(),
                  }).where(eq(orders.id, pendingOrder[0].order.id));
                  
                  await db.update(listings).set({
                    status: 'active',
                    quantityAvailable: 1,
                    updatedAt: new Date(),
                  }).where(eq(listings.id, pendingOrder[0].listing.id));
                  
                  await db.update(userCollections).set({
                    isForSale: true,
                  }).where(eq(userCollections.id, collectionItemId));
                  
                  console.log(`Released expired reservation for collection item ${collectionItemId}`);
                }
              } catch (err) {
                console.error('Failed to release expired reservation:', err);
              }
            }
          }
          break;

        case 'customer.subscription.deleted':
          const subscription = event.data.object as Stripe.Subscription;
          // Named so it does not shadow the `users` table used by db.update below.
          const allStripeUsers = await storage.getAllUsers();
          const subscribedUser = allStripeUsers.find(u => u.stripeSubscriptionId === subscription.id);
          
          if (subscribedUser) {
            const endedByDecline = await stripeRecoveryEndedByDecline(subscription.id);
            const transition = await recordSubscriptionTransition({
              provider: 'stripe',
              providerEventId: event.id,
              userId: subscribedUser.id,
              type: 'canceled',
              status: endedByDecline ? 'churned_declined' : 'churned_canceled',
              reason: endedByDecline
                ? 'Stripe payment recovery ended without payment'
                : `Stripe subscription ended (${subscription.cancellation_details?.reason || subscription.status})`,
              occurredAt: new Date(event.created * 1000),
            });
            if (!transition.applied) break;
            await stopStripeRecovery(subscription.id, 'canceled');
            const apple = subscribedUser.firebaseUid
              ? await verifyRcEntitlement(subscribedUser.firebaseUid)
              : { ok: true, entitlement: null };
            if (!apple.ok) throw new Error(`Could not verify Apple access before Stripe downgrade: ${(apple as any).error}`);
            if (apple.entitlement) {
              // The Stripe subscription is authoritatively deleted. Remove only
              // that exact stale link while preserving Apple-backed access.
              await db.update(users).set({
                plan: 'SUPER_HERO',
                subscriptionStatus: 'active',
                stripeSubscriptionId: null,
              }).where(and(
                eq(users.id, subscribedUser.id),
                eq(users.stripeSubscriptionId, subscription.id),
              ));
              invalidateUserById(subscribedUser.id);
              await recordSubscriptionTransition({
                provider: 'apple',
                providerEventId: `cross-provider:${event.id}`,
                userId: subscribedUser.id,
                type: 'active',
                status: 'paying',
                reason: 'Active Apple entitlement verified when Stripe subscription ended',
                occurredAt: new Date(event.created * 1000),
              });
              console.log(`User ${subscribedUser.id} has a live Apple entitlement, skipping Stripe downgrade`);
            } else if (hasComplimentaryAccess(subscribedUser)) {
              // The ended Stripe subscription is already recorded in Subscription
              // Truth. Remove only that exact stale link; intentional
              // complimentary access is never downgraded automatically.
              await db.update(users).set({
                plan: 'SUPER_HERO',
                subscriptionStatus: 'active',
                stripeSubscriptionId: null,
              }).where(and(
                eq(users.id, subscribedUser.id),
                eq(users.stripeSubscriptionId, subscription.id),
              ));
              invalidateUserById(subscribedUser.id);
              console.log(`User ${subscribedUser.id} kept on Super Hero (complimentary access); Stripe subscription ended`);
            } else {
              await storage.updateUser(subscribedUser.id, {
                plan: 'SIDE_KICK',
                subscriptionStatus: 'cancelled',
                stripeSubscriptionId: null
              });
              console.log(`User ${subscribedUser.id} downgraded to Side Kick plan`);
              // Lifecycle v3: cancellation email (draft-gated, prod-only,
              // once per user, respects opt-in). Fire-and-forget.
              import('./jobs/lifecycleEmails').then(m =>
                m.sendSubscriptionCancelledEmail({
                  id: subscribedUser.id,
                  email: subscribedUser.email,
                  displayName: subscribedUser.displayName,
                })
              ).catch(err => console.error('Cancellation email hook failed:', err));
            }
          }
          break;

        case 'customer.subscription.updated': {
          const payload = event.data.object as Stripe.Subscription;
          const allUsers = await storage.getAllUsers();
          const owner = allUsers.find(u => u.stripeSubscriptionId === payload.id);
          if (!owner) break;
          // Webhooks can arrive out of order (and Stripe timestamps are only
          // second precision), so side effects use the authoritative object.
          const changed = await stripe.subscriptions.retrieve(payload.id);
          if (changed.cancel_at_period_end || changed.cancel_at) {
            if (
              !changed.cancel_at_period_end
              && await isStripeRecoveryDeadline(changed.id, changed.cancel_at)
            ) {
              console.log(`Subscription ${changed.id} cancel_at is the recovery deadline; recovery remains active`);
              break;
            }
            // A requested cancellation immediately stops application recovery,
            // while Stripe keeps already-paid access through the period end.
            const transition = await recordSubscriptionTransition({
              provider: 'stripe',
              providerEventId: event.id,
              userId: owner.id,
              type: 'cancellation_scheduled',
              status: 'cancellation_scheduled',
              reason: 'Stripe cancellation scheduled; no further recovery attempts',
              occurredAt: new Date(event.created * 1000),
            });
            if (!transition.applied) break;
            await stopStripeRecovery(changed.id, 'canceled');
          } else if (changed.status === 'active' || changed.status === 'trialing') {
            await recordSubscriptionTransition({
              provider: 'stripe',
              providerEventId: event.id,
              userId: owner.id,
              type: 'active',
              status: 'paying',
              reason: `Stripe subscription is ${changed.status}`,
              occurredAt: new Date(event.created * 1000),
            });
          }
          break;
        }

        case 'invoice.paid':
        case 'invoice.payment_succeeded': {
          const paidInvoice = event.data.object as Stripe.Invoice;
          const rawSub = (paidInvoice as any).parent?.subscription_details?.subscription
            ?? (paidInvoice as any).subscription;
          const subId = typeof rawSub === 'string' ? rawSub : rawSub?.id;
          if (!subId) break;
          const allUsers = await storage.getAllUsers();
          const owner = allUsers.find(u => u.stripeSubscriptionId === subId);
          if (!owner) break;
          await finalizePaidStripeRecovery({
            invoiceId: paidInvoice.id!,
            subscriptionId: subId,
            stripeClient: stripe,
            mutateBilling: process.env.NODE_ENV === 'production',
          });
          if (await hasActiveStripeRecovery(subId)) {
            console.log(`invoice.paid ${paidInvoice.id}: another invoice still owns recovery for ${subId}`);
            break;
          }
          await recordSubscriptionTransition({
            provider: 'stripe',
            providerEventId: event.id,
            userId: owner.id,
            type: 'payment_recovered',
            status: 'paying',
            reason: 'Stripe invoice paid',
            occurredAt: new Date(event.created * 1000),
          });
          break;
        }

        case 'invoice.payment_failed': {
          const invoice = event.data.object as Stripe.Invoice;
          const rawSub = (invoice as any).parent?.subscription_details?.subscription
            ?? (invoice as any).subscription;
          const invoiceSubId: string | null =
            typeof rawSub === 'string' ? rawSub : rawSub?.id ?? null;
          if (!invoiceSubId || !invoice.id) {
            console.log('invoice.payment_failed without subscription — ignoring (not a Super Hero billing issue)');
            break;
          }
          const allUsers = await storage.getAllUsers();
          const billedUser = allUsers.find(u => u.stripeSubscriptionId === invoiceSubId);
          if (!billedUser) {
            console.log(`invoice.payment_failed: no user exactly mapped to subscription ${invoiceSubId}`);
            break;
          }
          const failedAt = new Date(event.created * 1000);
          const result = await processStripePaymentFailure({
            eventId: event.id,
            occurredAt: failedAt,
            invoiceId: invoice.id,
            subscriptionId: invoiceSubId,
            userId: billedUser.id,
            stripeClient: stripe,
            mutateBilling: process.env.NODE_ENV === 'production',
          });
          if (result.ignored) break;
          // Critical failures above propagate to the outer webhook catch and
          // return 500, so Stripe redelivers. Only email remains best-effort.
          import('./jobs/lifecycleEmails').then(m =>
            m.sendPaymentFailedEmail({
              id: billedUser.id,
              email: billedUser.email,
              displayName: billedUser.displayName,
            }, invoice.id!)
          ).catch(err => console.error('Payment-failed email hook failed:', err));
          break;
        }

        default:
          console.log(`Unhandled event type ${event.type}`);
      }

      res.json({ received: true });
    } catch (error) {
      console.error('Error processing webhook:', error);
      res.status(500).json({ message: 'Webhook processing failed' });
    }
  });

  // Get current subscription status
  app.get("/api/subscription-status", authenticateUser, async (req: any, res) => {
    try {
      const user = req.user;
      res.json({
        plan: user.plan,
        subscriptionStatus: user.subscriptionStatus,
        stripeCustomerId: user.stripeCustomerId,
        stripeSubscriptionId: user.stripeSubscriptionId
      });
    } catch (error) {
      res.status(500).json({ message: "Failed to fetch subscription status" });
    }
  });

  // Verify checkout session and upgrade user (fallback if webhook fails)
  app.post("/api/verify-checkout-session", authenticateUser, async (req: any, res) => {
    try {
      const { sessionId } = req.body;
      const user = req.user;
      
      if (!sessionId) {
        return res.status(400).json({ message: "Session ID is required" });
      }

      // Check if user is already upgraded
      if (user.plan === 'SUPER_HERO' && user.subscriptionStatus === 'active') {
        console.log(`User ${user.id} already upgraded to SUPER_HERO`);
        return res.json({ 
          success: true, 
          message: "Already upgraded",
          plan: user.plan,
          subscriptionStatus: user.subscriptionStatus
        });
      }

      // Retrieve the checkout session from Stripe
      const session = await stripe.checkout.sessions.retrieve(sessionId);
      
      // Verify the session belongs to this user
      if (session.metadata?.userId !== user.id.toString()) {
        console.error(`Session ${sessionId} userId mismatch: expected ${user.id}, got ${session.metadata?.userId}`);
        return res.status(403).json({ message: "Session does not belong to this user" });
      }

      // Check if payment was successful
      if (session.payment_status !== 'paid') {
        console.log(`Session ${sessionId} payment status: ${session.payment_status}`);
        return res.status(400).json({ message: "Payment not completed", paymentStatus: session.payment_status });
      }

      // Upgrade the user to Super Hero plan
      const updatedUser = await storage.updateUser(user.id, {
        plan: 'SUPER_HERO',
        subscriptionStatus: 'active',
        stripeCustomerId: session.customer as string,
        stripeSubscriptionId: session.subscription as string
      });

      console.log(`User ${user.id} upgraded to Super Hero via verify-checkout-session fallback`);

      try {
        await sendEmail(
          'josh@marvelcardvault.com',
          '🎉 New Super Hero Subscriber!',
          `<p>A user just upgraded to Super Hero via <strong>Stripe (web/Android) — session verify fallback</strong>.</p>
           <ul>
             <li><strong>User ID:</strong> ${user.id}</li>
             <li><strong>Name:</strong> ${updatedUser?.displayName || updatedUser?.username || 'Unknown'}</li>
             <li><strong>Email:</strong> ${updatedUser?.email || 'Unknown'}</li>
             <li><strong>Stripe Customer:</strong> ${session.customer}</li>
           </ul>`
        );
      } catch (notifyErr) {
        console.error('Failed to send upgrade notification email:', notifyErr);
      }

      res.json({ 
        success: true, 
        message: "Successfully upgraded to Super Hero!",
        plan: 'SUPER_HERO',
        subscriptionStatus: 'active'
      });
    } catch (error: any) {
      console.error('Error verifying checkout session:', error);
      res.status(500).json({ message: 'Failed to verify checkout session', error: error.message });
    }
  });

  // Self-service subscription restore: looks up user's email in Stripe and upgrades if active sub found.
  // Catches missed webhooks (e.g. Android external-browser flow, server downtime during checkout).
  app.post("/api/restore-subscription", authenticateUser, async (req: any, res) => {
    try {
      const user = req.user;

      if (user.plan === 'SUPER_HERO' && user.subscriptionStatus === 'active') {
        return res.json({ success: true, message: "Already upgraded", plan: user.plan });
      }

      const customers = await stripe.customers.list({ email: user.email, limit: 5 });

      if (!customers.data.length) {
        return res.status(404).json({ message: "No payment account found for this email. If you paid with a different email, contact support." });
      }

      let activeSub: Stripe.Subscription | null = null;
      let foundCustomerId: string | null = null;

      for (const statuses of [['active'], ['trialing'], ['past_due']] as const) {
        for (const customer of customers.data) {
          const subs = await stripe.subscriptions.list({ customer: customer.id, status: statuses[0] as any, limit: 5 });
          if (subs.data.length) {
            activeSub = subs.data[0];
            foundCustomerId = customer.id;
            break;
          }
        }
        if (activeSub) break;
      }

      if (!activeSub || !foundCustomerId) {
        return res.status(404).json({ message: "No active subscription found for this account. If you believe this is an error, contact support." });
      }

      const updatedUser = await storage.updateUser(user.id, {
        plan: 'SUPER_HERO',
        subscriptionStatus: 'active',
        stripeCustomerId: foundCustomerId,
        stripeSubscriptionId: activeSub.id,
      });

      console.log(`User ${user.id} restored to Super Hero via restore-subscription (sub: ${activeSub.id})`);

      try {
        await sendEmail(
          'josh@marvelcardvault.com',
          '🔄 Subscription Restored (Missed Webhook)',
          `<p>A user restored their subscription via the self-service restore button — indicates a missed webhook.</p>
           <ul>
             <li><strong>User ID:</strong> ${user.id}</li>
             <li><strong>Email:</strong> ${user.email}</li>
             <li><strong>Username:</strong> ${updatedUser?.username || 'Unknown'}</li>
             <li><strong>Stripe Customer:</strong> ${foundCustomerId}</li>
             <li><strong>Subscription:</strong> ${activeSub.id}</li>
             <li><strong>Sub Status:</strong> ${activeSub.status}</li>
           </ul>`
        );
      } catch (notifyErr) {
        console.error('Failed to send restore notification email:', notifyErr);
      }

      return res.json({ success: true, message: "Subscription restored successfully!", plan: 'SUPER_HERO' });
    } catch (error: any) {
      console.error('Restore subscription error:', error);
      res.status(500).json({ message: "Failed to restore subscription" });
    }
  });

  app.post("/api/apple-iap/verify", authenticateUser, async (req: any, res) => {
    try {
      const { receiptData, userId } = req.body;
      const user = req.user;

      if (!receiptData) {
        return res.status(400).json({ success: false, message: "Receipt data is required" });
      }

      if (userId && userId !== user.id) {
        return res.status(403).json({ success: false, message: "User ID mismatch" });
      }

      const sharedSecret = process.env.APPLE_SHARED_SECRET;
      if (!sharedSecret) {
        console.error('APPLE_SHARED_SECRET not configured');
        return res.status(500).json({ success: false, message: "Server configuration error" });
      }

      const verifyPayload = {
        "receipt-data": receiptData,
        "password": sharedSecret,
        "exclude-old-transactions": true
      };

      let appleResponse = await fetch("https://buy.itunes.apple.com/verifyReceipt", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(verifyPayload),
      });
      let appleData = await appleResponse.json();

      if (appleData.status === 21007) {
        appleResponse = await fetch("https://sandbox.itunes.apple.com/verifyReceipt", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(verifyPayload),
        });
        appleData = await appleResponse.json();
      }

      if (appleData.status !== 0) {
        console.error(`Apple receipt verification failed with status: ${appleData.status}`);
        return res.status(400).json({ success: false, message: "Receipt verification failed" });
      }

      const latestReceiptInfo = appleData.latest_receipt_info;
      if (!latestReceiptInfo || latestReceiptInfo.length === 0) {
        return res.status(400).json({ success: false, message: "No subscription found in receipt" });
      }

      const activeSubscription = latestReceiptInfo.find((receipt: any) => {
        const expiresDate = new Date(parseInt(receipt.expires_date_ms));
        return receipt.product_id === 'MCV_Apple_Superhero' && expiresDate > new Date();
      });

      if (!activeSubscription) {
        return res.status(400).json({ success: false, message: "No active subscription found" });
      }

      const originalTransactionId = activeSubscription.original_transaction_id;

      const [existingOwner] = await db.select()
        .from(users)
        .where(and(
          eq(users.appleOriginalTransactionId, originalTransactionId),
          ne(users.id, user.id)
        ))
        .limit(1);
      if (existingOwner) {
        console.error(`Apple transaction ${originalTransactionId} already belongs to user ${existingOwner.id}, rejecting for user ${user.id}`);
        return res.status(400).json({ success: false, message: "This subscription is already linked to another account" });
      }

      await storage.updateUser(user.id, {
        plan: 'SUPER_HERO',
        subscriptionStatus: 'active',
        appleOriginalTransactionId: originalTransactionId,
      });

      console.log(`User ${user.id} upgraded to Super Hero via Apple IAP (txn: ${originalTransactionId})`);

      res.json({
        success: true,
        plan: 'SUPER_HERO',
        message: "Subscription activated successfully",
      });
    } catch (error: any) {
      console.error('Apple IAP verification error:', error);
      res.status(500).json({ success: false, message: "Failed to verify purchase" });
    }
  });

  // ── RevenueCat failure alert tracker ─────────────────────────────────────
  const _rcFailures: { ts: number }[] = [];
  const RC_ALERT_WINDOW_MS = 10 * 60 * 1000; // 10 minutes
  const RC_ALERT_THRESHOLD = 3;
  let _rcAlertSentAt = 0;

  async function trackRcFailure() {
    const now = Date.now();
    _rcFailures.push({ ts: now });
    // Prune old entries outside the window
    const cutoff = now - RC_ALERT_WINDOW_MS;
    while (_rcFailures.length && _rcFailures[0].ts < cutoff) _rcFailures.shift();

    if (_rcFailures.length >= RC_ALERT_THRESHOLD && now - _rcAlertSentAt > RC_ALERT_WINDOW_MS) {
      _rcAlertSentAt = now;
      try {
        await sendEmail(
          'josh@marvelcardvault.com',
          '🚨 RevenueCat Activation Failures — iOS Upgrades Broken',
          `<p><strong>Alert:</strong> The RevenueCat subscription verification endpoint has failed ${_rcFailures.length} times in the last 10 minutes.</p>
           <p>iOS users who purchase Super Hero are <strong>not being upgraded</strong>. This likely means the <code>REVENUECAT_SECRET_KEY</code> is invalid or the RevenueCat API is down.</p>
           <p><strong>Action required:</strong> Check the <code>REVENUECAT_SECRET_KEY</code> secret in Replit and verify it matches the Secret API key in the RevenueCat dashboard (Project Settings → API Keys).</p>
           <p>Check server logs for <code>[RevenueCat] subscriber lookup failed</code> errors.</p>`
        );
        console.error(`[RevenueCat] ALERT EMAIL SENT — ${_rcFailures.length} failures in 10 min window`);
      } catch (alertErr) {
        console.error('[RevenueCat] Failed to send alert email:', alertErr);
      }
    }
  }

  // RevenueCat: activate SUPER_HERO after a successful iOS in-app purchase.
  // Server verifies the "super_hero" entitlement directly with RevenueCat's
  // REST API before writing to the database — the client is never trusted alone.
  app.post("/api/revenuecat/activate", authenticateUser, async (req: any, res) => {
    try {
      const user = req.user;

      if (user.plan === 'SUPER_HERO' && user.subscriptionStatus === 'active') {
        return res.json({ success: true, plan: 'SUPER_HERO', message: 'Already active' });
      }

      // ── Server-side entitlement check ─────────────────────────────────────
      const rcSecretKey = process.env.REVENUECAT_SECRET_KEY;
      if (!rcSecretKey) {
        console.error('[RevenueCat] REVENUECAT_SECRET_KEY env var is not set');
        return res.status(500).json({ success: false, message: 'Server configuration error' });
      }

      // The RC app user ID is the Firebase UID passed to Purchases.logIn() on the client
      const appUserId = user.firebaseUid;
      if (!appUserId) {
        return res.status(400).json({ success: false, message: 'Missing user identifier' });
      }

      const rcRes = await fetch(
        `https://api.revenuecat.com/v1/subscribers/${encodeURIComponent(appUserId)}`,
        {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${rcSecretKey}`,
            'Content-Type': 'application/json',
            // NOTE: Do NOT include X-Platform here — RC v1 REST API treats that
            // header as a signal that the caller is a mobile client and rejects
            // secret keys with error 7243. Server-side calls omit it entirely.
          },
        }
      );

      if (!rcRes.ok) {
        console.error(`[RevenueCat] subscriber lookup failed for user ${user.id}: HTTP ${rcRes.status}`);
        await trackRcFailure();
        return res.status(402).json({ success: false, message: 'Could not verify purchase with RevenueCat' });
      }

      const rcData = await rcRes.json();
      const entitlement = rcData?.subscriber?.entitlements?.super_hero;

      if (!entitlement) {
        console.warn(`[RevenueCat] No super_hero entitlement for user ${user.id} (RC id: ${appUserId})`);
        return res.status(402).json({ success: false, message: 'No active Super Hero subscription found. Please complete the purchase first.' });
      }

      // expires_date is null for lifetime entitlements; otherwise must be in the future
      const isActive = !entitlement.expires_date || new Date(entitlement.expires_date) > new Date();
      if (!isActive) {
        console.warn(`[RevenueCat] Entitlement expired for user ${user.id}: ${entitlement.expires_date}`);
        return res.status(402).json({ success: false, message: 'Super Hero subscription has expired' });
      }

      // ── Entitlement confirmed — write to database ─────────────────────────
      await storage.updateUser(user.id, {
        plan: 'SUPER_HERO',
        subscriptionStatus: 'active',
      });

      console.log(`[RevenueCat] Verified and activated SUPER_HERO for user ${user.id} (RC id: ${appUserId}, product: ${entitlement.product_identifier})`);

      try {
        await sendEmail(
          'josh@marvelcardvault.com',
          '🎉 New Super Hero Subscriber!',
          `<p>A user just upgraded to Super Hero via <strong>iOS App Store (RevenueCat)</strong>.</p>
           <ul>
             <li><strong>User ID:</strong> ${user.id}</li>
             <li><strong>Name:</strong> ${user.displayName || user.username || 'Unknown'}</li>
             <li><strong>Email:</strong> ${user.email || 'Unknown'}</li>
             <li><strong>Product:</strong> ${entitlement.product_identifier}</li>
           </ul>`
        );
      } catch (notifyErr) {
        console.error('[RevenueCat] Failed to send upgrade notification email:', notifyErr);
      }

      return res.json({ success: true, plan: 'SUPER_HERO' });
    } catch (error: any) {
      console.error('[RevenueCat] activate error:', error);
      return res.status(500).json({ success: false, message: 'Failed to activate subscription' });
    }
  });

  // RevenueCat server-to-server webhook. This is the primary, client-independent
  // path that guarantees iOS purchases/renewals upgrade the account even if the
  // in-app activate call is missed (app closed, network drop, etc.).
  //
  // Security: RevenueCat sends the Authorization header value configured in the
  // dashboard. If REVENUECAT_WEBHOOK_SECRET is set we require it to match. As
  // defense in depth we ALSO re-verify the entitlement against RevenueCat's REST
  // API using our secret key before granting — so no caller can self-grant
  // SUPER_HERO without an actual RevenueCat entitlement.
  app.post("/api/revenuecat/webhook", async (req: any, res) => {
    try {
      const expected = process.env.REVENUECAT_WEBHOOK_SECRET;
      if (expected) {
        const auth = req.headers['authorization'];
        if (auth !== expected && auth !== `Bearer ${expected}`) {
          console.warn('[RevenueCat Webhook] Rejected: bad Authorization header');
          return res.status(401).json({ message: 'Unauthorized' });
        }
      } else if (process.env.NODE_ENV === 'production') {
        // Never process billing state changes from an unauthenticated caller in prod.
        console.error('[RevenueCat Webhook] REVENUECAT_WEBHOOK_SECRET not set — rejecting in production');
        return res.status(503).json({ message: 'Webhook not configured' });
      } else {
        console.warn('[RevenueCat Webhook] REVENUECAT_WEBHOOK_SECRET not set (dev) — relying on REST re-verification only');
      }

      const event = req.body?.event;
      if (!event || !event.type) return res.status(200).json({ received: true, note: 'no event' });

      // Collect every id RC might use to reference the buyer.
      const ids: string[] = [event.app_user_id, event.original_app_user_id, ...(event.aliases || [])]
        .filter((v: any) => typeof v === 'string' && v && !v.startsWith('$RCAnonymousID:'));

      let user: any = null;
      for (const id of ids) {
        user = await storage.getUserByFirebaseUid(id);
        if (user) break;
      }
      if (!user) {
        console.warn(`[RevenueCat Webhook] ${event.type}: no matching user for ids ${JSON.stringify(ids)}`);
        return res.status(200).json({ received: true, note: 'no matching user' });
      }

      const grantTypes = ['INITIAL_PURCHASE', 'NON_RENEWING_PURCHASE', 'RENEWAL', 'PRODUCT_CHANGE', 'UNCANCELLATION', 'SUBSCRIPTION_EXTENDED'];
      const revokeTypes = ['EXPIRATION', 'SUBSCRIPTION_PAUSED'];
      const rcEventId = String(event.id || `${event.type}:${event.original_transaction_id || event.transaction_id || event.app_user_id}:${event.event_timestamp_ms || event.purchased_at_ms || 0}`);
      const rcOccurredAt = new Date(Number(event.event_timestamp_ms || event.purchased_at_ms || Date.now()));
      let truthStatus: import('./services/subscriptionTruth').SubscriptionTruthStatus | null = null;
      let truthType = event.type.toLowerCase();
      let truthReason = `RevenueCat ${event.type}`;
      let truthRecoveryEndsAt: Date | null = null;
      let grantMembership = false;
      let revokeMembership = false;

      if (grantTypes.includes(event.type)) {
        // Re-verify entitlement is actually active before granting.
        const verify = await verifyRcEntitlement(user.firebaseUid);
        if (!verify.ok) {
          // Transient RC failure — return 500 so RC retries later. Never guess.
          console.error(`[RevenueCat Webhook] ${event.type}: RC lookup failed for user ${user.id} (${verify.error}); asking RC to retry`);
          return res.status(500).json({ message: 'Verification temporarily unavailable' });
        }
        if (verify.entitlement) {
          truthStatus = 'paying';
          truthReason = 'Active Apple entitlement verified by RevenueCat';
          grantMembership = true;
        } else {
          console.warn(`[RevenueCat Webhook] ${event.type}: no active entitlement for user ${user.id} — no change`);
        }
      } else if (revokeTypes.includes(event.type)) {
        const verify = await verifyRcEntitlement(user.firebaseUid);
        if (!verify.ok) {
          // Transient RC failure — must NOT downgrade on a failed lookup. Retry later.
          console.error(`[RevenueCat Webhook] ${event.type}: RC lookup failed for user ${user.id} (${verify.error}); asking RC to retry`);
          return res.status(500).json({ message: 'Verification temporarily unavailable' });
        }
        // Only downgrade when RC confirms no active entitlement AND the user isn't on
        // a Stripe subscription (cross-platform: never let one platform revoke the other).
        if (!verify.entitlement) {
          truthStatus = event.type === 'EXPIRATION' && event.expiration_reason === 'BILLING_ERROR'
            ? 'churned_declined'
            : 'churned_canceled';
          truthReason = event.type === 'EXPIRATION'
            ? `Apple entitlement expired (${event.expiration_reason || 'expired'})`
            : 'Apple subscription paused';
        }
        const stripeStillActive = !verify.entitlement
          ? await stripeSubscriptionCurrentlyGrantsAccess(user.stripeSubscriptionId)
          : false;
        if (!verify.entitlement && !stripeStillActive) {
          revokeMembership = true;
        } else {
          console.log(`[RevenueCat Webhook] ${event.type}: kept user ${user.id} (still entitled or has live Stripe access)`);
        }
      } else if (event.type === 'CANCELLATION') {
        // App Store cancellation means "will not renew", not immediate loss of
        // already-paid access. Apple/RevenueCat own all billing and recovery.
        truthStatus = 'cancellation_scheduled';
        truthReason = 'Apple renewal canceled; access remains through paid expiry';
      } else if (event.type === 'BILLING_ISSUE') {
        truthStatus = 'payment_declined';
        truthReason = 'Apple billing issue; recovery is managed by Apple';
        truthRecoveryEndsAt = event.expiration_at_ms ? new Date(Number(event.expiration_at_ms)) : null;
      } else {
        // CANCELLATION (will not renew but still active), BILLING_ISSUE, TRANSFER, etc. — no plan change here.
        console.log(`[RevenueCat Webhook] ${event.type}: no plan change for user ${user.id}`);
      }

      if (truthStatus) {
        const transition = await recordSubscriptionTransition({
          provider: 'apple',
          providerEventId: rcEventId,
          userId: user.id,
          type: truthType,
          status: truthStatus,
          reason: truthReason,
          occurredAt: rcOccurredAt,
          recoveryEndsAt: truthRecoveryEndsAt,
        });
        if (!transition.applied) {
          return res.status(200).json({ received: true, note: 'stale event recorded without side effects' });
        }
        if (grantMembership && (user.plan !== 'SUPER_HERO' || user.subscriptionStatus !== 'active')) {
          await storage.updateUser(user.id, { plan: 'SUPER_HERO', subscriptionStatus: 'active' });
          console.log(`[RevenueCat Webhook] ${event.type}: upgraded user ${user.id} to SUPER_HERO`);
        }
        if (revokeMembership && user.plan === 'SUPER_HERO' && hasComplimentaryAccess(user)) {
          // Billing history is recorded above; intentional complimentary
          // access is never removed by an automatic billing event.
          console.log(`[RevenueCat Webhook] ${event.type}: kept user ${user.id} on SUPER_HERO (complimentary access)`);
        } else if (revokeMembership && user.plan === 'SUPER_HERO') {
          await storage.updateUser(user.id, { plan: 'SIDE_KICK', subscriptionStatus: 'cancelled' });
          console.log(`[RevenueCat Webhook] ${event.type}: downgraded user ${user.id} to SIDE_KICK`);
        }
      }

      return res.status(200).json({ received: true });
    } catch (error: any) {
      console.error('[RevenueCat Webhook] error:', error);
      // Non-2xx preserves durable delivery: RevenueCat retries transient DB/app
      // failures, while provider-event uniqueness makes every replay safe.
      return res.status(500).json({ message: 'Webhook processing failed' });
    }
  });

  // Admin: audit all users against RevenueCat and fix anyone with an active entitlement but wrong plan.
  // GET  → dry-run, returns list of affected users
  // POST → dry-run=false: actually upgrades them
  app.get("/api/admin/rc-audit", authenticateUser, async (req: any, res) => {
    if (!req.user.isAdmin) return res.status(403).json({ message: 'Admin access required' });
    if (!process.env.REVENUECAT_SECRET_KEY) return res.status(500).json({ message: 'REVENUECAT_SECRET_KEY not configured' });

    try {
      const autoFix = req.query.fix === 'true';
      const result = await reconcileRevenueCatSubscriptions(autoFix);

      if (autoFix && result.affected > 0) {
        try {
          await sendEmail('josh@marvelcardvault.com', `🔧 RC Audit Auto-Fixed ${result.affected} Users`,
            `<p>The RC audit found and fixed <strong>${result.affected}</strong> users with active iOS subscriptions but wrong plan.</p>
             <table border="1" cellpadding="4"><tr><th>ID</th><th>Email</th><th>Username</th><th>RC Product</th><th>Expires</th></tr>
             ${result.users.map(r => `<tr><td>${r.userId}</td><td>${r.email}</td><td>${r.username}</td><td>${r.rcProduct}</td><td>${r.expiresDate}</td></tr>`).join('')}
             </table>`
          );
        } catch (e) { /* non-fatal */ }
      }

      res.json(result);
    } catch (error: any) {
      console.error('[RC Audit] error:', error);
      res.status(500).json({ message: 'Audit failed' });
    }
  });

  // Create customer portal session for billing management
  app.post("/api/create-portal-session", authenticateUser, async (req: any, res) => {
    try {
      const user = req.user;
      
      if (!user.stripeCustomerId) {
        return res.status(400).json({ message: "No Stripe customer ID found" });
      }

      const session = await stripe.billingPortal.sessions.create({
        customer: user.stripeCustomerId,
        return_url: `${req.headers.origin}/profile`,
      });

      res.json({ url: session.url });
    } catch (error: any) {
      console.error('Error creating portal session:', error);
      res.status(500).json({ message: 'Failed to create portal session' });
    }
  });

  // Admin: Manually upgrade user (for compensation/webhook issues)
  app.post("/api/admin/upgrade-user", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: "Admin access required" });
      }

      const { userId, plan = 'SUPER_HERO', months = 2, reason } = req.body;
      
      if (!userId) {
        return res.status(400).json({ message: "User ID is required" });
      }

      // Calculate expiration date
      const expirationDate = new Date();
      expirationDate.setMonth(expirationDate.getMonth() + months);
      
      // Update user plan
      const updatedUser = await storage.updateUser(userId, {
        plan,
        subscriptionStatus: 'active',
        // Note: Not setting stripeCustomerId since this is manual compensation
      });

      if (!updatedUser) {
        return res.status(404).json({ message: "User not found" });
      }

      console.log(`Admin ${req.user.id} manually upgraded user ${userId} to ${plan} for ${months} months. Reason: ${reason || 'No reason provided'}`);
      
      res.json({
        success: true,
        message: `User ${userId} upgraded to ${plan} plan for ${months} months`,
        user: {
          id: updatedUser.id,
          email: updatedUser.email,
          plan: updatedUser.plan,
          subscriptionStatus: updatedUser.subscriptionStatus
        },
        expirationDate: expirationDate.toISOString()
      });
    } catch (error) {
      console.error('Manual upgrade error:', error);
      res.status(500).json({ message: "Failed to upgrade user" });
    }
  });

  // Admin: Get affected users during outage period
  app.get("/api/admin/outage-affected-users", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: "Admin access required" });
      }

      // Get users who signed up recently but are still on free plan
      const users = await storage.getAllUsers();
      
      // Filter for potentially affected users (adjust dates as needed)
      const outageStartDate = new Date('2025-01-17'); // Adjust this date
      const outageEndDate = new Date('2025-01-19');   // Adjust this date
      
      const affectedUsers = users.filter(user => {
        const createdDate = new Date(user.createdAt);
        return (
          createdDate >= outageStartDate &&
          createdDate <= outageEndDate &&
          user.plan === 'SIDE_KICK' && // Still on free plan
          !user.stripeCustomerId // No successful payment
        );
      });

      res.json({
        outageStartDate: outageStartDate.toISOString(),
        outageEndDate: outageEndDate.toISOString(),
        affectedUsers: affectedUsers.map(user => ({
          id: user.id,
          email: user.email,
          displayName: user.displayName,
          createdAt: user.createdAt,
          plan: user.plan,
          subscriptionStatus: user.subscriptionStatus,
          hasStripeCustomer: !!user.stripeCustomerId
        })),
        count: affectedUsers.length
      });
    } catch (error) {
      console.error('Get affected users error:', error);
      res.status(500).json({ message: "Failed to get affected users" });
    }
  });

  // ===== USER IMAGE UPLOAD ROUTES =====
  registerDevImageReviewRoutes(app, authenticateUser, upload);
  
  // User uploads card image (front and/or back)
  app.post("/api/cards/:cardId/upload", authenticateUser, upload.fields([
    { name: 'frontImage', maxCount: 1 },
    { name: 'backImage', maxCount: 1 }
  ]), async (req: any, res) => {
    try {
      const cardId = parseInt(req.params.cardId);
      const files = req.files as { frontImage?: Express.Multer.File[], backImage?: Express.Multer.File[] };
      if (!Number.isSafeInteger(cardId) || !await storage.getCard(cardId)) {
        return res.status(404).json({ message: "Card not found" });
      }
      
      if (!files.frontImage && !files.backImage) {
        return res.status(400).json({ message: "At least one image (front or back) is required" });
      }
      
      // Validate file sizes (5MB max)
      const MAX_SIZE = 5 * 1024 * 1024;
      if (files.frontImage && files.frontImage[0].size > MAX_SIZE) {
        return res.status(400).json({ message: "Front image exceeds 5MB limit" });
      }
      if (files.backImage && files.backImage[0].size > MAX_SIZE) {
        return res.status(400).json({ message: "Back image exceeds 5MB limit" });
      }
      
      // Validate file types
      const allowedTypes = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];
      if (files.frontImage && !allowedTypes.includes(files.frontImage[0].mimetype)) {
        return res.status(400).json({ message: "Front image must be JPEG, PNG, or WebP" });
      }
      if (files.backImage && !allowedTypes.includes(files.backImage[0].mimetype)) {
        return res.status(400).json({ message: "Back image must be JPEG, PNG, or WebP" });
      }
      
      // Check if card exists
      const card = await storage.getCard(cardId);
      if (!card) {
        return res.status(404).json({ message: "Card not found" });
      }
      
      // Upload images to Cloudinary
      let frontImageUrl: string | null = null;
      let backImageUrl: string | null = null;
      
      if (files.frontImage) {
        frontImageUrl = await uploadUserCardImage(
          files.frontImage[0].buffer,
          req.user.id,
          cardId,
          'front'
        );
      }
      
      if (files.backImage) {
        backImageUrl = await uploadUserCardImage(
          files.backImage[0].buffer,
          req.user.id,
          cardId,
          'back'
        );
      }
      
      // Create pending image record
      const pendingImage = await storage.createPendingCardImage({
        userId: req.user.id,
        cardId,
        frontImageUrl,
        backImageUrl,
        source: req.body?.source === "scan_to_add" ? "scan_to_add" : "manual_upload",
      });
      
      // Only full admins bypass review, including in the gap-fill path.
      const skipsQueue = canAutoApproveCardPhoto(req.user);
      if (skipsQueue) {
        if (isDevScanVisualEnabled()) {
          await approveDevCardImage(pendingImage.id, req.user.id);
        } else {
        const card = await storage.getCard(cardId);
        if (card) {
          const cardUpdates: any = {};
          if (frontImageUrl) cardUpdates.frontImageUrl = frontImageUrl;
          if (backImageUrl) cardUpdates.backImageUrl = backImageUrl;
          if (Object.keys(cardUpdates).length > 0) {
            await storage.updateCard(cardId, cardUpdates);
          }
          await storage.updatePendingCardImage(pendingImage.id, {
            status: 'approved',
            reviewedBy: req.user.id,
            reviewedAt: new Date(),
          });
          if (frontImageUrl && card.setId) {
            const cardSet = await storage.getCardSet(card.setId);
            if (cardSet && (!cardSet.imageUrl || cardSet.imageUrl === '')) {
              await storage.updateCardSet(card.setId, { imageUrl: frontImageUrl });
            }
          }
        }
        }
      }

      // Auto-add card to user's collection if they don't own it (skip for admins).
      // Respect the Side Kick card limit — skip the auto-add silently (image
      // submission still succeeds) if a non-Super Hero user is at the cap.
      if (!req.user.isAdmin) {
        const existingCollection = await storage.getUserCollectionItem(req.user.id, cardId);
        if (!existingCollection) {
          let withinLimit = true;
          if (req.user.plan !== 'SUPER_HERO') {
            const [countResult] = await db.select({ count: sql<number>`count(*)::int` })
              .from(userCollections)
              .where(eq(userCollections.userId, req.user.id));
            withinLimit = (countResult?.count || 0) < SIDE_KICK_CARD_LIMIT;
          }
          if (withinLimit) {
            await storage.addToCollection({
              userId: req.user.id,
              cardId,
              condition: "Near Mint",
              acquiredVia: "image-upload",
            });
          }
        }
      }
      
      res.json({
        message: skipsQueue ? "Image uploaded and approved automatically." : "Thanks! Your image is pending approval.",
        pendingImage,
        autoApproved: skipsQueue,
      });
    } catch (error) {
      console.error('Upload card image error:', error);
      res.status(500).json({ message: "Failed to upload image" });
    }
  });
  
  // ===== CARD PICKER ROUTES =====

  // GET /api/cards/picker/years — distinct years newest first
  app.get("/api/cards/picker/years", async (_req, res) => {
    try {
      const result = await db.execute(sql`
        SELECT DISTINCT year FROM card_sets
        WHERE is_active = true AND archived_at IS NULL
        ORDER BY year DESC
      `);
      res.json((result.rows as any[]).map((r) => r.year));
    } catch (e) {
      res.status(500).json({ message: "Failed to fetch years" });
    }
  });

  // GET /api/cards/picker/sets?year=N — main_sets (grouped) + standalone card_sets for a year
  app.get("/api/cards/picker/sets", async (req, res) => {
    try {
      const year = parseInt(req.query.year as string);
      if (!year) return res.status(400).json({ message: "year required" });
      const result = await db.execute(sql`
        SELECT ms.id, ms.name, 'main_set' AS type, COUNT(cs.id)::int AS subset_count
        FROM main_sets ms
        JOIN card_sets cs ON cs.main_set_id = ms.id
        WHERE cs.year = ${year} AND cs.is_active = true AND cs.archived_at IS NULL
        GROUP BY ms.id, ms.name
        UNION ALL
        SELECT cs.id, cs.name, 'card_set' AS type, 1 AS subset_count
        FROM card_sets cs
        WHERE cs.year = ${year} AND cs.is_active = true AND cs.archived_at IS NULL AND cs.main_set_id IS NULL
        ORDER BY name ASC
      `);
      res.json(result.rows);
    } catch (e) {
      res.status(500).json({ message: "Failed to fetch sets" });
    }
  });

  // GET /api/cards/picker/subsets?mainSetId=N&year=N — card_sets within a main_set for a year
  app.get("/api/cards/picker/subsets", async (req, res) => {
    try {
      const mainSetId = parseInt(req.query.mainSetId as string);
      const year = parseInt(req.query.year as string);
      if (!mainSetId || !year) return res.status(400).json({ message: "mainSetId and year required" });
      const result = await db.execute(sql`
        SELECT id, name, is_insert_subset AS "isInsertSubset", total_cards AS "totalCards"
        FROM card_sets
        WHERE main_set_id = ${mainSetId} AND year = ${year}
          AND is_active = true AND archived_at IS NULL
        ORDER BY is_insert_subset ASC, name ASC
      `);
      res.json(result.rows);
    } catch (e) {
      res.status(500).json({ message: "Failed to fetch subsets" });
    }
  });

  // GET /api/cards/picker/cards?setId=N&search=term — cards in a card_set with optional search
  app.get("/api/cards/picker/cards", async (req, res) => {
    try {
      const setId = parseInt(req.query.setId as string);
      if (!setId) return res.status(400).json({ message: "setId required" });
      const search = ((req.query.search as string) || "").trim();
      const result = search
        ? await db.execute(sql`
            SELECT c.id, c.name, c.card_number AS "cardNumber", c.front_image_url AS "frontImageUrl",
                   c.variation, c.is_insert AS "isInsert"
            FROM cards c
            JOIN card_sets cs ON cs.id = c.set_id
            WHERE c.set_id = ${setId} AND c.archived_at IS NULL
              AND cs.is_active = true AND cs.archived_at IS NULL
              AND (c.name ILIKE ${'%' + search + '%'} OR c.card_number ILIKE ${'%' + search + '%'})
            ORDER BY ${cardNumberNaturalSortKey(sql`c.card_number`)}, lower(c.card_number), c.id
            LIMIT 100
          `)
        : await db.execute(sql`
            SELECT c.id, c.name, c.card_number AS "cardNumber", c.front_image_url AS "frontImageUrl",
                   c.variation, c.is_insert AS "isInsert"
            FROM cards c
            JOIN card_sets cs ON cs.id = c.set_id
            WHERE c.set_id = ${setId} AND c.archived_at IS NULL
              AND cs.is_active = true AND cs.archived_at IS NULL
            ORDER BY ${cardNumberNaturalSortKey(sql`c.card_number`)}, lower(c.card_number), c.id
            LIMIT 100
          `);
      res.json(result.rows);
    } catch (e) {
      res.status(500).json({ message: "Failed to fetch cards" });
    }
  });

  // ===== SCAN TO ADD ROUTES =====

  registerDevScanRoutes(app, authenticateUser);

  // GET /api/cards/scan/usage — remaining scans this month
  app.get("/api/cards/scan/usage", authenticateUser, async (req: any, res) => {
    try {
      const { FREE_SCAN_LIMIT_PER_MONTH } = await import('./services/scanService');
      const user = req.user;
      if (user.plan === 'SUPER_HERO') {
        return res.json({ used: 0, limit: null, unlimited: true });
      }
      const startOfMonth = new Date();
      startOfMonth.setDate(1);
      startOfMonth.setHours(0, 0, 0, 0);
      const [row] = await db
        .select({ used: count() })
        .from(userScanLogs)
        .where(and(eq(userScanLogs.userId, user.id), sql`${userScanLogs.createdAt} >= ${startOfMonth}`));
      const used = Number(row?.used ?? 0);
      res.json({ used, limit: FREE_SCAN_LIMIT_PER_MONTH, unlimited: false, remaining: Math.max(0, FREE_SCAN_LIMIT_PER_MONTH - used) });
    } catch (error) {
      console.error('[Scan] Usage check error:', error);
      res.status(500).json({ message: "Failed to check scan usage" });
    }
  });

  // POST /api/cards/scan — AI vision card identification
  app.post("/api/cards/scan", authenticateUser, upload.fields([{ name: 'image', maxCount: 1 }, { name: 'backImage', maxCount: 1 }]), async (req: any, res) => {
    try {
      const file = req.files?.image?.[0];
      const backImage = req.files?.backImage?.[0];
      if (!file) return res.status(400).json({ message: "Image file is required" });

      const MAX_SIZE = 10 * 1024 * 1024;
      if ([file, backImage].filter(Boolean).some(image => image.size > MAX_SIZE)) {
        return res.status(400).json({ message: "Image too large (max 10MB per photo)" });
      }

      const allowedTypes = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];
      if ([file, backImage].filter(Boolean).some(image => !allowedTypes.includes(image.mimetype))) {
        return res.status(400).json({ message: "Invalid file type. Use JPEG, PNG, or WebP." });
      }

      // ── Scan limit check for free users ──────────────────────────────────────
      const { FREE_SCAN_LIMIT_PER_MONTH } = await import('./services/scanService');
      const user = req.user;
      if (user.plan !== 'SUPER_HERO') {
        const startOfMonth = new Date();
        startOfMonth.setDate(1);
        startOfMonth.setHours(0, 0, 0, 0);
        const [row] = await db
          .select({ used: count() })
          .from(userScanLogs)
          .where(and(eq(userScanLogs.userId, user.id), sql`${userScanLogs.createdAt} >= ${startOfMonth}`));
        const used = Number(row?.used ?? 0);
        if (used >= FREE_SCAN_LIMIT_PER_MONTH) {
          return res.status(429).json({
            message: `You've used all ${FREE_SCAN_LIMIT_PER_MONTH} free scans this month. Upgrade to Super Hero for unlimited scans!`,
            limitReached: true,
            limit: FREE_SCAN_LIMIT_PER_MONTH,
          });
        }
      }

      // ── Log this scan ─────────────────────────────────────────────────────────
      await db.insert(userScanLogs).values({ userId: user.id });

      // ── Upload to Cloudinary ──────────────────────────────────────────────────
      let imageUrl: string | null = null;
      try {
        imageUrl = await uploadImage(file.buffer, 'scan_uploads');
      } catch (uploadErr) {
        console.warn('[Scan] Cloudinary upload failed, continuing without image URL:', uploadErr);
      }

      // ── AI vision identification ──────────────────────────────────────────────
      const { scanCard } = await import('./services/scanService');
      const scanResult = await scanCard(file.buffer, file.mimetype, backImage
        ? { buffer: backImage.buffer, mimeType: backImage.mimetype }
        : undefined);

      // ── Persist scan upload for analytics/debugging/feedback ──────────────────
      let scanUploadId: number | null = null;
      try {
        const topMatch = scanResult.matches[0];
        const scanUpload = await storage.createScanUpload({
          userId: user.id,
          imageUrl,
          ocrText: scanResult.ocrText,
          parsed: JSON.stringify(scanResult.parsed),
          candidates: JSON.stringify(scanResult.matches),
          confidenceLevel: scanResult.confidenceLevel,
          topMatchCardId: topMatch?.cardId ?? null,
        });
        scanUploadId = scanUpload.id;
      } catch (persistErr) {
        console.error('[Scan] Failed to persist scan upload record:', persistErr);
      }

      res.json({ imageUrl, scanUploadId, ...scanResult });
    } catch (error) {
      console.error('[Scan] Error:', error);
      res.status(500).json({ message: "Scan failed. Please try again." });
    }
  });

  // POST /api/cards/scan/:scanUploadId/feedback — user feedback on match accuracy
  app.post("/api/cards/scan/:scanUploadId/feedback", authenticateUser, async (req: any, res) => {
    try {
      const scanUploadId = parseInt(req.params.scanUploadId);
      const { feedbackType, selectedCardId, note } = req.body;

      const validTypes = ['correct', 'wrong', 'not_found'];
      if (!validTypes.includes(feedbackType)) {
        return res.status(400).json({ message: "feedbackType must be one of: correct, wrong, not_found" });
      }

      const scanUpload = await storage.getScanUpload(scanUploadId);
      if (!scanUpload) return res.status(404).json({ message: "Scan upload not found" });
      if (scanUpload.userId !== req.user.id) return res.status(403).json({ message: "This scan belongs to another collector" });

      const feedback = await storage.createScanFeedback({
        scanUploadId,
        userId: req.user.id,
        feedbackType,
        selectedCardId: selectedCardId ?? null,
        note: note ?? null,
      } as any);

      res.json({ success: true, feedback });
    } catch (error) {
      console.error('[Scan] feedback error:', error);
      res.status(500).json({ message: "Failed to record feedback" });
    }
  });

  // POST /api/cards/:cardId/submit-scan-image — submit an already-uploaded scan image for review
  app.post("/api/cards/:cardId/submit-scan-image", authenticateUser, async (req: any, res) => {
    try {
      const cardId = parseInt(req.params.cardId);
      const { imageUrl } = req.body;

      if (!imageUrl) return res.status(400).json({ message: "imageUrl is required" });

      const card = await storage.getCard(cardId);
      if (!card) return res.status(404).json({ message: "Card not found" });

      const pendingImage = await storage.createPendingCardImage({
        userId: req.user.id,
        cardId,
        frontImageUrl: imageUrl,
        backImageUrl: null,
        source: 'scan_to_add',
      } as any);

      const skipsQueue = canAutoApproveCardPhoto(req.user);
      if (skipsQueue) {
        if (isDevScanVisualEnabled()) {
          await approveDevCardImage(pendingImage.id, req.user.id);
        } else {
        await storage.updateCard(cardId, { frontImageUrl: imageUrl });
        await storage.updatePendingCardImage(pendingImage.id, {
          status: 'approved',
          reviewedBy: req.user.id,
          reviewedAt: new Date(),
        });
        }
      }

      res.json({ success: true, pendingImage, autoApproved: skipsQueue });
    } catch (error) {
      console.error('[Scan] submit-scan-image error:', error);
      res.status(500).json({ message: "Failed to submit image for review" });
    }
  });

  // Admin: Get all pending card images
  app.get("/api/admin/pending-images", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: "Admin access required" });
      }
      
      const pendingImages = await storage.getPendingCardImages();
      res.json(pendingImages.map((submission: any) => ({
        ...submission,
        ...imageReviewDetails(submission.source),
        user: submission.user ? {
          ...submission.user,
          photoURL: normalizeTrustedAvatarUrl(submission.user.photoURL),
        } : submission.user,
      })));
    } catch (error) {
      console.error('Get pending images error:', error);
      res.status(500).json({ message: "Failed to fetch pending images" });
    }
  });
  
  // Admin: Approve pending card image
  app.post("/api/admin/pending-images/:id/approve", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: "Admin access required" });
      }
      
      const imageId = parseInt(req.params.id);
      const pendingImage = await storage.getPendingCardImage(imageId);
      
      if (!pendingImage) {
        return res.status(404).json({ message: "Pending image not found" });
      }
      
      if (pendingImage.status !== 'pending') {
        return res.status(400).json({ message: "Image has already been reviewed" });
      }
      
      // Get the card
      const card = await storage.getCard(pendingImage.cardId);
      if (!card) {
        return res.status(404).json({ message: "Card not found" });
      }
      
      // Update card image
      const cardUpdates: any = {};
      const overrideImageUrl = (req.body?.overrideImageUrl || "").trim() || null;
      if (isDevScanVisualEnabled()) {
        await approveDevCardImage(imageId, req.user.id, overrideImageUrl);
      } else {
      
      // Admin can supply an override URL; otherwise use the submitted image
      if (overrideImageUrl) {
        cardUpdates.frontImageUrl = overrideImageUrl;
      } else if (pendingImage.frontImageUrl) {
        cardUpdates.frontImageUrl = pendingImage.frontImageUrl;
      }
      
      // Always replace backImageUrl with approved user-submitted image
      if (pendingImage.backImageUrl) {
        cardUpdates.backImageUrl = pendingImage.backImageUrl;
      }
      
      if (Object.keys(cardUpdates).length > 0) {
        await storage.updateCard(pendingImage.cardId, cardUpdates);
      }
      
      // Mark image as approved
      await storage.updatePendingCardImage(imageId, {
        status: 'approved',
        reviewedBy: req.user.id,
        reviewedAt: new Date(),
      });
      }
      
      // Check if user has earned Contributor badge (3+ approved images)
      await badgeService.checkContributor(pendingImage.userId).catch(error => console.warn("Post-approval badge check failed", error));

      // Feed v1: image-approved event (idempotent, fire-and-forget)
      import('./services/feedService').then(m => m.emitFeedEvent({
        userId: pendingImage.userId,
        eventType: 'image_approved',
        title: 'contributed a card image to the Vault',
        relatedType: 'card',
        relatedId: pendingImage.cardId,
        dedupeKey: `image_approved:${pendingImage.userId}:${new Date().toISOString().slice(0, 10)}`,
      })).catch(() => {});

      // In-app notification (no email, per Joshua) — fire-and-forget
      import('./notification-service').then(m => m.notificationService.createNotification(
        pendingImage.userId,
        'image_approved',
        'Card Image Approved!',
        `Your image for ${card.name}${card.cardNumber ? ` #${card.cardNumber}` : ''} was approved and is now live in the vault. Thanks for contributing!`,
        { cardId: pendingImage.cardId }
      )).catch((err) => console.error('Image-approved notification error:', err));

      res.json({ message: "Image approved successfully" });
    } catch (error) {
      console.error('Approve image error:', error);
      res.status((error as any)?.statusCode || 500).json({ message: (error as any)?.statusCode ? (error as Error).message : "Failed to approve image" });
    }
  });
  
  // Admin: Bulk-approve pending card images
  app.post("/api/admin/pending-images/bulk-approve", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: "Admin access required" });
      }

      const ids: number[] = Array.isArray(req.body?.ids)
        ? req.body.ids.map((n: any) => parseInt(n)).filter((n: number) => Number.isInteger(n) && n > 0)
        : [];
      if (ids.length === 0) {
        return res.status(400).json({ message: "ids array is required" });
      }
      if (ids.length > 100) {
        return res.status(400).json({ message: "Maximum 100 images per bulk approval" });
      }

      let approved = 0;
      const failed: { id: number; reason: string }[] = [];
      // One in-app notification per user per bulk call (dedupe)
      const approvedCountByUser = new Map<number, number>();

      for (const imageId of ids) {
        try {
          const pendingImage = await storage.getPendingCardImage(imageId);
          if (!pendingImage) {
            failed.push({ id: imageId, reason: "Not found" });
            continue;
          }
          if (pendingImage.status !== 'pending') {
            failed.push({ id: imageId, reason: "Already reviewed" });
            continue;
          }
          if (imageReviewDetails(pendingImage.source).reviewKind === "wrong_image") {
            failed.push({ id: imageId, reason: "Review image reports individually" });
            continue;
          }
          const card = await storage.getCard(pendingImage.cardId);
          if (!card) {
            failed.push({ id: imageId, reason: "Card not found" });
            continue;
          }

          const cardUpdates: any = {};
          if (isDevScanVisualEnabled()) {
            await approveDevCardImage(imageId, req.user.id);
          } else {
          if (pendingImage.frontImageUrl) cardUpdates.frontImageUrl = pendingImage.frontImageUrl;
          if (pendingImage.backImageUrl) cardUpdates.backImageUrl = pendingImage.backImageUrl;
          if (Object.keys(cardUpdates).length > 0) {
            await storage.updateCard(pendingImage.cardId, cardUpdates);
          }

          await storage.updatePendingCardImage(imageId, {
            status: 'approved',
            reviewedBy: req.user.id,
            reviewedAt: new Date(),
          });
          }

          // Contributor badge check (3+ approved images)
          await badgeService.checkContributor(pendingImage.userId).catch(error => console.warn("Post-approval badge check failed", error));

          // Feed v1: image-approved event (idempotent, fire-and-forget)
          import('./services/feedService').then(m => m.emitFeedEvent({
            userId: pendingImage.userId,
            eventType: 'image_approved',
            title: 'contributed a card image to the Vault',
            relatedType: 'card',
            relatedId: pendingImage.cardId,
            dedupeKey: `image_approved:${pendingImage.userId}:${new Date().toISOString().slice(0, 10)}`,
          })).catch(() => {});

          approvedCountByUser.set(pendingImage.userId, (approvedCountByUser.get(pendingImage.userId) || 0) + 1);
          approved++;
        } catch (err) {
          console.error(`Bulk approve failed for image ${imageId}:`, err);
          failed.push({ id: imageId, reason: "Internal error" });
        }
      }

      // In-app notifications (no email, per Joshua): one per user per bulk call — fire-and-forget
      if (approvedCountByUser.size > 0) {
        import('./notification-service').then(async (m) => {
          for (const [userId, count] of Array.from(approvedCountByUser.entries())) {
            await m.notificationService.createNotification(
              userId,
              'image_approved',
              count === 1 ? 'Card Image Approved!' : 'Card Images Approved!',
              count === 1
                ? 'Your card image was approved and is now live in the vault. Thanks for contributing!'
                : `${count} of your card images were approved and are now live in the vault. Thanks for contributing!`,
              { approvedCount: count }
            ).catch((err: any) => console.error('Bulk image-approved notification error:', err));
          }
        }).catch((err) => console.error('Bulk image-approved notification error:', err));
      }

      res.json({ approved, failed });
    } catch (error) {
      console.error('Bulk approve images error:', error);
      res.status(500).json({ message: "Failed to bulk approve images" });
    }
  });

  // Admin: List trusted uploaders (users who skip the image approval queue)
  app.get("/api/admin/trusted-uploaders", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: "Admin access required" });
      }
      const result = await db.execute(sql`
        SELECT id, username, email, photo_url as "photoURL"
        FROM users
        WHERE trusted_uploader = true
        ORDER BY username ASC
      `);
      res.json(result.rows);
    } catch (error) {
      console.error('Get trusted uploaders error:', error);
      res.status(500).json({ message: "Failed to fetch trusted uploaders" });
    }
  });

  // Admin: Add/remove a trusted uploader (by username or email when adding)
  app.post("/api/admin/trusted-uploaders", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: "Admin access required" });
      }
      const { identifier, userId, trusted } = req.body || {};
      if (typeof trusted !== 'boolean') {
        return res.status(400).json({ message: "trusted (true/false) is required" });
      }

      let user;
      if (userId) {
        user = await storage.getUser(parseInt(userId));
      } else if (identifier && typeof identifier === 'string') {
        const needle = identifier.trim();
        user = (await storage.getUserByUsername(needle)) || (await storage.getUserByEmail(needle));
      }
      if (!user) {
        return res.status(404).json({ message: "User not found. Check the username or email." });
      }

      await storage.updateUser(user.id, { trustedUploader: trusted } as any);
      console.log(`Admin ${req.user.id} set trustedUploader=${trusted} for user ${user.id} (${user.username})`);
      res.json({ id: user.id, username: user.username, email: user.email, trustedUploader: trusted });
    } catch (error) {
      console.error('Update trusted uploader error:', error);
      res.status(500).json({ message: "Failed to update trusted uploader" });
    }
  });

  // Admin: Reject pending card image
  app.post("/api/admin/pending-images/:id/reject", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: "Admin access required" });
      }
      
      const imageId = parseInt(req.params.id);
      const { rejectionReason } = req.body;
      
      const pendingImage = await storage.getPendingCardImage(imageId);
      if (!pendingImage) {
        return res.status(404).json({ message: "Pending image not found" });
      }
      
      if (pendingImage.status !== 'pending') {
        return res.status(400).json({ message: "Image has already been reviewed" });
      }
      
      await storage.updatePendingCardImage(imageId, {
        status: 'rejected',
        rejectionReason: rejectionReason || 'No reason provided',
        reviewedBy: req.user.id,
        reviewedAt: new Date(),
      });
      
      res.json({ message: "Image rejected successfully" });
    } catch (error) {
      console.error('Reject image error:', error);
      res.status(500).json({ message: "Failed to reject image" });
    }
  });

  // ============================================
  // MIGRATION CONSOLE ROUTES (Admin Only)
  // ============================================

  // Get card sets for migration (with filters)
  app.get("/api/admin/migration/sets", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: "Admin access required" });
      }

      const { type, hasCards, year, mainSetId, search, showArchived } = req.query;
      
      // Get LEGACY sets only (canonical_source IS NULL) with card counts
      const setsWithCounts = await db.execute(sql`
        SELECT 
          cs.id,
          cs.name,
          cs.year,
          cs.slug,
          cs.main_set_id as "mainSetId",
          cs.image_url as "imageUrl",
          cs.is_active as "isActive",
          cs.is_canonical as "isCanonical",
          cs.is_insert_subset as "isInsertSubset",
          cs.canonical_source as "canonicalSource",
          cs.created_at as "createdAt",
          ms.name as "mainSetName",
          ms.thumbnail_image_url as "mainSetThumbnail",
          COUNT(c.id)::int as "cardCount"
        FROM card_sets cs
        LEFT JOIN main_sets ms ON cs.main_set_id = ms.id
        LEFT JOIN cards c ON c.set_id = cs.id
        WHERE cs.canonical_source IS NULL
          ${showArchived !== 'true' ? sql`AND cs.is_active = true` : sql``}
          ${hasCards === 'true' ? sql`AND EXISTS (SELECT 1 FROM cards WHERE set_id = cs.id)` : sql``}
          ${year ? sql`AND cs.year = ${parseInt(year as string)}` : sql``}
          ${mainSetId ? sql`AND cs.main_set_id = ${parseInt(mainSetId as string)}` : sql``}
          ${search ? sql`AND cs.name ILIKE ${'%' + search + '%'}` : sql``}
        GROUP BY cs.id, ms.id
        ORDER BY cs.year DESC, cs.name ASC
        LIMIT 500
      `);

      res.json({ sets: setsWithCounts.rows });
    } catch (error) {
      console.error('Get migration sets error:', error);
      res.status(500).json({ message: "Failed to fetch sets" });
    }
  });

  // Get canonical (CSV-defined) sets - now uses isCanonical flag
  app.get("/api/admin/migration/canonical-sets", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: "Admin access required" });
      }

      const { year, mainSetId, search, showArchived } = req.query;
      
      // Canonical sets are those with canonical_source='csv_master' (from CSV import)
      const canonicalSets = await db.execute(sql`
        SELECT 
          cs.id,
          cs.name,
          cs.year,
          cs.slug,
          cs.main_set_id as "mainSetId",
          cs.image_url as "imageUrl",
          cs.is_active as "isActive",
          cs.is_canonical as "isCanonical",
          cs.is_insert_subset as "isInsertSubset",
          cs.canonical_source as "canonicalSource",
          ms.name as "mainSetName",
          ms.thumbnail_image_url as "mainSetThumbnail",
          COUNT(c.id)::int as "cardCount"
        FROM card_sets cs
        LEFT JOIN main_sets ms ON cs.main_set_id = ms.id
        LEFT JOIN cards c ON c.set_id = cs.id
        WHERE cs.canonical_source = 'csv_master'
          ${showArchived !== 'true' ? sql`AND cs.is_active = true` : sql``}
          ${year ? sql`AND cs.year = ${parseInt(year as string)}` : sql``}
          ${mainSetId ? sql`AND cs.main_set_id = ${parseInt(mainSetId as string)}` : sql``}
          ${search ? sql`AND cs.name ILIKE ${'%' + search + '%'}` : sql``}
        GROUP BY cs.id, ms.id
        ORDER BY cs.year DESC, cs.name ASC
        LIMIT 500
      `);

      res.json({ sets: canonicalSets.rows });
    } catch (error) {
      console.error('Get canonical sets error:', error);
      res.status(500).json({ message: "Failed to fetch canonical sets" });
    }
  });

  // Get sample cards for a set
  app.get("/api/admin/migration/sets/:setId/sample-cards", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: "Admin access required" });
      }

      const setId = parseInt(req.params.setId);
      
      const sampleCards = await db.execute(sql`
        SELECT 
          id,
          card_number as "cardNumber",
          name,
          variation,
          is_insert as "isInsert",
          front_image_url as "frontImageUrl",
          estimated_value as "estimatedValue"
        FROM cards
        WHERE set_id = ${setId}
        ORDER BY ${cardNumberNaturalSortKey(sql`card_number`)}, lower(card_number), id
        LIMIT 12
      `);

      res.json({ cards: sampleCards.rows });
    } catch (error) {
      console.error('Get sample cards error:', error);
      res.status(500).json({ message: "Failed to fetch sample cards" });
    }
  });

  // Preview migration (shows conflicts and card count)
  app.post("/api/admin/migration/preview", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: "Admin access required" });
      }

      const { sourceSetId, destinationSetId } = req.body;
      
      if (!sourceSetId || !destinationSetId) {
        return res.status(400).json({ message: "Source and destination set IDs required" });
      }

      // Get destination set info (for isInsertSubset check)
      const [destSet] = await db.select({
        isInsertSubset: cardSets.isInsertSubset,
        isCanonical: cardSets.isCanonical,
      }).from(cardSets).where(eq(cardSets.id, destinationSetId));

      // Get source cards with details for conflict reporting
      const sourceCards = await db.execute(sql`
        SELECT id, card_number as "cardNumber", name, front_image_url as "frontImageUrl"
        FROM cards WHERE set_id = ${sourceSetId}
      `);

      // Get destination cards with details
      const destCards = await db.execute(sql`
        SELECT id, card_number as "cardNumber", name, front_image_url as "frontImageUrl"
        FROM cards WHERE set_id = ${destinationSetId}
      `);

      // Build destination card map for conflict detection
      const destCardMap = new Map(destCards.rows.map((c: any) => [c.cardNumber, c]));
      
      // Find conflicts with detailed info
      const conflicts = sourceCards.rows
        .filter((c: any) => destCardMap.has(c.cardNumber))
        .map((sourceCard: any) => ({
          cardNumber: sourceCard.cardNumber,
          sourceCardId: sourceCard.id,
          sourceCardName: sourceCard.name,
          destCardId: destCardMap.get(sourceCard.cardNumber)?.id,
          destCardName: destCardMap.get(sourceCard.cardNumber)?.name,
        }));

      res.json({
        sourceCardCount: sourceCards.rows.length,
        destinationCardCount: destCards.rows.length,
        conflictCount: conflicts.length,
        conflicts: conflicts.slice(0, 50), // Show first 50 conflicts
        canMigrate: sourceCards.rows.length > 0,
        destinationIsInsertSubset: destSet?.isInsertSubset || false,
        destinationIsCanonical: destSet?.isCanonical || false,
      });
    } catch (error) {
      console.error('Preview migration error:', error);
      res.status(500).json({ message: "Failed to preview migration" });
    }
  });

  // Execute migration (move cards from source to destination)
  app.post("/api/admin/migration/execute", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: "Admin access required" });
      }

      const { sourceSetId, destinationSetId, forceInsert, notes, allowConflicts, newMainSetId, newSetName } = req.body;
      
      if (!sourceSetId || !destinationSetId) {
        return res.status(400).json({ message: "Source and destination set IDs required" });
      }

      if (sourceSetId === destinationSetId) {
        return res.status(400).json({ message: "Source and destination cannot be the same" });
      }

      // Get source set info (to check if non-canonical for auto-archive)
      const [sourceSet] = await db.select({
        isCanonical: cardSets.isCanonical,
        isActive: cardSets.isActive,
      }).from(cardSets).where(eq(cardSets.id, sourceSetId));

      // Get destination set info (for isInsertSubset enforcement)
      const [destSet] = await db.select({
        isInsertSubset: cardSets.isInsertSubset,
        name: cardSets.name,
        mainSetId: cardSets.mainSetId,
      }).from(cardSets).where(eq(cardSets.id, destinationSetId));

      // Determine if we should force insert (explicit forceInsert OR destination.isInsertSubset)
      const shouldForceInsert = forceInsert || destSet?.isInsertSubset || false;

      // Get all cards from source set
      const cardsToMove = await db.select().from(cards).where(eq(cards.setId, sourceSetId));

      if (cardsToMove.length === 0) {
        return res.status(400).json({ message: "No cards to migrate in source set" });
      }

      // Check for conflicts
      const destCards = await db.select({ cardNumber: cards.cardNumber }).from(cards).where(eq(cards.setId, destinationSetId));
      const destCardNumbers = new Set(destCards.map(c => c.cardNumber));
      const conflicts = cardsToMove.filter(c => destCardNumbers.has(c.cardNumber));
      const conflictCount = conflicts.length;

      // Block migration if conflicts exist and not explicitly allowed
      // Server-side enforcement: allowConflicts must be the exact phrase
      if (conflictCount > 0 && allowConflicts !== 'MIGRATE WITH CONFLICTS') {
        return res.status(400).json({ 
          message: `${conflictCount} card number conflicts exist. Type "MIGRATE WITH CONFLICTS" to proceed.`,
          conflictCount: conflictCount,
        });
      }

      // Determine migration status
      const migrationStatus = conflictCount > 0 ? 'completed_with_conflicts' : 'completed';

      // Execute migration in a transaction for atomicity
      const result = await db.transaction(async (tx) => {
        // Create migration log with enhanced fields
        const [migrationLog] = await tx.insert(migrationLogs).values({
          adminUserId: req.user.id,
          sourceSetId: sourceSetId,
          destinationSetId: destinationSetId,
          movedCardCount: cardsToMove.length,
          insertForced: shouldForceInsert,
          conflictCount: conflictCount,
          sourceArchived: false, // Will update after checking
          notes: notes || null,
          status: migrationStatus,
        }).returning();

        // Record each card movement for rollback capability
        const cardLogEntries = cardsToMove.map(card => ({
          migrationLogId: migrationLog.id,
          cardId: card.id,
          oldSetId: sourceSetId,
          newSetId: destinationSetId,
          oldIsInsert: card.isInsert,
          newIsInsert: shouldForceInsert ? true : card.isInsert,
        }));

        await tx.insert(migrationLogCards).values(cardLogEntries);

        // Update cards: move to destination set
        if (shouldForceInsert) {
          await tx.update(cards)
            .set({ setId: destinationSetId, isInsert: true })
            .where(eq(cards.setId, sourceSetId));
        } else {
          await tx.update(cards)
            .set({ setId: destinationSetId })
            .where(eq(cards.setId, sourceSetId));
        }

        // Update card counts for both sets
        await tx.execute(sql`
          UPDATE card_sets SET total_cards = (
            SELECT COUNT(*) FROM cards WHERE set_id = card_sets.id
          ) WHERE id IN (${sourceSetId}, ${destinationSetId})
        `);

        // Update destination set name and/or main set if provided
        const destSetUpdates: { name?: string; mainSetId?: number } = {};
        if (newSetName && newSetName.trim()) {
          destSetUpdates.name = newSetName.trim();
        }
        if (newMainSetId) {
          destSetUpdates.mainSetId = newMainSetId;
        }
        if (Object.keys(destSetUpdates).length > 0) {
          await tx.update(cardSets)
            .set(destSetUpdates)
            .where(eq(cardSets.id, destinationSetId));
        }

        // AUTO-ARCHIVE: If source set is now empty AND is non-canonical, archive it
        const sourceCardCountResult = await tx.execute(sql`
          SELECT COUNT(*) as count FROM cards WHERE set_id = ${sourceSetId}
        `);
        const sourceCardCount = sourceCardCountResult.rows[0] as { count: string };
        
        let sourceArchived = false;
        if (parseInt(sourceCardCount.count) === 0 && sourceSet && !sourceSet.canonicalSource) {
          await tx.update(cardSets)
            .set({ isActive: false })
            .where(eq(cardSets.id, sourceSetId));
          
          // Update the log to reflect archival
          await tx.update(migrationLogs)
            .set({ sourceArchived: true })
            .where(eq(migrationLogs.id, migrationLog.id));
          
          sourceArchived = true;
        }

        return { ...migrationLog, sourceArchived };
      });

      res.json({
        success: true,
        message: `Successfully migrated ${cardsToMove.length} cards${result.sourceArchived ? ' (source set auto-archived)' : ''}`,
        migrationLogId: result.id,
        movedCardCount: cardsToMove.length,
        conflictCount: conflictCount,
        insertForced: shouldForceInsert,
        sourceArchived: result.sourceArchived,
        status: migrationStatus,
      });
    } catch (error) {
      console.error('Execute migration error:', error);
      res.status(500).json({ message: "Failed to execute migration" });
    }
  });

  // Migrate selected cards only
  app.post("/api/admin/migration/execute-selected", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: "Admin access required" });
      }

      const { cardIds, sourceSetId, destinationSetId, forceInsert, notes } = req.body;
      
      if (!cardIds || !Array.isArray(cardIds) || cardIds.length === 0) {
        return res.status(400).json({ message: "Card IDs required" });
      }

      if (!destinationSetId) {
        return res.status(400).json({ message: "Destination set ID required" });
      }

      // Get the cards to move
      const cardsToMove = await db.select().from(cards)
        .where(sql`id = ANY(${cardIds})`);

      if (cardsToMove.length === 0) {
        return res.status(400).json({ message: "No valid cards found" });
      }

      // Execute in a transaction for atomicity
      const result = await db.transaction(async (tx) => {
        // Create migration log
        const [migrationLog] = await tx.insert(migrationLogs).values({
          adminUserId: req.user.id,
          sourceSetId: sourceSetId || cardsToMove[0].setId,
          destinationSetId: destinationSetId,
          movedCardCount: cardsToMove.length,
          insertForced: forceInsert || false,
          notes: notes || `Selected ${cardsToMove.length} cards`,
          status: 'completed',
        }).returning();

        // Record each card movement
        const cardLogEntries = cardsToMove.map(card => ({
          migrationLogId: migrationLog.id,
          cardId: card.id,
          oldSetId: card.setId,
          newSetId: destinationSetId,
          oldIsInsert: card.isInsert,
          newIsInsert: forceInsert ? true : card.isInsert,
        }));

        await tx.insert(migrationLogCards).values(cardLogEntries);

        // Update cards
        for (const card of cardsToMove) {
          await tx.update(cards)
            .set({ 
              setId: destinationSetId, 
              isInsert: forceInsert ? true : card.isInsert 
            })
            .where(eq(cards.id, card.id));
        }

        // Update card counts
        const affectedSetIds = [...new Set([...cardsToMove.map(c => c.setId), destinationSetId])];
        for (const setId of affectedSetIds) {
          await tx.execute(sql`
          UPDATE card_sets SET total_cards = (
            SELECT COUNT(*) FROM cards WHERE set_id = ${setId}
          ) WHERE id = ${setId}
        `);
        }

        return migrationLog;
      });

      res.json({
        success: true,
        message: `Successfully migrated ${cardsToMove.length} cards`,
        migrationLogId: result.id,
        movedCardCount: cardsToMove.length,
      });
    } catch (error) {
      console.error('Execute selected migration error:', error);
      res.status(500).json({ message: "Failed to execute migration" });
    }
  });

  // Archive a set (hide from UI)
  app.post("/api/admin/migration/archive-set/:setId", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: "Admin access required" });
      }

      const setId = parseInt(req.params.setId);
      const { confirmWithCards } = req.body; // Typed "ARCHIVE WITH CARDS" confirmation
      
      // Get set info
      const [set] = await db.select({
        name: cardSets.name,
        isCanonical: cardSets.isCanonical,
      }).from(cardSets).where(eq(cardSets.id, setId));

      if (!set) {
        return res.status(404).json({ message: "Set not found" });
      }

      // Check if set has cards
      const cardCount = await db.execute(sql`
        SELECT COUNT(*)::int as count FROM cards WHERE set_id = ${setId}
      `);

      const hasCards = cardCount.rows[0].count > 0;

      // If set has cards, check if any user has these cards in their collection
      if (hasCards) {
        const userCollectionCount = await db.execute(sql`
          SELECT 
            COUNT(DISTINCT uc.user_id)::int as user_count,
            COUNT(uc.id)::int as entry_count
          FROM user_collections uc
          JOIN cards c ON uc.card_id = c.id
          WHERE c.set_id = ${setId}
        `);
        
        const userCount = userCollectionCount.rows[0].user_count || 0;
        const entryCount = userCollectionCount.rows[0].entry_count || 0;
        
        if (userCount > 0) {
          return res.status(400).json({ 
            message: `Cannot archive: ${userCount} user${userCount === 1 ? ' has' : 's have'} ${entryCount} cards from this set in their collection. Migrate cards first.`,
            userCount,
            entryCount,
            blocked: true,
          });
        }
        
        // No users have these cards, require explicit confirmation
        if (confirmWithCards !== 'ARCHIVE WITH CARDS') {
          return res.status(400).json({ 
            message: `Set has ${cardCount.rows[0].count} cards (no users have them). Type "ARCHIVE WITH CARDS" to confirm.`,
            cardCount: cardCount.rows[0].count,
            requiresConfirmation: true,
          });
        }
      }

      // Archive the set
      await db.update(cardSets)
        .set({ isActive: false })
        .where(eq(cardSets.id, setId));

      // Log the action
      await db.insert(adminAuditLogs).values({
        adminUserId: req.user.id,
        actionType: 'archive_set',
        entityType: 'card_set',
        entityId: setId,
        entityName: set.name,
        notes: hasCards ? `Archived with ${cardCount.rows[0].count} cards` : 'Archived empty set',
      });

      res.json({ 
        success: true, 
        message: hasCards 
          ? `Set archived successfully (contained ${cardCount.rows[0].count} cards)` 
          : "Set archived successfully" 
      });
    } catch (error) {
      console.error('Archive set error:', error);
      res.status(500).json({ message: "Failed to archive set" });
    }
  });

  // Unarchive a set
  app.post("/api/admin/migration/unarchive-set/:setId", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: "Admin access required" });
      }

      const setId = parseInt(req.params.setId);

      // Get set info for audit log
      const [set] = await db.select({ name: cardSets.name }).from(cardSets).where(eq(cardSets.id, setId));

      await db.update(cardSets)
        .set({ isActive: true })
        .where(eq(cardSets.id, setId));

      // Log the action
      await db.insert(adminAuditLogs).values({
        adminUserId: req.user.id,
        actionType: 'unarchive_set',
        entityType: 'card_set',
        entityId: setId,
        entityName: set?.name || null,
        notes: null,
      });

      res.json({ success: true, message: "Set unarchived successfully" });
    } catch (error) {
      console.error('Unarchive set error:', error);
      res.status(500).json({ message: "Failed to unarchive set" });
    }
  });

  // Promote a legacy set to canonical/master set status
  app.post("/api/admin/migration/promote-to-canonical/:setId", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: "Admin access required" });
      }

      const setId = parseInt(req.params.setId);
      const { confirmPromotion, year, mainSetId, newName } = req.body; // Require confirmation phrase, year, and optional main set/name

      // Get set info
      const [set] = await db.select({
        id: cardSets.id,
        name: cardSets.name,
        isCanonical: cardSets.isCanonical,
        canonicalSource: cardSets.canonicalSource,
        year: cardSets.year,
        mainSetId: cardSets.mainSetId,
      }).from(cardSets).where(eq(cardSets.id, setId));

      if (!set) {
        return res.status(404).json({ message: "Set not found" });
      }

      if (set.isCanonical || set.canonicalSource === 'csv_master') {
        return res.status(400).json({ message: "This set is already canonical" });
      }

      // Check for existing canonical set with same name
      const existingCanonical = await db.select({ id: cardSets.id, name: cardSets.name })
        .from(cardSets)
        .where(and(
          eq(cardSets.name, set.name),
          eq(cardSets.isCanonical, true),
          ne(cardSets.id, setId)
        ));

      if (existingCanonical.length > 0) {
        return res.status(400).json({ 
          message: `A canonical set with this name already exists (ID: ${existingCanonical[0].id})`,
          existingSetId: existingCanonical[0].id,
        });
      }

      // Require confirmation
      if (confirmPromotion !== 'PROMOTE TO CANONICAL') {
        return res.status(400).json({ 
          message: 'Type "PROMOTE TO CANONICAL" to confirm.',
          requiresConfirmation: true,
        });
      }

      // Get card count for logging
      const cardCount = await db.execute(sql`
        SELECT COUNT(*)::int as count FROM cards WHERE set_id = ${setId}
      `);

      // Get count of subsets (sets that have this set as parent)
      const subsetCount = await db.execute(sql`
        SELECT COUNT(*)::int as count FROM card_sets WHERE main_set_id = ${setId}
      `);

      // Validate and coerce year if provided
      let finalYear = set.year;
      if (year !== undefined && year !== null && year !== '') {
        const parsedYear = parseInt(year, 10);
        if (!isNaN(parsedYear) && parsedYear >= 1900 && parsedYear <= 2100) {
          finalYear = parsedYear;
        }
        // If invalid year provided, just keep existing year
      }

      // Build update object
      const updateData: any = {
        isCanonical: true,
        canonicalSource: 'promoted',
        year: finalYear,
        isActive: true, // Ensure it's active
      };
      
      // Add main set assignment if provided
      if (mainSetId) {
        updateData.mainSetId = mainSetId;
      }
      
      // Add name change if provided
      if (newName && newName.trim()) {
        updateData.name = newName.trim();
      }

      // Promote to canonical (and optionally assign to main set / rename)
      await db.update(cardSets)
        .set(updateData)
        .where(eq(cardSets.id, setId));

      // Log the action
      await db.insert(adminAuditLogs).values({
        adminUserId: req.user.id,
        actionType: 'promote_to_canonical',
        entityType: 'card_set',
        entityId: setId,
        entityName: set.name,
        notes: `Promoted to canonical with ${cardCount.rows[0].count} cards and ${subsetCount.rows[0].count} subsets`,
      });

      res.json({ 
        success: true, 
        message: `"${newName?.trim() || set.name}" promoted to canonical${mainSetId ? ' (assigned to main set)' : ''}`,
        cardCount: cardCount.rows[0].count,
        subsetCount: subsetCount.rows[0].count,
        mainSetAssigned: !!mainSetId,
        renamed: !!(newName?.trim()),
      });
    } catch (error) {
      console.error('Promote to canonical error:', error);
      res.status(500).json({ message: "Failed to promote set to canonical" });
    }
  });

  // Delete a set permanently (dangerous - requires typing confirmation)
  app.delete("/api/admin/migration/delete-set/:setId", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: "Admin access required" });
      }

      const setId = parseInt(req.params.setId);
      const { confirmDelete } = req.body; // Must be "DELETE SET"

      // Get set info
      const [set] = await db.select({
        name: cardSets.name,
        isCanonical: cardSets.isCanonical,
      }).from(cardSets).where(eq(cardSets.id, setId));

      if (!set) {
        return res.status(404).json({ message: "Set not found" });
      }

      // Check if set has cards - MUST be 0 to delete
      const cardCount = await db.execute(sql`
        SELECT COUNT(*)::int as count FROM cards WHERE set_id = ${setId}
      `);

      if (cardCount.rows[0].count > 0) {
        return res.status(400).json({ 
          message: `Cannot delete set with ${cardCount.rows[0].count} cards. Migrate all cards first.`,
          cardCount: cardCount.rows[0].count,
        });
      }

      // Require exact confirmation phrase
      if (confirmDelete !== 'DELETE SET') {
        return res.status(400).json({ 
          message: 'Type "DELETE SET" to permanently delete this set.',
          requiresConfirmation: true,
        });
      }

      // Check for references in other tables (migration logs, etc.)
      const migrationRefs = await db.execute(sql`
        SELECT COUNT(*)::int as count FROM migration_logs 
        WHERE source_set_id = ${setId} OR destination_set_id = ${setId}
      `);

      // Delete the set
      await db.delete(cardSets).where(eq(cardSets.id, setId));

      // Log the action
      await db.insert(adminAuditLogs).values({
        adminUserId: req.user.id,
        actionType: 'delete_set',
        entityType: 'card_set',
        entityId: setId,
        entityName: set.name,
        notes: `Permanently deleted. Had ${migrationRefs.rows[0].count} migration log references.`,
      });

      res.json({ 
        success: true, 
        message: `Set "${set.name}" permanently deleted`,
        deletedSetName: set.name,
      });
    } catch (error) {
      console.error('Delete set error:', error);
      res.status(500).json({ message: "Failed to delete set" });
    }
  });

  // Get migration logs
  app.get("/api/admin/migration/logs", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: "Admin access required" });
      }

      const logs = await db.execute(sql`
        SELECT 
          ml.id,
          ml.admin_user_id as "adminUserId",
          ml.source_set_id as "sourceSetId",
          ml.destination_set_id as "destinationSetId",
          ml.moved_card_count as "movedCardCount",
          ml.insert_forced as "insertForced",
          ml.notes,
          ml.status,
          ml.rolled_back_at as "rolledBackAt",
          ml.created_at as "createdAt",
          ss.name as "sourceSetName",
          ds.name as "destinationSetName",
          u.username as "adminUsername"
        FROM migration_logs ml
        LEFT JOIN card_sets ss ON ml.source_set_id = ss.id
        LEFT JOIN card_sets ds ON ml.destination_set_id = ds.id
        LEFT JOIN users u ON ml.admin_user_id = u.id
        ORDER BY ml.created_at DESC
        LIMIT 100
      `);

      res.json({ logs: logs.rows });
    } catch (error) {
      console.error('Get migration logs error:', error);
      res.status(500).json({ message: "Failed to fetch migration logs" });
    }
  });

  // Rollback a migration
  app.post("/api/admin/migration/rollback/:logId", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: "Admin access required" });
      }

      const logId = parseInt(req.params.logId);

      // Get the migration log
      const [migrationLog] = await db.select().from(migrationLogs).where(eq(migrationLogs.id, logId));

      if (!migrationLog) {
        return res.status(404).json({ message: "Migration log not found" });
      }

      if (migrationLog.status === 'rolled_back') {
        return res.status(400).json({ message: "Migration already rolled back" });
      }

      // Get all card movements from this migration
      const cardMovements = await db.select().from(migrationLogCards)
        .where(eq(migrationLogCards.migrationLogId, logId));

      if (cardMovements.length === 0) {
        return res.status(400).json({ message: "No card movements found for this migration" });
      }

      // Execute rollback in a transaction for atomicity
      await db.transaction(async (tx) => {
        // Rollback each card to its original set and isInsert state
        for (const movement of cardMovements) {
          await tx.update(cards)
            .set({ 
              setId: movement.oldSetId,
              isInsert: movement.oldIsInsert,
            })
            .where(eq(cards.id, movement.cardId));
        }

        // If source set was auto-archived during migration, restore it
        if (migrationLog.sourceArchived) {
          await tx.update(cardSets)
            .set({ isActive: true })
            .where(eq(cardSets.id, migrationLog.sourceSetId));
        }

        // Update card counts for affected sets
        const affectedSetIds = [...new Set([
          ...cardMovements.map(m => m.oldSetId),
          ...cardMovements.map(m => m.newSetId),
        ])];

        for (const setId of affectedSetIds) {
          await tx.execute(sql`
            UPDATE card_sets SET total_cards = (
              SELECT COUNT(*) FROM cards WHERE set_id = ${setId}
            ) WHERE id = ${setId}
          `);
        }

        // Update migration log status
        await tx.update(migrationLogs)
          .set({ status: 'rolled_back', rolledBackAt: new Date() })
          .where(eq(migrationLogs.id, logId));
      });

      res.json({ 
        success: true, 
        message: `Successfully rolled back ${cardMovements.length} cards${migrationLog.sourceArchived ? ' (source set restored)' : ''}`,
        rolledBackCount: cardMovements.length,
        sourceRestored: migrationLog.sourceArchived || false,
      });
    } catch (error) {
      console.error('Rollback migration error:', error);
      res.status(500).json({ message: "Failed to rollback migration" });
    }
  });

  // Get main sets (for filter dropdown)
  app.get("/api/admin/migration/main-sets", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: "Admin access required" });
      }

      const allMainSets = await db.select({
        id: mainSets.id,
        name: mainSets.name,
        thumbnailImageUrl: mainSets.thumbnailImageUrl,
      }).from(mainSets).orderBy(mainSets.name);

      res.json({ mainSets: allMainSets });
    } catch (error) {
      console.error('Get main sets error:', error);
      res.status(500).json({ message: "Failed to fetch main sets" });
    }
  });

  // Get all cards from a set (for selective migration)
  app.get("/api/admin/migration/sets/:setId/all-cards", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: "Admin access required" });
      }

      const setId = parseInt(req.params.setId);
      const { page = '1', limit = '50' } = req.query;
      const offset = (parseInt(page as string) - 1) * parseInt(limit as string);
      
      const allCards = await db.execute(sql`
        SELECT 
          id,
          card_number as "cardNumber",
          name,
          variation,
          is_insert as "isInsert",
          front_image_url as "frontImageUrl",
          estimated_value as "estimatedValue"
        FROM cards
        WHERE set_id = ${setId}
        ORDER BY ${cardNumberNaturalSortKey(sql`card_number`)}, lower(card_number), id
        LIMIT ${parseInt(limit as string)}
        OFFSET ${offset}
      `);

      const totalResult = await db.execute(sql`
        SELECT COUNT(*)::int as count FROM cards WHERE set_id = ${setId}
      `);

      res.json({ 
        cards: allCards.rows,
        total: totalResult.rows[0].count,
        page: parseInt(page as string),
        limit: parseInt(limit as string),
      });
    } catch (error) {
      console.error('Get all cards error:', error);
      res.status(500).json({ message: "Failed to fetch cards" });
    }
  });

  // Canonical taxonomy CSV import - ADD ONLY (no updates)
  app.post("/api/admin/canonical-taxonomy-import", authenticateUser, upload.single('csv'), async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: "Admin access required" });
      }

      const dryRun = req.body.dryRun === 'true';
      
      if (!req.file) {
        return res.status(400).json({ message: "CSV file required" });
      }

      // Slug generation function - deterministic and normalized
      const generateSlug = (text: string): string => {
        return text
          .toLowerCase()
          .trim()
          .replace(/['']/g, '')           // Remove apostrophes
          .replace(/[&]/g, 'and')         // Replace & with and
          .replace(/[^\w\s-]/g, '')       // Remove special chars except spaces/hyphens
          .replace(/\s+/g, '-')           // Replace spaces with hyphens
          .replace(/-+/g, '-')            // Collapse multiple hyphens
          .replace(/^-|-$/g, '');         // Remove leading/trailing hyphens
      };

      // Parse CSV
      const csvContent = req.file.buffer.toString('utf-8');
      const lines = csvContent.split('\n').filter(line => line.trim());
      const headers = lines[0].split(',').map(h => h.trim());
      
      // Find column indices
      const yearIdx = headers.findIndex(h => h.toLowerCase().includes('year'));
      const mainSetIdx = headers.findIndex(h => h.toLowerCase().includes('main set'));
      const subsetIdx = headers.findIndex(h => h.toLowerCase().includes('sub set'));
      
      if (yearIdx === -1 || mainSetIdx === -1 || subsetIdx === -1) {
        return res.status(400).json({ 
          message: "CSV must have columns: Set Year, Main Set Name, Sub Set Name",
          foundHeaders: headers,
        });
      }

      // Parse CSV rows (handle quoted fields with commas)
      const parseCSVLine = (line: string): string[] => {
        const result: string[] = [];
        let current = '';
        let inQuotes = false;
        for (let i = 0; i < line.length; i++) {
          const char = line[i];
          if (char === '"') {
            inQuotes = !inQuotes;
          } else if (char === ',' && !inQuotes) {
            result.push(current.trim());
            current = '';
          } else {
            current += char;
          }
        }
        result.push(current.trim());
        return result;
      };

      // Collect unique main sets and subsets from CSV
      const mainSetsFromCSV = new Map<string, { name: string; slug: string }>();
      const subsetsFromCSV: Array<{ year: number; mainSetName: string; mainSetSlug: string; subsetName: string; subsetSlug: string }> = [];

      for (let i = 1; i < lines.length; i++) {
        const cols = parseCSVLine(lines[i]);
        if (cols.length < Math.max(yearIdx, mainSetIdx, subsetIdx) + 1) continue;
        
        const year = parseInt(cols[yearIdx]);
        const mainSetName = cols[mainSetIdx]?.trim();
        const subsetName = cols[subsetIdx]?.trim();
        
        if (!year || !mainSetName) continue;
        
        const mainSetSlug = generateSlug(mainSetName);
        
        // Track unique main sets
        if (!mainSetsFromCSV.has(mainSetSlug)) {
          mainSetsFromCSV.set(mainSetSlug, { name: mainSetName, slug: mainSetSlug });
        }
        
        // For subsets, create a compound slug: year-mainsetslug-subsetslug
        // If subset is empty, use "base" as the subset name
        const actualSubsetName = subsetName || 'Base';
        const subsetSlug = `${year}-${mainSetSlug}-${generateSlug(actualSubsetName)}`;
        
        subsetsFromCSV.push({
          year,
          mainSetName,
          mainSetSlug,
          subsetName: actualSubsetName,
          subsetSlug,
        });
      }

      // Get existing main sets by slug
      const existingMainSets = await db.execute(sql`
        SELECT id, slug, name FROM main_sets
      `);
      const existingMainSetSlugs = new Set(existingMainSets.rows.map((r: any) => r.slug));
      const mainSetIdBySlug = new Map(existingMainSets.rows.map((r: any) => [r.slug, r.id]));

      // Get existing card_sets by slug
      const existingCardSets = await db.execute(sql`
        SELECT id, slug, name FROM card_sets
      `);
      const existingCardSetSlugs = new Set(existingCardSets.rows.map((r: any) => r.slug));

      // Determine what to ADD (not update)
      const mainSetsToAdd: Array<{ name: string; slug: string }> = [];
      for (const [slug, data] of mainSetsFromCSV) {
        if (!existingMainSetSlugs.has(slug)) {
          mainSetsToAdd.push(data);
        }
      }

      const subsetsToAdd: Array<{ year: number; mainSetSlug: string; subsetName: string; subsetSlug: string }> = [];
      const seenSubsetSlugs = new Set<string>();
      for (const subset of subsetsFromCSV) {
        if (!existingCardSetSlugs.has(subset.subsetSlug) && !seenSubsetSlugs.has(subset.subsetSlug)) {
          subsetsToAdd.push(subset);
          seenSubsetSlugs.add(subset.subsetSlug);
        }
      }

      // DRY RUN: Return report without making changes
      if (dryRun) {
        return res.json({
          dryRun: true,
          summary: {
            totalMainSetsInCSV: mainSetsFromCSV.size,
            totalSubsetsInCSV: subsetsFromCSV.length,
            mainSetsToAdd: mainSetsToAdd.length,
            subsetsToAdd: subsetsToAdd.length,
            mainSetsSkipped: mainSetsFromCSV.size - mainSetsToAdd.length,
            subsetsSkipped: subsetsFromCSV.length - subsetsToAdd.length,
          },
          mainSetsToAdd: mainSetsToAdd.slice(0, 50), // Sample
          subsetsToAdd: subsetsToAdd.slice(0, 100), // Sample
        });
      }

      // APPLY: Insert new entries
      let mainSetsAdded = 0;
      let subsetsAdded = 0;
      const newMainSetIds = new Map<string, number>();

      // Insert new main sets
      for (const ms of mainSetsToAdd) {
        const result = await db.execute(sql`
          INSERT INTO main_sets (name, slug, created_at)
          VALUES (${ms.name}, ${ms.slug}, NOW())
          RETURNING id
        `);
        newMainSetIds.set(ms.slug, result.rows[0].id as number);
        mainSetsAdded++;
      }

      // Combine existing + new main set IDs
      for (const [slug, id] of mainSetIdBySlug) {
        if (!newMainSetIds.has(slug)) {
          newMainSetIds.set(slug, id as number);
        }
      }

      // Insert new subsets
      for (const sub of subsetsToAdd) {
        const mainSetId = newMainSetIds.get(sub.mainSetSlug);
        if (!mainSetId) {
          console.warn(`Main set not found for slug: ${sub.mainSetSlug}`);
          continue;
        }

        await db.execute(sql`
          INSERT INTO card_sets (name, year, slug, main_set_id, is_active, is_canonical, canonical_source, total_cards, created_at)
          VALUES (${sub.subsetName}, ${sub.year}, ${sub.subsetSlug}, ${mainSetId}, true, true, 'csv_master', 0, NOW())
        `);
        subsetsAdded++;
      }

      // Log the import
      await db.insert(adminAuditLogs).values({
        adminUserId: req.user.id,
        actionType: 'canonical_taxonomy_import',
        entityType: 'taxonomy',
        entityId: null,
        entityName: req.file.originalname || 'taxonomy_import.csv',
        notes: `Added ${mainSetsAdded} main sets, ${subsetsAdded} subsets. Skipped ${mainSetsFromCSV.size - mainSetsAdded} existing main sets, ${subsetsFromCSV.length - subsetsAdded} existing subsets.`,
      });

      // Verification counts
      const finalCounts = await db.execute(sql`
        SELECT 
          (SELECT COUNT(*) FROM main_sets) as total_main_sets,
          (SELECT COUNT(*) FROM card_sets WHERE canonical_source = 'csv_master') as canonical_subsets
      `);

      res.json({
        success: true,
        applied: {
          mainSetsAdded,
          subsetsAdded,
          mainSetsSkipped: mainSetsFromCSV.size - mainSetsAdded,
          subsetsSkipped: subsetsFromCSV.length - subsetsAdded,
        },
        verification: {
          totalMainSets: finalCounts.rows[0].total_main_sets,
          totalCanonicalSubsets: finalCounts.rows[0].canonical_subsets,
        },
      });

    } catch (error) {
      console.error('Canonical taxonomy import error:', error);
      res.status(500).json({ message: "Failed to import taxonomy", error: String(error) });
    }
  });

  // Register marketplace routes
  registerMarketplaceRoutes(app, authenticateUser);

  // ============================================
  // LEGACY SET ARCHIVE SYSTEM
  // ============================================

  // DRY RUN - Generate report of legacy sets/subsets that would be archived
  app.get("/api/admin/archive-legacy/dry-run", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: "Admin access required" });
      }

      const cutoffDate = '2026-01-25';
      console.log(`[ARCHIVE DRY RUN] Analyzing legacy sets created before ${cutoffDate}`);

      // Get candidate main_sets (non-canonical only)
      const mainSetCandidates = await db.execute(sql`
        SELECT 
          ms.id,
          ms.name,
          ms.created_at,
          ms.is_active,
          (SELECT COUNT(*) FROM card_sets cs WHERE cs.main_set_id = ms.id) as child_set_count,
          (SELECT COUNT(*) FROM cards c JOIN card_sets cs ON c.set_id = cs.id WHERE cs.main_set_id = ms.id) as total_cards,
          (SELECT COUNT(DISTINCT uc.card_id) FROM user_collections uc 
           JOIN cards c ON uc.card_id = c.id 
           JOIN card_sets cs ON c.set_id = cs.id 
           WHERE cs.main_set_id = ms.id) as cards_in_collections,
          (SELECT COUNT(*) FROM card_sets cs WHERE cs.main_set_id = ms.id 
           AND (cs.canonical_source IS NOT NULL OR cs.is_canonical = true)) as canonical_child_count
        FROM main_sets ms
        WHERE ms.created_at < ${cutoffDate}::timestamp
        AND ms.is_active = true
        ORDER BY ms.created_at ASC
      `);

      // Filter out main sets that have canonical children
      const archivableMainSets = mainSetCandidates.rows.filter((row: any) => 
        parseInt(row.canonical_child_count) === 0
      );

      // Get candidate card_sets (non-canonical only)
      const cardSetCandidates = await db.execute(sql`
        SELECT 
          cs.id,
          cs.name,
          cs.year,
          cs.main_set_id,
          cs.created_at,
          cs.is_active,
          cs.canonical_source,
          cs.is_canonical,
          (SELECT COUNT(*) FROM cards c WHERE c.set_id = cs.id) as card_count,
          (SELECT COUNT(*) FROM user_collections uc 
           JOIN cards c ON uc.card_id = c.id 
           WHERE c.set_id = cs.id) as cards_in_collections
        FROM card_sets cs
        WHERE cs.created_at < ${cutoffDate}::timestamp
        AND cs.is_active = true
        AND cs.canonical_source IS NULL
        AND cs.is_canonical = false
        ORDER BY cs.created_at ASC
      `);

      // Calculate summary
      const summary = {
        cutoffDate,
        mainSetCandidates: archivableMainSets.length,
        cardSetCandidates: cardSetCandidates.rows.length,
        totalCardsUnderMainSets: archivableMainSets.reduce((sum: number, r: any) => sum + parseInt(r.total_cards || 0), 0),
        totalCardsUnderCardSets: cardSetCandidates.rows.reduce((sum: number, r: any) => sum + parseInt(r.card_count || 0), 0),
        userCollectionsAffectedFromMainSets: archivableMainSets.reduce((sum: number, r: any) => sum + parseInt(r.cards_in_collections || 0), 0),
        userCollectionsAffectedFromCardSets: cardSetCandidates.rows.reduce((sum: number, r: any) => sum + parseInt(r.cards_in_collections || 0), 0),
        skippedMainSetsWithCanonicalChildren: mainSetCandidates.rows.length - archivableMainSets.length,
      };

      // Generate CSV content
      const mainSetsCsv = [
        'main_set_id,name,created_at,child_set_count,total_cards,cards_in_collections,has_canonical_children,archive_candidate',
        ...mainSetCandidates.rows.map((row: any) => {
          const hasCanonical = parseInt(row.canonical_child_count) > 0;
          return `${row.id},"${(row.name || '').replace(/"/g, '""')}",${row.created_at},${row.child_set_count},${row.total_cards},${row.cards_in_collections},${hasCanonical},${!hasCanonical}`;
        })
      ].join('\n');

      const cardSetsCsv = [
        'set_id,name,year,main_set_id,created_at,card_count,cards_in_collections,canonical_source,is_canonical,archive_candidate',
        ...cardSetCandidates.rows.map((row: any) => 
          `${row.id},"${(row.name || '').replace(/"/g, '""')}",${row.year},${row.main_set_id || ''},${row.created_at},${row.card_count},${row.cards_in_collections},${row.canonical_source || ''},${row.is_canonical},true`
        )
      ].join('\n');

      console.log(`[ARCHIVE DRY RUN] Complete. Main sets: ${summary.mainSetCandidates}, Card sets: ${summary.cardSetCandidates}`);

      res.json({
        summary,
        mainSets: archivableMainSets,
        cardSets: cardSetCandidates.rows,
        csvData: {
          mainSets: mainSetsCsv,
          cardSets: cardSetsCsv
        }
      });
    } catch (error: any) {
      console.error('[ARCHIVE DRY RUN] Error:', error);
      res.status(500).json({ message: `Dry run failed: ${error.message}` });
    }
  });

  // APPLY ARCHIVE - Actually archive the legacy sets (soft delete)
  app.post("/api/admin/archive-legacy/apply", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: "Admin access required" });
      }

      const { confirmationText } = req.body;
      if (confirmationText !== 'ARCHIVE LEGACY SETS') {
        return res.status(400).json({ 
          message: "Confirmation required. Please type 'ARCHIVE LEGACY SETS' to proceed." 
        });
      }

      const cutoffDate = '2026-01-25';
      const now = new Date();
      console.log(`[ARCHIVE APPLY] Starting archive of legacy sets created before ${cutoffDate}`);

      // Archive main_sets that have no canonical children
      const mainSetResult = await db.execute(sql`
        UPDATE main_sets ms
        SET is_active = false, archived_at = ${now}
        WHERE ms.created_at < ${cutoffDate}::timestamp
        AND ms.is_active = true
        AND NOT EXISTS (
          SELECT 1 FROM card_sets cs 
          WHERE cs.main_set_id = ms.id 
          AND (cs.canonical_source IS NOT NULL OR cs.is_canonical = true)
        )
        RETURNING id, name
      `);

      // Archive card_sets that are non-canonical
      const cardSetResult = await db.execute(sql`
        UPDATE card_sets
        SET is_active = false, archived_at = ${now}
        WHERE created_at < ${cutoffDate}::timestamp
        AND is_active = true
        AND canonical_source IS NULL
        AND is_canonical = false
        RETURNING id, name
      `);

      // Log the archive action
      console.log(`[ARCHIVE APPLY] Archived ${mainSetResult.rows.length} main sets, ${cardSetResult.rows.length} card sets`);


      res.json({
        success: true,
        message: `Archived ${mainSetResult.rows.length} main sets and ${cardSetResult.rows.length} card sets`,
        archivedMainSets: mainSetResult.rows.length,
        archivedCardSets: cardSetResult.rows.length,
        cutoffDate,
        archivedAt: now.toISOString()
      });
    } catch (error: any) {
      console.error('[ARCHIVE APPLY] Error:', error);
      res.status(500).json({ message: `Archive failed: ${error.message}` });
    }
  });

  // ============ BASE SET POPULATION TOOL ============
  
  // Get all main sets with empty base subsets
  app.get("/api/admin/empty-base-sets", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: "Admin access required" });
      }

      // Find main sets where the base subset (name = mainSetName - mainSetName) has 0 cards
      const result = await db.execute(sql`
        SELECT 
          ms.id as main_set_id,
          ms.name as main_set_name,
          cs.id as base_set_id,
          cs.name as base_set_name,
          cs.total_cards as base_card_count,
          cs.year,
          (
            SELECT json_agg(json_build_object(
              'id', sibling.id,
              'name', sibling.name,
              'total_cards', sibling.total_cards,
              'is_insert_subset', sibling.is_insert_subset
            ) ORDER BY sibling.total_cards DESC NULLS LAST)
            FROM card_sets sibling
            WHERE sibling.main_set_id = ms.id
              AND sibling.is_active = true
              AND sibling.id != cs.id
              AND (sibling.total_cards > 0 OR sibling.total_cards IS NOT NULL)
          ) as sibling_sets
        FROM main_sets ms
        JOIN card_sets cs ON cs.main_set_id = ms.id
        WHERE ms.is_active = true
          AND cs.is_active = true
          AND cs.name = CONCAT(ms.name, ' - ', ms.name)
          AND (cs.total_cards = 0 OR cs.total_cards IS NULL)
        ORDER BY cs.year DESC, ms.name
      `);

      // For each result, suggest the best source subset
      const resultsWithSuggestions = result.rows.map((row: any) => {
        const siblings = row.sibling_sets || [];
        let suggestedSource = null;
        let suggestionReason = '';

        // Find the best source - prefer largest non-insert subset
        const nonInserts = siblings.filter((s: any) => !s.is_insert_subset && s.total_cards > 0);
        const inserts = siblings.filter((s: any) => s.is_insert_subset && s.total_cards > 0);
        
        // Check for common parallel names that typically match base
        const parallelNames = ['Black Foil', 'Blue Foil', 'Chrome', 'Base Chrome', 'Silver', 'Gold'];
        
        for (const name of parallelNames) {
          const match = siblings.find((s: any) => 
            s.name.toLowerCase().includes(name.toLowerCase()) && s.total_cards >= 50
          );
          if (match) {
            suggestedSource = match;
            suggestionReason = `Common parallel "${name}" with ${match.total_cards} cards`;
            break;
          }
        }
        
        // If no parallel found, use largest non-insert
        if (!suggestedSource && nonInserts.length > 0) {
          suggestedSource = nonInserts[0];
          suggestionReason = `Largest non-insert subset with ${suggestedSource.total_cards} cards`;
        }
        
        // Fallback to largest insert if no non-insert available
        if (!suggestedSource && inserts.length > 0) {
          suggestedSource = inserts[0];
          suggestionReason = `Largest subset (insert) with ${suggestedSource.total_cards} cards`;
        }

        // Count siblings that have cards (usable sources)
        const siblingsWithCards = siblings.filter((s: any) => s.total_cards > 0);

        return {
          mainSetId: row.main_set_id,
          mainSetName: row.main_set_name,
          baseSetId: row.base_set_id,
          baseSetName: row.base_set_name,
          year: row.year,
          siblingCount: siblings.length,
          siblingsWithCardsCount: siblingsWithCards.length,
          siblings: siblings, // Show all subsets
          suggestedSourceId: suggestedSource?.id || null,
          suggestedSourceName: suggestedSource?.name || null,
          suggestedSourceCardCount: suggestedSource?.total_cards || 0,
          suggestionReason
        };
      });

      // Filter out sets with no usable subsets (no siblings with cards)
      const filteredResults = resultsWithSuggestions.filter((set: any) => set.siblingsWithCardsCount > 0);

      res.json({
        total: filteredResults.length,
        sets: filteredResults
      });
    } catch (error: any) {
      console.error('[EMPTY BASE SETS] Error:', error);
      res.status(500).json({ message: `Failed to get empty base sets: ${error.message}` });
    }
  });

  // Preview copying cards from source to base set
  app.get("/api/admin/base-set-population/preview", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: "Admin access required" });
      }

      const sourceSetId = parseInt(req.query.sourceSetId as string);
      const baseSetId = parseInt(req.query.baseSetId as string);

      if (!sourceSetId || !baseSetId) {
        return res.status(400).json({ message: "sourceSetId and baseSetId are required" });
      }

      // Get source cards
      const sourceCards = await db.execute(sql`
        SELECT id, card_number, name, variation
        FROM cards
        WHERE set_id = ${sourceSetId}
        ORDER BY ${cardNumberNaturalSortKey(sql`card_number`)}, lower(card_number), id
      `);

      // Get existing base cards (should be empty but check anyway)
      const existingBaseCards = await db.execute(sql`
        SELECT id, card_number, name
        FROM cards
        WHERE set_id = ${baseSetId}
      `);

      // Get set info
      const sourceSet = await db.execute(sql`
        SELECT cs.name, cs.total_cards, ms.name as main_set_name
        FROM card_sets cs
        JOIN main_sets ms ON cs.main_set_id = ms.id
        WHERE cs.id = ${sourceSetId}
      `);

      const baseSet = await db.execute(sql`
        SELECT cs.name, cs.total_cards
        FROM card_sets cs
        WHERE cs.id = ${baseSetId}
      `);

      res.json({
        sourceSetId,
        sourceSetName: sourceSet.rows[0]?.name || 'Unknown',
        sourceCardCount: sourceCards.rows.length,
        baseSetId,
        baseSetName: baseSet.rows[0]?.name || 'Unknown',
        existingBaseCardCount: existingBaseCards.rows.length,
        sampleCards: sourceCards.rows.slice(0, 10).map((c: any) => ({
          cardNumber: c.card_number,
          name: c.name
        }))
      });
    } catch (error: any) {
      console.error('[BASE SET PREVIEW] Error:', error);
      res.status(500).json({ message: `Preview failed: ${error.message}` });
    }
  });

  // Execute: Copy card names/numbers from source to base set
  app.post("/api/admin/base-set-population/execute", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: "Admin access required" });
      }

      const { sourceSetId, baseSetId } = req.body;

      if (!sourceSetId || !baseSetId) {
        return res.status(400).json({ message: "sourceSetId and baseSetId are required" });
      }

      console.log(`[BASE SET POPULATE] Copying cards from set ${sourceSetId} to base set ${baseSetId}`);

      // Validate source and base belong to same main set
      const validation = await db.execute(sql`
        SELECT 
          s.main_set_id as source_main_set_id,
          b.main_set_id as base_main_set_id,
          ms.name as main_set_name,
          b.name as base_set_name
        FROM card_sets s
        JOIN card_sets b ON b.id = ${baseSetId}
        JOIN main_sets ms ON ms.id = b.main_set_id
        WHERE s.id = ${sourceSetId}
      `);

      if (validation.rows.length === 0) {
        return res.status(400).json({ message: "Source or base set not found" });
      }

      const { source_main_set_id, base_main_set_id, main_set_name, base_set_name } = validation.rows[0] as any;
      
      if (source_main_set_id !== base_main_set_id) {
        return res.status(400).json({ message: "Source and base sets must belong to the same main set" });
      }

      // Verify base set is the canonical base subset (name = "MainSetName - MainSetName")
      const expectedBaseName = `${main_set_name} - ${main_set_name}`;
      if (base_set_name !== expectedBaseName) {
        return res.status(400).json({ message: "Target set is not the canonical base subset for this main set" });
      }

      // Get source cards
      const sourceCards = await db.execute(sql`
        SELECT card_number, name, description, rarity
        FROM cards
        WHERE set_id = ${sourceSetId}
        ORDER BY ${cardNumberNaturalSortKey(sql`card_number`)}, lower(card_number), id
      `);

      if (sourceCards.rows.length === 0) {
        return res.status(400).json({ message: "Source set has no cards to copy" });
      }

      // Check if base set already has cards
      const existingCount = await db.execute(sql`
        SELECT COUNT(*) as count FROM cards WHERE set_id = ${baseSetId}
      `);

      if (parseInt(existingCount.rows[0].count) > 0) {
        return res.status(400).json({ 
          message: `Base set already has ${existingCount.rows[0].count} cards. Clear them first or use a different approach.` 
        });
      }

      // Use transaction for atomic insert
      await db.execute(sql`BEGIN`);
      
      try {
        // Bulk insert using VALUES clause
        const cardRows = sourceCards.rows as any[];
        const batchSize = 100;
        let insertedCount = 0;

        for (let i = 0; i < cardRows.length; i += batchSize) {
          const batch = cardRows.slice(i, i + batchSize);
          
          for (const card of batch) {
            await db.execute(sql`
              INSERT INTO cards (set_id, card_number, name, description, rarity, is_insert)
              VALUES (${baseSetId}, ${card.card_number}, ${card.name}, ${card.description}, ${card.rarity}, false)
            `);
            insertedCount++;
          }
        }

        // Update base set card count
        await db.execute(sql`
          UPDATE card_sets SET total_cards = ${insertedCount} WHERE id = ${baseSetId}
        `);

        await db.execute(sql`COMMIT`);

        console.log(`[BASE SET POPULATE] Inserted ${insertedCount} cards into base set ${baseSetId}`);

        res.json({
          success: true,
          message: `Populated base set with ${insertedCount} cards`,
          insertedCount,
          sourceSetId,
          baseSetId
        });
      } catch (txError: any) {
        await db.execute(sql`ROLLBACK`);
        throw txError;
      }
    } catch (error: any) {
      console.error('[BASE SET POPULATE] Error:', error);
      res.status(500).json({ message: `Population failed: ${error.message}` });
    }
  });

  // Batch execute: Populate multiple base sets at once
  app.post("/api/admin/base-set-population/batch-execute", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: "Admin access required" });
      }

      const { items } = req.body; // Array of { sourceSetId, baseSetId }

      if (!items || !Array.isArray(items) || items.length === 0) {
        return res.status(400).json({ message: "items array is required" });
      }

      console.log(`[BATCH BASE SET POPULATE] Processing ${items.length} sets`);

      const results = [];
      let successCount = 0;
      let errorCount = 0;

      for (const item of items) {
        const { sourceSetId, baseSetId } = item;
        
        try {
          // Validate source and base belong to same main set
          const validation = await db.execute(sql`
            SELECT 
              s.main_set_id as source_main_set_id,
              b.main_set_id as base_main_set_id,
              ms.name as main_set_name,
              b.name as base_set_name
            FROM card_sets s
            JOIN card_sets b ON b.id = ${baseSetId}
            JOIN main_sets ms ON ms.id = b.main_set_id
            WHERE s.id = ${sourceSetId}
          `);

          if (validation.rows.length === 0) {
            results.push({ baseSetId, success: false, error: 'Source or base set not found' });
            errorCount++;
            continue;
          }

          const { source_main_set_id, base_main_set_id, main_set_name, base_set_name } = validation.rows[0] as any;
          
          if (source_main_set_id !== base_main_set_id) {
            results.push({ baseSetId, success: false, error: 'Source and base sets must belong to the same main set' });
            errorCount++;
            continue;
          }

          // Verify base set is the canonical base subset
          const expectedBaseName = `${main_set_name} - ${main_set_name}`;
          if (base_set_name !== expectedBaseName) {
            results.push({ baseSetId, success: false, error: 'Target set is not the canonical base subset' });
            errorCount++;
            continue;
          }

          // Get source cards
          const sourceCards = await db.execute(sql`
            SELECT card_number, name, description, rarity
            FROM cards
            WHERE set_id = ${sourceSetId}
            ORDER BY ${cardNumberNaturalSortKey(sql`card_number`)}, lower(card_number), id
          `);

          if (sourceCards.rows.length === 0) {
            results.push({ baseSetId, success: false, error: 'Source set has no cards' });
            errorCount++;
            continue;
          }

          // Check if base set already has cards
          const existingCount = await db.execute(sql`
            SELECT COUNT(*) as count FROM cards WHERE set_id = ${baseSetId}
          `);

          if (parseInt(existingCount.rows[0].count) > 0) {
            results.push({ baseSetId, success: false, error: 'Base set already has cards' });
            errorCount++;
            continue;
          }

          // Use transaction for each set's population
          await db.execute(sql`BEGIN`);
          
          try {
            // Insert cards
            let insertedCount = 0;
            for (const card of sourceCards.rows as any[]) {
              await db.execute(sql`
                INSERT INTO cards (set_id, card_number, name, description, rarity, is_insert)
                VALUES (${baseSetId}, ${card.card_number}, ${card.name}, ${card.description}, ${card.rarity}, false)
              `);
              insertedCount++;
            }

            // Update card count
            await db.execute(sql`
              UPDATE card_sets SET total_cards = ${insertedCount} WHERE id = ${baseSetId}
            `);

            await db.execute(sql`COMMIT`);
            results.push({ baseSetId, success: true, insertedCount });
            successCount++;
          } catch (txError: any) {
            await db.execute(sql`ROLLBACK`);
            throw txError;
          }
        } catch (err: any) {
          results.push({ baseSetId, success: false, error: err.message });
          errorCount++;
        }
      }

      console.log(`[BATCH BASE SET POPULATE] Complete: ${successCount} success, ${errorCount} errors`);

      res.json({
        success: true,
        message: `Processed ${items.length} sets: ${successCount} successful, ${errorCount} errors`,
        successCount,
        errorCount,
        results
      });
    } catch (error: any) {
      console.error('[BATCH BASE SET POPULATE] Error:', error);
      res.status(500).json({ message: `Batch population failed: ${error.message}` });
    }
  });

  // Assign a subset as the base set (rename it to the canonical base set name)
  app.post("/api/admin/assign-base-set", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: "Admin access required" });
      }

      const { items } = req.body; // Array of { mainSetId, sourceSetId, currentBaseSetId }

      if (!items || !Array.isArray(items) || items.length === 0) {
        return res.status(400).json({ message: "items array is required" });
      }

      console.log(`[ASSIGN BASE SET] Processing ${items.length} sets`);

      const results = [];
      let successCount = 0;
      let errorCount = 0;

      for (const item of items) {
        const { mainSetId, sourceSetId, currentBaseSetId } = item;
        
        try {
          // Get main set name
          const mainSetInfo = await db.execute(sql`
            SELECT name FROM main_sets WHERE id = ${mainSetId}
          `);

          if (mainSetInfo.rows.length === 0) {
            results.push({ mainSetId, success: false, error: 'Main set not found' });
            errorCount++;
            continue;
          }

          const mainSetName = (mainSetInfo.rows[0] as any).name;
          const canonicalBaseName = `${mainSetName} - ${mainSetName}`;

          // Use transaction
          await db.execute(sql`BEGIN`);
          
          try {
            // Archive the current empty base set
            const now = new Date();
            await db.execute(sql`
              UPDATE card_sets 
              SET is_active = false, archived_at = ${now}
              WHERE id = ${currentBaseSetId}
            `);

            // Rename the source set to be the canonical base set
            await db.execute(sql`
              UPDATE card_sets 
              SET name = ${canonicalBaseName}
              WHERE id = ${sourceSetId}
            `);

            await db.execute(sql`COMMIT`);
            
            console.log(`[ASSIGN BASE SET] Assigned set ${sourceSetId} as base for "${mainSetName}"`);
            results.push({ mainSetId, success: true, newBaseSetId: sourceSetId });
            successCount++;
          } catch (txError: any) {
            await db.execute(sql`ROLLBACK`);
            throw txError;
          }
        } catch (err: any) {
          results.push({ mainSetId, success: false, error: err.message });
          errorCount++;
        }
      }

      console.log(`[ASSIGN BASE SET] Complete: ${successCount} success, ${errorCount} errors`);

      res.json({
        success: true,
        message: `Assigned ${successCount} sets as base, ${errorCount} errors`,
        successCount,
        errorCount,
        results
      });
    } catch (error: any) {
      console.error('[ASSIGN BASE SET] Error:', error);
      res.status(500).json({ message: `Assignment failed: ${error.message}` });
    }
  });

  // Archive a single main set and all its subsets
  app.post("/api/admin/archive-main-set/:mainSetId", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: "Admin access required" });
      }

      const mainSetId = parseInt(req.params.mainSetId);
      if (!mainSetId) {
        return res.status(400).json({ message: "mainSetId is required" });
      }

      const now = new Date();

      // Get main set info for logging
      const mainSetInfo = await db.execute(sql`
        SELECT name FROM main_sets WHERE id = ${mainSetId}
      `);

      if (mainSetInfo.rows.length === 0) {
        return res.status(404).json({ message: "Main set not found" });
      }

      const mainSetName = (mainSetInfo.rows[0] as any).name;
      console.log(`[ARCHIVE] Archiving main set: ${mainSetName} (ID: ${mainSetId})`);

      // Use transaction
      await db.execute(sql`BEGIN`);
      
      try {
        // Archive all card_sets under this main set
        const subsetResult = await db.execute(sql`
          UPDATE card_sets 
          SET is_active = false, archived_at = ${now}
          WHERE main_set_id = ${mainSetId} AND is_active = true
          RETURNING id
        `);

        // Archive the main set
        await db.execute(sql`
          UPDATE main_sets 
          SET is_active = false, archived_at = ${now}
          WHERE id = ${mainSetId}
        `);

        await db.execute(sql`COMMIT`);

        console.log(`[ARCHIVE] Archived main set ${mainSetName} and ${subsetResult.rows.length} subsets`);

        res.json({
          success: true,
          message: `Archived "${mainSetName}" and ${subsetResult.rows.length} subsets`,
          mainSetId,
          archivedSubsets: subsetResult.rows.length
        });
      } catch (txError: any) {
        await db.execute(sql`ROLLBACK`);
        throw txError;
      }
    } catch (error: any) {
      console.error('[ARCHIVE] Error:', error);
      res.status(500).json({ message: `Archive failed: ${error.message}` });
    }
  });

  // ==================== PHASE A: SN NORMALIZE ====================
  app.post("/api/admin/sn-normalize", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: "Admin access required" });
      }

      const { mode, batchSize } = req.body;
      if (!mode || !["dry-run", "apply"].includes(mode)) {
        return res.status(400).json({ message: "mode must be 'dry-run' or 'apply'" });
      }

      const batch = batchSize || 1000;
      const snRegex = /^(.*?)(SN)(\d+)$/i;

      console.log(`[SN-NORMALIZE] Starting ${mode} mode, batchSize=${batch}`);

      const snCards = await db.execute(sql`
        SELECT c.id, c.set_id, c.card_number, c.name, c.description
        FROM cards c
        WHERE c.name ~* 'SN[0-9]+$'
        ORDER BY c.set_id, ${cardNumberNaturalSortKey(sql`c.card_number`)}, lower(c.card_number), c.id
      `);

      console.log(`[SN-NORMALIZE] Found ${snCards.rows.length} cards with SN pattern`);

      const csvHeader = (obj: any) => Object.keys(obj).join(',');
      const csvRow = (obj: any) => Object.values(obj).map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',');

      const report: any[] = [];
      let wouldUpdateName = 0;
      let wouldUpdateDesc = 0;

      for (const row of snCards.rows as any[]) {
        const match = row.name.match(snRegex);
        if (!match) continue;

        const cleanName = match[1].trim();
        const digits = match[3];
        const serialTag = `/${digits}`;

        const oldDesc = row.description || '';
        let newDesc = oldDesc;
        const nameChanged = cleanName !== row.name;

        if (!oldDesc || oldDesc.trim() === '') {
          newDesc = serialTag;
        } else if (oldDesc.includes(serialTag)) {
          newDesc = oldDesc;
        } else {
          newDesc = oldDesc + ' ' + serialTag;
        }

        const descChanged = newDesc !== oldDesc;
        if (nameChanged) wouldUpdateName++;
        if (descChanged) wouldUpdateDesc++;

        report.push({
          card_id: row.id,
          set_id: row.set_id,
          card_number: row.card_number,
          old_name: row.name,
          new_name: cleanName,
          old_description: oldDesc,
          new_description: newDesc,
          serialTag,
        });
      }

      console.log(`[SN-NORMALIZE] ${report.length} cards matched. would_update_name=${wouldUpdateName}, would_update_description=${wouldUpdateDesc}`);

      if (mode === 'dry-run') {
        if (report.length > 0) {
          const csvLines = [csvHeader(report[0]), ...report.map(csvRow)];
          fs.writeFileSync('/tmp/sn-normalize-dryrun.csv', csvLines.join('\n'), 'utf-8');
          console.log(`[SN-NORMALIZE] Saved /tmp/sn-normalize-dryrun.csv (${report.length} rows)`);
        }

        return res.json({
          mode: 'dry-run',
          matched: report.length,
          would_update_name: wouldUpdateName,
          would_update_description: wouldUpdateDesc,
          sample: report.slice(0, 20),
          csvFile: '/tmp/sn-normalize-dryrun.csv',
          message: `Dry run complete. ${report.length} cards matched SN pattern. ${wouldUpdateName} name updates, ${wouldUpdateDesc} description updates would be applied.`,
        });
      }

      // === APPLY MODE ===
      console.log(`[SN-NORMALIZE APPLY] Updating ${report.length} cards in batches of ${batch}`);
      let totalUpdated = 0;

      for (let i = 0; i < report.length; i += batch) {
        const batchItems = report.slice(i, i + batch);
        const batchNum = Math.floor(i / batch) + 1;

        await db.execute(sql`BEGIN`);
        try {
          for (const item of batchItems) {
            await db.execute(sql`
              UPDATE cards
              SET name = ${item.new_name}, description = ${item.new_description}
              WHERE id = ${item.card_id}
            `);
          }
          await db.execute(sql`COMMIT`);
          totalUpdated += batchItems.length;
          console.log(`[SN-NORMALIZE APPLY] Batch ${batchNum}: updated ${batchItems.length} rows (total: ${totalUpdated})`);
        } catch (batchErr) {
          await db.execute(sql`ROLLBACK`);
          console.error(`[SN-NORMALIZE APPLY] Batch ${batchNum} failed, rolled back:`, batchErr);
          return res.status(500).json({
            message: `Apply failed at batch ${batchNum}. Rolled back. ${totalUpdated} rows updated before failure.`,
            totalUpdatedBeforeFailure: totalUpdated,
            error: String(batchErr),
          });
        }
        if (i + batch < report.length) await new Promise(r => setTimeout(r, 10));
      }

      const applyRows = report.map(r => ({ ...r, status: 'updated' }));
      if (applyRows.length > 0) {
        const csvLines = [csvHeader(applyRows[0]), ...applyRows.map(csvRow)];
        fs.writeFileSync('/tmp/sn-normalize-apply-summary.csv', csvLines.join('\n'), 'utf-8');
        console.log(`[SN-NORMALIZE APPLY] Saved /tmp/sn-normalize-apply-summary.csv`);
      }

      const remainCheck = await db.execute(sql`SELECT COUNT(*) as cnt FROM cards WHERE name ~* 'SN[0-9]+$'`);
      const remaining = parseInt((remainCheck.rows[0] as any).cnt) || 0;

      return res.json({
        mode: 'apply',
        totalUpdated,
        remainingSN: remaining,
        sample: report.slice(0, 10),
        csvFile: '/tmp/sn-normalize-apply-summary.csv',
        message: `Apply complete. Updated ${totalUpdated} cards. ${remaining} SN cards remaining.`,
      });
    } catch (error) {
      console.error('[SN-NORMALIZE] Error:', error);
      res.status(500).json({ message: 'SN normalize failed', error: String(error) });
    }
  });

  // ==================== PHASE B: DEDUPE CARDS ====================
  app.post("/api/admin/dedupe-cards", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) {
        return res.status(403).json({ message: "Admin access required" });
      }

      const { mode, setId, batchSize } = req.body;
      if (!mode || !["dry-run", "apply"].includes(mode)) {
        return res.status(400).json({ message: "mode must be 'dry-run' or 'apply'" });
      }

      const batch = batchSize || 1000;
      console.log(`[DEDUPE] Starting ${mode} mode, setId=${setId || 'ALL'}, batchSize=${batch}`);

      const csvHeader = (obj: any) => Object.keys(obj).join(',');
      const csvRow = (obj: any) => Object.values(obj).map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',');

      const setFilter = setId ? sql`AND c.set_id = ${setId}` : sql``;
      const dupeQuery = await db.execute(sql`
        SELECT c.set_id, c.card_number, c.name, COALESCE(c.variation, '') as variation,
               ARRAY_AGG(c.id ORDER BY c.id) as card_ids,
               ARRAY_AGG(COALESCE(c.front_image_url, '') ORDER BY c.id) as front_images,
               ARRAY_AGG(COALESCE(c.back_image_url, '') ORDER BY c.id) as back_images,
               ARRAY_AGG(COALESCE(c.rarity, '') ORDER BY c.id) as rarities,
               ARRAY_AGG(COALESCE(CAST(c.estimated_value AS text), '') ORDER BY c.id) as est_values,
               ARRAY_AGG(COALESCE(c.description, '') ORDER BY c.id) as descriptions,
               COUNT(*) as cnt
        FROM cards c
        WHERE 1=1 ${setFilter}
        GROUP BY c.set_id, c.card_number, c.name, COALESCE(c.variation, '')
        HAVING COUNT(*) > 1
        ORDER BY c.set_id, ${cardNumberNaturalSortKey(sql`c.card_number`)}, lower(c.card_number)
      `);

      console.log(`[DEDUPE] Found ${dupeQuery.rows.length} duplicate groups`);

      interface DupeGroup {
        set_id: number;
        card_number: string;
        name: string;
        variation: string;
        survivor_id: number;
        duplicate_ids: number[];
        survivor_has_image: boolean;
        dupe_has_image_count: number;
      }

      const groups: DupeGroup[] = [];

      // Pre-fetch which card IDs are in user collections for survivor preference
      const allCardIds = (dupeQuery.rows as any[]).flatMap(r => r.card_ids as number[]);
      const ownedCardIds = new Set<number>();
      if (allCardIds.length > 0) {
        const chunkSize = 5000;
        for (let ci = 0; ci < allCardIds.length; ci += chunkSize) {
          const chunk = allCardIds.slice(ci, ci + chunkSize);
          const ownedResult = await db.execute(sql`
            SELECT DISTINCT card_id FROM user_collections WHERE card_id = ANY(${chunk})
          `);
          for (const r of ownedResult.rows as any[]) ownedCardIds.add(r.card_id);
        }
      }
      console.log(`[DEDUPE] ${ownedCardIds.size} unique card IDs are in user collections`);

      for (const row of dupeQuery.rows as any[]) {
        const cardIds: number[] = row.card_ids;
        const frontImages: string[] = row.front_images;
        const backImages: string[] = row.back_images;
        const rarities: string[] = row.rarities;
        const estValues: string[] = row.est_values;
        const descs: string[] = row.descriptions;

        const scored = cardIds.map((id: number, idx: number) => {
          let fieldCount = 0;
          if (frontImages[idx] && frontImages[idx] !== '') fieldCount++;
          if (backImages[idx] && backImages[idx] !== '') fieldCount++;
          if (rarities[idx] && rarities[idx] !== '') fieldCount++;
          if (estValues[idx] && estValues[idx] !== '') fieldCount++;
          if (descs[idx] && descs[idx] !== '') fieldCount++;
          const hasImage = frontImages[idx] && frontImages[idx] !== '';
          const inCollection = ownedCardIds.has(id);
          return { id, hasImage, fieldCount, idx, inCollection };
        });

        scored.sort((a, b) => {
          if (a.inCollection && !b.inCollection) return -1;
          if (!a.inCollection && b.inCollection) return 1;
          if (a.hasImage && !b.hasImage) return -1;
          if (!a.hasImage && b.hasImage) return 1;
          if (b.fieldCount !== a.fieldCount) return b.fieldCount - a.fieldCount;
          return a.id - b.id;
        });

        const survivorId = scored[0].id;
        const dupeIds = scored.slice(1).map(s => s.id);

        groups.push({
          set_id: row.set_id,
          card_number: row.card_number,
          name: row.name,
          variation: row.variation,
          survivor_id: survivorId,
          duplicate_ids: dupeIds,
          survivor_has_image: !!scored[0].hasImage,
          dupe_has_image_count: scored.slice(1).filter(s => s.hasImage).length,
        });
      }

      const allDupeIds = groups.flatMap(g => g.duplicate_ids);
      console.log(`[DEDUPE] ${groups.length} groups, ${allDupeIds.length} total duplicate cards to remove`);

      let affectedCollections: any[] = [];
      if (allDupeIds.length > 0) {
        const chunkSize = 5000;
        for (let i = 0; i < allDupeIds.length; i += chunkSize) {
          const chunk = allDupeIds.slice(i, i + chunkSize);
          const collResult = await db.execute(sql`
            SELECT uc.id as collection_id, uc.user_id, uc.card_id as duplicate_card_id,
                   uc.condition, uc.quantity, uc.notes, uc.is_favorite, uc.serial_number,
                   uc.personal_value, uc.sale_price, uc.is_for_sale, uc.acquired_date, uc.acquired_via
            FROM user_collections uc
            WHERE uc.card_id = ANY(${chunk})
          `);
          affectedCollections.push(...(collResult.rows as any[]));
        }
      }

      const dupeToSurvivor = new Map<number, number>();
      for (const g of groups) {
        for (const did of g.duplicate_ids) {
          dupeToSurvivor.set(did, g.survivor_id);
        }
      }

      const collectionMoves = affectedCollections.map((c: any) => ({
        duplicate_card_id: c.duplicate_card_id,
        user_id: c.user_id,
        will_move_to_survivor_card_id: dupeToSurvivor.get(c.duplicate_card_id) || 0,
        collection_id: c.collection_id,
        condition: c.condition,
        quantity: c.quantity,
        notes: c.notes,
      }));

      console.log(`[DEDUPE] ${collectionMoves.length} collection rows reference duplicate cards`);

      let affectedWishlists: any[] = [];
      if (allDupeIds.length > 0) {
        const chunkSize = 5000;
        for (let i = 0; i < allDupeIds.length; i += chunkSize) {
          const chunk = allDupeIds.slice(i, i + chunkSize);
          const wlResult = await db.execute(sql`
            SELECT id, user_id, card_id FROM user_wishlists WHERE card_id = ANY(${chunk})
          `);
          affectedWishlists.push(...(wlResult.rows as any[]));
        }
      }

      if (mode === 'dry-run') {
        const suffix = setId ? `-set${setId}` : '';

        if (groups.length > 0) {
          const dupeRows = groups.map(g => ({
            set_id: g.set_id,
            card_number: g.card_number,
            name: g.name,
            variation: g.variation,
            survivor_card_id: g.survivor_id,
            duplicate_card_ids: g.duplicate_ids.join(';'),
            duplicate_count: g.duplicate_ids.length,
            survivor_has_image: g.survivor_has_image ? 'y' : 'n',
            dupe_has_image_count: g.dupe_has_image_count,
          }));
          const csvLines = [csvHeader(dupeRows[0]), ...dupeRows.map(csvRow)];
          fs.writeFileSync(`/tmp/dedupe-dryrun${suffix}.csv`, csvLines.join('\n'), 'utf-8');
          console.log(`[DEDUPE] Saved /tmp/dedupe-dryrun${suffix}.csv`);
        }

        if (collectionMoves.length > 0) {
          const csvLines = [csvHeader(collectionMoves[0]), ...collectionMoves.map(csvRow)];
          fs.writeFileSync(`/tmp/dedupe-affected-collections${suffix}.csv`, csvLines.join('\n'), 'utf-8');
          console.log(`[DEDUPE] Saved /tmp/dedupe-affected-collections${suffix}.csv`);
        }

        if (affectedWishlists.length > 0) {
          const wlRows = affectedWishlists.map((w: any) => ({
            wishlist_id: w.id,
            user_id: w.user_id,
            duplicate_card_id: w.card_id,
            will_move_to_survivor_card_id: dupeToSurvivor.get(w.card_id) || 0,
          }));
          const csvLines = [csvHeader(wlRows[0]), ...wlRows.map(csvRow)];
          fs.writeFileSync(`/tmp/dedupe-affected-wishlists${suffix}.csv`, csvLines.join('\n'), 'utf-8');
          console.log(`[DEDUPE] Saved /tmp/dedupe-affected-wishlists${suffix}.csv`);
        }

        return res.json({
          mode: 'dry-run',
          setId: setId || 'ALL',
          duplicateGroups: groups.length,
          totalDuplicateCards: allDupeIds.length,
          affectedCollectionRows: collectionMoves.length,
          affectedWishlistRows: affectedWishlists.length,
          sampleGroups: groups.slice(0, 20),
          sampleCollectionMoves: collectionMoves.slice(0, 20),
          csvFiles: [
            `/tmp/dedupe-dryrun${suffix}.csv`,
            `/tmp/dedupe-affected-collections${suffix}.csv`,
            `/tmp/dedupe-affected-wishlists${suffix}.csv`,
          ],
          message: `Dry run complete. ${groups.length} duplicate groups found with ${allDupeIds.length} cards to remove. ${collectionMoves.length} collection rows and ${affectedWishlists.length} wishlist rows would be migrated.`,
        });
      }

      // === APPLY MODE ===
      if (!setId && groups.length > 200) {
        return res.status(400).json({
          message: `Global apply blocked: ${groups.length} groups is too many without setId. Run per-set first, then explicitly confirm global apply.`,
        });
      }

      console.log(`[DEDUPE APPLY] Processing ${groups.length} groups, ${allDupeIds.length} duplicates`);
      let totalDeleted = 0;
      let totalCollectionsMoved = 0;
      let totalCollectionsMerged = 0;
      let totalWishlistsMoved = 0;
      let totalWishlistsMerged = 0;
      const applySummary: any[] = [];

      for (let i = 0; i < groups.length; i += batch) {
        const batchGroups = groups.slice(i, i + batch);
        const batchNum = Math.floor(i / batch) + 1;

        await db.execute(sql`BEGIN`);
        try {
          for (const g of batchGroups) {
            for (const dupeId of g.duplicate_ids) {
              const survivorId = g.survivor_id;

              // 0) Merge description/details from duplicate into survivor
              const dupeCard = await db.execute(sql`
                SELECT description, back_image_url, rarity, estimated_value
                FROM cards WHERE id = ${dupeId}
              `);
              const survCard = await db.execute(sql`
                SELECT description, back_image_url, rarity, estimated_value
                FROM cards WHERE id = ${survivorId}
              `);
              if (dupeCard.rows.length > 0 && survCard.rows.length > 0) {
                const dc = dupeCard.rows[0] as any;
                const sc = survCard.rows[0] as any;
                const updates: string[] = [];
                const updateVals: any = {};

                // Merge description: append unique parts from duplicate
                if (dc.description && dc.description.trim()) {
                  const survDesc = sc.description || '';
                  if (!survDesc.includes(dc.description.trim())) {
                    const merged = survDesc ? survDesc + ' ' + dc.description.trim() : dc.description.trim();
                    updateVals.description = merged;
                  }
                }
                // Fill in missing fields from duplicate
                if (!sc.back_image_url && dc.back_image_url) updateVals.backImage = dc.back_image_url;
                if ((!sc.rarity || sc.rarity === 'Common') && dc.rarity && dc.rarity !== 'Common') updateVals.rarity = dc.rarity;
                if (!sc.estimated_value && dc.estimated_value) updateVals.estValue = dc.estimated_value;

                if (updateVals.description !== undefined) {
                  await db.execute(sql`UPDATE cards SET description = ${updateVals.description} WHERE id = ${survivorId}`);
                }
                if (updateVals.backImage) {
                  await db.execute(sql`UPDATE cards SET back_image_url = ${updateVals.backImage} WHERE id = ${survivorId}`);
                }
                if (updateVals.rarity) {
                  await db.execute(sql`UPDATE cards SET rarity = ${updateVals.rarity} WHERE id = ${survivorId}`);
                }
                if (updateVals.estValue) {
                  await db.execute(sql`UPDATE cards SET estimated_value = ${updateVals.estValue} WHERE id = ${survivorId}`);
                }
              }

              // 1) Migrate user_collections
              const ucRows = await db.execute(sql`
                SELECT id, user_id, quantity, notes, is_favorite, serial_number,
                       personal_value, sale_price, is_for_sale, condition, acquired_date, acquired_via
                FROM user_collections WHERE card_id = ${dupeId}
              `);

              for (const uc of ucRows.rows as any[]) {
                const existing = await db.execute(sql`
                  SELECT id, quantity, notes, is_favorite, serial_number,
                         personal_value, sale_price, is_for_sale
                  FROM user_collections
                  WHERE user_id = ${uc.user_id} AND card_id = ${survivorId}
                `);

                if (existing.rows.length > 0) {
                  const surv = existing.rows[0] as any;
                  const mergedQty = (surv.quantity || 1) + (uc.quantity || 1);
                  const mergedNotes = surv.notes || uc.notes || null;
                  const mergedFav = surv.is_favorite || uc.is_favorite;
                  const mergedSerial = surv.serial_number || uc.serial_number || null;

                  await db.execute(sql`
                    UPDATE user_collections
                    SET quantity = ${mergedQty},
                        notes = ${mergedNotes},
                        is_favorite = ${mergedFav},
                        serial_number = ${mergedSerial}
                    WHERE id = ${surv.id}
                  `);
                  await db.execute(sql`DELETE FROM user_collections WHERE id = ${uc.id}`);
                  totalCollectionsMerged++;
                } else {
                  await db.execute(sql`
                    UPDATE user_collections SET card_id = ${survivorId} WHERE id = ${uc.id}
                  `);
                  totalCollectionsMoved++;
                }
              }

              // 2) Migrate user_wishlists
              const wlRows = await db.execute(sql`
                SELECT id, user_id FROM user_wishlists WHERE card_id = ${dupeId}
              `);

              for (const wl of wlRows.rows as any[]) {
                const existingWl = await db.execute(sql`
                  SELECT id FROM user_wishlists
                  WHERE user_id = ${(wl as any).user_id} AND card_id = ${survivorId}
                `);

                if (existingWl.rows.length > 0) {
                  await db.execute(sql`DELETE FROM user_wishlists WHERE id = ${(wl as any).id}`);
                  totalWishlistsMerged++;
                } else {
                  await db.execute(sql`
                    UPDATE user_wishlists SET card_id = ${survivorId} WHERE id = ${(wl as any).id}
                  `);
                  totalWishlistsMoved++;
                }
              }

              // 3) Migrate card_price_cache (cascade delete handles this, but migrate if valuable)
              await db.execute(sql`DELETE FROM card_price_cache WHERE card_id = ${dupeId}`);

              // 4) Migrate pending_card_images
              await db.execute(sql`
                UPDATE pending_card_images SET card_id = ${survivorId} WHERE card_id = ${dupeId}
              `);

              // 5) Handle listings referencing duplicate card
              const listingRows = await db.execute(sql`
                SELECT id FROM listings WHERE card_id = ${dupeId}
              `);
              if (listingRows.rows.length > 0) {
                await db.execute(sql`
                  UPDATE listings SET card_id = ${survivorId} WHERE card_id = ${dupeId}
                `);
              }

              // 6) Handle migration_log_cards
              await db.execute(sql`
                DELETE FROM migration_log_cards WHERE card_id = ${dupeId}
              `);

              // 7) Delete the duplicate card
              await db.execute(sql`DELETE FROM cards WHERE id = ${dupeId}`);
              totalDeleted++;

              applySummary.push({
                set_id: g.set_id,
                card_number: g.card_number,
                name: g.name,
                survivor_card_id: survivorId,
                deleted_duplicate_card_id: dupeId,
                collections_moved: totalCollectionsMoved,
                collections_merged: totalCollectionsMerged,
                status: 'deleted',
              });
            }
          }
          await db.execute(sql`COMMIT`);
          console.log(`[DEDUPE APPLY] Batch ${batchNum}: processed ${batchGroups.length} groups (total deleted: ${totalDeleted})`);
        } catch (batchErr) {
          await db.execute(sql`ROLLBACK`);
          console.error(`[DEDUPE APPLY] Batch ${batchNum} failed, rolled back:`, batchErr);
          return res.status(500).json({
            message: `Dedupe apply failed at batch ${batchNum}. Rolled back. ${totalDeleted} cards deleted before failure.`,
            totalDeletedBeforeFailure: totalDeleted,
            error: String(batchErr),
          });
        }
        if (i + batch < groups.length) await new Promise(r => setTimeout(r, 10));
      }

      const suffix = setId ? `-set${setId}` : '';
      if (applySummary.length > 0) {
        const csvLines = [csvHeader(applySummary[0]), ...applySummary.map(csvRow)];
        fs.writeFileSync(`/tmp/dedupe-apply-summary${suffix}.csv`, csvLines.join('\n'), 'utf-8');
        console.log(`[DEDUPE APPLY] Saved /tmp/dedupe-apply-summary${suffix}.csv`);
      }

      // Post-apply integrity checks
      const orphanCheck = await db.execute(sql`
        SELECT COUNT(*) as cnt FROM user_collections uc
        LEFT JOIN cards c ON uc.card_id = c.id
        WHERE c.id IS NULL
      `);
      const orphanCount = parseInt((orphanCheck.rows[0] as any).cnt) || 0;

      const remainingDupes = await db.execute(sql`
        SELECT COUNT(*) as cnt FROM (
          SELECT c.set_id, c.card_number, c.name, COALESCE(c.variation, '')
          FROM cards c
          WHERE 1=1 ${setFilter}
          GROUP BY c.set_id, c.card_number, c.name, COALESCE(c.variation, '')
          HAVING COUNT(*) > 1
        ) sub
      `);
      const remainingDupeCount = parseInt((remainingDupes.rows[0] as any).cnt) || 0;

      console.log(`[DEDUPE APPLY] Integrity: ${orphanCount} orphaned collections, ${remainingDupeCount} remaining dupe groups`);

      return res.json({
        mode: 'apply',
        setId: setId || 'ALL',
        groups_processed: groups.length,
        cards_deleted: totalDeleted,
        collections_moved: totalCollectionsMoved,
        collections_merged: totalCollectionsMerged,
        wishlists_moved: totalWishlistsMoved,
        wishlists_merged: totalWishlistsMerged,
        orphaned_collections: orphanCount,
        remaining_duplicate_groups: remainingDupeCount,
        csvFile: `/tmp/dedupe-apply-summary${suffix}.csv`,
        message: `Dedupe complete. ${totalDeleted} duplicates deleted across ${groups.length} groups. ${totalCollectionsMoved} collections moved, ${totalCollectionsMerged} merged. ${orphanCount} orphaned collection rows. ${remainingDupeCount} duplicate groups remaining.`,
      });
    } catch (error) {
      console.error('[DEDUPE] Error:', error);
      res.status(500).json({ message: 'Dedupe failed', error: String(error) });
    }
  });

  // ==================== SHARE BINDER ROUTES ====================
  const shareLinkCache = new Map<string, { data: any; timestamp: number }>();
  const SHARE_CACHE_TTL = 60_000; // 60 seconds

  function invalidateShareCache(token: string) {
    shareLinkCache.delete(token);
  }

  // Short URL-safe share token (~46 bits) used by both set share links and
  // PC binder share links. Ambiguous chars (0/O, 1/l/I) are excluded.
  const generateShortToken = (): string => {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
    let result = '';
    const bytes = crypto.randomBytes(8);
    for (let i = 0; i < 8; i++) {
      result += chars[bytes[i] % chars.length];
    }
    return result;
  };

  // POST /api/share-links — create or return existing share link
  app.post("/api/share-links", authenticateUser, async (req: any, res) => {
    try {
      const { cardSetId } = req.body;
      if (!cardSetId) return res.status(400).json({ message: "cardSetId is required" });

      const userId = req.user.id;

      // Check if active link already exists
      const existing = await db
        .select()
        .from(shareLinks)
        .where(and(
          eq(shareLinks.userId, userId),
          eq(shareLinks.cardSetId, cardSetId),
          eq(shareLinks.isActive, true)
        ))
        .limit(1);

      if (existing.length > 0) {
        const link = existing[0];
        return res.json({
          token: link.token,
          url: `https://app.marvelcardvault.com/share/${link.token}`,
          cardSetId: link.cardSetId,
          id: link.id,
        });
      }

      // Create new share link with short 8-char token
      let token: string;
      let attempts = 0;
      do {
        token = generateShortToken();
        const [existing] = await db
          .select({ id: shareLinks.id })
          .from(shareLinks)
          .where(eq(shareLinks.token, token))
          .limit(1);
        if (!existing) break;
        attempts++;
      } while (attempts < 5);

      const [newLink] = await db
        .insert(shareLinks)
        .values({ userId, cardSetId, token, isActive: true })
        .returning();

      res.json({
        token: newLink.token,
        url: `https://app.marvelcardvault.com/share/${newLink.token}`,
        cardSetId: newLink.cardSetId,
        id: newLink.id,
      });
    } catch (error) {
      console.error("Error creating share link:", error);
      res.status(500).json({ message: "Failed to create share link" });
    }
  });

  // POST /api/share-links/:cardSetId/regenerate — revoke old + create new
  app.post("/api/share-links/:cardSetId/regenerate", authenticateUser, async (req: any, res) => {
    try {
      const cardSetId = parseInt(req.params.cardSetId);
      const userId = req.user.id;

      // Revoke existing active links and get their tokens for cache invalidation
      const oldLinks = await db
        .select({ token: shareLinks.token })
        .from(shareLinks)
        .where(and(
          eq(shareLinks.userId, userId),
          eq(shareLinks.cardSetId, cardSetId),
          eq(shareLinks.isActive, true)
        ));

      if (oldLinks.length > 0) {
        for (const old of oldLinks) invalidateShareCache(old.token);
        await db
          .update(shareLinks)
          .set({ isActive: false, revokedAt: new Date() })
          .where(and(
            eq(shareLinks.userId, userId),
            eq(shareLinks.cardSetId, cardSetId),
            eq(shareLinks.isActive, true)
          ));
      }

      // Create new short token
      let token: string;
      let attempts = 0;
      do {
        token = generateShortToken();
        const [dup] = await db
          .select({ id: shareLinks.id })
          .from(shareLinks)
          .where(eq(shareLinks.token, token))
          .limit(1);
        if (!dup) break;
        attempts++;
      } while (attempts < 5);

      const [newLink] = await db
        .insert(shareLinks)
        .values({ userId, cardSetId, token, isActive: true })
        .returning();

      res.json({
        token: newLink.token,
        url: `https://app.marvelcardvault.com/share/${newLink.token}`,
        cardSetId: newLink.cardSetId,
        id: newLink.id,
      });
    } catch (error) {
      console.error("Error regenerating share link:", error);
      res.status(500).json({ message: "Failed to regenerate share link" });
    }
  });

  // DELETE /api/share-links/:cardSetId — revoke active link
  app.delete("/api/share-links/:cardSetId", authenticateUser, async (req: any, res) => {
    try {
      const cardSetId = parseInt(req.params.cardSetId);
      const userId = req.user.id;

      const oldLinks = await db
        .select({ token: shareLinks.token })
        .from(shareLinks)
        .where(and(
          eq(shareLinks.userId, userId),
          eq(shareLinks.cardSetId, cardSetId),
          eq(shareLinks.isActive, true)
        ));

      for (const old of oldLinks) invalidateShareCache(old.token);

      await db
        .update(shareLinks)
        .set({ isActive: false, revokedAt: new Date() })
        .where(and(
          eq(shareLinks.userId, userId),
          eq(shareLinks.cardSetId, cardSetId),
          eq(shareLinks.isActive, true)
        ));

      res.json({ success: true });
    } catch (error) {
      console.error("Error revoking share link:", error);
      res.status(500).json({ message: "Failed to revoke share link" });
    }
  });

  // GET /api/share-links/:cardSetId — get current user's active share link for a set
  app.get("/api/share-links/:cardSetId", authenticateUser, async (req: any, res) => {
    try {
      const cardSetId = parseInt(req.params.cardSetId);
      const userId = req.user.id;

      const existing = await db
        .select()
        .from(shareLinks)
        .where(and(
          eq(shareLinks.userId, userId),
          eq(shareLinks.cardSetId, cardSetId),
          eq(shareLinks.isActive, true)
        ))
        .limit(1);

      if (existing.length === 0) {
        return res.json({ shareLink: null });
      }

      const link = existing[0];

      res.json({
        shareLink: {
          token: link.token,
          url: `https://app.marvelcardvault.com/share/${link.token}`,
          cardSetId: link.cardSetId,
          id: link.id,
          createdAt: link.createdAt,
        },
      });
    } catch (error) {
      console.error("Error fetching share link:", error);
      res.status(500).json({ message: "Failed to fetch share link" });
    }
  });

  // POST /api/share-links/:cardSetId/shared — award XP after a successful
  // share/copy of a binder link. Farm-proof: requires an ACTIVE share link
  // owned by the caller, +25 once ever, then +10 max once per day (both
  // enforced in awardBinderShareXp; repeats are no-ops).
  app.post("/api/share-links/:cardSetId/shared", authenticateUser, async (req: any, res) => {
    try {
      const cardSetId = parseInt(req.params.cardSetId);
      if (isNaN(cardSetId)) return res.status(400).json({ message: "Invalid cardSetId" });
      const userId = req.user.id;

      const existing = await db
        .select({ id: shareLinks.id })
        .from(shareLinks)
        .where(and(
          eq(shareLinks.userId, userId),
          eq(shareLinks.cardSetId, cardSetId),
          eq(shareLinks.isActive, true)
        ))
        .limit(1);

      if (existing.length === 0) {
        return res.status(404).json({ message: "No active share link for this binder" });
      }

      const result = await awardBinderShareXp(userId, cardSetId);
      res.json(result);
    } catch (error) {
      console.error("Error awarding binder share XP:", error);
      res.status(500).json({ message: "Failed to record share" });
    }
  });

  // ================= PC BINDERS (personal collection binders) =================
  // User-created custom binders (character/artist/theme/chase lists). Cards in
  // a PC Binder are INDEPENDENT of ownership — adding/removing never touches
  // user_collections. All routes are auth'd and owner-scoped. Private feature:
  // no public/share endpoints.

  const MAX_PC_BINDERS_PER_USER = 50;
  const MAX_CARDS_PER_PC_BINDER = 500;

  const pcBinderInputSchema = z.object({
    name: z.string().trim().min(1, "Name is required").max(60, "Name must be 60 characters or less"),
    description: z.string().trim().max(500, "Description must be 500 characters or less").optional().nullable(),
    category: z.enum(PC_BINDER_CATEGORIES).optional(),
  });

  // PC Binders are a SUPER_HERO feature (admins bypass). Applied to every
  // /api/pc-binders route; the public share-view route (token-based) is exempt.
  const requirePcBinderAccess = (req: any, res: any, next: any) => {
    if (req.user?.plan === 'SUPER_HERO' || req.user?.isAdmin) return next();
    return res.status(403).json({
      message: "PC Binders are a Super Hero feature. Upgrade to unlock custom binders.",
      code: "SUPER_HERO_REQUIRED",
    });
  };

  // Fetch a binder ONLY if owned by the caller (single ownership gate for all routes)
  const getOwnedPcBinder = async (binderId: number, userId: number) => {
    if (isNaN(binderId)) return null;
    const [binder] = await db
      .select()
      .from(pcBinders)
      .where(and(eq(pcBinders.id, binderId), eq(pcBinders.userId, userId)))
      .limit(1);
    return binder || null;
  };

  // List the caller's PC binders with counts. The user_collections predicate
  // MUST be in the JOIN ON clause (not WHERE) so empty/zero-owned binders
  // still appear.
  app.get("/api/pc-binders", authenticateUser, requirePcBinderAccess, async (req: any, res) => {
    try {
      const userId = req.user.id;
      const binders = await db
        .select({
          id: pcBinders.id,
          name: pcBinders.name,
          description: pcBinders.description,
          category: pcBinders.category,
          createdAt: pcBinders.createdAt,
          totalCards: sql<number>`count(${pcBinderCards.id})::int`,
          ownedCards: sql<number>`count(${userCollections.id})::int`,
          // Representative cover image: earliest-added card with a real image.
          // Correlated subquery is fine at this scale (max 50 binders/user,
          // indexed lookups via pc_binder_cards_binder_id_idx).
          coverImageUrl: sql<string | null>`(
            SELECT c.front_image_url FROM pc_binder_cards pbc
            JOIN cards c ON c.id = pbc.card_id
            WHERE pbc.binder_id = ${pcBinders.id}
              AND c.front_image_url IS NOT NULL
              AND c.front_image_url != ''
              AND c.front_image_url != 'https://res.cloudinary.com/dlwfuryyz/image/upload/v1748442577/card-placeholder_ysozlo.png'
            ORDER BY pbc.added_at, pbc.id
            LIMIT 1
          )`,
        })
        .from(pcBinders)
        .leftJoin(pcBinderCards, eq(pcBinderCards.binderId, pcBinders.id))
        .leftJoin(userCollections, and(
          eq(userCollections.cardId, pcBinderCards.cardId),
          eq(userCollections.userId, userId)
        ))
        .where(eq(pcBinders.userId, userId))
        .groupBy(pcBinders.id)
        .orderBy(desc(pcBinders.createdAt));
      res.json(binders);
    } catch (error) {
      console.error("Error fetching PC binders:", error);
      res.status(500).json({ message: "Failed to fetch PC binders" });
    }
  });

  app.post("/api/pc-binders", authenticateUser, requirePcBinderAccess, async (req: any, res) => {
    try {
      const userId = req.user.id;
      const parsed = pcBinderInputSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ message: parsed.error.errors[0]?.message || "Invalid input" });
      }

      const [{ binderCount }] = await db
        .select({ binderCount: count() })
        .from(pcBinders)
        .where(eq(pcBinders.userId, userId));
      if (Number(binderCount) >= MAX_PC_BINDERS_PER_USER) {
        return res.status(400).json({ message: `You've reached the limit of ${MAX_PC_BINDERS_PER_USER} PC binders` });
      }

      const [binder] = await db
        .insert(pcBinders)
        .values({
          userId,
          name: parsed.data.name,
          description: parsed.data.description || null,
          category: parsed.data.category || "Other",
        })
        .returning();

      // Award binder badges in the background (never blocks the response)
      badgeService.checkBadgesOnBinderChange(userId).catch(err =>
        console.error('Binder badge check failed:', err)
      );

      // Feed v1: binder-created event (idempotent, fire-and-forget)
      import('./services/feedService').then(m => m.emitFeedEvent({
        userId,
        eventType: 'binder_created',
        title: `created the "${binder.name}" PC Binder`,
        metadata: { binderName: binder.name },
        relatedType: 'binder',
        relatedId: binder.id,
        dedupeKey: `binder_created:${userId}:${binder.id}`,
      })).catch(() => {});

      res.status(201).json(binder);
    } catch (error) {
      console.error("Error creating PC binder:", error);
      res.status(500).json({ message: "Failed to create PC binder" });
    }
  });

  // Atomic get-or-create by name (case-insensitive), used by "Create '<term>'
  // Binder" from collection search. Advisory-locked per (user, name) so
  // concurrent taps/tabs can't create duplicate same-named binders — there is
  // no unique index on (user_id, name), so the lock is the race guard.
  app.post("/api/pc-binders/get-or-create", authenticateUser, requirePcBinderAccess, async (req: any, res) => {
    try {
      const userId = req.user.id;
      const parsed = pcBinderInputSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ message: parsed.error.errors[0]?.message || "Invalid input" });
      }
      const name = parsed.data.name;

      const result = await db.transaction(async (tx) => {
        await tx.execute(
          sql`SELECT pg_advisory_xact_lock(hashtext(${`pc_binder_name:${userId}:${name.toLowerCase()}`}))`
        );
        const [existing] = await tx
          .select()
          .from(pcBinders)
          .where(and(eq(pcBinders.userId, userId), sql`LOWER(${pcBinders.name}) = LOWER(${name})`))
          .limit(1);
        if (existing) return { binder: existing, reused: true };

        const [{ binderCount }] = await tx
          .select({ binderCount: count() })
          .from(pcBinders)
          .where(eq(pcBinders.userId, userId));
        if (Number(binderCount) >= MAX_PC_BINDERS_PER_USER) {
          return { limitReached: true as const };
        }

        const [binder] = await tx
          .insert(pcBinders)
          .values({
            userId,
            name,
            description: parsed.data.description || null,
            category: parsed.data.category || "Other",
          })
          .returning();
        return { binder, reused: false };
      });

      if ("limitReached" in result) {
        return res.status(400).json({ message: `You've reached the limit of ${MAX_PC_BINDERS_PER_USER} PC binders` });
      }

      if (!result.reused) {
        badgeService.checkBadgesOnBinderChange(userId).catch(err =>
          console.error('Binder badge check failed:', err)
        );
        import('./services/feedService').then(m => m.emitFeedEvent({
          userId,
          eventType: 'binder_created',
          title: `created the "${result.binder.name}" PC Binder`,
          metadata: { binderName: result.binder.name },
          relatedType: 'binder',
          relatedId: result.binder.id,
          dedupeKey: `binder_created:${userId}:${result.binder.id}`,
        })).catch(() => {});
      }

      res.status(result.reused ? 200 : 201).json({ ...result.binder, reused: result.reused });
    } catch (error) {
      console.error("Error in PC binder get-or-create:", error);
      res.status(500).json({ message: "Failed to create PC binder" });
    }
  });

  app.patch("/api/pc-binders/:id", authenticateUser, requirePcBinderAccess, async (req: any, res) => {
    try {
      const binderId = parseInt(req.params.id);
      const binder = await getOwnedPcBinder(binderId, req.user.id);
      if (!binder) return res.status(404).json({ message: "PC binder not found" });

      const parsed = pcBinderInputSchema.partial().safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ message: parsed.error.errors[0]?.message || "Invalid input" });
      }
      if (parsed.data.name !== undefined && parsed.data.name.length === 0) {
        return res.status(400).json({ message: "Name is required" });
      }

      const [updated] = await db
        .update(pcBinders)
        .set({
          ...(parsed.data.name !== undefined ? { name: parsed.data.name } : {}),
          ...(parsed.data.description !== undefined ? { description: parsed.data.description || null } : {}),
          ...(parsed.data.category !== undefined ? { category: parsed.data.category } : {}),
        })
        .where(and(eq(pcBinders.id, binderId), eq(pcBinders.userId, req.user.id)))
        .returning();
      res.json(updated);
    } catch (error) {
      console.error("Error updating PC binder:", error);
      res.status(500).json({ message: "Failed to update PC binder" });
    }
  });

  app.delete("/api/pc-binders/:id", authenticateUser, requirePcBinderAccess, async (req: any, res) => {
    try {
      const binderId = parseInt(req.params.id);
      const binder = await getOwnedPcBinder(binderId, req.user.id);
      if (!binder) return res.status(404).json({ message: "PC binder not found" });

      // FK cascade removes pc_binder_cards rows automatically
      await db.delete(pcBinders).where(and(eq(pcBinders.id, binderId), eq(pcBinders.userId, req.user.id)));
      res.json({ success: true });
    } catch (error) {
      console.error("Error deleting PC binder:", error);
      res.status(500).json({ message: "Failed to delete PC binder" });
    }
  });

  // Binder detail: binder + all its cards with an `owned` flag (never paginated;
  // binders are capped at MAX_CARDS_PER_PC_BINDER).
  // Whole-subset additions (Browse Cards and in-binder entry points). Must be
  // registered before /api/pc-binders/:id so "subset-preview" isn't read as an id.
  registerPcBinderSubsetRoutes(app, { authenticate: authenticateUser, requireAccess: requirePcBinderAccess, db });
  registerPcBinderExport(app, authenticateUser, db);

  app.get("/api/pc-binders/:id", authenticateUser, requirePcBinderAccess, async (req: any, res) => {
    try {
      const binderId = parseInt(req.params.id);
      const userId = req.user.id;
      const binder = await getOwnedPcBinder(binderId, userId);
      if (!binder) return res.status(404).json({ message: "PC binder not found" });

      const binderCards = await db
        .select({
          id: cards.id,
          name: cards.name,
          cardNumber: cards.cardNumber,
          frontImageUrl: cards.frontImageUrl,
          rarity: cards.rarity,
          isInsert: cards.isInsert,
          setId: cards.setId,
          setName: cardSets.name,
          addedAt: pcBinderCards.addedAt,
          owned: sql<boolean>`(${userCollections.id} IS NOT NULL)`,
        })
        .from(pcBinderCards)
        .innerJoin(cards, eq(cards.id, pcBinderCards.cardId))
        .leftJoin(cardSets, eq(cardSets.id, cards.setId))
        .leftJoin(userCollections, and(
          eq(userCollections.cardId, pcBinderCards.cardId),
          eq(userCollections.userId, userId)
        ))
        .where(eq(pcBinderCards.binderId, binderId))
        .orderBy(pcBinderCards.addedAt, pcBinderCards.id);

      const totalCards = binderCards.length;
      const ownedCards = binderCards.filter(c => c.owned).length;
      res.json({
        ...binder,
        cards: binderCards,
        exportEnabled: binderExportEnabled(),
        totalCards,
        ownedCards,
        missingCards: totalCards - ownedCards,
        completionPct: totalCards > 0 ? Math.round((ownedCards / totalCards) * 100) : 0,
      });
    } catch (error) {
      console.error("Error fetching PC binder:", error);
      res.status(500).json({ message: "Failed to fetch PC binder" });
    }
  });

  app.post("/api/pc-binders/:id/cards", authenticateUser, requirePcBinderAccess, async (req: any, res) => {
    try {
      const binderId = parseInt(req.params.id);
      const binder = await getOwnedPcBinder(binderId, req.user.id);
      if (!binder) return res.status(404).json({ message: "PC binder not found" });

      const cardId = parseInt(req.body?.cardId);
      if (isNaN(cardId)) return res.status(400).json({ message: "Invalid cardId" });

      const [card] = await db.select({ id: cards.id }).from(cards).where(eq(cards.id, cardId)).limit(1);
      if (!card) return res.status(404).json({ message: "Card not found" });

      const [{ cardCount }] = await db
        .select({ cardCount: count() })
        .from(pcBinderCards)
        .where(eq(pcBinderCards.binderId, binderId));
      if (Number(cardCount) >= MAX_CARDS_PER_PC_BINDER) {
        // code lets the client distinguish "full" from other errors and offer
        // the "start a Vol. 2 binder" flow
        return res.status(409).json({ code: "BINDER_FULL", message: `This binder is full (max ${MAX_CARDS_PER_PC_BINDER} cards)` });
      }

      // Duplicate adds are safe no-ops (unique binder_id+card_id index)
      const inserted = await db
        .insert(pcBinderCards)
        .values({ binderId, cardId })
        .onConflictDoNothing()
        .returning({ id: pcBinderCards.id });
      res.json({ added: inserted.length > 0 });
    } catch (error) {
      console.error("Error adding card to PC binder:", error);
      res.status(500).json({ message: "Failed to add card to PC binder" });
    }
  });

  // Bulk-add every card matching a search term (user-facing "Add All").
  // Uses the SAME tokenized matching as /api/cards search (every word must
  // appear in card name, set name, or variation) so the visible results,
  // the dryRun preview count, and the inserted rows always agree.
  // Excludes archived sets and cards already in the binder BEFORE applying the
  // remaining-capacity cap, so no-op conflicts can't burn capacity slots.
  app.post("/api/pc-binders/:id/cards/bulk", authenticateUser, requirePcBinderAccess, async (req: any, res) => {
    try {
      const binderId = parseInt(req.params.id);
      const binder = await getOwnedPcBinder(binderId, req.user.id);
      if (!binder) return res.status(404).json({ message: "PC binder not found" });

      const search = typeof req.body?.search === "string" ? req.body.search.trim() : "";
      if (search.length < 2) {
        return res.status(400).json({ message: "Search term must be at least 2 characters" });
      }
      const dryRun = req.body?.dryRun === true;
      const tokens = tokenizeSearch(search);
      if (tokens.length === 0) {
        return res.status(400).json({ message: "Search term must contain letters or numbers" });
      }
      // One AND-ed fragment per token, each matching name OR set name OR variation
      const tokenFragments = tokens.map(
        (t) =>
          sql`(c.name ILIKE ${`%${t}%`} OR cs.name ILIKE ${`%${t}%`} OR COALESCE(c.variation, '') ILIKE ${`%${t}%`})`
      );
      const tokenMatchSql = sql.join(tokenFragments, sql` AND `);

      // Optional: exclude cards already in other binders the caller owns.
      // Powers the "Vol. 2" overflow flow — a continuation binder receives the
      // NEXT batch of matches instead of repeating the first 500. Only the
      // caller's own binder IDs are honored (ownership re-verified here).
      const rawExclude = Array.isArray(req.body?.excludeBinderIds) ? req.body.excludeBinderIds : [];
      const excludeCandidates: number[] = Array.from(new Set(
        rawExclude
          .map((v: any) => parseInt(v))
          .filter((v: number) => Number.isInteger(v) && v > 0 && v !== binderId)
      )).slice(0, 50) as number[];
      let excludeIds: number[] = [];
      if (excludeCandidates.length > 0) {
        const ownedBinders = await db
          .select({ id: pcBinders.id })
          .from(pcBinders)
          .where(and(eq(pcBinders.userId, req.user.id), inArray(pcBinders.id, excludeCandidates)));
        excludeIds = ownedBinders.map((b) => b.id);
      }
      // Verified-int IDs from our own DB — safe to inline
      const excludeFragment = excludeIds.length > 0
        ? sql` AND NOT EXISTS (SELECT 1 FROM pc_binder_cards pbx WHERE pbx.binder_id IN (${sql.raw(excludeIds.join(","))}) AND pbx.card_id = c.id)`
        : sql``;

      const result = await db.transaction(async (tx) => {
        const [{ currentCount }] = await tx
          .select({ currentCount: count() })
          .from(pcBinderCards)
          .where(eq(pcBinderCards.binderId, binderId));
        const remaining = Math.max(0, MAX_CARDS_PER_PC_BINDER - Number(currentCount));

        // Cards matching every token (name/set name/variation), in active
        // (non-archived) sets, not already in the binder
        const matchConditions = [
          ...tokens.map(
            (t) =>
              or(
                ilike(cards.name, `%${t}%`),
                ilike(cardSets.name, `%${t}%`),
                sql`COALESCE(${cards.variation}, '') ILIKE ${`%${t}%`}`
              )!
          ),
          eq(cardSets.isActive, true),
          sql`${cards.archivedAt} IS NULL`,
          sql`NOT EXISTS (SELECT 1 FROM pc_binder_cards pbc WHERE pbc.binder_id = ${binderId} AND pbc.card_id = ${cards.id})`,
        ];
        if (excludeIds.length > 0) {
          matchConditions.push(
            sql`NOT EXISTS (SELECT 1 FROM pc_binder_cards pbx WHERE pbx.binder_id IN (${sql.raw(excludeIds.join(","))}) AND pbx.card_id = ${cards.id})`
          );
        }
        const [{ matchCount }] = await tx
          .select({ matchCount: count() })
          .from(cards)
          .innerJoin(cardSets, eq(cardSets.id, cards.setId))
          .where(and(...matchConditions));
        const matched = Number(matchCount);

        if (dryRun) {
          return { matched, added: 0, remaining, capped: matched > remaining };
        }

        if (matched === 0 || remaining === 0) {
          return { matched, added: 0, remaining, capped: matched > remaining };
        }

        // Single INSERT ... SELECT with deterministic ORDER BY for cap truncation
        const inserted = await tx.execute(sql`
          INSERT INTO pc_binder_cards (binder_id, card_id)
          SELECT ${binderId}, c.id
          FROM cards c
          JOIN card_sets cs ON cs.id = c.set_id
          WHERE ${tokenMatchSql}
            AND cs.is_active = true
            AND c.archived_at IS NULL
            AND NOT EXISTS (
              SELECT 1 FROM pc_binder_cards pbc
              WHERE pbc.binder_id = ${binderId} AND pbc.card_id = c.id
            )${excludeFragment}
          ORDER BY c.id
          LIMIT ${remaining}
          ON CONFLICT DO NOTHING
        `);

        return {
          matched,
          added: inserted.rowCount ?? 0,
          remaining,
          capped: matched > remaining,
        };
      });

      res.json(result);
    } catch (error) {
      console.error("Error bulk-adding cards to PC binder:", error);
      res.status(500).json({ message: "Failed to add cards to PC binder" });
    }
  });

  app.delete("/api/pc-binders/:id/cards/:cardId", authenticateUser, requirePcBinderAccess, async (req: any, res) => {
    try {
      const binderId = parseInt(req.params.id);
      const binder = await getOwnedPcBinder(binderId, req.user.id);
      if (!binder) return res.status(404).json({ message: "PC binder not found" });

      const cardId = parseInt(req.params.cardId);
      if (isNaN(cardId)) return res.status(400).json({ message: "Invalid cardId" });

      // Only removes the binder entry — the user's main collection is untouched
      await db
        .delete(pcBinderCards)
        .where(and(eq(pcBinderCards.binderId, binderId), eq(pcBinderCards.cardId, cardId)));
      res.json({ success: true });
    } catch (error) {
      console.error("Error removing card from PC binder:", error);
      res.status(500).json({ message: "Failed to remove card from PC binder" });
    }
  });

  // ---- PC Binder share links (separate namespace from set share links) ----

  const pcShareUrl = (token: string) => `https://app.marvelcardvault.com/pc-share/${token}`;

  // GET current active share link for a PC binder (owner only)
  app.get("/api/pc-binders/:id/share-link", authenticateUser, requirePcBinderAccess, async (req: any, res) => {
    try {
      const binderId = parseInt(req.params.id);
      const binder = await getOwnedPcBinder(binderId, req.user.id);
      if (!binder) return res.status(404).json({ message: "PC binder not found" });

      const [link] = await db
        .select()
        .from(pcBinderShareLinks)
        .where(and(eq(pcBinderShareLinks.binderId, binderId), eq(pcBinderShareLinks.isActive, true)))
        .limit(1);

      res.json({
        shareLink: link
          ? {
              id: link.id,
              token: link.token,
              url: pcShareUrl(link.token),
              createdAt: link.createdAt,
              viewCount: link.viewCount ?? 0,
              shareCount: link.shareCount ?? 0,
              lastAccessedAt: link.lastAccessedAt,
            }
          : null,
      });
    } catch (error) {
      console.error("Error fetching PC binder share link:", error);
      res.status(500).json({ message: "Failed to fetch share link" });
    }
  });

  // POST create (or return existing) share link for a PC binder
  app.post("/api/pc-binders/:id/share-link", authenticateUser, requirePcBinderAccess, async (req: any, res) => {
    try {
      const binderId = parseInt(req.params.id);
      const binder = await getOwnedPcBinder(binderId, req.user.id);
      if (!binder) return res.status(404).json({ message: "PC binder not found" });

      const [existing] = await db
        .select()
        .from(pcBinderShareLinks)
        .where(and(eq(pcBinderShareLinks.binderId, binderId), eq(pcBinderShareLinks.isActive, true)))
        .limit(1);
      if (existing) {
        return res.json({ id: existing.id, token: existing.token, url: pcShareUrl(existing.token) });
      }

      let token: string;
      let attempts = 0;
      do {
        token = generateShortToken();
        const [dup] = await db
          .select({ id: pcBinderShareLinks.id })
          .from(pcBinderShareLinks)
          .where(eq(pcBinderShareLinks.token, token))
          .limit(1);
        if (!dup) break;
        attempts++;
      } while (attempts < 5);

      const [newLink] = await db
        .insert(pcBinderShareLinks)
        .values({ binderId, token, isActive: true })
        .returning();

      // Feed v1: binder-shared event, once per binder (idempotent, fire-and-forget).
      // Links only to the public share URL — never to private binder contents.
      import('./services/feedService').then(m => m.emitFeedEvent({
        userId: req.user.id,
        eventType: 'binder_shared',
        title: `shared the "${binder.name}" PC Binder`,
        metadata: { binderName: binder.name, shareToken: newLink.token },
        relatedType: 'share_link',
        relatedId: newLink.id,
        dedupeKey: `binder_shared:${req.user.id}:${binderId}`,
      })).catch(() => {});

      res.json({ id: newLink.id, token: newLink.token, url: pcShareUrl(newLink.token) });
    } catch (error) {
      console.error("Error creating PC binder share link:", error);
      res.status(500).json({ message: "Failed to create share link" });
    }
  });

  // POST regenerate — revoke old + create new
  app.post("/api/pc-binders/:id/share-link/regenerate", authenticateUser, requirePcBinderAccess, async (req: any, res) => {
    try {
      const binderId = parseInt(req.params.id);
      const binder = await getOwnedPcBinder(binderId, req.user.id);
      if (!binder) return res.status(404).json({ message: "PC binder not found" });

      await db
        .update(pcBinderShareLinks)
        .set({ isActive: false, revokedAt: new Date() })
        .where(and(eq(pcBinderShareLinks.binderId, binderId), eq(pcBinderShareLinks.isActive, true)));

      let token: string;
      let attempts = 0;
      do {
        token = generateShortToken();
        const [dup] = await db
          .select({ id: pcBinderShareLinks.id })
          .from(pcBinderShareLinks)
          .where(eq(pcBinderShareLinks.token, token))
          .limit(1);
        if (!dup) break;
        attempts++;
      } while (attempts < 5);

      const [newLink] = await db
        .insert(pcBinderShareLinks)
        .values({ binderId, token, isActive: true })
        .returning();
      res.json({ id: newLink.id, token: newLink.token, url: pcShareUrl(newLink.token) });
    } catch (error) {
      console.error("Error regenerating PC binder share link:", error);
      res.status(500).json({ message: "Failed to regenerate share link" });
    }
  });

  // DELETE — revoke active share link
  app.delete("/api/pc-binders/:id/share-link", authenticateUser, requirePcBinderAccess, async (req: any, res) => {
    try {
      const binderId = parseInt(req.params.id);
      const binder = await getOwnedPcBinder(binderId, req.user.id);
      if (!binder) return res.status(404).json({ message: "PC binder not found" });

      await db
        .update(pcBinderShareLinks)
        .set({ isActive: false, revokedAt: new Date() })
        .where(and(eq(pcBinderShareLinks.binderId, binderId), eq(pcBinderShareLinks.isActive, true)));
      res.json({ success: true });
    } catch (error) {
      console.error("Error revoking PC binder share link:", error);
      res.status(500).json({ message: "Failed to revoke share link" });
    }
  });

  // POST /api/pc-share/:token/share-click — PUBLIC, counts a share-button tap
  // (owner modal or public page). Raw counter; lightweight in-memory throttle
  // (per IP+token) blunts scripted count inflation. Counts are bot-inclusive
  // raw events by design.
  const shareClickHits = new Map<string, { count: number; resetAt: number }>();
  app.post("/api/pc-share/:token/share-click", async (req, res) => {
    try {
      const { token } = req.params;
      if (!token || token.length > 64) return res.status(400).json({ message: "Invalid token" });

      const ip = (req.headers["x-forwarded-for"] as string)?.split(",")[0]?.trim() || req.ip || "?";
      const key = `${ip}:${token}`;
      const now = Date.now();
      const hit = shareClickHits.get(key);
      if (!hit || now > hit.resetAt) {
        shareClickHits.set(key, { count: 1, resetAt: now + 60 * 60 * 1000 });
      } else if (hit.count >= 20) {
        return res.json({ success: true }); // silently drop past the hourly cap
      } else {
        hit.count++;
      }
      if (shareClickHits.size > 10000) shareClickHits.clear(); // memory guard
      const result = await db
        .update(pcBinderShareLinks)
        .set({ shareCount: sql`${pcBinderShareLinks.shareCount} + 1` })
        .where(and(eq(pcBinderShareLinks.token, token), eq(pcBinderShareLinks.isActive, true)))
        .returning({ id: pcBinderShareLinks.id });
      if (result.length === 0) return res.status(404).json({ message: "Share link not found" });
      res.json({ success: true });
    } catch (error) {
      console.error("Error recording share click:", error);
      res.status(500).json({ message: "Failed to record share" });
    }
  });

  // GET /api/admin/pc-share-funnel — admin-only organic-funnel overview:
  // total binder-link views, share taps, and signups attributed to links.
  app.get("/api/admin/pc-share-funnel", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) return res.status(403).json({ message: "Admin access required" });

      const [totals] = await db
        .select({
          activeLinks: sql<number>`count(*) FILTER (WHERE ${pcBinderShareLinks.isActive})`,
          totalViews: sql<number>`COALESCE(sum(${pcBinderShareLinks.viewCount}), 0)`,
          totalShares: sql<number>`COALESCE(sum(${pcBinderShareLinks.shareCount}), 0)`,
        })
        .from(pcBinderShareLinks);

      const [signups] = await db
        .select({ attributedSignups: sql<number>`count(*)` })
        .from(users)
        .where(sql`${users.signupShareToken} IS NOT NULL`);

      // Top binders by views, with owner and attributed signups per token
      const topLinks = await db
        .select({
          binderName: pcBinders.name,
          ownerUsername: users.username,
          viewCount: pcBinderShareLinks.viewCount,
          shareCount: pcBinderShareLinks.shareCount,
          signups: sql<number>`(SELECT count(*) FROM users u2 WHERE u2.signup_share_token = ${pcBinderShareLinks.token})`,
          isActive: pcBinderShareLinks.isActive,
          lastAccessedAt: pcBinderShareLinks.lastAccessedAt,
        })
        .from(pcBinderShareLinks)
        .innerJoin(pcBinders, eq(pcBinders.id, pcBinderShareLinks.binderId))
        .innerJoin(users, eq(users.id, pcBinders.userId))
        .where(sql`${pcBinderShareLinks.viewCount} > 0 OR ${pcBinderShareLinks.shareCount} > 0`)
        .orderBy(sql`${pcBinderShareLinks.viewCount} DESC`)
        .limit(20);

      res.json({
        totals: {
          activeLinks: Number(totals?.activeLinks ?? 0),
          totalViews: Number(totals?.totalViews ?? 0),
          totalShares: Number(totals?.totalShares ?? 0),
          attributedSignups: Number(signups?.attributedSignups ?? 0),
        },
        topLinks: topLinks.map(l => ({ ...l, signups: Number(l.signups) })),
      });
    } catch (error) {
      console.error("Error fetching PC share funnel:", error);
      res.status(500).json({ message: "Failed to fetch funnel stats" });
    }
  });

  // GET /api/pc-share/:token — PUBLIC endpoint for shared PC binder pages.
  // Payload is privacy-scoped: sharer display name only (no email/userId), no
  // prices. Mirrors /api/share/:token semantics: 404 unknown, 410 revoked.
  app.get("/api/pc-share/:token", async (req, res) => {
    try {
      const { token } = req.params;

      const [link] = await db
        .select()
        .from(pcBinderShareLinks)
        .where(eq(pcBinderShareLinks.token, token))
        .limit(1);
      if (!link) return res.status(404).json({ message: "Share link not found" });
      if (!link.isActive) return res.status(410).json({ message: "This share link has been revoked" });

      const [binder] = await db
        .select()
        .from(pcBinders)
        .where(eq(pcBinders.id, link.binderId))
        .limit(1);
      if (!binder) return res.status(404).json({ message: "Binder not found" });

      // Update last_accessed_at + view counter (fire and forget).
      // Every visit counts (per product decision) — no dedupe.
      db.update(pcBinderShareLinks)
        .set({
          lastAccessedAt: new Date(),
          viewCount: sql`${pcBinderShareLinks.viewCount} + 1`,
        })
        .where(eq(pcBinderShareLinks.id, link.id))
        .then(() => {})
        .catch(() => {});

      const [sharer] = await db
        .select({ displayName: users.displayName, username: users.username })
        .from(users)
        .where(eq(users.id, binder.userId))
        .limit(1);

      const binderCards = await db
        .select({
          id: cards.id,
          name: cards.name,
          cardNumber: cards.cardNumber,
          frontImageUrl: cards.frontImageUrl,
          isInsert: cards.isInsert,
          setName: cardSets.name,
          owned: sql<boolean>`(${userCollections.id} IS NOT NULL)`,
        })
        .from(pcBinderCards)
        .innerJoin(cards, eq(cards.id, pcBinderCards.cardId))
        .leftJoin(cardSets, eq(cardSets.id, cards.setId))
        .leftJoin(userCollections, and(
          eq(userCollections.cardId, pcBinderCards.cardId),
          eq(userCollections.userId, binder.userId)
        ))
        .where(eq(pcBinderCards.binderId, binder.id))
        .orderBy(pcBinderCards.addedAt, pcBinderCards.id);

      const totalCards = binderCards.length;
      const ownedCount = binderCards.filter(c => c.owned).length;

      res.json({
        sharerName: sharer?.displayName || sharer?.username || "A collector",
        binder: {
          name: binder.name,
          description: binder.description,
          category: binder.category,
        },
        cards: binderCards.map(({ owned, ...card }) => card),
        ownedCardIds: binderCards.filter(c => c.owned).map(c => c.id),
        stats: { totalCards, ownedCount },
      });
    } catch (error) {
      console.error("Error fetching shared PC binder:", error);
      res.status(500).json({ message: "Failed to load shared binder" });
    }
  });

  // ---- Wishlist share links (same model as PC Binder share links) ----
  // Owner routes live at /api/wishlist-share-link (NOT /api/wishlist/...,
  // which would collide with DELETE /api/wishlist/:id). Available to every
  // signed-in collector (SIDE_KICK and SUPER_HERO). The public page is live:
  // it always shows the owner's current Wishlist, with no prices.

  const wishlistShareUrl = (token: string) => `https://app.marvelcardvault.com/wishlist-share/${token}`;

  const createWishlistShareLink = async (userId: number) => {
    let token: string;
    let attempts = 0;
    do {
      token = generateShortToken();
      const [dup] = await db
        .select({ id: wishlistShareLinks.id })
        .from(wishlistShareLinks)
        .where(eq(wishlistShareLinks.token, token))
        .limit(1);
      if (!dup) break;
      attempts++;
    } while (attempts < 5);
    const [newLink] = await db
      .insert(wishlistShareLinks)
      .values({ userId, token, isActive: true })
      .returning();
    return newLink;
  };

  // GET current active Wishlist share link (owner only)
  app.get("/api/wishlist-share-link", authenticateUser, async (req: any, res) => {
    try {
      const [link] = await db
        .select()
        .from(wishlistShareLinks)
        .where(and(eq(wishlistShareLinks.userId, req.user.id), eq(wishlistShareLinks.isActive, true)))
        .limit(1);
      res.json({
        shareLink: link
          ? {
              id: link.id,
              token: link.token,
              url: wishlistShareUrl(link.token),
              createdAt: link.createdAt,
              viewCount: link.viewCount ?? 0,
              shareCount: link.shareCount ?? 0,
              lastAccessedAt: link.lastAccessedAt,
            }
          : null,
      });
    } catch (error) {
      console.error("Error fetching wishlist share link:", error);
      res.status(500).json({ message: "Failed to fetch share link" });
    }
  });

  // POST create (or return existing) Wishlist share link
  app.post("/api/wishlist-share-link", authenticateUser, async (req: any, res) => {
    try {
      const [existing] = await db
        .select()
        .from(wishlistShareLinks)
        .where(and(eq(wishlistShareLinks.userId, req.user.id), eq(wishlistShareLinks.isActive, true)))
        .limit(1);
      if (existing) {
        return res.json({ id: existing.id, token: existing.token, url: wishlistShareUrl(existing.token) });
      }
      const newLink = await createWishlistShareLink(req.user.id);
      res.json({ id: newLink.id, token: newLink.token, url: wishlistShareUrl(newLink.token) });
    } catch (error) {
      console.error("Error creating wishlist share link:", error);
      res.status(500).json({ message: "Failed to create share link" });
    }
  });

  // POST regenerate — revoke old + create new
  app.post("/api/wishlist-share-link/regenerate", authenticateUser, async (req: any, res) => {
    try {
      await db
        .update(wishlistShareLinks)
        .set({ isActive: false, revokedAt: new Date() })
        .where(and(eq(wishlistShareLinks.userId, req.user.id), eq(wishlistShareLinks.isActive, true)));
      const newLink = await createWishlistShareLink(req.user.id);
      res.json({ id: newLink.id, token: newLink.token, url: wishlistShareUrl(newLink.token) });
    } catch (error) {
      console.error("Error regenerating wishlist share link:", error);
      res.status(500).json({ message: "Failed to regenerate share link" });
    }
  });

  // DELETE — revoke active Wishlist share link
  app.delete("/api/wishlist-share-link", authenticateUser, async (req: any, res) => {
    try {
      await db
        .update(wishlistShareLinks)
        .set({ isActive: false, revokedAt: new Date() })
        .where(and(eq(wishlistShareLinks.userId, req.user.id), eq(wishlistShareLinks.isActive, true)));
      res.json({ success: true });
    } catch (error) {
      console.error("Error revoking wishlist share link:", error);
      res.status(500).json({ message: "Failed to revoke share link" });
    }
  });

  // POST /api/wishlist-share/:token/share-click — PUBLIC share-tap counter.
  // Same raw-counter + in-memory throttle approach as PC Binder links.
  const wishlistShareClickHits = new Map<string, { count: number; resetAt: number }>();
  app.post("/api/wishlist-share/:token/share-click", async (req, res) => {
    try {
      const { token } = req.params;
      if (!token || token.length > 64) return res.status(400).json({ message: "Invalid token" });

      const ip = (req.headers["x-forwarded-for"] as string)?.split(",")[0]?.trim() || req.ip || "?";
      const key = `${ip}:${token}`;
      const now = Date.now();
      const hit = wishlistShareClickHits.get(key);
      if (!hit || now > hit.resetAt) {
        wishlistShareClickHits.set(key, { count: 1, resetAt: now + 60 * 60 * 1000 });
      } else if (hit.count >= 20) {
        return res.json({ success: true });
      } else {
        hit.count++;
      }
      if (wishlistShareClickHits.size > 10000) wishlistShareClickHits.clear();
      const result = await db
        .update(wishlistShareLinks)
        .set({ shareCount: sql`${wishlistShareLinks.shareCount} + 1` })
        .where(and(eq(wishlistShareLinks.token, token), eq(wishlistShareLinks.isActive, true)))
        .returning({ id: wishlistShareLinks.id });
      if (result.length === 0) return res.status(404).json({ message: "Share link not found" });
      res.json({ success: true });
    } catch (error) {
      console.error("Error recording wishlist share click:", error);
      res.status(500).json({ message: "Failed to record share" });
    }
  });

  // GET /api/wishlist-share/:token — PUBLIC, read-only shared Wishlist.
  // Privacy-scoped: sharer display name only (no email/userId), no prices,
  // priorities or max prices. 404 unknown, 410 revoked.
  app.get("/api/wishlist-share/:token", async (req, res) => {
    try {
      const { token } = req.params;
      if (!token || token.length > 64) return res.status(404).json({ message: "Share link not found" });

      const [link] = await db
        .select()
        .from(wishlistShareLinks)
        .where(eq(wishlistShareLinks.token, token))
        .limit(1);
      if (!link) return res.status(404).json({ message: "Share link not found" });
      if (!link.isActive) return res.status(410).json({ message: "This share link has been revoked" });

      db.update(wishlistShareLinks)
        .set({
          lastAccessedAt: new Date(),
          viewCount: sql`${wishlistShareLinks.viewCount} + 1`,
        })
        .where(eq(wishlistShareLinks.id, link.id))
        .then(() => {})
        .catch(() => {});

      const [sharer] = await db
        .select({ displayName: users.displayName, username: users.username })
        .from(users)
        .where(eq(users.id, link.userId))
        .limit(1);
      if (!sharer) return res.status(404).json({ message: "Share link not found" });

      const wishlistCards = await db
        .select({
          id: cards.id,
          name: cards.name,
          cardNumber: cards.cardNumber,
          frontImageUrl: cards.frontImageUrl,
          backImageUrl: cards.backImageUrl,
          variation: cards.variation,
          rarity: cards.rarity,
          description: cards.description,
          isInsert: cards.isInsert,
          setName: cardSets.name,
          year: cardSets.year,
          mainSetName: mainSets.name,
        })
        .from(userWishlists)
        .innerJoin(cards, eq(cards.id, userWishlists.cardId))
        .leftJoin(cardSets, eq(cardSets.id, cards.setId))
        .leftJoin(mainSets, eq(mainSets.id, cardSets.mainSetId))
        .where(eq(userWishlists.userId, link.userId))
        .orderBy(desc(userWishlists.addedDate), desc(userWishlists.id));

      res.json({
        sharerName: sharer.displayName || sharer.username || "A collector",
        cards: wishlistCards,
        stats: { totalCards: wishlistCards.length },
      });
    } catch (error) {
      console.error("Error fetching shared wishlist:", error);
      res.status(500).json({ message: "Failed to load shared wishlist" });
    }
  });

  // GET /api/share/:token — PUBLIC endpoint, returns binder data for share page
  app.get("/api/share/:token", async (req, res) => {
    try {
      const { token } = req.params;

      // Check cache first
      const cached = shareLinkCache.get(token);
      if (cached && Date.now() - cached.timestamp < SHARE_CACHE_TTL) {
        return res.json(cached.data);
      }

      // 1) Find share link by token
      const [link] = await db
        .select()
        .from(shareLinks)
        .where(eq(shareLinks.token, token))
        .limit(1);

      if (!link) {
        return res.status(404).json({ message: "Share link not found" });
      }

      if (!link.isActive) {
        return res.status(410).json({ message: "This share link has been revoked" });
      }

      // Update last_accessed_at (fire and forget)
      db.update(shareLinks)
        .set({ lastAccessedAt: new Date() })
        .where(eq(shareLinks.id, link.id))
        .then(() => {})
        .catch(() => {});

      // 2) Get sharer's display name (safe: no email or sensitive data)
      const [sharer] = await db
        .select({ displayName: users.displayName, username: users.username })
        .from(users)
        .where(eq(users.id, link.userId))
        .limit(1);

      // 3) Get card_set + main_set info
      const [setInfo] = await db
        .select({
          setId: cardSets.id,
          setName: cardSets.name,
          setSlug: cardSets.slug,
          setYear: cardSets.year,
          setImageUrl: cardSets.imageUrl,
          mainSetId: mainSets.id,
          mainSetName: mainSets.name,
          mainSetSlug: mainSets.slug,
        })
        .from(cardSets)
        .leftJoin(mainSets, eq(cardSets.mainSetId, mainSets.id))
        .where(eq(cardSets.id, link.cardSetId))
        .limit(1);

      if (!setInfo) {
        return res.status(404).json({ message: "Card set not found" });
      }

      // 3) Get all cards in the set (ordered by card_number)
      const allCards = await db
        .select({
          id: cards.id,
          cardNumber: cards.cardNumber,
          name: cards.name,
          frontImageUrl: cards.frontImageUrl,
          isInsert: cards.isInsert,
          rarity: cards.rarity,
          variation: cards.variation,
        })
        .from(cards)
        .where(and(eq(cards.setId, link.cardSetId), isNull(cards.archivedAt)))
        .orderBy(
          cardNumberNaturalSortKey(cards.cardNumber),
          sql`lower(${cards.cardNumber})`,
          cards.id,
        );

      // 4) Get owned card IDs for this user in this set
      const ownedRows = await db
        .select({ cardId: userCollections.cardId })
        .from(userCollections)
        .innerJoin(cards, eq(userCollections.cardId, cards.id))
        .where(and(
          eq(userCollections.userId, link.userId),
          isNull(cards.archivedAt),
          sql`${userCollections.quantity} > 0`,
          eq(cards.setId, link.cardSetId)
        ));

      const ownedCardIds = [...new Set(ownedRows.map(r => r.cardId))];

      const sharerName = sharer?.username || sharer?.displayName || "A Collector";

      const responseData = {
        sharerName,
        setInfo: {
          id: setInfo.setId,
          name: setInfo.setName,
          slug: setInfo.setSlug,
          year: setInfo.setYear,
          imageUrl: setInfo.setImageUrl,
          totalCards: allCards.length,
          mainSetId: setInfo.mainSetId,
          mainSetName: setInfo.mainSetName,
          mainSetSlug: setInfo.mainSetSlug,
        },
        cards: allCards,
        ownedCardIds,
        stats: {
          totalCards: allCards.length,
          ownedCount: ownedCardIds.length,
        },
      };

      // Cache the response
      shareLinkCache.set(token, { data: responseData, timestamp: Date.now() });

      res.json(responseData);
    } catch (error) {
      console.error("Error fetching share page data:", error);
      res.status(500).json({ message: "Failed to load shared binder" });
    }
  });

  app.post("/api/report", authenticateUser, async (req: any, res) => {
    try {
      const { contentType, contentId, reason } = req.body;
      const reporterId = req.user.id;

      if (!contentType || !contentId || !reason) {
        return res.status(400).json({ message: "contentType, contentId, and reason are required" });
      }

      const { reports } = await import("../shared/schema");

      const oneDayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
      const [recentReportsCount] = await db
        .select({ count: sql<number>`count(*)` })
        .from(reports)
        .where(and(
          eq(reports.reporterId, reporterId),
          sql`${reports.createdAt} >= ${oneDayAgo}`
        ));

      if (Number(recentReportsCount?.count || 0) >= 5) {
        return res.status(429).json({
          message: "You've reached the daily report limit. Please try again tomorrow."
        });
      }

      const reportData: any = {
        reporterId,
        reason,
        status: 'open',
      };

      if (contentType === 'user') {
        reportData.targetUserId = parseInt(contentId);
      } else if (contentType === 'listing') {
        reportData.listingId = parseInt(contentId);
      } else if (contentType === 'order') {
        reportData.orderId = parseInt(contentId);
      }

      await db.insert(reports).values(reportData);

      res.json({ success: true, message: "Report submitted successfully" });
    } catch (error) {
      console.error("Report submission error:", error);
      res.status(500).json({ message: "Failed to submit report" });
    }
  });

  app.delete("/api/user/account", authenticateUser, async (req: any, res) => {
    try {
      const result = await deleteAccountPermanently({
        userId: req.user.id,
        source: "self_service",
        actorUserId: req.user.id,
        actorEmail: req.user.email,
        dependencies: {
          cancelStripeSubscription: deleteStripeSubscriptionForAccount,
        },
      });

      res.json({
        success: true,
        status: result.status,
        notifications: result.notifications,
      });
    } catch (error) {
      console.error("Account deletion failed:", error);
      if (error instanceof AccountNotFoundError) {
        return res.status(404).json({ message: "Account not found" });
      }
      if (error instanceof AccountDeletionPendingError) {
        return res.status(202).json({
          success: false,
          status: "pending",
          authDeleted: error.authDeleted,
          message: "Account deletion is pending and will retry automatically",
        });
      }
      res.status(500).json({ message: "Failed to delete account" });
    }
  });

  // Register performance routes (includes background jobs and optimized endpoints)
  registerPerformanceRoutes(app);

  // Serve uploaded images
  app.use('/uploads', express.static(path.join(process.cwd(), 'uploads')));

  // Initialize email automation cron jobs
  startEmailCronJobs();
  startAccountDeletionRetryWorker({
    cancelStripeSubscription: deleteStripeSubscriptionForAccount,
  });
  console.log('Email automation jobs initialized');

  // One-time seed: 2026 CardFun Marvel Rivals - Eternal Glory (idempotent)
  if (!suppressAutomaticCatalogMutations()) import('./seeds/seedCardfunEternalGlory').then(m => m.seedCardfunEternalGlory()).catch(err => {
    console.error('[CardFun Seed] Error:', err);
  });

  // One-time data fix: misplaced Kakawow Cosmos cards CM-I-100..108 (idempotent)
  if (!suppressAutomaticCatalogMutations()) import('./seeds/fixKakawowCosmosCards').then(m => m.fixKakawowCosmosCards()).catch(err => {
    console.error('[Kakawow Fix] Error:', err);
  });

  // Topps Chrome runs in the awaited post-listen catalog sequence in index.ts.
  // Do not fire it concurrently with repairs or swallow a rolled-back import.

  // One-time seed: 2026 Topps Mint Marvel — 20 subsets, 1,730 cards (idempotent)
  if (!suppressAutomaticCatalogMutations()) import('./seeds/seedToppsMintMarvel2026').then(m => m.seedToppsMintMarvel2026()).catch(err => {
    console.error('[Topps Mint Seed] Error:', err);
  });

  // Upcoming Set Intelligence: ensure candidate/scan-log tables exist (idempotent)
  import('./services/setIntelligence').then(m => m.ensureSetIntelTables()).catch(err => {
    console.error('[Set Intel] Table setup error:', err);
  });

  // One-time seed: 2026 Topps Chrome Sapphire Edition — 29 subsets, 1,738 cards (idempotent)
  if (!suppressAutomaticCatalogMutations()) import('./seeds/seedToppsChromeSapphire2026').then(m => m.seedToppsChromeSapphire2026()).catch(err => {
    console.error('[Chrome Sapphire Seed] Error:', err);
  });

  // One-time seed: 2026 Topps Finest Fantastic Four: 65th Anniversary — 137 subsets, 4,851 cards (idempotent)
  // Then one-time fix: copy 100 base-card images added in dev into prod (empty-only, no overwrites)
  if (!suppressAutomaticCatalogMutations()) import('./seeds/seedToppsFinestFF2026').then(m => m.seedToppsFinestFF2026())
    .then(() => import('./seeds/fixToppsFinestFF2026Images').then(m => m.fixToppsFinestFF2026Images()))
    .catch(err => {
      console.error('[Topps Finest FF Seed/Images] Error:', err);
    });

  // ======================================================================
  // Admin Data Quality: duplicate card number audit & remediation
  // Read-only analysis; all fixes default to dry-run and require confirm=true.
  // Merges soft-archive duplicates (cards.archived_at) — never hard delete.
  // ======================================================================
  app.get("/api/admin/data-quality/duplicates", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) return res.status(403).json({ message: "Admin access required" });
      const { analyzeDuplicateGroups } = await import('./services/dataQualityAudit');
      const result = await analyzeDuplicateGroups();
      res.json(result);
    } catch (error) {
      console.error('Data quality analysis error:', error);
      res.status(500).json({ message: "Failed to analyze duplicate card numbers" });
    }
  });

  app.get("/api/admin/data-quality/duplicates/export", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) return res.status(403).json({ message: "Admin access required" });
      const { analyzeDuplicateGroups, groupsToCsv } = await import('./services/dataQualityAudit');
      const { groups } = await analyzeDuplicateGroups();
      const classification = req.query.classification as string | undefined;
      const filtered = classification ? groups.filter(g => g.classification === classification) : groups;
      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', `attachment; filename="duplicate_card_audit${classification ? '_' + classification.toLowerCase() : ''}.csv"`);
      res.send(groupsToCsv(filtered));
    } catch (error) {
      console.error('Data quality export error:', error);
      res.status(500).json({ message: "Failed to export duplicate audit CSV" });
    }
  });

  // Parallels vs existing subsets — JSON report for the admin UI.
  app.get("/api/admin/data-quality/parallels", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) return res.status(403).json({ message: "Admin access required" });
      const { buildParallelSubsetReport } = await import('./services/dataQualityAudit');
      res.json({ rows: await buildParallelSubsetReport() });
    } catch (error) {
      console.error('Data quality parallels error:', error);
      res.status(500).json({ message: "Failed to build parallel subset report" });
    }
  });

  // Apply parallel moves (dry-run by default; confirm=true to write).
  app.post("/api/admin/data-quality/parallels/apply", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) return res.status(403).json({ message: "Admin access required" });
      const schema = z.object({
        moves: z.array(z.object({
          cardId: z.number().int().positive(),
          targetSetId: z.number().int().positive(),
          expectedCurrentSetId: z.number().int().positive(),
        })).min(1).max(3000),
        confirm: z.boolean().optional().default(false),
      });
      const { moves, confirm } = schema.parse(req.body);
      const { moveParallelCards } = await import('./services/dataQualityAudit');
      const result = await moveParallelCards(req.user.id, moves, confirm);
      res.json(result);
    } catch (error) {
      if (error instanceof z.ZodError) return res.status(400).json({ message: "Invalid data", errors: error.errors });
      console.error('Data quality parallel move error:', error);
      res.status(500).json({ message: "Failed to move parallel cards" });
    }
  });

  // Parallels vs existing subsets: for each "(Gold)"-style parallel group, does a
  // matching sibling subset already exist? Read-only CSV report.
  app.get("/api/admin/data-quality/parallels/export", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) return res.status(403).json({ message: "Admin access required" });
      const { buildParallelSubsetReport, parallelReportToCsv } = await import('./services/dataQualityAudit');
      const rows = await buildParallelSubsetReport();
      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', 'attachment; filename="parallel_subset_check.csv"');
      res.send(parallelReportToCsv(rows));
    } catch (error) {
      console.error('Data quality parallels export error:', error);
      res.status(500).json({ message: "Failed to export parallel subset report" });
    }
  });

  // Manual-review duplicates aggregated per subset, worst offenders first (CSV).
  app.get("/api/admin/data-quality/manual-review-worklist/export", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) return res.status(403).json({ message: "Admin access required" });
      const { analyzeDuplicateGroups, buildManualReviewWorklist, manualReviewWorklistToCsv } = await import('./services/dataQualityAudit');
      const { groups } = await analyzeDuplicateGroups();
      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', 'attachment; filename="manual_review_worklist.csv"');
      res.send(manualReviewWorklistToCsv(buildManualReviewWorklist(groups)));
    } catch (error) {
      console.error('Data quality worklist export error:', error);
      res.status(500).json({ message: "Failed to export manual review worklist" });
    }
  });

  app.post("/api/admin/data-quality/impact", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) return res.status(403).json({ message: "Admin access required" });
      const schema = z.object({ cardIds: z.array(z.number().int().positive()).min(1).max(500) });
      const { cardIds } = schema.parse(req.body);
      const { getImpactCounts } = await import('./services/dataQualityAudit');
      res.json(await getImpactCounts(cardIds));
    } catch (error) {
      if (error instanceof z.ZodError) return res.status(400).json({ message: "Invalid data", errors: error.errors });
      console.error('Data quality impact error:', error);
      res.status(500).json({ message: "Failed to compute impact counts" });
    }
  });

  app.post("/api/admin/data-quality/fix-card-numbers", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) return res.status(403).json({ message: "Admin access required" });
      const schema = z.object({
        fixes: z.array(z.object({
          cardId: z.number().int().positive(),
          expectedCurrentNumber: z.string(),
          newCardNumber: z.string().min(1).max(30),
        })).min(1).max(500),
        confirm: z.boolean().default(false),
      });
      const { fixes, confirm } = schema.parse(req.body);
      const { applyCardNumberFixes } = await import('./services/dataQualityAudit');
      const result = await applyCardNumberFixes(req.user.id, fixes, confirm);
      res.json(result);
    } catch (error) {
      if (error instanceof z.ZodError) return res.status(400).json({ message: "Invalid data", errors: error.errors });
      console.error('Data quality fix error:', error);
      res.status(500).json({ message: "Failed to apply card number fixes" });
    }
  });

  app.post("/api/admin/data-quality/merge-duplicates", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) return res.status(403).json({ message: "Admin access required" });
      const schema = z.object({
        survivorCardId: z.number().int().positive(),
        duplicateCardIds: z.array(z.number().int().positive()).min(1).max(100),
        confirm: z.boolean().default(false),
      });
      const { survivorCardId, duplicateCardIds, confirm } = schema.parse(req.body);
      const { mergeDuplicateCards } = await import('./services/dataQualityAudit');
      const result = await mergeDuplicateCards(req.user.id, survivorCardId, duplicateCardIds, confirm);
      res.json(result);
    } catch (error) {
      if (error instanceof z.ZodError) return res.status(400).json({ message: "Invalid data", errors: error.errors });
      console.error('Data quality merge error:', error);
      res.status(500).json({ message: (error as Error).message || "Failed to merge duplicate cards" });
    }
  });

  // One-time cleanup: remove ~1,297 duplicate "AU"-suffixed autograph cards
  // (import artifact — e.g. "WolverineAU," duplicating "Wolverine" in the same
  // set/number). Idempotent + advisory-locked; no-ops once duplicates are gone.
  // Safe to remove this block after it has run in production (check the
  // admin_audit_logs entry with action_type 'au_duplicate_cleanup').
  if (!suppressAutomaticCatalogMutations()) import('./services/auDuplicateCleanup').then(async (m) => {
    const result = await m.runAuDuplicateCleanup();
    if (result.deletedCards > 0) {
      console.log('[AU Cleanup] Removed duplicate AU cards:', JSON.stringify(result));
      await db.insert(adminAuditLogs).values({
        actionType: 'au_duplicate_cleanup',
        entityType: 'card',
        entityId: 0,
        entityName: 'AU duplicate cards (one-time startup cleanup)',
        notes: JSON.stringify(result),
      });
    }
  }).catch(err => {
    console.error('[AU Cleanup] Error:', err);
  });

  // One-time cleanup: 1991 Comic Images X-Men duplicate AU set — a whole subset
  // imported twice, once with all-"AU"-suffixed names, duplicating the canonical
  // base subset cross-set (so the same-set AU cleanup above never caught it).
  // Remaps user refs to base twins, deletes the 90 AU cards and the emptied set.
  // Idempotent + advisory-locked; safe to remove after the prod run is confirmed
  // (admin_audit_logs action_type 'xmen_1991_au_set_cleanup').
  if (!suppressAutomaticCatalogMutations()) import('./services/xmenAuSetCleanup').then(async (m) => {
    const result = await m.runXmenAuSetCleanup();
    if (result.ran) {
      console.log('[X-Men AU Set Cleanup] Removed duplicate AU set:', JSON.stringify(result));
      await db.insert(adminAuditLogs).values({
        actionType: 'xmen_1991_au_set_cleanup',
        entityType: 'card_set',
        entityId: result.auSetId ?? 0,
        entityName: result.auSetName ?? '1991 Comic Images X-Men AU duplicate set',
        notes: JSON.stringify(result),
      });
    } else {
      console.log('[X-Men AU Set Cleanup] No-op:', result.reason);
    }
  }).catch(err => {
    console.error('[X-Men AU Set Cleanup] Error:', err);
  });

  // One-time seed: 1996 Ultra X-Men Wolverine base subset — 100 cards (idempotent).
  // Then one-time removal: two duplicate/incorrect "Marvel 1996 Ultra X-Men"
  // collections (user-confirmed deletion incl. their user collection entries).
  // Safe to remove both after the prod run is confirmed (admin_audit_logs
  // action_type 'ultra_xmen_1996_dupe_removal').
  if (!suppressAutomaticCatalogMutations()) import('./seeds/seedUltraWolverine1996Base').then(async (m) => {
    const seedResult = await m.seedUltraWolverine1996Base();
    if (seedResult.inserted > 0) {
      console.log(`[Ultra Wolverine Seed] Inserted ${seedResult.inserted} base cards into set ${seedResult.setId}`);
    }
    const rm = await import('./services/ultraXmen1996DupeRemoval');
    const result = await rm.runUltraXmen1996DupeRemoval();
    if (result.ran) {
      console.log('[Ultra X-Men Dupe Removal] Removed duplicate collections:', JSON.stringify(result));
      await db.insert(adminAuditLogs).values({
        actionType: 'ultra_xmen_1996_dupe_removal',
        entityType: 'main_set',
        entityId: result.removedMainSets[0]?.id ?? 0,
        entityName: result.removedMainSets.map(m2 => m2.name.trim()).join(' + '),
        notes: JSON.stringify(result),
      });
    } else {
      console.log('[Ultra X-Men Dupe Removal] No-op: duplicate main sets already gone');
    }
  }).catch(err => {
    console.error('[Ultra Wolverine Seed / Dupe Removal] Error:', err);
  });

  // One-time fix: 1993 SkyBox X-Men Series 2 — move the real 100-card base
  // checklist (with all images and user collection entries) from the legacy
  // duplicate "Marvel 1993 X-Men Series 2" family into the canonical empty base
  // subset, then delete the duplicate family (incl. its identical zero-ref twin
  // subset). Idempotent + advisory-locked; safe to remove after the prod run is
  // confirmed (admin_audit_logs action_type 'skybox_1993_s2_merge').
  if (!suppressAutomaticCatalogMutations()) import('./services/skybox1993S2Merge').then(async (m) => {
    const result = await m.runSkybox1993S2Merge();
    if (result.ran) {
      console.log('[SkyBox 93 S2 Merge] Done:', JSON.stringify(result));
      await db.insert(adminAuditLogs).values({
        actionType: 'skybox_1993_s2_merge',
        entityType: 'main_set',
        entityId: 0,
        entityName: '1993 SkyBox X-Men Series 2 base merge + duplicate family removal',
        notes: JSON.stringify(result),
      });
    } else {
      console.log('[SkyBox 93 S2 Merge] No-op:', result.reason);
    }
  }).catch(err => {
    console.error('[SkyBox 93 S2 Merge] Error:', err);
  });

  // Startup seed: "I'll Never Leave You Again" badge (login after 30+ days
  // away). Idempotent + advisory-locked; matches by badge name.
  import('./services/neverLeaveBadgeSeed').then(async (m) => {
    const result = await m.seedNeverLeaveBadge();
    console.log(`[NeverLeave Badge Seed] ${result.ran ? 'Done' : 'No-op'}: ${result.reason}`);
  }).catch(err => {
    console.error('[NeverLeave Badge Seed] Error:', err);
  });

  // Startup seed: "Vault Regular" (four native mobile app launches).
  import('./services/vaultRegularBadgeSeed').then(async (m) => {
    const result = await m.seedVaultRegularBadge();
    console.log(`[VaultRegular Badge Seed] ${result.ran ? 'Done' : 'No-op'}: ${result.reason}`);
  }).catch(err => {
    console.error('[VaultRegular Badge Seed] Error:', err);
  });

  // Startup seed: "Top 10 Collector" badge (all-time Top 10 XP leaderboard).
  // Idempotent + advisory-locked; awarding happens on leaderboard computation.
  import('./services/topTenBadgeSeed').then(async (m) => {
    const result = await m.seedTopTenBadge();
    console.log(`[Top10 Badge Seed] ${result.ran ? 'Done' : 'No-op'}: ${result.reason}`);
  }).catch(err => {
    console.error('[Top10 Badge Seed] Error:', err);
  });

  // One-time fix: 1992 Comic Images Spider-Man reorg — move mis-filed McFarlane
  // Era cards out of the 30th Anniversary set, merge duplicate subsets, and seed
  // the real 30th Anniversary base checklist. Idempotent + advisory-locked; safe
  // to remove after the prod run is confirmed (admin_audit_logs action_type
  // 'spiderman_1992_reorg').
  if (!suppressAutomaticCatalogMutations()) import('./services/spiderman1992Reorg').then(async (m) => {
    const result = await m.runSpiderman1992Reorg();
    if (result.ran) {
      console.log('[Spider-Man 92 Reorg] Done:', JSON.stringify(result));
      await db.insert(adminAuditLogs).values({
        actionType: 'spiderman_1992_reorg',
        entityType: 'main_set',
        entityId: 0,
        entityName: '1992 Comic Images Spider-Man 30thA/McFarlane reorg',
        notes: JSON.stringify(result),
      });
    } else {
      console.log('[Spider-Man 92 Reorg] No-op:', result.reason);
    }
  }).catch(err => {
    console.error('[Spider-Man 92 Reorg] Error:', err);
  });

  // Ensure user_platforms table exists + one-time backfill from analytics_events.
  import('./services/userPlatformsSetup').then(m => m.ensureUserPlatformsTable())
    .then(() => console.log('[Platforms] user_platforms table ready'))
    .catch(err => console.error('[Platforms] Setup error:', err));

  // Initialize upcoming sets: seed data + cron jobs (RSS sync + auto-expire)
  initializeUpcomingSets().catch(err => {
    console.error('[Upcoming Sets] Initialization error:', err);
  });

  // Email/reconcile crons run ONLY in the production deployment. The dev
  // workspace runs the same code against a stale copy of the database, so
  // letting it schedule these produced duplicate/incorrect admin alert emails
  // (e.g. two Stripe reconcile emails on Aug 8, 2026, one full of dev-only
  // "unlinked" noise) and risked double-sending user emails, since dev and
  // prod keep separate email_logs dedupe ledgers.
  if (process.env.REPLIT_DEPLOYMENT) {
    // Daily RevenueCat reconciliation safety net (upgrades any stuck iOS payer).
    startRevenueCatReconcileCron();
    startStripeRecoveryCron();
    try {
      const { startStripeReconcileCron } = await import('./services/stripeReconcile');
      startStripeReconcileCron();
    } catch (error) {
      console.error('Failed to start Stripe reconciliation cron:', error);
    }

    // Daily vault-upgrade drip: sends the remainder of the announcement (which hit
    // the Resend daily limit) at 90/day until every opted-in user is reached.
    startVaultUpgradeDripCron();

    // Lifecycle emails v1: hourly first-card nudge cron (welcome is event-
    // triggered at onboarding). All other journey emails are draft/disabled.
    startLifecycleEmailCron();
  } else {
    console.log('📧 Scheduled email/reconcile crons SKIPPED (dev workspace — production deployment only)');
  }

  // ---------------------------------------------------------------------
  // Push notifications (FCM) — additive module, admin-triggered sends only.
  // Service + tables live in server/pushNotifications.ts.
  // ---------------------------------------------------------------------

  // POST /api/push/register-token — called by the app on device after login
  app.post("/api/push/register-token", authenticateUser, async (req: any, res) => {
    try {
      const { token, platform } = req.body || {};
      // FCM tokens are long, printable, whitespace-free strings — reject
      // obviously malformed input before it hits the table.
      if (!token || typeof token !== "string" || token.length < 20 || token.length > 4096 || /\s/.test(token)) {
        return res.status(400).json({ success: false, error: "A valid token is required" });
      }
      if (!["ios", "android", "web"].includes(platform)) {
        return res.status(400).json({ success: false, error: "platform must be 'ios', 'android', or 'web'" });
      }
      const push = await import("./pushNotifications");
      await push.registerToken(req.user.id, token, platform);
      res.json({ success: true });
    } catch (error) {
      console.error("[Push] register-token error:", error);
      res.status(500).json({ success: false, error: "Failed to register token" });
    }
  });

  // GET /api/user/push-preference — current user's push opt-in state
  app.get("/api/user/push-preference", authenticateUser, async (req: any, res) => {
    try {
      const user = await storage.getUser(req.user.id);
      res.json({ push_enabled: user?.pushEnabled ?? false });
    } catch (error) {
      console.error("[Push] get push-preference error:", error);
      res.status(500).json({ message: "Failed to load push preference" });
    }
  });

  // POST /api/user/push-preference — update current user's push opt-in state
  app.post("/api/user/push-preference", authenticateUser, async (req: any, res) => {
    try {
      const { push_enabled } = req.body || {};
      if (typeof push_enabled !== "boolean") {
        return res.status(400).json({ success: false, error: "push_enabled must be a boolean" });
      }
      const updated = await storage.updateUser(req.user.id, { pushEnabled: push_enabled });
      if (!updated) {
        // storage.updateUser swallows DB errors and returns undefined — don't
        // report success when the preference wasn't actually saved.
        return res.status(500).json({ success: false, error: "Failed to update push preference" });
      }
      res.json({ success: true });
    } catch (error) {
      console.error("[Push] set push-preference error:", error);
      res.status(500).json({ success: false, error: "Failed to update push preference" });
    }
  });

  // POST /api/admin/push/send — manual admin sends only (no automation)
  app.post("/api/admin/push/send", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) return res.status(403).json({ message: "Admin access required" });
      const { target, userId: rawUserId, username, title, body } = req.body || {};
      if (!["all", "superhero", "sidekick", "user"].includes(target)) {
        return res.status(400).json({ success: false, error: "target must be 'all', 'superhero', 'sidekick', or 'user'" });
      }
      if (!title || typeof title !== "string" || title.trim().length === 0 || title.length > 65) {
        return res.status(400).json({ success: false, error: "title is required (max 65 characters)" });
      }
      if (!body || typeof body !== "string" || body.trim().length === 0 || body.length > 240) {
        return res.status(400).json({ success: false, error: "body is required (max 240 characters)" });
      }
      // Single-user target: accept a numeric userId OR a username (admins
      // know usernames, not internal IDs).
      let userId: number | undefined = Number.isInteger(rawUserId) && rawUserId > 0 ? rawUserId : undefined;
      if (target === "user" && !userId && typeof username === "string" && username.trim()) {
        const found = await storage.getUserByUsername(username.trim());
        if (!found) {
          return res.status(404).json({ success: false, error: `No user found with username "${username.trim()}"` });
        }
        userId = found.id;
      }
      if (target === "user" && !userId) {
        return res.status(400).json({ success: false, error: "A username or user ID is required when target is 'user'" });
      }
      const push = await import("./pushNotifications");
      let sent = 0, failed = 0;
      if (target === "user") {
        ({ sent, failed } = await push.sendPushToUser(userId, title.trim(), body.trim()));
      } else {
        ({ sent, failed } = await push.sendPushToSegment(target, title.trim(), body.trim()));
      }
      await push.logPushSend({
        sentByAdminId: req.user.id,
        target: target === "user" ? `user:${userId}` : target,
        title: title.trim(),
        body: body.trim(),
        sentCount: sent,
        failedCount: failed,
      });
      res.json({ success: true, sent, failed });
    } catch (error) {
      console.error("[Push] admin send error:", error);
      res.status(500).json({ success: false, error: "Failed to send push notification" });
    }
  });

  // GET /api/admin/push/logs — last 50 sends, newest first
  app.get("/api/admin/push/logs", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) return res.status(403).json({ message: "Admin access required" });
      const push = await import("./pushNotifications");
      res.json(await push.getPushLogs(50));
    } catch (error) {
      console.error("[Push] logs error:", error);
      res.status(500).json({ message: "Failed to load push logs" });
    }
  });

  // GET /api/admin/push/stats — registered device counts
  app.get("/api/admin/push/stats", authenticateUser, async (req: any, res) => {
    try {
      if (!req.user.isAdmin) return res.status(403).json({ message: "Admin access required" });
      const push = await import("./pushNotifications");
      res.json(await push.getPushStats());
    } catch (error) {
      console.error("[Push] stats error:", error);
      res.status(500).json({ message: "Failed to load push stats" });
    }
  });

  // One-time XP backfill: seed card_added XP from existing collections so
  // long-time collectors don't show 0 card XP. Guarded — only runs if empty.
  backfillCardAddedXpIfEmpty().catch(err => {
    console.error('[XP] Startup backfill error:', err);
  });

  return existingServer ?? createServer(app);
}
