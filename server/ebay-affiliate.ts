/**
 * eBay Partner Network attribution for listing links the server hands to the
 * app (Market Trends). Uses the same campaign configuration as the client's
 * Buy on eBay search links (VITE_EBAY_* shared variables), so there is one
 * campaign everywhere. Never invents a campaign ID: when the configuration is
 * missing or malformed, links stay plain eBay links and a warning is logged.
 */

const CAMPAIGN_ID = /^\d{10}$/; // eBay: "a 10-digit unique number provided by the eBay Partner Network"

export interface EpnConfig {
  campid: string;
  mkrid: string;
  siteid: string;
  mkcid: string;
  toolid: string;
  mkevt: string;
  customidPrefix: string;
}

export function epnConfig(env: NodeJS.ProcessEnv = process.env): EpnConfig | null {
  const campid = (env.VITE_EBAY_CAMPID ?? "").trim();
  const mkrid = (env.VITE_EBAY_MKRID ?? "").trim();
  const siteid = (env.VITE_EBAY_SITEID ?? "").trim();
  if (!CAMPAIGN_ID.test(campid) || !mkrid || !siteid) return null;
  return {
    campid, mkrid, siteid,
    mkcid: (env.VITE_EBAY_MKCID || "1").trim(),
    toolid: (env.VITE_EBAY_TOOLID || "10001").trim(),
    mkevt: (env.VITE_EBAY_MKEVT || "1").trim(),
    customidPrefix: (env.VITE_EBAY_CUSTOMID_PREFIX || "MCV").trim(),
  };
}

let warned = false;
function warnOnce() {
  if (warned) return;
  warned = true;
  console.warn("[eBay affiliate] Campaign configuration missing or invalid — listing links will not be affiliate-tracked");
}

/**
 * Browse API request header that makes eBay return itemAffiliateWebUrl.
 * Returns null (send no header) when the campaign is not configured.
 */
export function affiliateContextHeader(referenceId: string, env: NodeJS.ProcessEnv = process.env): string | null {
  const cfg = epnConfig(env);
  if (!cfg) { warnOnce(); return null; }
  const ref = `${cfg.customidPrefix}-${referenceId}`.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 256);
  return `affiliateCampaignId=${cfg.campid},affiliateReferenceId=${ref}`;
}

function isEbayHost(host: string) {
  return host === "ebay.com" || host.endsWith(".ebay.com");
}

/**
 * The link a collector should open for a listing. Prefers eBay's own
 * itemAffiliateWebUrl; otherwise adds the standard EPN parameters to the
 * listing URL. Never duplicates parameters already present, never changes the
 * destination, and rejects anything that is not an https eBay URL.
 */
export function affiliateListingUrl(
  item: { itemAffiliateWebUrl?: string | null; itemWebUrl?: string | null },
  referenceId: string,
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  const parse = (raw?: string | null) => {
    if (!raw) return null;
    try {
      const u = new URL(raw);
      return u.protocol === "https:" && isEbayHost(u.hostname) ? u : null;
    } catch { return null; }
  };
  const cfg = epnConfig(env);
  const official = parse(item.itemAffiliateWebUrl);
  if (official && (!cfg || official.searchParams.get("campid") === cfg.campid)) return official.toString();
  const plain = parse(item.itemWebUrl);
  if (!plain) return official ? official.toString() : null;
  if (!cfg) { warnOnce(); return plain.toString(); }
  // Already tracked (ours or not): leave as-is rather than stack a second campaign.
  if (plain.searchParams.has("campid")) return plain.toString();
  const add: Record<string, string> = {
    mkcid: cfg.mkcid, mkrid: cfg.mkrid, siteid: cfg.siteid, campid: cfg.campid,
    toolid: cfg.toolid, mkevt: cfg.mkevt, customid: `${cfg.customidPrefix}-${referenceId}`,
  };
  for (const [k, v] of Object.entries(add)) if (!plain.searchParams.has(k)) plain.searchParams.set(k, v);
  return plain.toString();
}
