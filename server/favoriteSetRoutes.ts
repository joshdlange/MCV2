import type { Express, RequestHandler } from "express";
import { and, asc, eq, inArray } from "drizzle-orm";
import { db } from "./db";
import { cardSets, userFavoriteSets } from "../shared/schema";

/** Largest device list accepted by the one-time import (real lists are tiny). */
export const MAX_IMPORT = 500;

/** Parse a positive integer set id; returns null for anything else. */
export function parseSetId(value: unknown): number | null {
  const n = typeof value === "number" ? value : typeof value === "string" && /^\d+$/.test(value) ? Number(value) : NaN;
  return Number.isSafeInteger(n) && n > 0 && n <= 2147483647 ? n : null;
}

async function listFavoriteSetIds(userId: number): Promise<number[]> {
  const rows = await db.select({ setId: userFavoriteSets.setId })
    .from(userFavoriteSets)
    .where(eq(userFavoriteSets.userId, userId))
    .orderBy(asc(userFavoriteSets.createdAt), asc(userFavoriteSets.setId));
  return rows.map(r => r.setId);
}

/**
 * Account-level favorite subsets. Every route acts only on the signed-in
 * collector (req.user.id); no route accepts a user id from the client.
 */
export function registerFavoriteSetRoutes(app: Express, auth: RequestHandler) {
  app.get("/api/favorite-sets", auth, async (req: any, res) => {
    try {
      res.set("Cache-Control", "no-store");
      res.json({ setIds: await listFavoriteSetIds(req.user.id) });
    } catch (error) {
      console.error("[FavoriteSets] list failed:", error);
      res.status(500).json({ message: "Failed to load favorite subsets" });
    }
  });

  app.put("/api/favorite-sets/:setId", auth, async (req: any, res) => {
    const setId = parseSetId(req.params.setId);
    if (!setId) return res.status(400).json({ message: "Invalid subset id" });
    try {
      const [set] = await db.select({ id: cardSets.id }).from(cardSets).where(eq(cardSets.id, setId)).limit(1);
      if (!set) return res.status(404).json({ message: "Subset not found" });
      await db.insert(userFavoriteSets).values({ userId: req.user.id, setId }).onConflictDoNothing();
      res.json({ setId, isFavorite: true });
    } catch (error) {
      console.error("[FavoriteSets] add failed:", error);
      res.status(500).json({ message: "Failed to save favorite subset" });
    }
  });

  app.delete("/api/favorite-sets/:setId", auth, async (req: any, res) => {
    const setId = parseSetId(req.params.setId);
    if (!setId) return res.status(400).json({ message: "Invalid subset id" });
    try {
      await db.delete(userFavoriteSets)
        .where(and(eq(userFavoriteSets.userId, req.user.id), eq(userFavoriteSets.setId, setId)));
      res.json({ setId, isFavorite: false });
    } catch (error) {
      console.error("[FavoriteSets] remove failed:", error);
      res.status(500).json({ message: "Failed to remove favorite subset" });
    }
  });

  // One-time, per-device import of favorites that older app versions kept on
  // the device. Additive merge: existing account favorites are never removed
  // and repeats are no-ops. Unknown subset ids are ignored.
  app.post("/api/favorite-sets/import", auth, async (req: any, res) => {
    const raw = req.body?.setIds;
    if (!Array.isArray(raw) || raw.length > MAX_IMPORT) {
      return res.status(400).json({ message: `setIds must be a list of at most ${MAX_IMPORT} subset ids` });
    }
    const ids = Array.from(new Set(raw.map(parseSetId).filter((n): n is number => n !== null)));
    try {
      let imported = 0;
      if (ids.length > 0) {
        const existing = await db.select({ id: cardSets.id }).from(cardSets).where(inArray(cardSets.id, ids));
        const valid = existing.map(r => r.id);
        if (valid.length > 0) {
          const inserted = await db.insert(userFavoriteSets)
            .values(valid.map(setId => ({ userId: req.user.id, setId })))
            .onConflictDoNothing()
            .returning({ setId: userFavoriteSets.setId });
          imported = inserted.length;
        }
      }
      res.json({ imported, setIds: await listFavoriteSetIds(req.user.id) });
    } catch (error) {
      console.error("[FavoriteSets] import failed:", error);
      res.status(500).json({ message: "Failed to import favorite subsets" });
    }
  });
}
