import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { ComicBolt } from "@/components/ui/comic-bolt";
import { ColorSwatch, VaultCoverBanner } from "@/components/profile/VaultCoverBanner";
import { VAULT_COVERS_QUERY_KEY, vaultCoverThumb, type VaultCoverStateDto } from "@/lib/vaultCovers";
import { Check, Crown, Loader2, Lock, RotateCcw } from "lucide-react";

const ORIGINAL = "original";

export function VaultCoverGallery({ open, onOpenChange, highlightId, onUpgrade, onSaved }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  highlightId?: string | null;
  onUpgrade: () => void;
  onSaved?: () => void;
}) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { data, isLoading, isError, refetch } = useQuery<VaultCoverStateDto>({ queryKey: VAULT_COVERS_QUERY_KEY, enabled: open, staleTime: 0 });
  const [group, setGroup] = useState<string | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const markedSeen = useRef(false);
  const highlightRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => { if (!open) { setPreview(null); setGroup(null); } }, [open]);

  // Opening the gallery clears the NEW indicator (persisted server-side).
  useEffect(() => {
    if (open && data?.galleryNew && !markedSeen.current) {
      markedSeen.current = true;
      apiRequest("POST", "/api/vault-covers/seen")
        .then(() => queryClient.invalidateQueries({ queryKey: VAULT_COVERS_QUERY_KEY }))
        .catch(() => { markedSeen.current = false; });
    }
  }, [open, data?.galleryNew, queryClient]);

  useEffect(() => {
    if (open && data && highlightId) {
      const t = setTimeout(() => highlightRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }), 150);
      return () => clearTimeout(t);
    }
  }, [open, data, highlightId]);

  const current = data?.selectedCoverId ?? ORIGINAL;
  const shown = preview ?? current;
  const shownCover = useMemo(() => data?.covers.find((c) => c.id === shown), [data, shown]);

  const section = group ?? (highlightId ? (data?.covers.find(c=>c.id===highlightId)?.unlock ?? "earned") : "free");
  const packLocked = data?.covers.some(c=>c.unlock==="super_hero" && !c.unlocked);
  const showUpgrade = section === "super_hero" && packLocked && (!preview || !shownCover?.unlocked);
  const save = useMutation({
    mutationFn: async (coverId: string) => {
      const res = await apiRequest("PUT", "/api/vault-covers/selection", { coverId });
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: VAULT_COVERS_QUERY_KEY });
      queryClient.invalidateQueries({ queryKey: ["/api/collectors"] });
      toast({ title: "Vault Cover saved!", description: "Your profile has a new look." });
      onSaved?.();
      onOpenChange(false);
    },
    onError: (e: any) => {
      void refetch();
      toast({ title: "Couldn't save cover", description: e?.message || "Please try again.", variant: "destructive" });
    },
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl w-[calc(100vw-1.5rem)] max-h-[90dvh] flex flex-col gap-3 overflow-y-auto bg-zinc-950 border-zinc-800 text-zinc-100 p-3 sm:p-5" data-testid="vault-cover-gallery">
        <DialogHeader>
          <DialogTitle className="pr-6 text-lg sm:text-2xl font-black tracking-tight text-white flex items-center gap-2">
            <ComicBolt className="w-5 h-5 text-yellow-300" /> Customize Your Vault
          </DialogTitle>
          <DialogDescription className="text-zinc-400">
            Tap a cover to preview it on your profile.
          </DialogDescription>
        </DialogHeader>

        {isError ? <button onClick={()=>void refetch()} className="py-8 underline">Could not load covers. Retry</button> : isLoading || !data ? (
          <div className="py-16 flex justify-center"><Loader2 className="w-6 h-6 animate-spin text-zinc-400" /></div>
        ) : (
          <div className="flex min-h-0 flex-col gap-3">
            {/* Preview */}
            <div className="shrink-0 rounded-xl overflow-hidden border border-zinc-800">
              <VaultCoverBanner coverId={shown === ORIGINAL ? null : shown} className="aspect-[3/1] max-h-48">
                <div className="absolute bottom-2 left-2 max-w-[95%] bg-black/75 backdrop-blur-sm text-white text-xs font-bold px-2 py-1 rounded-full">
                  {preview && preview !== current ? "Preview: " : "Current: "}{shownCover?.name ?? "Original MCV Red"}
                </div>
              </VaultCoverBanner>
            </div>

            <nav aria-label="Cover categories" className="flex shrink-0 flex-wrap gap-1 rounded-xl bg-zinc-900 p-1">
              {[["free","Free"],["super_hero","Hero Pack"],["earned","Levels"],["first_card","Colors"]].map(([id,label])=>(
                <button key={id} type="button" aria-pressed={section===id} onClick={()=>{setGroup(id);setPreview(null)}}
                  className={`flex flex-1 items-center justify-center gap-1 whitespace-nowrap rounded-lg px-1 py-2 text-xs sm:text-sm font-bold ${section===id?"bg-zinc-700 text-white":id==="super_hero"?"text-yellow-300":"text-zinc-300"}`}>
                  {id==="super_hero" && <Crown size={15} className="text-yellow-300"/>}{label}
                </button>
              ))}
            </nav>
            <div key={section} className="min-h-28 overflow-y-auto overscroll-contain space-y-3 pr-1 [scrollbar-width:thin]">
            {(() => {
              const items = data.covers.filter(c=>(c.unlock??"earned")===section);
              const renderTile = (c: VaultCoverStateDto["covers"][number]) => {
                const selected = c.id === shown;
                const isCurrent = c.id === current;
                const thumb = c.id === ORIGINAL || c.swatch ? null : vaultCoverThumb(c.id);
                const levelsAway = Math.max(0, c.level - data.level);
                const highlighted = c.id === highlightId;
                const isColor = !!c.swatch;
                return (
                  <button
                    key={c.id}
                    ref={highlighted ? highlightRef : undefined}
                    type="button"
                    disabled={!c.unlocked && c.unlock!=="super_hero"}
                    onClick={() => setPreview(c.id)}
                    aria-pressed={selected}
                    aria-label={c.unlock==="super_hero" && !c.unlocked ? `Preview ${c.name}, SUPER_HERO exclusive` : c.name}
                    data-testid={`vault-cover-${c.id}`}
                    className={`group min-w-0 flex flex-col bg-zinc-900 text-left rounded-xl overflow-hidden border-2 transition-all ${
                      selected ? "border-yellow-400 shadow-[0_0_14px_rgba(250,204,21,0.45)]"
                        : highlighted ? "border-red-500 animate-pulse"
                        : "border-zinc-800 hover:border-zinc-600"
                    } ${c.unlocked || c.unlock==="super_hero" ? "cursor-pointer" : "cursor-default"}`}
                  >
                    <div className={`relative w-full ${isColor ? "aspect-[2/1]" : "aspect-[3/1]"} bg-gradient-to-br from-red-800 via-red-600 to-red-500`}>
                      {c.swatch && <ColorSwatch swatch={c.swatch} />}
                      {thumb && <img src={thumb} alt="" loading="lazy" draggable={false} className="absolute inset-0 w-full h-full object-cover" />}
                      {!c.unlocked && (
                        <div className={c.unlock==="super_hero" ? "absolute top-1 right-1 flex" : "absolute inset-0 bg-black/55 flex items-center justify-center"}>
                          <span className="bg-black/70 rounded-full p-1.5"><Lock className="w-4 h-4 text-white" /></span>
                        </div>
                      )}
                      {isCurrent && (
                        <span className="absolute top-1 right-1 bg-yellow-400 text-yellow-950 rounded-full p-0.5"><Check className="w-3 h-3" /></span>
                      )}
                    </div>
                    <div className="px-2 py-1.5 bg-zinc-900">
                      <p className="text-xs sm:text-sm font-bold text-white [overflow-wrap:anywhere]">{c.name}</p>
                      {!isColor && (
                        <p className={`text-[11px] ${c.unlocked ? "text-emerald-400" : "text-zinc-400"}`}>
                          {c.unlocked
                            ? (isCurrent ? "Selected" : c.unlock==="super_hero" ? "Included" : c.unlock==="free" ? "Free" : c.level <= 1 ? "Available to everyone" : "Unlocked")
                            : c.unlock==="super_hero" ? "Preview" : `Unlocks at Level ${c.level} · ${levelsAway} level${levelsAway === 1 ? "" : "s"} to unlock`}
                        </p>
                      )}
                    </div>
                  </button>
                );
              };
              return (
                <>
                  <div className="text-sm text-zinc-300">
                    {section==="free" && <p><strong className="text-white">Free covers</strong> · Available to everyone</p>}
                    {section==="super_hero" && <p><strong className="text-yellow-300">SUPER_HERO Cover Pack</strong> · {items.length} exclusive covers {packLocked?"with membership":"included in your membership"}</p>}
                    {section==="earned" && <>
                      <p className="font-bold text-white" data-testid="text-covers-unlocked">Level {data.level} · {data.unlockedCount} of {data.totalCount} level covers unlocked</p>
                      <p className="text-xs">{data.nextUnlock ? `Next: ${data.nextUnlock.name} at level ${data.nextUnlock.level}` : "All level covers unlocked!"}</p>
                    </>}
                    {section==="first_card" && <p data-testid="vault-cover-colors">{items.some(c=>!c.unlocked)?"Add your first card to unlock all colors":"Color covers · Free with your first card"}</p>}
                  </div>
                  <div className={section==="first_card" ? "grid grid-cols-3 sm:grid-cols-4 gap-2" : "grid grid-cols-2 sm:grid-cols-3 gap-2 sm:gap-3"}>{items.map(renderTile)}</div>
                </>
              );
            })()}
            </div>
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-zinc-800 pt-3">
              <Button
                variant="ghost"
                onClick={() => {setGroup("earned");setPreview(ORIGINAL)}}
                disabled={save.isPending || shown === ORIGINAL}
                className="px-2 sm:px-4 sm:mr-auto bg-zinc-800 text-zinc-100 border border-zinc-700 hover:bg-zinc-700 hover:text-white disabled:opacity-50"
                data-testid="button-restore-original-cover"
              >
                <RotateCcw className="w-4 h-4" /> Restore<span className="hidden sm:inline">original</span>
              </Button>
              <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={save.isPending} className="hidden sm:inline-flex bg-zinc-800 text-zinc-100 border border-zinc-700 hover:bg-zinc-700 hover:text-white">
                Cancel
              </Button>
              {showUpgrade ? <Button className="bg-yellow-400 hover:bg-yellow-300 text-zinc-950 font-bold px-3" onClick={onUpgrade}><Crown size={16}/>Upgrade</Button> : <Button
                onClick={() => save.mutate(shown)}
                disabled={save.isPending || shown === current || !shownCover?.unlocked}
                className="bg-red-600 hover:bg-red-700 text-white font-bold disabled:bg-zinc-800 disabled:text-zinc-400 disabled:opacity-100"
                data-testid="button-save-cover"
              >
                {save.isPending && <Loader2 className="w-4 h-4 mr-2 animate-spin" />} Save Cover
              </Button>}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

export default VaultCoverGallery;
