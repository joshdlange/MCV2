import type { Express, RequestHandler } from 'express';
import { registerDevScanUxRoutes } from './devScanUxRoutes';
import multer from 'multer';
import sharp from 'sharp';
import { and, count, eq, sql } from 'drizzle-orm';
import { userScanLogs } from '../shared/schema';
import {
  getDevScanVisualService, isDevScanVisualEnabled, type DevScanVisualResult,
} from './services/devScanVisual';
import type { ScanResult } from './services/scanService';
import type { db } from './db';
import {
  assertDevScanTelemetryDatabase, devScanTelemetry, DevScanTelemetryError,
  isDevScanEventId, validateDevScanEventPatch, type DevScanTelemetry,
} from './services/devScanTelemetry';

export const DEV_SCAN_MAX_BYTES = 10 * 1024 * 1024;
export const DEV_SCAN_FREE_MONTHLY_LIMIT = 25;
const allowedMimeTypes = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);
export interface DevScanUser { id: number; plan: string }

/** The lock and reservation commit together, before inference. Failed inference
 * still consumes a scan, matching the existing scan policy. No photo is stored.
 */
export async function reserveDevScanQuota(
  user: DevScanUser,
  database?: Pick<typeof db, 'transaction'>,
  now = new Date(),
  env: NodeJS.ProcessEnv = process.env,
): Promise<boolean> {
  assertDevScanTelemetryDatabase(env);
  let connection = database;
  if (!connection) {
    const { db: realDb, pool } = await import('./db');
    assertDevScanTelemetryDatabase({ ...env, DATABASE_URL: pool.options.connectionString });
    connection = realDb;
  }
  const startOfMonth = new Date(now);
  startOfMonth.setDate(1);
  startOfMonth.setHours(0, 0, 0, 0);
  return connection.transaction(async tx => {
    // Transaction-scoped, per-user lock across all server workers.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(1935892846, ${user.id})`);
    if (user.plan !== 'SUPER_HERO') {
      const [row] = await tx.select({ used: count() }).from(userScanLogs)
        .where(and(eq(userScanLogs.userId, user.id), sql`${userScanLogs.createdAt} >= ${startOfMonth}`));
      if (Number(row?.used ?? 0) >= DEV_SCAN_FREE_MONTHLY_LIMIT) return false;
    }
    await tx.insert(userScanLogs).values({ userId: user.id });
    return true;
  });
}

/** The response contains only an opaque telemetry event ID, never the photo. */
export function devScanResponse(result: DevScanVisualResult) {
  const parsed: ScanResult['parsed'] = {
    characterName: null, setName: null, subsetName: null, cardNumber: null,
    normalizedCardNumber: null, year: null, brand: null, variant: null,
    setCandidates: [], keywords: [],
  };
  return {
    mode: 'visual-v1' as const, imageUrl: null, scanUploadId: null, ocrText: '', parsed,
    matches: result.matches, families: result.families, topScore: result.topScore,
    margin: result.margin, timings: result.timings, browseHint: result.browseHint,
    rankedCardIds: result.rankedCardIds,
    confidenceLevel: result.matches.length ? 'low' as const : 'none' as const,
  };
}

export async function validateDevScanImage(file: Express.Multer.File): Promise<void> {
  if (!file.size || file.size > DEV_SCAN_MAX_BYTES) throw new Error('Invalid image size');
  if (!allowedMimeTypes.has(file.mimetype)) throw new Error('Invalid image type');
  const metadata = await sharp(file.buffer, { limitInputPixels: 24_000_000 }).metadata();
  const formats: Record<string, string> = {
    'image/jpeg': 'jpeg', 'image/jpg': 'jpeg', 'image/png': 'png', 'image/webp': 'webp',
  };
  if (metadata.format !== formats[file.mimetype] || !metadata.width || !metadata.height
      || metadata.width * metadata.height > 24_000_000 || (metadata.pages ?? 1) > 1) {
    throw new Error('Invalid image content');
  }
}

export interface DevScanRouteDependencies {
  env?: NodeJS.ProcessEnv;
  scan?: (buffer: Buffer) => Promise<DevScanVisualResult>;
  reserveQuota?: (user: DevScanUser) => Promise<boolean>;
  telemetry?: DevScanTelemetry;
  logError?: () => void;
}

