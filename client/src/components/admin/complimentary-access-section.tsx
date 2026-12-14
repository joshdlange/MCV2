import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Gift } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";

interface ComplimentaryAccessState {
  active: boolean;
  grantedAt: string | null;
  note: string | null;
  plan: string;
  history: Array<{ id: number; action: string; note: string | null; adminUsername: string | null; createdAt: string }>;
}

function errorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  const body = raw.replace(/^\d+:\s*/, "");
  try {
    return JSON.parse(body).message || body;
  } catch {
    return body;
  }
}

/**
 * Admin-only control for complimentary Super Hero access. Kept separate from
 * the Plan field: complimentary access is protected from automatic billing
 * downgrades, and every grant/removal is logged.
 */
export function ComplimentaryAccessSection({ userId, onChanged }: { userId: number; onChanged?: (plan: string) => void }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [note, setNote] = useState("");
  const queryKey = ["/api/admin/users", userId, "complimentary-access"];

  const { data, isLoading } = useQuery<ComplimentaryAccessState>({
    queryKey,
    queryFn: () => apiRequest("GET", `/api/admin/users/${userId}/complimentary-access`).then((r) => r.json()),
  });

  const mutation = useMutation({
    mutationFn: async (action: "grant" | "remove") => {
      const res = await apiRequest("POST", `/api/admin/users/${userId}/complimentary-access`, { action, note });
      return res.json();
    },
    onSuccess: (result: { plan: string }, action) => {
      setNote("");
      queryClient.invalidateQueries({ queryKey });
      queryClient.invalidateQueries({ queryKey: ["/api/admin/users"] });
      toast({
        title: action === "grant" ? "Complimentary access granted" : "Complimentary access removed",
        description: action === "remove" ? "The plan was not changed. Change the Plan separately if needed." : undefined,
      });
      onChanged?.(result.plan);
    },
    onError: (error) => {
      toast({ title: "Could not update complimentary access", description: errorMessage(error), variant: "destructive" });
    },
  });

  const handle = (action: "grant" | "remove") => {
    const question = action === "grant"
      ? "Give this account complimentary Super Hero access? It will be protected from automatic billing downgrades."
      : "Remove complimentary access? Their plan stays as it is; automatic billing downgrades will apply again.";
    if (window.confirm(question)) mutation.mutate(action);
  };

  return (
    <div className="rounded-md border border-blue-200 bg-blue-50 p-3 space-y-2" data-testid="complimentary-access-section">
      <div className="flex items-center gap-2">
        <Gift className="w-4 h-4 text-blue-700" />
        <span className="font-medium text-black">Complimentary Super Hero access</span>
      </div>
      {isLoading || !data ? (
        <p className="text-sm text-gray-600">Loading…</p>
      ) : (
        <>
          <p className="text-sm text-gray-700" data-testid="complimentary-access-status">
            {data.active
              ? `Active since ${data.grantedAt ? new Date(data.grantedAt).toLocaleDateString() : "—"}${data.note ? ` — “${data.note}”` : ""}`
              : "Not complimentary. Plan follows billing."}
          </p>
          <div>
            <Label htmlFor={`comp-note-${userId}`} className="text-black text-xs">Note (optional, saved in the log)</Label>
            <Textarea
              id={`comp-note-${userId}`}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={500}
              rows={2}
              className="bg-white text-black"
              data-testid="input-complimentary-note"
            />
          </div>
          <div className="flex justify-end gap-2">
            {data.active ? (
              <Button type="button" variant="outline" size="sm" disabled={mutation.isPending} onClick={() => handle("remove")} data-testid="button-remove-complimentary">
                Remove complimentary access
              </Button>
            ) : null}
            <Button type="button" size="sm" disabled={mutation.isPending} onClick={() => handle("grant")} className="bg-blue-700 hover:bg-blue-800 text-white" data-testid="button-grant-complimentary">
              {data.active ? "Update note" : "Grant complimentary access"}
            </Button>
          </div>
          {data.history.length > 0 && (
            <div className="border-t border-blue-200 pt-2">
              <p className="text-xs font-medium text-gray-700 mb-1">History</p>
              <ul className="space-y-1 max-h-28 overflow-y-auto">
                {data.history.map((h) => (
                  <li key={h.id} className="text-xs text-gray-600 break-words">
                    {new Date(h.createdAt).toLocaleString()} · {h.action} · {h.adminUsername || "admin"}
                    {h.note ? ` · “${h.note}”` : ""}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </div>
  );
}
