import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Check, ArrowRight } from "lucide-react";
import { priorities } from "@shared/holiday";
import { apiRequest } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

type Ballot = { choices: number[]; suggestion: string };
export type Results = {
  mine?: Ballot;
  closed: boolean;
  total: number;
  ranking: { name: string; count: number; percent: number }[];
  suggestions?: string[];
};
export function Ranking({ votes }: { votes: Results }) {
  return (
    <section className="space-y-3">
      <h2 className="text-xl font-bold">
        Community votes · {votes.total.toLocaleString()} voters
      </h2>
      <p className="text-sm opacity-80">
        Share of voters choosing each idea. Each person can pick up to three.
      </p>
      {votes.ranking.map(({ name, count, percent }, i) => (
        <div
          key={name}
          className="flex gap-3 items-baseline border-b border-current/15 pb-3"
        >
          <b>{i + 1}.</b>
          <span className="flex-1">{name}</span>
          <span className="text-sm tabular-nums">
            {count} · {percent}%
          </span>
        </div>
      ))}
    </section>
  );
}
export default function Roadmap() {
  const [draft, setDraft] = useState<Ballot>();
  const [saved, setSaved] = useState<Results>();
  const query = useQuery<Results>({
    queryKey: ["/api/roadmap"],
    queryFn: async () => (await apiRequest("GET", "/api/roadmap")).json(),
    staleTime: 0,
    gcTime: 0,
  });
  const data = saved ?? query.data;
  const current = draft ?? data?.mine ?? { choices: [], suggestion: "" };
  const save = useMutation({
    mutationFn: async (): Promise<Results> =>
      (await apiRequest("POST", "/api/roadmap", current)).json(),
    onSuccess: (result) => {
      setSaved(result);
      setDraft(undefined);
      window.scrollTo(0, 0);
    },
  });
  const picked = current.choices;
  return (
    <main className="max-w-3xl mx-auto px-4 pt-7 pb-28 text-white space-y-6">
      <div className="text-sm font-bold tracking-widest text-amber-300">
        COLLECTOR VOTE · 2027
      </div>
      <h1 className="text-4xl sm:text-5xl font-bebas tracking-wide">
        What’s next? You decide.
      </h1>
      <p className="text-zinc-300">
        Choose up to three ideas for your vault. Your votes guide our
        priorities, not a promise to deliver specific features. Edit until
        January 7, 2027 at 11:59 PM Central.
      </p>
      {!data ? (
        <p>
          {query.isError
            ? "Could not load your ballot. Please refresh."
            : "Loading your ballot…"}
        </p>
      ) : (
        <>
          {data.closed ? (
            <p>Voting is closed. Thanks for helping shape MCV!</p>
          ) : data.mine && !draft ? (
            <div className="p-5 bg-zinc-900 rounded-xl border border-zinc-700 space-y-3">
              <h2 role="status" className="font-bold text-amber-300">
                Your ballot is saved
              </h2>
              {picked.map((i) => (
                <p key={i}>{priorities[i][0]}</p>
              ))}
              <Button onClick={() => setDraft(current)}>Edit my ballot</Button>
            </div>
          ) : (
            <form
              className="space-y-5"
              onSubmit={(e) => {
                e.preventDefault();
                if (picked.length && !save.isPending) save.mutate();
              }}
            >
              <fieldset
                disabled={save.isPending}
                className="grid gap-3 sm:grid-cols-2"
              >
                <legend className="pb-3 font-semibold" aria-live="polite">
                  {picked.length} of 3 selected
                </legend>
                {priorities.map(([title, detail], i) => {
                  const on = picked.includes(i);
                  return (
                    <button
                      key={i}
                      type="button"
                      aria-pressed={on}
                      disabled={!on && picked.length === 3}
                      onClick={() =>
                        setDraft({
                          ...current,
                          choices: on
                            ? picked.filter((x) => x !== i)
                            : [...picked, i],
                        })
                      }
                      className={`flex text-left gap-3 rounded-xl border p-4 focus-visible:ring-2 focus-visible:ring-red-500 disabled:opacity-60 ${on ? "border-red-500 bg-red-950/60" : "border-zinc-700 bg-zinc-900 hover:border-zinc-500"}`}
                    >
                      <span
                        className={`mt-0.5 flex-none rounded-md border h-5 w-5 ${on ? "bg-red-600 border-red-600" : "border-zinc-500"}`}
                      >
                        {on && <Check size={18} />}
                      </span>
                      <span>
                        <strong>{title}</strong>
                        <span className="block mt-1 text-sm text-zinc-300">
                          {detail}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </fieldset>
              <label className="block font-semibold">
                What else would you love to see in Marvelous Card Vault?
                <Textarea
                  className="mt-2 bg-zinc-900 text-white border-zinc-600"
                  disabled={save.isPending}
                  maxLength={750}
                  placeholder="Optional · visible only to admins"
                  value={current.suggestion}
                  onChange={(e) =>
                    setDraft({ ...current, suggestion: e.target.value })
                  }
                />
              </label>
              <Button
                className="bg-red-600 hover:bg-red-700 text-white"
                disabled={!picked.length || save.isPending}
              >
                {save.isPending
                  ? "Saving…"
                  : data.mine
                    ? "Update ballot"
                    : "Submit my votes"}{" "}
                <ArrowRight size={18} className="ml-2" />
              </Button>
              {save.isError && (
                <p role="alert">
                  Could not save. Refresh to check your ballot and the deadline.
                </p>
              )}
            </form>
          )}
          {data.mine && <Ranking votes={data} />}
        </>
      )}
    </main>
  );
}
