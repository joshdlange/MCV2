import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { apiRequest } from "@/lib/queryClient";
import { exportFeedback } from "@shared/holidayBallot";
import { Ranking, type Results } from "../roadmap";

function metrics(values: Record<string, number>) {
  return (
    <dl className="grid grid-cols-2 sm:grid-cols-3 gap-2">
      {Object.entries(values).map(([k, v]) => (
        <div key={k} className="p-3 bg-gray-100 rounded">
          <dt className="capitalize text-sm">{k}</dt>
          <dd className="text-xl font-bold">{v.toLocaleString()}</dd>
        </div>
      ))}
    </dl>
  );
}
export default function HolidayAdmin() {
  const [capacity, setCapacity] = useState("");
  const [verified, setVerified] = useState(false);
  const { data, refetch, isError } = useQuery({
    queryKey: ["/api/admin/holiday"],
    queryFn: async () => (await apiRequest("GET", "/api/admin/holiday")).json(),
    refetchInterval: 30000,
    gcTime: 0,
  });
  const send = useMutation({
    mutationFn: async (test: boolean) => {
      const payload = test
        ? { approval: "TEST ONLY" }
        : {
            approval: "SEND CHRISTMAS 2026",
            capacity: Number(capacity),
            verified,
            expected: data.campaign.counts.eligible,
          };
      return (
        await apiRequest(
          "POST",
          test ? "/api/admin/holiday/test" : "/api/admin/holiday/launch",
          payload,
        )
      ).json();
    },
    onSuccess: () => refetch(),
  });
  if (isError)
    return (
      <p role="alert">
        Could not load holiday data. Check administrator access and refresh.
      </p>
    );
  if (!data) return <p>Loading holiday report…</p>;
  const votes: Results = data.votes;
  const {
    counts,
    provider,
    usage,
    totals,
    launched,
    progress,
    delivery,
    live,
    seconds,
    tested,
  } = data.campaign;
  const feedback = votes.suggestions ?? [];
  const required = counts.eligible;
  const enough =
    Number.isSafeInteger(Number(capacity)) &&
    Math.min(
      Number(capacity),
      usage.remaining,
      provider?.available ?? Infinity,
    ) >= required &&
    required > 0 &&
    seconds >= required * 2 + 300;
  return (
    <main className="p-4 md:p-7 max-w-4xl mx-auto text-gray-900 bg-white space-y-8">
      <h1 className="text-3xl font-bold">Christmas 2026 &amp; Year One</h1>
      <section className="space-y-3">
        <h2 className="text-xl font-bold">
          Founder email ·{" "}
          {launched ? "Launched" : live ? "Not launched" : "Sending disabled"}
        </h2>
        {metrics({
          Registered: counts.registered,
          "Opted in": counts.consented,
          "Opted out": counts.optOut,
          "Bounce / complaint": counts.blocked,
          "Deletion suppression": counts.deleted,
          Invalid: counts.invalid,
          "Shared address": counts.duplicate,
          "Under normal cap": counts.standard,
          "14-day exception": counts.capped,
          "Eligible now": required,
          "Of those, empty-vault offers": counts.offer,
        })}
        <p>
          Monthly app budget: {usage.sent.toLocaleString()} logged /{" "}
          {usage.limit.toLocaleString()} allowed. Verify Resend capacity
          separately. No other campaign gets this exception.
        </p>
        <p>
          {provider
            ? `Resend reports ${provider.daily.used} of ${provider.daily.limit ?? "unlimited"} today and ${provider.monthly.used} of ${provider.monthly.limit ?? "unlimited"} this month.`
            : "Resend usage unavailable. Check the Resend dashboard before authorizing."}
        </p>
        {launched ? (
          <>
            <h3 className="font-bold">Queue · refreshed every 30 seconds</h3>
            {metrics(progress)}
            <p>
              Sent means accepted by Resend. Unconfirmed attempts require
              review, not manual resends. Any unsent invitations expire at the
              deadline.
            </p>
            {metrics(delivery)}
          </>
        ) : (
          <>
            <p>
              Allow at least {Math.ceil((required * 2 + 300) / 60)} minutes at
              normal speed, plus retries. Automatic delivery stops one minute
              before midnight Central going into December 26. Sleeping servers
              can extend the estimate.
            </p>
            <p>
              <a className="underline" href="/">
                Verify badge
              </a>{" "}
              ·{" "}
              <a href="/roadmap" className="underline">
                Check voting page
              </a>
            </p>
            <Button
              variant="outline"
              disabled={!live || send.isPending}
              onClick={() => {
                if (confirm("Send one real test to the founder only?"))
                  send.mutate(true);
              }}
            >
              Send founder test
            </Button>
            <p>
              Founder test:{" "}
              {tested
                ? "Accepted by Resend. Review the inbox before launch."
                : "Required before launch."}
            </p>
            <label className="block">
              Verified Resend capacity remaining without additional fees
              (reserve other mail)
              <input
                type="number"
                min="0"
                className="block border p-2 rounded w-full"
                value={capacity}
                onChange={(e) => setCapacity(e.target.value)}
              />
            </label>
            <label className="flex items-start gap-2">
              <input
                type="checkbox"
                checked={verified}
                onChange={(e) => setVerified(e.target.checked)}
              />
              I approved the inbox test, verified production artwork, badge,
              links, voting and provider capacity, and authorize this
              Christmas-only send.
            </label>
            <Button
              className="bg-red-700 text-white"
              disabled={
                !live || !tested || !verified || !enough || send.isPending
              }
              onClick={() => {
                if (
                  confirm(
                    `Launch now for ${required} opted-in collectors? This sends real email automatically.`,
                  )
                )
                  send.mutate(false);
              }}
            >
              Launch Christmas campaign
            </Button>
            {send.isError && (
              <p role="alert">
                Request not confirmed. Refresh and verify the live badge, test
                and capacity before retrying.
              </p>
            )}
            {send.data?.sent && (
              <p role="status">Test accepted. Check the founder inbox.</p>
            )}
          </>
        )}
      </section>
      <section className="space-y-3">
        <h2 className="text-xl font-bold">Community snapshot</h2>
        {metrics(totals)}
      </section>
      <Ranking votes={votes} />
      <section className="space-y-4">
        <h2 className="text-xl font-bold">
          Private suggestions ({feedback.length})
        </h2>
        <Button
          variant="outline"
          disabled={!feedback.length}
          onClick={() => {
            const a = document.createElement("a");
            a.href = URL.createObjectURL(
              new Blob([exportFeedback(feedback)], {
                type: "text/csv;charset=utf-8",
              }),
            );
            a.download = "mcv-2027-suggestions.csv";
            a.click();
            setTimeout(() => URL.revokeObjectURL(a.href), 1000);
          }}
        >
          Export suggestions CSV
        </Button>
        {feedback.map((text, i) => (
          <p key={i} className="break-words border-l-2 pl-3">
            {text}
          </p>
        ))}
      </section>
    </main>
  );
}
