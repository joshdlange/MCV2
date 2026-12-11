import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";

type FeedbackSummary = {
  emailsSent: number;
  emailsFailed: number;
  responses: number;
  reasons: { value: string; label: string; count: number }[];
  recent: {
    id: number;
    username: string | null;
    currentPlan: string | null;
    provider: string;
    reason: string;
    reasonLabel: string;
    details: string | null;
    submittedAt: string;
  }[];
};

/** Admin review of answers to the optional "why did you cancel?" email. */
export function CancellationFeedbackCard() {
  const { data, isLoading, isError } = useQuery<FeedbackSummary>({
    queryKey: ["/api/admin/cancellation-feedback"],
  });

  const max = Math.max(1, ...(data?.reasons ?? []).map((r) => r.count));
  const rate = data && data.emailsSent > 0 ? Math.round((data.responses / data.emailsSent) * 100) : null;

  return (
    <Card className="bg-white border-gray-200">
      <CardHeader className="pb-2">
        <CardTitle className="text-base text-gray-900">Cancellation Feedback</CardTitle>
        <p className="text-xs text-gray-500">
          Answers from the optional "Can we ask why you canceled?" email. Switch the email on in Lifecycle Emails above.
        </p>
      </CardHeader>
      <CardContent className="space-y-4">
        {isLoading && <p className="text-sm text-gray-500">Loading...</p>}
        {isError && <p className="text-sm text-red-600">Could not load cancellation feedback.</p>}
        {data && (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <Stat label="Emails sent" value={String(data.emailsSent)} />
              <Stat label="Responses" value={String(data.responses)} />
              <Stat label="Response rate" value={rate === null ? "-" : `${rate}%`} />
            </div>

            <div className="space-y-1.5">
              {data.reasons.map((r) => (
                <div key={r.value} className="flex items-center gap-3 text-sm">
                  <span className="w-56 shrink-0 text-gray-700 break-words">{r.label}</span>
                  <div className="flex-1 min-w-0 h-2 rounded bg-gray-100">
                    <div className="h-2 rounded bg-red-500" style={{ width: `${(r.count / max) * 100}%` }} />
                  </div>
                  <span className="w-8 text-right tabular-nums text-gray-900 font-medium">{r.count}</span>
                </div>
              ))}
            </div>

            <div>
              <h3 className="text-sm font-semibold text-gray-900 mb-2">Recent responses</h3>
              {data.recent.length === 0 ? (
                <p className="text-sm text-gray-500">No responses yet.</p>
              ) : (
                <ul className="divide-y divide-gray-100 border border-gray-200 rounded-md">
                  {data.recent.map((r) => (
                    <li key={r.id} className="p-3 text-sm">
                      <div className="flex flex-wrap items-center gap-2 mb-1">
                        <span className="font-medium text-gray-900 break-all">{r.username ?? "Deleted account"}</span>
                        <Badge className="bg-gray-100 text-gray-700 border-gray-200 text-xs">
                          {r.provider === "apple" ? "Apple" : "Stripe"}
                        </Badge>
                        {r.currentPlan === "SUPER_HERO" && (
                          <Badge className="bg-amber-50 text-amber-800 border-amber-200 text-xs">Access until period end</Badge>
                        )}
                        <span className="text-xs text-gray-500 ml-auto">{new Date(r.submittedAt).toLocaleDateString()}</span>
                      </div>
                      <p className="text-gray-700">{r.reasonLabel}</p>
                      {r.details && <p className="text-gray-600 mt-1 whitespace-pre-wrap break-words">"{r.details}"</p>}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md border border-gray-200 bg-gray-50 px-3 py-2">
      <p className="text-xs text-gray-500">{label}</p>
      <p className="text-lg font-semibold text-gray-900 tabular-nums">{value}</p>
    </div>
  );
}
