import type { Express, RequestHandler } from "express";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import {
  addSubsetToBinder, parsePositiveId, parseSubsetAddMode, previewSubsetAdd, SubsetAddError,
} from "./services/pcBinderSubset";

/**
 * GET  /api/pc-binders/subset-preview?setId=&binderId=  — counts for the modal
 * POST /api/pc-binders/:id/cards/subset { setId, mode }  — the add itself
 * Both require sign-in and PC Binder access (SUPER_HERO or admin); binder
 * ownership, subset membership and card ownership are decided server-side.
 */
export function registerPcBinderSubsetRoutes(
  app: Express,
  deps: { authenticate: RequestHandler; requireAccess: RequestHandler; db: NodePgDatabase<any> },
) {
  const { authenticate, requireAccess, db } = deps;
  const fail = (res: any, error: unknown, fallback: string) => {
    if (error instanceof SubsetAddError) {
      return res.status(error.status).json({ code: error.code, message: error.message });
    }
    console.error(`[PcBinderSubset] ${fallback}:`, error);
    return res.status(500).json({ message: fallback });
  };

  app.get("/api/pc-binders/subset-preview", authenticate, requireAccess, async (req: any, res) => {
    try {
      const setId = parsePositiveId(req.query.setId);
      if (setId == null) return res.status(400).json({ code: "INVALID_SUBSET", message: "Invalid subset" });
      let binderId: number | null = null;
      if (req.query.binderId !== undefined && req.query.binderId !== "") {
        binderId = parsePositiveId(req.query.binderId);
        if (binderId == null) return res.status(400).json({ code: "INVALID_BINDER", message: "Invalid binder" });
      }
      res.json(await previewSubsetAdd(db, { userId: req.user.id, setId, binderId }));
    } catch (error) {
      fail(res, error, "Failed to preview subset");
    }
  });

  app.post("/api/pc-binders/:id/cards/subset", authenticate, requireAccess, async (req: any, res) => {
    try {
      const binderId = parsePositiveId(req.params.id);
      if (binderId == null) return res.status(400).json({ code: "INVALID_BINDER", message: "Invalid binder" });
      const setId = parsePositiveId(req.body?.setId);
      if (setId == null) return res.status(400).json({ code: "INVALID_SUBSET", message: "Invalid subset" });
      const mode = parseSubsetAddMode(req.body?.mode);
      if (!mode) {
        return res.status(400).json({ code: "INVALID_MODE", message: "Choose Entire Subset, Owned Cards Only or Missing Cards Only" });
      }
      res.json(await addSubsetToBinder(db, { userId: req.user.id, binderId, setId, mode }));
    } catch (error) {
      fail(res, error, "Failed to add subset to PC binder");
    }
  });
}
