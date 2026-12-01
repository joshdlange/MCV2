import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { BookOpen, ChevronRight, Layers, Loader2, Plus, Search, ArrowLeft } from "lucide-react";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { getCardSetIdentity } from "@/lib/setDisplayName";
import { BinderFormDialog, type PcBinderSummary } from "@/pages/pc-binders";
import type { CardSet, MainSet } from "@shared/schema";

// Client for the shared whole-subset endpoints. Both entry points (Browse
// Cards and the in-binder Add Cards window) use SubsetAddPanel, so counts,
// confirmation and the add request behave identically.

type Mode = "all" | "owned" | "missing";

interface ModeCounts {
  eligible: number;
  alreadyInBinder: number;
  toAdd: number;
  willAdd: number;
  overCapacity: number;
}

interface SubsetPreview {
  subset: { id: number; name: string; year: number | null; mainSetId: number | null; mainSetName: string | null };
  eligible: number;
  owned: number;
  missing: number;
  binder: null | {
    id: number;
    name: string;
    currentCount: number;
    remaining: number;
    modes: Record<Mode, ModeCounts>;
  };
}

interface SubsetAddResult {
  binderId: number;
  binderName: string;
  eligible: number;
  added: number;
  skipped: number;
  overCapacity: number;
}

const MODE_LABELS: Record<Mode, string> = {
  all: "Entire Subset",
  owned: "Owned Cards Only",
  missing: "Missing Cards Only",
};

// apiRequest errors look like "404: {\"message\":\"...\"}" — show just the message.
function friendlyError(err: any): string {
  const raw = String(err?.message || "");
  const json = raw.replace(/^\d{3}:\s*/, "");
  try {
    const parsed = JSON.parse(json);
    if (parsed?.message) return String(parsed.message).replace(/\.?$/, ".");
  } catch {}
  return json ? json.replace(/\.?$/, ".") : "Something went wrong.";
}

const plural = (n: number, word = "card") => `${n.toLocaleString()} ${word}${n === 1 ? "" : "s"}`;