/** Register before the legacy POST. Flag-off skips the entire route, including
 * auth and multipart handling, so the original path receives the untouched body.
 */
export function registerDevScanRoutes(
  app: Express,
  authenticateUser: RequestHandler,
  dependencies: DevScanRouteDependencies = {},
): void {
  const enabled = () => isDevScanVisualEnabled(dependencies.env ?? process.env);
  registerDevScanUxRoutes(app, authenticateUser, enabled);
  const scan = dependencies.scan ?? (buffer => getDevScanVisualService().scan(buffer));
  const reserveQuota = dependencies.reserveQuota
    ?? (user => reserveDevScanQuota(user, undefined, new Date(), dependencies.env ?? process.env));
  const telemetry = dependencies.telemetry ?? devScanTelemetry;
  const logError = dependencies.logError ?? (() => console.error('[DevScan] Visual scan failed'));
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: DEV_SCAN_MAX_BYTES, files: 1, fields: 0, parts: 2 },
    fileFilter: (_req, file, callback) => {
      if (!allowedMimeTypes.has(file.mimetype)) return callback(new Error('Invalid image type'));
      callback(null, true);
    },
  }).single('image');

  app.get('/api/cards/scan/config', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ visualV1: enabled() });
  });
  // Pre-upload failures previously left no evidence at all. Accept only small,
  // categorical diagnostics, never photos, names, free text, or URLs.
  app.post('/api/cards/scan/client-event',
    (_req, res, next) => {
      if (!enabled()) { res.sendStatus(404); return; }
      next();
    }, authenticateUser, (req, res) => {
      const body = req.body;
      const codes = ['camera_open', 'photo_selected', 'decode_failed', 'crop_ready',
        'request_failed', 'camera_interrupted', 'page_load', 'page_hidden', 'page_visible',
        'page_hide', 'page_show', 'client_error', 'decode_start', 'decode_ready',
        'request_started', 'results_ready', 'stage_change', 'artwork_ambiguous', 'artwork_preselected'];
      if (!body || Object.keys(body).some(k => !['code', 'bytes', 'kind', 'pageId', 'sequence', 'attempt', 'elapsedMs', 'navigation', 'previousCode', 'stage', 'failure', 'marginThreshold', 'shownOptions'].includes(k))
          || !codes.includes(body.code)
          || (body.marginThreshold !== undefined && body.marginThreshold !== 0.035)
          || (body.shownOptions !== undefined && (![1, 2, 3, 4, 5].includes(body.shownOptions)))
          || (body.stage !== undefined && !['idle', 'preparing', 'photo-crop', 'crop', 'crop-back-choice', 'crop-back', 'scanning', 'error', 'results', 'versions', 'search', 'picker-year', 'picker-set', 'picker-subset', 'picker-card', 'confirmed', 'success'].includes(body.stage))
          || (body.failure !== undefined && !['auth', 'timeout', 'network', 'decode', 'file', 'response', 'other'].includes(body.failure))
          || (body.pageId !== undefined && !/^[a-f0-9-]{36}$/.test(body.pageId))
          || ['sequence', 'attempt', 'elapsedMs'].some(k => body[k] !== undefined && (!Number.isSafeInteger(body[k]) || body[k] < 0))
          || (body.navigation !== undefined && !['navigate', 'reload', 'back_forward', 'prerender'].includes(body.navigation))
          || (body.previousCode !== undefined && !codes.includes(body.previousCode))
          || (body.bytes !== undefined && (!Number.isSafeInteger(body.bytes) || body.bytes < 0 || body.bytes > 1e9))
          || (body.kind !== undefined && !['jpeg', 'png', 'webp', 'heic', 'other'].includes(body.kind))) {
        res.status(400).json({ message: 'Invalid scan diagnostic' }); return;
      }
      console.info('[DevScanClient]', JSON.stringify({
        ...body, receivedAt: new Date().toISOString(),
      }));
      res.sendStatus(204);
    });
  app.patch('/api/cards/scan/events/:id',
    (_req, res, next) => {
      if (!enabled()) { res.status(404).json({ message: 'Not found' }); return; }
      next();
    },
    authenticateUser,
    async (req, res) => {
      const user = (req as typeof req & { user?: DevScanUser }).user;
      if (!user || !Number.isSafeInteger(user.id) || user.id <= 0) {
        res.status(401).json({ message: 'Authentication required' }); return;
      }
      if (!isDevScanEventId(req.params.id)) {
        res.status(400).json({ message: 'Invalid scan event ID' }); return;
      }
      try {
        const patch = validateDevScanEventPatch(req.body);
        await telemetry.patch(req.params.id, user.id, patch);
        res.json({ scanEventId: req.params.id, updated: true });
      } catch (error) {
        if (error instanceof DevScanTelemetryError) {
          res.status(error.statusCode).json({ message: error.message }); return;
        }
        logError();
        res.status(500).json({ message: 'Scan telemetry update failed. Please try again.' });
      }
    },
  );
  app.post('/api/cards/scan',
    (_req, _res, next) => enabled() ? next() : next('route'),
    authenticateUser,
    (req, res, next) => {
      upload(req, res, error => {
        if (error) {
          const tooLarge = error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE';
          res.status(400).json({
            message: tooLarge ? 'Image too large (max 10MB per photo)'
              : 'Send one front image in the image field. Use JPEG, PNG, or WebP.',
          });
          return;
        }
        next();
      });
    },
    async (req, res) => {
      // Normal authentication above supplies the canonical user; never trust
      // request fields or use a DEV identity bypass.
      const user = (req as typeof req & { user?: DevScanUser }).user;
      if (!user || !Number.isSafeInteger(user.id) || user.id <= 0) {
        res.status(401).json({ message: 'Authentication required' });
        return;
      }
      const file = req.file;
      if (!file) {
        res.status(400).json({ message: 'Image file is required' });
        return;
      }
      try {
        await validateDevScanImage(file);
      } catch {
        res.status(400).json({ message: 'Invalid image. Use a single JPEG, PNG, or WebP photo (max 10MB).' });
        return;
      }
      const serverStarted = performance.now();
      let scanEventId: string | undefined;
      let phase: 'quota' | 'telemetry' | 'inference' = 'quota';
      try {
        if (!await reserveQuota(user)) {
          res.status(429).json({
            message: `You've used all ${DEV_SCAN_FREE_MONTHLY_LIMIT} free scans this month. Upgrade to Super Hero for unlimited scans!`,
            limitReached: true, limit: DEV_SCAN_FREE_MONTHLY_LIMIT,
          });
          return;
        }
        phase = 'telemetry';
        scanEventId = await telemetry.begin(user.id);
        phase = 'inference';
        const result = await scan(file.buffer);
        phase = 'telemetry';
        await telemetry.finish(scanEventId, user.id, {
          status: 'success', topScore: result.topScore, margin: result.margin,
          rankedCardIds: result.rankedCardIds, shadow: result.shadow,
          serverMs: performance.now() - serverStarted,
        });
        // Stage timings only (no identity, image or result data) for before/after latency tracking.
        const t = result.timings;
        if (t) console.log(`[scan] ms ref=${Math.round(t.referenceMs ?? 0)} queue=${Math.round(t.queueMs)} embed=${Math.round(t.cropMs + t.embeddingMs)} search=${Math.round(t.searchMs)} total=${Math.round(t.totalMs)}`);
        res.json({ ...devScanResponse(result), scanEventId });
      } catch {
        let telemetryFailed = phase === 'telemetry';
        if (scanEventId) {
          try {
            await telemetry.finish(scanEventId, user.id, {
              status: 'error', topScore: null, margin: null,
              serverMs: performance.now() - serverStarted,
            });
          } catch { telemetryFailed = true; }
        }
        // Do not log images, filenames, request bodies, identities, or raw errors.
        logError();
        res.status(500).json({
          message: telemetryFailed ? 'Scan telemetry logging failed. Please try again.' : 'Scan failed. Please try again.',
          ...(scanEventId ? { scanEventId } : {}),
        });
      } finally {
        // Release our reference immediately; buffers never leave this process.
        file.buffer = Buffer.alloc(0);
      }
    },
  );
}