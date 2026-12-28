import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { reviewStages, type ReviewStage } from '@shared/nativeReviewEvents';

export type ReviewMetric = { platform: 'ios' | 'android' | 'all'; element: ReviewStage; collectors: number };
const labels: Record<ReviewStage, string> = {
  engaged: 'Met activity criteria', unavailable: 'Review plugin unavailable',
  suppressed: 'Prior request suppressed repeat', eligible: 'Eligible to ask',
  blocked: 'No quiet moment in 30s', attempt: 'Native request attempted',
  resolved: 'Request returned without error', failed: 'Request failed',
};

export function NativeReviewReport({ rows }: { rows: ReviewMetric[] }) {
  return <Card>
    <CardHeader>
      <CardTitle className="text-sm">App store review requests</CardTitle>
      <p className="text-xs text-gray-600">Unique collectors in this date range. Requires 4 sessions on one device, 3 login days and 10 cards.</p>
    </CardHeader>
    <CardContent>
      <table className="w-full text-xs sm:text-sm text-right text-gray-800">
        <thead><tr className="border-b text-gray-600">
          <th className="py-2 text-left">Status</th><th>iOS</th><th className="px-2">Android</th><th>All</th>
        </tr></thead>
        <tbody>{reviewStages.map(stage => <tr key={stage} className="border-b last:border-0">
          <th scope="row" className="py-2 pr-2 font-normal text-left">{labels[stage]}</th>
          {(['ios','android','all'] as const).map(platform => <td className="tabular-nums" key={platform}>
            {(rows.find(r => r.platform === platform && r.element === stage)?.collectors ?? 0).toLocaleString()}
          </td>)}
        </tr>)}</tbody>
      </table>
      <p className="mt-3 text-xs leading-relaxed text-gray-600">A successful request does not confirm a popup, click or rating. Collectors can appear in multiple rows. All counts each collector once per status across devices.</p>
    </CardContent>
  </Card>;
}
