import type { Express, RequestHandler } from "express";
import {
  VaultCoverError,
  getVaultCoverState,
  markVaultCoverFlag,
  selectVaultCover,
} from "./services/vaultCoverService";

/** Vault Covers: earned profile banners. All routes act on the signed-in collector only. */
export function registerVaultCoverRoutes(app: Express, auth: RequestHandler) {
  app.get("/api/vault-covers", auth, async (req: any, res) => {
    try {
      res.json(await getVaultCoverState(req.user.id));
    } catch (error) {
      console.error("[vaultCovers] state error:", error);
      res.status(500).json({ message: "Failed to load Vault Covers" });
    }
  });

  app.put("/api/vault-covers/selection", auth, async (req: any, res) => {
    try {
      const coverId = await selectVaultCover(req.user.id, req.body?.coverId);
      res.json({ ok: true, coverId });
    } catch (error) {
      if (error instanceof VaultCoverError) return res.status(error.status).json({ message: error.message });
      console.error("[vaultCovers] select error:", error);
      res.status(500).json({ message: "Failed to save cover" });
    }
  });

  app.post("/api/vault-covers/:flag", auth, async (req: any, res) => {
    const flag = req.params.flag;
    if (flag !== "announced" && flag !== "seen") return res.status(400).json({ message: "Invalid action" });
    try {
      await markVaultCoverFlag(req.user.id, flag);
      res.json({ ok: true });
    } catch (error) {
      console.error("[vaultCovers] flag error:", error);
      res.status(500).json({ message: "Failed to save" });
    }
  });
}
