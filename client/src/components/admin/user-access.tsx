import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import ImageAdminActivity from "./image-admin-activity";
import type { AdminUser } from "@/pages/admin/users";

export type Editor = { id: number; cardsEdited: number; totalEdits: number; lastEditAt: string | null };
export type Photo = {
  trusted: boolean;
  restricted: boolean;
  uncertain: boolean;
  review: boolean;
  bypass: boolean;
  grant_source: string | null;
  granted_at: string | null;
  revoked_at: string | null;
  earned_at: string | null;
  pledge: string | null;
  pledge_at: string | null;
  n: number;
  ambiguous: number;
};
export const when = (date?: string | null) => (date ? new Date(date).toLocaleString() : "—");
type Action = "grant" | "restore" | "clear" | "revoke" | "addEditor" | "removeEditor";
export function UserAccess({ user, photo: p, editor }: { user: AdminUser; photo: Photo; editor?: Editor }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const change = useMutation({
    mutationFn: async (action: Action) => {
      if (action === "addEditor") return apiRequest("POST", "/api/admin/image-admins", { userId: user.id });
      if (action === "removeEditor") return apiRequest("DELETE", `/api/admin/image-admins/${user.id}`);
      return apiRequest("POST", "/api/admin/trusted-uploaders", {
        userId: user.id,
        trusted: action === "grant" || action === "restore",
        action: action === "restore" || action === "clear" ? action : undefined,
      });
    },
    onSuccess: async () => {
      await Promise.all(
        ["users", "image-admins", "trusted-uploaders"].map((path) =>
          qc.invalidateQueries({ queryKey: [`/api/admin/${path}`] }),
        ),
      );
      toast({ title: "Image permissions updated", description: user.username });
    },
    onError: (e: Error) =>
      toast({ title: "Permission not changed", description: e.message, variant: "destructive" }),
  });
  const button = (label: string, action: Action, explanation: string) => (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="bg-white text-gray-900"
      disabled={change.isPending}
      onClick={() => {
        if (confirm(`${label} for ${user.username}? ${explanation}`)) change.mutate(action);
      }}
    >
      {label}
    </Button>
  );
  return (
    <div className="space-y-4 text-sm text-gray-700">
      <section className="space-y-2 rounded-lg border p-4">
        <h3 className="font-semibold text-gray-900">
          Photo uploads ·{" "}
          {p.trusted
            ? p.bypass
              ? "Trusted"
              : "Trusted (bypass paused)"
            : p.restricted
              ? "Restricted"
              : "Manual review"}
        </h3>
        <p>Only eligible new photos can skip review. Replacements still require approval.</p>
        <p>
          {p.n} qualifying approvals · Picture Perfect: {p.earned_at ? when(p.earned_at) : "Not earned"}
        </p>
        <p>
          Pledge: {p.pledge || "None recorded"} {p.pledge_at && `· ${when(p.pledge_at)}`}
        </p>
        <p>
          Grant: {p.grant_source || (p.trusted ? "Legacy manual grant" : "None recorded")}{" "}
          {p.granted_at && `· ${when(p.granted_at)}`}
        </p>
        {p.revoked_at && <p>Last restricted: {when(p.revoked_at)}</p>}
        {p.uncertain && (
          <p className="text-amber-800">Prior revocation unknown. Invitation held for owner review.</p>
        )}
        {p.review && <p className="text-amber-800">Check invalidated or missing approvals.</p>}
        {!!p.ambiguous && <p>{p.ambiguous} approvals without proof excluded.</p>}
        {user.isAdmin && <p>Full admins have independent upload privileges.</p>}
        <div className="flex flex-wrap gap-2">
          {!p.trusted &&
            !p.restricted &&
            button("Grant trust", "grant", "This is a manual grant, independent of the collector pledge.")}
          {!p.restricted &&
            button(
              p.trusted ? "Revoke trust" : "Restrict",
              "revoke",
              "Require manual review until restored.",
            )}
          {p.restricted &&
            button("Restore trust", "restore", "Allow eligible photos to bypass review when enabled.")}
          {(p.restricted || p.uncertain) &&
            !p.trusted &&
            button("Clear hold only", "clear", "This allows a future pledge without granting trust.")}
        </div>
      </section>
      <section className="space-y-2 rounded-lg border p-4">
        <h3 className="font-semibold text-gray-900">
          Image Admin ·{" "}
          {user.imageAdmin
            ? "Assigned"
            : user.isAdmin
              ? "Full admin"
              : editor
                ? "Former editor"
                : "Not assigned"}
        </h3>
        <p>Allows card image replacement, not general admin access or trusted uploads.</p>
        {editor && (
          <p>
            {editor.cardsEdited} distinct cards · {editor.totalEdits} updates · Last update:{" "}
            {when(editor.lastEditAt)}
          </p>
        )}
        {user.imageAdmin
          ? button("Remove Image Admin", "removeEditor", "Full admin privileges are not affected.")
          : !user.isAdmin && button("Grant Image Admin", "addEditor", "Allow direct image replacements.")}
      </section>
      {editor && <ImageAdminActivity fixedEditor imageAdmins={[user]} />}
    </div>
  );
}
