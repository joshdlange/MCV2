import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import { useState } from "react";

type Status = { count: number; active: boolean; trusted: boolean; invite: boolean; deferred: boolean };
const path = "/api/picture-perfect";
export function PicturePerfect({ account }: { account: string }) {
  const client = useQueryClient();
  const queryKey = [path, account];
  const status = useQuery<Status>({
    queryKey,
    staleTime: 0,
    refetchOnMount: "always",
    queryFn: async () => (await apiRequest("GET", path)).json(),
  });
  const [open, setOpen] = useState(false);
  const choice = useMutation({
    mutationFn: async (choice: "accept" | "defer") => (await apiRequest("POST", path, { choice })).json(),
    onSuccess: (data) => {
      client.setQueryData(queryKey, data);
      setOpen(false);
    },
    onError: () => client.invalidateQueries({ queryKey }),
  });
  if (status.isError) return <p role="alert">Upload status unavailable. Please try again.</p>;
  if (!status.data || status.isFetching) return <p>Checking upload status…</p>;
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
            <p>Manual review is on.</p>
            <Button className="w-full h-auto whitespace-normal" variant="outline" onClick={reopen}>
              Review trusted uploads invitation
            </Button>
          </>
        ) : (
          <>
            <p>
              You’ve helped the Vault with 30 approved submissions. Want your next photos to go live without
              waiting for review? Please keep them clear, appropriate and matched to the exact card, variant
              and side. Other collectors count on you.
            </p>
            <p>Review stays on until you agree. Your badge and XP are yours either way.</p>
            <Button
              className="w-full h-auto whitespace-normal"
              disabled={busy}
              onClick={() => choose("accept")}
            >
              I agree, enable trusted uploads
            </Button>
            <Button className="w-full" variant="outline" disabled={busy} onClick={() => choose("defer")}>
              Keep manual review
            </Button>
          </>
        ))}
      {failed && <p role="alert">We couldn’t save your choice. Check your current status and try again.</p>}
    </section>
  );
}