export function SubsetAddPanel({
  setId,
  binderId,
  onAdded,
}: {
  setId: number;
  binderId: number | null;
  onAdded?: (result: SubsetAddResult) => void;
}) {
  const { toast } = useToast();
  const [mode, setMode] = useState<Mode>("all");
  useEffect(() => setMode("all"), [setId]);

  const previewKey = ["/api/pc-binders", "subset-preview", setId, binderId ?? "none"];
  const { data: preview, isLoading, isError, error, refetch } = useQuery<SubsetPreview>({
    queryKey: previewKey,
    queryFn: async () => {
      const qs = new URLSearchParams({ setId: String(setId) });
      if (binderId != null) qs.set("binderId", String(binderId));
      const res = await apiRequest("GET", `/api/pc-binders/subset-preview?${qs}`);
      return res.json();
    },
  });

  const addMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", `/api/pc-binders/${binderId}/cards/subset`, { setId, mode });
      return (await res.json()) as SubsetAddResult;
    },
    onSuccess: (result) => {
      queryClient.invalidateQueries({ queryKey: ["/api/pc-binders"] });
      queryClient.invalidateQueries({ queryKey: ["/api/pc-binders", String(result.binderId)] });
      const parts: string[] = [];
      if (result.skipped > 0) parts.push(`${plural(result.skipped, "existing card")} skipped.`);
      if (result.overCapacity > 0) parts.push(`${plural(result.overCapacity)} didn't fit (binders hold 500 cards).`);
      toast({
        title: result.added > 0
          ? `${plural(result.added)} added to ${result.binderName}.`
          : `No new cards to add to ${result.binderName}.`,
        description: parts.join(" ") || undefined,
      });
      onAdded?.(result);
    },
    onError: (err: any) => {
      toast({
        title: "Couldn't add the subset",
        description: `${friendlyError(err)} No cards were added, so it's safe to try again.`,
        variant: "destructive",
      });
      refetch();
    },
  });

  if (isLoading) {
    return (
      <div className="flex justify-center py-8">
        <Loader2 className="w-6 h-6 animate-spin text-gray-400" />
      </div>
    );
  }
  if (isError || !preview) {
    return (
      <div className="py-6 text-center space-y-2">
        <p className="text-sm text-gray-600">{friendlyError(error)}</p>
        <Button size="sm" variant="outline" onClick={() => refetch()}>Try again</Button>
      </div>
    );
  }

  const identity = getCardSetIdentity(preview.subset.name, preview.subset.mainSetName);
  const countFor = (m: Mode) => (m === "all" ? preview.eligible : m === "owned" ? preview.owned : preview.missing);
  const binderCounts = preview.binder?.modes[mode];

  return (
    <div className="space-y-3" data-testid="subset-add-panel">
      <div className="rounded-lg border border-gray-200 bg-gray-50 px-3 py-2">
        <p className="text-xs text-gray-600 break-words">
          {identity.masterName || preview.subset.mainSetName}
          {preview.subset.year ? ` · ${preview.subset.year}` : ""}
        </p>
        <p className="text-sm font-semibold text-gray-900 break-words">{identity.subsetName}</p>
        <p className="text-xs text-gray-600 mt-0.5">
          {plural(preview.eligible)} · {preview.owned.toLocaleString()} owned · {preview.missing.toLocaleString()} not owned
        </p>
      </div>

      {preview.eligible === 0 ? (
        <p className="text-sm text-gray-600 text-center py-4">This subset has no cards to add yet.</p>
      ) : (
        <>
          <div className="space-y-1.5" role="radiogroup" aria-label="Which cards to add">
            {(["all", "owned", "missing"] as Mode[]).map((m) => {
              const selected = mode === m;
              return (
                <button
                  key={m}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => setMode(m)}
                  disabled={addMutation.isPending}
                  className={`w-full flex items-center justify-between gap-3 rounded-lg border px-3 py-2 text-left transition-colors ${
                    selected ? "border-red-500 bg-red-50" : "border-gray-200 bg-white hover:bg-gray-50"
                  }`}
                  data-testid={`subset-mode-${m}`}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <span className={`w-4 h-4 rounded-full border-2 shrink-0 flex items-center justify-center ${selected ? "border-red-600" : "border-gray-300"}`}>
                      {selected && <span className="w-2 h-2 rounded-full bg-red-600" />}
                    </span>
                    <span className="text-sm font-medium text-gray-900">{MODE_LABELS[m]}</span>
                  </span>
                  <span className="text-sm text-gray-600 shrink-0">{plural(countFor(m))}</span>
                </button>
              );
            })}
          </div>

          {binderCounts ? (
            <div className="rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm text-gray-700 space-y-0.5" data-testid="subset-add-summary">
              <p>{plural(binderCounts.eligible)} selected from this subset.</p>
              {binderCounts.alreadyInBinder > 0 && (
                <p>{binderCounts.alreadyInBinder.toLocaleString()} already in your binder.</p>
              )}
              {binderCounts.overCapacity > 0 && (
                <p className="text-amber-700">
                  {binderCounts.overCapacity.toLocaleString()} won't fit — this binder has room for {preview.binder!.remaining.toLocaleString()} more (500 max).
                </p>
              )}
              <p className="font-semibold text-gray-900">
                {binderCounts.willAdd > 0
                  ? `${plural(binderCounts.willAdd, "new card")} will be added.`
                  : binderCounts.eligible === 0
                    ? "No cards match this option."
                    : preview.binder!.remaining === 0 && binderCounts.toAdd > 0
                      ? "This binder is full."
                      : "Every card is already in this binder — nothing new to add."}
              </p>
            </div>
          ) : (
            <p className="text-xs text-gray-500">Choose a binder to see how many new cards will be added.</p>
          )}

          <Button
            className="w-full bg-red-600 hover:bg-red-700"
            disabled={!binderCounts || binderCounts.willAdd === 0 || addMutation.isPending}
            onClick={() => addMutation.mutate()}
            data-testid="button-confirm-subset-add"
          >
            {addMutation.isPending ? (
              <><Loader2 className="w-4 h-4 animate-spin mr-2" />Adding cards…</>
            ) : binderCounts && binderCounts.willAdd > 0 ? (
              <><Layers className="w-4 h-4 mr-2" />Add {plural(binderCounts.willAdd)} to Binder</>
            ) : (
              "No New Cards to Add"
            )}
          </Button>
          <p className="text-[11px] text-gray-500 text-center">
            Adds cards to this binder only — your collection, quantities and wishlist stay the same.
          </p>
        </>
      )}
    </div>
  );
}

