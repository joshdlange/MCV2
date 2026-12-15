import { useEffect, useState } from "react";
import { useLocation } from "wouter";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { apiRequest } from "@/lib/queryClient";
import { useAppStore } from "@/lib/store";
import { ComicBolt } from "@/components/ui/comic-bolt";
import { earnedLevelCoverCount } from "@shared/vaultCovers";
import { VAULT_COVERS_QUERY_KEY, vaultCoverThumb, type VaultCoverStateDto } from "@/lib/vaultCovers";

// Routes where we never interrupt (scanning, checkout/subscription, auth).
const QUIET_ROUTES = ["/scan", "/subscribe", "/subscription", "/checkout", "/login", "/signup", "/onboarding", "/admin"];

/**
 * One-time Vault Covers launch announcement. Shown once per account (server
 * flag, so dismissal persists across devices) and only when no other modal is
 * open.
 */
export function VaultCoversAnnouncement() {
  const { currentUser } = useAppStore();
  const [location, setLocation] = useLocation();
  const queryClient = useQueryClient();
  const [closed, setClosed] = useState(false);
  const [ready, setReady] = useState(false);

  const { data: profile } = useQuery<any>({
    queryKey: ["/api/user/profile"],
    enabled: !!currentUser?.onboardingComplete,
  });

  // Defer to the other first-run prompts mounted beside this one.
  const accountAgeMs = profile?.createdAt ? Date.now() - new Date(profile.createdAt).getTime() : 0;
  const customizationOpen = !!profile && !profile.profileCustomizationCompletedAt && (profile.profileCustomizationSkips ?? 0) < 2;
  const heardAboutOpen = !!profile && !profile.heardAbout && accountAgeMs > 24 * 60 * 60 * 1000;
  const quietRoute = QUIET_ROUTES.some((r) => location === r || location.startsWith(r + "/") || location.startsWith(r + "?"));
  // Never during the first-day onboarding session: totalLogins counts days
  // with a login, so >= 2 means a later visit.
  const returningVisit = (currentUser?.totalLogins ?? 0) >= 2;
  const eligible = !!currentUser?.onboardingComplete && returningVisit && !!profile && !customizationOpen && !heardAboutOpen && !quietRoute && !closed;

  const { data } = useQuery<VaultCoverStateDto>({ queryKey: VAULT_COVERS_QUERY_KEY, enabled: eligible });
  const { data: stats } = useQuery<{ totalCards?: number }>({ queryKey: ["/api/stats"], enabled: eligible });
  // Only once they've started a collection and qualify for (have unlocked) a cover.
  const anyCoverUnlocked = !!data?.covers?.some((c) => c.unlocked && c.id !== "original");
  const qualifies = (stats?.totalCards ?? 0) > 0 && anyCoverUnlocked;
  // Displayed count: level-earned covers only (color covers come free with a first card).
  const earnedCovers = data?.covers ? earnedLevelCoverCount(data.covers) : 0;
  const pending = !!data?.announcementPending && qualifies;

  // Wait briefly, then only show if nothing else is on screen as a dialog.
  useEffect(() => {
    if (!eligible || !pending) { setReady(false); return; }
    const t = setTimeout(() => {
      setReady(!document.querySelector('[role="dialog"], [role="alertdialog"]'));
    }, 2500);
    return () => clearTimeout(t);
  }, [eligible, pending, location]);

  if (!eligible || !ready || !pending || !data) return null;

  const username = profile?.username || currentUser?.username;
  const earned = earnedCovers;
  const peek = data.covers.filter((c) => c.id !== "original").slice(0, 3);

  const acknowledge = async () => {
    setClosed(true);
    try {
      await apiRequest("POST", "/api/vault-covers/announced");
      queryClient.invalidateQueries({ queryKey: VAULT_COVERS_QUERY_KEY });
    } catch {
      // Non-fatal: worst case it shows once more later.
    }
  };

  const explore = async () => {
    await acknowledge();
    if (username) setLocation(`/collectors/${encodeURIComponent(username)}?vaultCovers=open`);
  };

  return (
    <Dialog open onOpenChange={(o) => { if (!o) acknowledge(); }}>
      <DialogContent className="max-w-md w-[calc(100vw-1.5rem)] bg-zinc-950 border-zinc-800 text-zinc-100 p-0 overflow-hidden" data-testid="vault-covers-announcement">
        <div className="grid grid-cols-3 h-20">
          {peek.map((c) => (
            <div key={c.id} className="relative bg-gradient-to-br from-red-800 to-red-500">
              {vaultCoverThumb(c.id) && <img src={vaultCoverThumb(c.id)!} alt="" className="absolute inset-0 w-full h-full object-cover" />}
            </div>
          ))}
        </div>
        <div className="p-5 space-y-3">
          <DialogHeader>
            <DialogTitle className="text-xl font-black text-white flex items-center gap-2">
              <span className="bg-yellow-400 text-yellow-950 text-[10px] font-black px-1.5 py-0.5 rounded">NEW</span>
              Customize Your Vault!
            </DialogTitle>
            <DialogDescription className="text-zinc-300">
              Your collection isn't the only thing worth showing off. Unlock exclusive profile backgrounds as you
              level up and make your Vault uniquely yours.
            </DialogDescription>
          </DialogHeader>
          <p className="text-sm text-zinc-300 flex items-start gap-2">
            <ComicBolt className="w-4 h-4 text-yellow-300 mt-0.5 shrink-0" />
            {earned > 0
              ? <span>You've already unlocked <span className="font-bold text-yellow-300">{earned} Vault Cover{earned === 1 ? "" : "s"}</span>!</span>
              : <span>You've already been collecting and earning XP — reach Level {data.nextUnlock?.level ?? 2} for your first new cover.</span>}
          </p>
          <div className="flex flex-col sm:flex-row gap-2 pt-1">
            <Button onClick={explore} className="flex-1 bg-red-600 hover:bg-red-700 text-white font-bold" data-testid="button-explore-vault-covers">
              Explore Vault Covers
            </Button>
            <Button variant="ghost" onClick={acknowledge} className="flex-1 bg-zinc-800 text-zinc-100 border border-zinc-700 hover:bg-zinc-700 hover:text-white" data-testid="button-maybe-later-vault-covers">
              Maybe Later
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export default VaultCoversAnnouncement;
