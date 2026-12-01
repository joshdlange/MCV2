import type { Express, RequestHandler } from "express";

export interface EbayApiStatusDeps {
  /** Existing Firebase auth middleware; must reject unauthenticated requests. */
  authenticate: RequestHandler;
  checkBrowse: () => Promise<unknown>;
  checkInsights: () => Promise<{ hasAccess: boolean; message?: string }>;
}

/**
 * Admin-only diagnostic. Opening it makes live eBay API calls, so auth and the
 * admin check run before any eBay request is started.
 */
export function registerEbayApiStatusRoute(app: Express, deps: EbayApiStatusDeps) {
  app.get("/api/ebay-api-status", deps.authenticate, (req: any, res, next) => {
    if (!req.user?.isAdmin) return res.status(403).json({ message: "Admin access required" });
    next();
  }, async (_req, res) => {
    try {
      const [browseAccess, insightsAccess] = await Promise.all([
        deps.checkBrowse().then(() => ({ hasAccess: true, message: "Browse API accessible" }))
          .catch((error: any) => ({ hasAccess: false, message: `Browse API error: ${error?.message}` })),
        deps.checkInsights(),
      ]);
      res.json({
        browseApi: browseAccess,
        marketplaceInsights: insightsAccess,
        recommendations: [
          !browseAccess.hasAccess && "Add eBay Browse API credentials",
          !insightsAccess.hasAccess && "Apply for Marketplace Insights API access at https://developer.ebay.com/api-docs/buy/static/api-insights.html",
        ].filter(Boolean),
      });
    } catch (error) {
      console.error("API status check error:", error);
      res.status(500).json({ message: "Failed to check API status" });
    }
  });
}