/** Browse Cards entry point: pick a destination binder, then the shared panel. */
export function AddSubsetToBinderDialog({
  open,
  onOpenChange,
  setId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  setId: number;
}) {
  const [binderId, setBinderId] = useState<number | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const { data: binders, isLoading } = useQuery<PcBinderSummary[]>({
    queryKey: ["/api/pc-binders"],
    enabled: open,
  });

  useEffect(() => {
    if (!open) setBinderId(null);
  }, [open]);
  useEffect(() => {
    if (binderId == null && binders?.length === 1) setBinderId(binders[0].id);
  }, [binders, binderId]);

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <BookOpen className="w-5 h-5 text-red-600" />
              Add Subset to PC Binder
            </DialogTitle>
            <DialogDescription className="sr-only">
              Choose a PC Binder and which cards from this subset to add.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-1.5">
            <p className="text-xs font-medium text-gray-700">Destination binder</p>
            {isLoading ? (
              <div className="h-9 rounded-md bg-gray-100 animate-pulse" />
            ) : binders && binders.length > 0 ? (
              <div className="flex gap-2">
                <Select
                  value={binderId != null ? String(binderId) : undefined}
                  onValueChange={(v) => setBinderId(Number(v))}
                >
                  <SelectTrigger className="bg-white text-gray-900 flex-1 min-w-0" data-testid="select-destination-binder">
                    <SelectValue placeholder="Choose a binder" />
                  </SelectTrigger>
                  <SelectContent>
                    {binders.map((b) => (
                      <SelectItem key={b.id} value={String(b.id)}>
                        {b.name} ({b.totalCards}/500)
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Button variant="outline" size="icon" onClick={() => setShowCreate(true)} aria-label="New binder">
                  <Plus className="w-4 h-4" />
                </Button>
              </div>
            ) : (
              <div className="rounded-lg border border-dashed border-gray-300 p-3 text-center">
                <p className="text-sm text-gray-600 mb-2">You don't have any PC Binders yet.</p>
                <Button size="sm" className="bg-red-600 hover:bg-red-700" onClick={() => setShowCreate(true)} data-testid="button-create-first-binder">
                  <Plus className="w-4 h-4 mr-1" />Create a Binder
                </Button>
              </div>
            )}
          </div>

          <SubsetAddPanel setId={setId} binderId={binderId} onAdded={() => onOpenChange(false)} />
        </DialogContent>
      </Dialog>
      <BinderFormDialog
        open={showCreate}
        onOpenChange={setShowCreate}
        binder={null}
        allBinders={binders}
        onSaved={(saved) => setBinderId(saved.id)}
      />
    </>
  );
}

/** In-binder entry point: search a parent set, pick a subset, then the shared panel. */
export function SubsetPickerAndAdd({ binderId, onAdded }: { binderId: number; onAdded?: () => void }) {
  const [query, setQuery] = useState("");
  const [mainSet, setMainSet] = useState<MainSet | null>(null);
  const [subset, setSubset] = useState<CardSet | null>(null);

  const { data: mainSets, isLoading: loadingMain } = useQuery<MainSet[]>({ queryKey: ["/api/main-sets"] });
  const { data: subsets, isLoading: loadingSubsets } = useQuery<CardSet[]>({
    queryKey: ["/api/card-sets", { mainSetId: mainSet?.id }],
    queryFn: async () => (await apiRequest("GET", `/api/card-sets?mainSetId=${mainSet!.id}`)).json(),
    enabled: !!mainSet,
  });

  const filteredMain = useMemo(() => {
    const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!mainSets || tokens.length === 0) return [];
    return mainSets
      .filter((m) => tokens.every((t) => m.name.toLowerCase().includes(t)))
      .slice(0, 40);
  }, [mainSets, query]);

  const sortedSubsets = useMemo(() => {
    if (!subsets || !mainSet) return [];
    return subsets
      .filter((s) => s.isActive !== false && !(s as any).archivedAt)
      .map((s) => ({ set: s, label: getCardSetIdentity(s.name, mainSet.name).subsetName }))
      .sort((a, b) => (a.label === "Base Cards" ? -1 : b.label === "Base Cards" ? 1 : a.label.localeCompare(b.label)));
  }, [subsets, mainSet]);

  if (subset) {
    return (
      <div className="space-y-2">
        <button type="button" onClick={() => setSubset(null)} className="inline-flex items-center text-sm text-gray-600 hover:text-red-600">
          <ArrowLeft className="w-4 h-4 mr-1" />Choose another subset
        </button>
        <SubsetAddPanel setId={subset.id} binderId={binderId} onAdded={() => { setSubset(null); onAdded?.(); }} />
      </div>
    );
  }

  if (mainSet) {
    return (
      <div className="space-y-2">
        <button type="button" onClick={() => setMainSet(null)} className="inline-flex items-center text-sm text-gray-600 hover:text-red-600">
          <ArrowLeft className="w-4 h-4 mr-1" />All sets
        </button>
        <p className="text-sm font-semibold text-gray-900 break-words">{mainSet.name}</p>
        {loadingSubsets ? (
          <div className="flex justify-center py-6"><Loader2 className="w-5 h-5 animate-spin text-gray-400" /></div>
        ) : sortedSubsets.length === 0 ? (
          <p className="text-sm text-gray-500 text-center py-6">No subsets found for this set.</p>
        ) : (
          <div className="space-y-1.5" data-testid="subset-list">
            {sortedSubsets.map(({ set, label }) => (
              <button
                key={set.id}
                type="button"
                onClick={() => setSubset(set)}
                className="w-full flex items-center justify-between gap-2 rounded-lg border border-gray-200 bg-white px-3 py-2 text-left hover:bg-gray-50"
                data-testid={`subset-option-${set.id}`}
              >
                <span className="text-sm text-gray-900 break-words min-w-0">{label}</span>
                <ChevronRight className="w-4 h-4 text-gray-400 shrink-0" />
              </button>
            ))}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search for a set, e.g. 2023 Flair"
          className="pl-9 bg-white text-gray-900"
          data-testid="input-subset-set-search"
        />
      </div>
      {loadingMain ? (
        <div className="flex justify-center py-6"><Loader2 className="w-5 h-5 animate-spin text-gray-400" /></div>
      ) : query.trim().length === 0 ? (
        <p className="text-sm text-gray-500 text-center py-6">Search for the set that contains the subset you want.</p>
      ) : filteredMain.length === 0 ? (
        <p className="text-sm text-gray-500 text-center py-6">No sets found.</p>
      ) : (
        <div className="space-y-1.5" data-testid="main-set-list">
          {filteredMain.map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => setMainSet(m)}
              className="w-full flex items-center justify-between gap-2 rounded-lg border border-gray-200 bg-white px-3 py-2 text-left hover:bg-gray-50"
              data-testid={`main-set-option-${m.id}`}
            >
              <span className="text-sm text-gray-900 break-words min-w-0">{m.name}</span>
              <ChevronRight className="w-4 h-4 text-gray-400 shrink-0" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

