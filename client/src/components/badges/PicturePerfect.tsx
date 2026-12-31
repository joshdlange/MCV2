import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { useLocation } from "wouter";
import { useToast } from "@/hooks/use-toast";

type Status = { paused?: boolean; earned?: boolean; count: number; active: boolean; trusted: boolean; invite: boolean; deferred: boolean };
const path = "/api/picture-perfect";
export function PicturePerfect({ account, prompt = false }: { account: string; prompt?: boolean }) {
  const [location] = useLocation();
  const { toast } = useToast();
  const client = useQueryClient();
  const queryKey = [path, account, prompt];
  const status = useQuery<Status>({
    queryKey,
    staleTime: 0,
    refetchOnMount: "always",
    enabled: !prompt || !location.startsWith("/admin"),
    refetchOnWindowFocus: true,
    refetchInterval: query => {
      const s = query.state.data;
      if (!prompt || s?.paused || s?.deferred || (s?.earned && s.active)) return false;
      return 60000;
    },
    queryFn: async ({signal}) => (await apiRequest("GET", prompt ? path + "?prompt=1" : path, undefined, signal)).json(),
  });
  const [open, setOpen] = useState(false);
  const choice = useMutation({
    mutationFn: async (choice: "accept" | "defer") => (await apiRequest("POST", path, { choice })).json(),
    onSuccess: async (data: Status, decision) => {
      await client.cancelQueries({queryKey:[path, account]});
      client.setQueriesData({ queryKey: [path, account] }, data);
      if (decision === "accept") {
        void client.invalidateQueries({predicate:q=>/badge|xp-summary|vault-cover|notification/i.test(String(q.queryKey[0]))});
        toast({ title: "Picture Perfect unlocked", description: "Trusted uploads are on. Eligible new photos go live immediately." });
      }
      setOpen(false);
    },
    onError: () => client.invalidateQueries({ queryKey }),
  });
  const ready = prompt && !location.startsWith("/admin") && status.isFetchedAfterMount &&
    !status.isError && status.data?.invite && !status.data.deferred;
  useEffect(() => {
    if (!ready) { setOpen(false); return; }
    // Wait for onboarding, a scanner, or an existing badge dialog to finish first.
    const check = window.setInterval(() => {
      if (document.hidden || document.querySelector('[role="dialog"], [role="alertdialog"], input:focus, textarea:focus, video')) return;
      window.clearInterval(check);
      setOpen(true);
    }, 800);
    return () => window.clearInterval(check);
  }, [ready]);
  if (prompt) {
    if (!ready || !open || !status.data) return null;
    return <Dialog open onOpenChange={next => { if (!next && !choice.isPending) choice.mutate("defer"); }}>
      <DialogContent className="w-[92vw] max-w-sm max-h-[82dvh] overflow-y-auto rounded-2xl border-zinc-700 bg-zinc-950 text-white gap-2 p-6 text-center">
        <img className="mx-auto size-24 rounded-full object-cover" src="/badge_images/picture_perfect.webp" alt="" />
        <DialogTitle className="text-xl leading-tight">You’re approved for trusted uploads!</DialogTitle>
        <DialogDescription className="text-zinc-300">Thanks for helping build the Vault.</DialogDescription>
        <PictureStatus status={status.data} open reopen={() => setOpen(true)} choose={choice.mutate}
          busy={choice.isPending} failed={choice.isError} />
      </DialogContent>
    </Dialog>;
  }
  if (status.isError) return <p role="alert">Upload status unavailable. Please try again.</p>;
  if (!status.data) return <p>Checking upload status…</p>;
  return (
    <PictureStatus
      status={status.data}
      open={open}
      reopen={() => setOpen(true)}
      choose={choice.mutate}
      busy={choice.isPending}
      failed={choice.isError}
    />
  );
}

export function PictureStatus({
  status: s,
  open,
  reopen,
  choose,
  busy,
  failed,
}: {
  status: Status;
  open: boolean;
  reopen: () => void;
  choose: (c: "accept" | "defer") => void;
  busy: boolean;
  failed: boolean;
}) {
  return (
    <section className="my-4 space-y-3 text-sm leading-relaxed" aria-live="polite">
      <p className="font-semibold">{s.count} / 30 manually approved submissions</p>
      {s.invite ? null : s.active ? (
        <p>
          Trusted uploads are on. Eligible new photos can go live immediately. Replacements still need review.
        </p>
      ) : (
        <p>Manual review is on. Trusted uploads are optional and subject to admin approval.</p>
      )}
      {s.invite &&
        (s.deferred && !open ? (
          <>
            <p>{s.active ? "Your trusted uploads remain active." : "Manual review is on."}</p>
            <Button className="w-full h-auto whitespace-normal" variant="outline" onClick={reopen}>
              Review trusted uploads invitation
            </Button>
          </>
        ) : (
          <>
            <p>I’ll upload clear, appropriate photos of the exact card, variant and side. I understand that other collectors rely on my photos.</p>
            <p>{s.active ? "Your existing trusted access stays on." : "Once you agree, new photos for missing sides can go live immediately."} Replacements still need review.</p>
            {!s.earned && <p className="font-semibold">Accept to unlock Picture Perfect and 250 XP.</p>}
            <Button
              className="w-full h-auto whitespace-normal"
              disabled={busy}
              onClick={() => choose("accept")}
            >
              {s.active ? "I agree, unlock my badge" : "I agree, enable trusted uploads"}
            </Button>
            <Button className="w-full bg-zinc-900 text-white border-zinc-500" variant="outline" disabled={busy} onClick={() => choose("defer")}>
              Not now
            </Button>
            <p className="text-xs leading-5">You can return to this pledge in Badges → Picture Perfect.</p>
          </>
        ))}
      {failed && <p role="alert">We couldn’t save your choice. Check your current status and try again.</p>}
    </section>
  );
}
