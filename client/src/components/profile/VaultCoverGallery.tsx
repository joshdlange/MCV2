import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { ComicBolt } from "@/components/ui/comic-bolt";
import { ColorSwatch, VaultCoverBanner } from "@/components/profile/VaultCoverBanner";
import { VAULT_COVERS_QUERY_KEY, vaultCoverThumb, type VaultCoverStateDto } from "@/lib/vaultCovers";
import { Check, Loader2, Lock, RotateCcw } from "lucide-react";

const ORIGINAL = "original";

export function VaultCoverGallery({ open, onOpenChange, highlightId, onSaved }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  highlightId?: string | null;
  onSaved?: () => void;
}) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { data, isLoading } = useQuery<VaultCoverStateDto>({ queryKey: VAULT_COVERS_QUERY_KEY, enabled: open });
  const [preview, setPreview] = useState<string | null>(null);
  const markedSeen = useRef(false);
  const highlightRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => { if (!open) setPreview(null); }, [open]);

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
      toast({ title: "Couldn't save cover", description: e?.message || "Please try again.", variant: "destructive" });
    },
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl w-[calc(100vw-1.5rem)] max-h-[90vh] overflow-y-auto bg-zinc-950 border-zinc-800 text-zinc-100 p-4 sm:p-6" data-testid="vault-cover-gallery">
        <DialogHeader>
          <DialogTitle className="text-xl sm:text-2xl font-black tracking-tight text-white flex items-center gap-2">
            <ComicBolt className="w-5 h-5 text-yellow-300" /> Customize Your Vault
          </DialogTitle>
          <DialogDescription className="text-zinc-400">
            Level up. Unlock new covers. Make your Vault your own.
          </DialogDescription>
        </DialogHeader>

        {isLoading || !data ? (
          <div className="py-16 flex justify-center"><Loader2 className="w-6 h-6 animate-spin text-zinc-400" /></div>
        ) : (
          <div className="space-y-4">
            {/* Preview */}
            <div className="rounded-xl overflow-hidden border border-zinc-800">
              <VaultCoverBanner coverId={shown === ORIGINAL ? null : shown} className="h-28 sm:h-36">
                <div className="absolute bottom-2 left-2 bg-black/60 backdrop-blur-sm text-white text-xs font-bold px-2 py-1 rounded-full">
                  {preview && preview !== current ? "Preview: " : "Current: "}{shownCover?.name ?? "Original MCV Red"}
                </div>
              </VaultCoverBanner>
            </div>

            {/* Progress summary */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-zinc-900/70 border border-zinc-800 px-3 py-2">
              <div className="flex items-center gap-2">
                <span className="inline-flex items-center gap-1 bg-gradient-to-r from-red-600 to-red-500 text-white px-2 py-0.5 rounded-full text-xs font-bold">
                  <ComicBolt className="w-3 h-3 text-yellow-300" /> LVL {data.level}
                </span>
                <span className="text-sm font-semibold text-white" data-testid="text-covers-unlocked">
                  {data.unlockedCount} of {data.totalCount} Vault Covers unlocked
                </span>
              </div>
              <span className="text-xs text-zinc-400">
                {data.nextUnlock
                  ? <>Next unlock: <span className="text-yellow-300 font-semibold">{data.nextUnlock.name}</span> — Level {data.nextUnlock.level}</>
                  : "You've unlocked every cover. More are on the way!"}
              </span>
            </div>

            {/* Gallery */}
            {(() => {
              const earned = data.covers.filter((c) => !c.unlock);
              const colors = data.covers.filter((c) => c.unlock === "first_card");
              const colorsLocked = colors.some((c) => !c.unlocked);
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
                    disabled={!c.unlocked}
                    onClick={() => setPreview(c.id)}
                    aria-pressed={selected}
                    aria-label={c.name}
                    data-testid={`vault-cover-${c.id}`}
                    className={`group text-left rounded-xl overflow-hidden border-2 transition-all ${
                      selected ? "border-yellow-400 shadow-[0_0_14px_rgba(250,204,21,0.45)]"
                        : highlighted ? "border-red-500 animate-pulse"
                        : "border-zinc-800 hover:border-zinc-600"
                    } ${c.unlocked ? "cursor-pointer" : "cursor-default"}`}
                  >
                    <div className={`relative ${isColor ? "aspect-[2/1]" : "aspect-[3/1]"} bg-gradient-to-br from-red-800 via-red-600 to-red-500`}>
                      {c.swatch && <ColorSwatch swatch={c.swatch} />}
                      {thumb && <img src={thumb} alt="" loading="lazy" draggable={false} className="absolute inset-0 w-full h-full object-cover" />}
                      {!c.unlocked && (
                        <div className="absolute inset-0 bg-black/55 flex items-center justify-center">
                          <span className="bg-black/70 rounded-full p-1.5"><Lock className="w-4 h-4 text-white" /></span>
                        </div>
                      )}
                      {isCurrent && (
                        <span className="absolute top-1 right-1 bg-yellow-400 text-yellow-950 rounded-full p-0.5"><Check className="w-3 h-3" /></span>
                      )}
                    </div>
                    <div className="px-2 py-1.5 bg-zinc-900">
                      <p className="text-xs sm:text-sm font-bold text-white truncate">{c.name}</p>
                      {!isColor && (
                        <p className={`text-[11px] ${c.unlocked ? "text-emerald-400" : "text-zinc-400"}`}>
                          {c.unlocked
                            ? (isCurrent ? "Selected" : c.level <= 1 ? "Available to everyone" : "Unlocked")
                            : `Unlocks at Level ${c.level} · ${levelsAway} level${levelsAway === 1 ? "" : "s"} to unlock`}
                        </p>
                      )}
                    </div>
                  </button>
                );
              };
              return (
                <>
                  <div className="space-y-2">
                    <h3 className="text-sm font-bold text-white">Earned Covers</h3>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">{earned.map(renderTile)}</div>
                  </div>
                  {colors.length > 0 && (
                    <div className="space-y-2" data-testid="vault-cover-colors">
                      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                        <h3 className="text-sm font-bold text-white">Color Covers</h3>
                        <span className={`text-xs ${colorsLocked ? "text-zinc-400" : "text-emerald-400"}`}>
                          {colorsLocked ? "Add your first card to unlock all colors" : "Free for every collector"}
                        </span>
                      </div>
                      <div className="grid grid-cols-3 sm:grid-cols-4 gap-2.5">{colors.map(renderTile)}</div>
                    </div>
                  )}
                </>
              );
            })()}

            <div className="flex flex-col-reverse sm:flex-row sm:items-center gap-2 pt-1">
              <Button
                variant="ghost"
                onClick={() => setPreview(ORIGINAL)}
                disabled={save.isPending || shown === ORIGINAL}
                className="sm:mr-auto bg-zinc-800 text-zinc-100 border border-zinc-700 hover:bg-zinc-700 hover:text-white disabled:opacity-50"
                data-testid="button-restore-original-cover"
              >
                <RotateCcw className="w-4 h-4 mr-1.5" /> Restore original
              </Button>
              <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={save.isPending} className="bg-zinc-800 text-zinc-100 border border-zinc-700 hover:bg-zinc-700 hover:text-white">
                Cancel
              </Button>
              <Button
                onClick={() => save.mutate(shown)}
                disabled={save.isPending || shown === current}
                className="bg-red-600 hover:bg-red-700 text-white font-bold disabled:bg-zinc-800 disabled:text-zinc-400 disabled:opacity-100"
                data-testid="button-save-cover"
              >
                {save.isPending && <Loader2 className="w-4 h-4 mr-2 animate-spin" />} Save Cover
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

export default VaultCoverGallery;
