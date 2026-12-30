import { avatarUrl } from "@/lib/collectorAvatars";
import { normalizeTrustedAvatarUrl } from "@shared/trustedAvatarUrl";
import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { CheckCircle, XCircle, Image, User, Calendar, Loader2, AlertCircle, ScanLine, Link2, ChevronDown, ChevronUp } from "lucide-react";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { convertGoogleDriveUrl } from "@/lib/utils";
import { imageApprovalBatch, canApproveImageReview, imageReportReasonLabel, isWrongImageReport } from "@/lib/imageReview";

interface PendingSubmission {
  id: number;
  userId: number;
  cardId: number;
  frontImageUrl?: string | null;
  backImageUrl: string | null;
  status: 'pending' | 'approved' | 'rejected';
  source: string;
  reviewKind?: "wrong_image" | "photo";
  reviewReason?: string | null;
  rejectionReason: string | null;
  reviewedBy: number | null;
  reviewedAt: string | null;
  createdAt: string;
  user: {
    id: number;
    username: string;
    email: string;
    photoURL: string | null;
    collectorAvatarKey?: string | null;
  };
  card: {
    id: number;
    name: string;
    cardNumber: string;
    frontImageUrl: string | null;
    backImageUrl: string | null;
    set: {
      id: number;
      name: string;
      year: number;
    };
  };
}

export default function AdminImageApprovals() {
  // Per-submission override image URLs
  const [overrideUrls, setOverrideUrls] = useState<Record<number, string>>({});
  const [showOverride, setShowOverride] = useState<Record<number, boolean>>({});
  const [onlySides, setOnlySides] = useState<Record<number, "front" | "back" | undefined>>({});
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());

  const queryClient = useQueryClient();
  const { toast } = useToast();

  // Fetch pending submissions
  const { data: submissions = [], isLoading, isError, refetch } = useQuery({
    queryKey: ['/api/admin/pending-images'],
    queryFn: async () => {
      const response = await apiRequest('GET', '/api/admin/pending-images');
      const data = await response.json();
      return (data.items || data) as PendingSubmission[];
    }
  });

  // Approve mutation
  const approveMutation = useMutation({
    mutationFn: async ({ submissionId, overrideImageUrl, onlySide }: { submissionId: number; overrideImageUrl?: string; onlySide?: "front" | "back" }) => {
      return apiRequest('POST', `/api/admin/pending-images/${submissionId}/approve`, 
        overrideImageUrl ? { overrideImageUrl } : onlySide ? { onlySide } : undefined
      );
    },
    onSuccess: (_, vars) => {
      queryClient.invalidateQueries({ queryKey: ['/api/admin/pending-images'] });
      queryClient.invalidateQueries({ queryKey: ['/api/cards'] });
      // Clear override state for this submission
      setOverrideUrls(prev => { const n = { ...prev }; delete n[vars.submissionId]; return n; });
      setShowOverride(prev => { const n = { ...prev }; delete n[vars.submissionId]; return n; });
      toast({ 
        title: vars.onlySide ? `Approved ${vars.onlySide} only` : vars.overrideImageUrl ? "Approved with custom image!" : "Image approved!",
        description: vars.onlySide ? `The ${vars.onlySide === "front" ? "back" : "front"} was left unchanged.` : "The image has been added to the card database."
      });
    },
    onError: (error: any) => {
      toast({ 
        title: "Approval failed", 
        description: error.message,
        variant: "destructive" 
      });
    }
  });

  // Bulk approve mutation
  const bulkApproveMutation = useMutation({
    mutationFn: async ({ ids }: ReturnType<typeof imageApprovalBatch>) => {
      const response = await apiRequest('POST', '/api/admin/pending-images/bulk-approve', { ids });
      return (await response.json()) as { approved: number; failed: { id: number; reason: string }[] };
    },
    onSuccess: (data, batch) => {
      queryClient.invalidateQueries({ queryKey: ['/api/cards'] });
      // Leave failures in the queue for review, not at the head of every batch.
      setSelectedIds(new Set(batch.remaining));
      toast({
        title: `${data.approved} image${data.approved === 1 ? '' : 's'} approved`,
        description: data.failed.length > 0
          ? `${data.failed.length} could not be approved. Any still pending are unchecked for review.`
          : batch.remaining.length > 0
            ? `${batch.remaining.length} more selected. Approve the next batch when ready.`
            : "All selected images are now live on their cards.",
        variant: data.failed.length > 0 ? "destructive" : undefined,
      });
    },
    onError: (error: any) => {
      toast({ title: "Bulk approval failed", description: error.message, variant: "destructive" });
    },
    // Keep controls locked until the queue reflects any committed approvals,
    // including after a dropped response. Never automatically submit a batch.
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['/api/admin/pending-images'] }),
  });

  // Reject mutation
  const rejectMutation = useMutation({
    mutationFn: async ({ submissionId, reason }: { submissionId: number; reason: string }) => {
      return apiRequest('POST', `/api/admin/pending-images/${submissionId}/reject`, { rejectionReason: reason });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/admin/pending-images'] });
      toast({ 
        title: "Image rejected",
        description: "The submission was removed. No notification is sent to the submitter."
      });
    },
    onError: (error: any) => {
      toast({ 
        title: "Rejection failed", 
        description: error.message,
        variant: "destructive" 
      });
    }
  });

  const handleApprove = (submission: PendingSubmission) => {
    const override = overrideUrls[submission.id]?.trim();
    if (!canApproveImageReview(submission, override)) {
      toast({ title: "Replacement image required", description: "Use a valid HTTP or HTTPS replacement URL, or reject to resolve without changing the catalog.", variant: "destructive" });
      return;
    }
    approveMutation.mutate({ submissionId: submission.id, overrideImageUrl: override || undefined, onlySide: onlySides[submission.id] });
  };

  const handleReject = (submission: PendingSubmission) => {
    rejectMutation.mutate({ submissionId: submission.id, reason: '' });
  };

  const pendingSubmissions = submissions.filter(s => s.status === 'pending');
  const reviewedSubmissions = submissions.filter(s => s.status !== 'pending');
  const canBulk = (s: PendingSubmission) => !isWrongImageReport(s) && !onlySides[s.id] && !overrideUrls[s.id]?.trim();
  const bulkEligible = pendingSubmissions.filter(canBulk);
  const batch = imageApprovalBatch(bulkEligible, selectedIds);
  const reviewBusy = bulkApproveMutation.isPending || approveMutation.isPending || rejectMutation.isPending;

  const toggleSelected = (id: number) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const allSelected = bulkEligible.length > 0 && bulkEligible.every(s => selectedIds.has(s.id));

  const toggleSelectAll = () => {
    if (allSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(bulkEligible.map(s => s.id)));
    }
  };

  const handleBulkApprove = () => {
    if (reviewBusy || !batch.total) return;
    const scope = batch.remaining.length
      ? `the first ${batch.ids.length} of ${batch.total} selected images in the order shown`
      : `${batch.total} selected image${batch.total === 1 ? '' : 's'}`;
    if (window.confirm(`Approve ${scope}? They will go live on their cards immediately.`)) {
      bulkApproveMutation.mutate(batch);
    }
  };

  if (isLoading) {
    return (
      <div className="p-6">
        <div className="flex items-center justify-center h-64">
          <Loader2 className="w-8 h-8 animate-spin text-gray-400" />
        </div>
      </div>
    );
  }
  if (isError) return <div role="alert" className="p-6 space-y-3"><p>The image queue could not load. Refresh to check which images are still pending.</p><Button variant="outline" onClick={() => void refetch()}>Retry</Button></div>;

  return (
    <div className="p-3 sm:p-6 space-y-5 text-gray-900 [overflow-wrap:anywhere]">
      <div className="flex flex-wrap gap-2 items-center justify-between">
        <div>
          <h1 className="text-2xl font-bebas tracking-wide text-gray-900 dark:text-white">
            User Image Submissions
          </h1>
          <p className="text-gray-600 dark:text-gray-300">
            Review and approve community-contributed card images
          </p>
        </div>
        <div className="flex gap-2">
          <Badge variant="secondary" className="text-lg px-4 py-2">
            {pendingSubmissions.length} Pending
          </Badge>
        </div>
      </div>

      {/* Bulk actions toolbar */}
      {pendingSubmissions.length > 0 && (
        <div className="flex flex-wrap items-center gap-3 p-3 rounded-lg border bg-white dark:bg-gray-900">
          <label className="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300 cursor-pointer">
            <Checkbox
              checked={allSelected}
              onCheckedChange={toggleSelectAll}
              disabled={bulkEligible.length === 0 || reviewBusy}
              data-testid="checkbox-select-all"
            />
            Select all ({bulkEligible.length})
          </label>
          {batch.total > 0 && (
            <span role="status" className="text-sm text-gray-500 dark:text-gray-400">{batch.total} selected</span>
          )}
          <Button
            onClick={handleBulkApprove}
            disabled={batch.total === 0 || reviewBusy}
            className="bg-green-600 hover:bg-green-700 ml-auto"
            data-testid="button-bulk-approve"
          >
            {bulkApproveMutation.isPending ? (
              <Loader2 className="w-4 h-4 mr-2 animate-spin" />
            ) : (
              <CheckCircle className="w-4 h-4 mr-2" />
            )}
            {bulkApproveMutation.isPending ? "Approving…"
              : batch.remaining.length ? `Approve First ${batch.ids.length}`
              : batch.total ? `Approve Selected (${batch.total})` : "Approve Selected"}
          </Button>
        </div>
      )}
      {pendingSubmissions.some(isWrongImageReport) && <p className="text-sm text-gray-600 dark:text-gray-300">Wrong-image reports require individual review and are excluded from bulk approval. Reject resolves a report without changing the catalog.</p>}

      {/* Pending Submissions */}
      {pendingSubmissions.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-12">
            <CheckCircle className="w-16 h-16 text-green-500 mb-4" />
            <p className="text-lg font-medium text-gray-900 dark:text-white">All caught up!</p>
            <p className="text-sm text-gray-600 dark:text-gray-300">No pending image submissions to review</p>
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {pendingSubmissions.map((submission) => {
            const paired = !!(submission.frontImageUrl && submission.backImageUrl && !isWrongImageReport(submission));
            const only = onlySides[submission.id];
            const chooseSide = paired && !overrideUrls[submission.id]?.trim();
            const toggleSide = (side: "front" | "back") => {
              if (reviewBusy || !chooseSide) return;
              setOnlySides(prev => ({ ...prev, [submission.id]: prev[submission.id] ? undefined : side === "front" ? "back" : "front" }));
              setSelectedIds(prev => { const next = new Set(prev); next.delete(submission.id); return next; });
            };
            return (
            <Card key={submission.id} className="border-2 border-orange-200 bg-orange-50/50 dark:bg-orange-950/20" data-testid={`submission-${submission.id}`}>
              <CardHeader>
                <div className="flex flex-wrap gap-2 items-start justify-between">
                  <div className="flex min-w-0 items-start gap-3">
                    <Checkbox
                      checked={canBulk(submission) && selectedIds.has(submission.id)}
                      disabled={!canBulk(submission) || reviewBusy}
                      onCheckedChange={() => toggleSelected(submission.id)}
                      className="mt-1"
                      data-testid={`checkbox-select-${submission.id}`}
                    />
                    <div className="space-y-1">
                    <CardTitle className="text-lg text-gray-900 dark:text-white">
                      {submission.card.name} #{submission.card.cardNumber}
                    </CardTitle>
                    <p className="text-sm text-gray-600 dark:text-gray-300">
                      {submission.card.set.name} ({submission.card.set.year})
                    </p>
                    </div>
                  </div>
                  <div className="flex flex-col items-end gap-1">
                    <Badge className="bg-orange-500">Pending</Badge>
                    {isWrongImageReport(submission) && <Badge variant="outline">Wrong image · {imageReportReasonLabel(submission.reviewReason ?? submission.source.replace(/^wrong_image:/, ""))}</Badge>}
                    {submission.source === 'scan_to_add' && (
                      <Badge variant="outline" className="text-xs border-blue-300 text-blue-600 flex items-center gap-1">
                        <ScanLine className="w-3 h-3" /> Scan to Add
                      </Badge>
                    )}
                  </div>
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                {isWrongImageReport(submission) && <p className="text-sm" data-testid="report-review-reason">Report: {imageReportReasonLabel(submission.reviewReason ?? submission.source.replace(/^wrong_image:/, ""))}{!submission.frontImageUrl && " · No photo supplied. Provide a replacement URL to approve, or reject to resolve without a catalog change."}</p>}
                {/* Submitter Info */}
                <div className="flex items-center gap-3 p-3 bg-white dark:bg-gray-900 rounded-lg border">
                  <div className="w-10 h-10 rounded-full bg-marvel-red flex items-center justify-center text-white font-bold">
                    {(avatarUrl(submission.user.collectorAvatarKey) ?? normalizeTrustedAvatarUrl(submission.user.photoURL)) ? (
                      <img src={avatarUrl(submission.user.collectorAvatarKey) ?? normalizeTrustedAvatarUrl(submission.user.photoURL) ?? undefined} alt={submission.user.username} className="w-full h-full rounded-full object-cover" />
                    ) : (
                      <User className="w-5 h-5" />
                    )}
                  </div>
                  <div className="flex-1">
                    <p className="font-medium text-gray-900 dark:text-white"><a className="hover:underline" target="_blank" rel="noopener noreferrer" title="Open in Manage Users" href={`/admin/users?user=${submission.userId}`}>{submission.user.username}</a></p>
                    <p className="text-xs text-gray-500 dark:text-gray-400 flex items-center gap-1">
                      <Calendar className="w-3 h-3" />
                      {new Date(submission.createdAt).toLocaleDateString()}
                    </p>
                  </div>
                </div>

                {chooseSide && <p className="text-sm font-medium" aria-live="polite">
                  {only ? `Approve ${only} only. The ${only === "front" ? "back" : "front"} will stay unchanged. Tap either submitted photo to restore both.` : "Both sides selected. Tap a submitted photo to leave it out."}
                </p>}
                {/* Image Previews */}
                <div className="grid grid-cols-2 gap-4">
                  {/* Current Images */}
                  <div className="space-y-2">
                    <Label className="text-xs text-gray-600 dark:text-gray-300">Current Front</Label>
                    <div className="aspect-[2.5/3.5] rounded border bg-gray-100 dark:bg-gray-800 overflow-hidden">
                      {submission.card.frontImageUrl ? (
                        <img
                          src={convertGoogleDriveUrl(submission.card.frontImageUrl)}
                          alt="Current front"
                          className="w-full h-full object-contain"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-gray-400">
                          <AlertCircle className="w-8 h-8" />
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Submitted Front */}
                  <label className={`block space-y-2 ${chooseSide ? "cursor-pointer" : ""}`}>
                    {chooseSide && <input type="checkbox" className="peer sr-only" disabled={reviewBusy}
                      aria-label="Use submitted front" checked={only !== "back"} onChange={() => toggleSide("front")} />}
                    <span className="block text-xs font-medium">{only === "back" ? "Skipped" : chooseSide ? "✓ Submitted" : "Submitted"} Front</span>
                    <div className={`aspect-[2.5/3.5] rounded border-2 bg-gray-100 dark:bg-gray-800 overflow-hidden peer-focus-visible:ring-2 peer-focus-visible:ring-blue-500 ${only === "back" ? "opacity-50 border-gray-400" : "border-green-500"}`}>
                      {submission.frontImageUrl ? (
                        <img
                          src={submission.frontImageUrl}
                          alt="Submitted front"
                          className="w-full h-full object-contain"
                          data-testid="img-submitted-front"
                        />
                      ) : (
                        <div className="w-full h-full flex flex-col items-center justify-center gap-2 text-gray-400">
                          <AlertCircle className="w-8 h-8" /><span className="text-xs">No photo supplied</span>
                        </div>
                      )}
                    </div>
                  </label>

                  {/* Current Back */}
                  {submission.card.backImageUrl && (
                    <div className="space-y-2">
                      <Label className="text-xs text-gray-600 dark:text-gray-300">Current Back</Label>
                      <div className="aspect-[2.5/3.5] rounded border bg-gray-100 dark:bg-gray-800 overflow-hidden">
                        <img
                          src={convertGoogleDriveUrl(submission.card.backImageUrl)}
                          alt="Current back"
                          className="w-full h-full object-contain"
                        />
                      </div>
                    </div>
                  )}

                  {/* Submitted Back */}
                  {submission.backImageUrl && (
                    <label className={`col-start-2 block space-y-2 ${chooseSide ? "cursor-pointer" : ""}`}>
                    {chooseSide && <input type="checkbox" className="peer sr-only" disabled={reviewBusy}
                      aria-label="Use submitted back" checked={only !== "front"} onChange={() => toggleSide("back")} />}
                      <span className="block text-xs font-medium">{only === "front" ? "Skipped" : chooseSide ? "✓ Submitted" : "Submitted"} Back</span>
                      <div className={`aspect-[2.5/3.5] rounded border-2 bg-gray-100 dark:bg-gray-800 overflow-hidden peer-focus-visible:ring-2 peer-focus-visible:ring-blue-500 ${only === "front" ? "opacity-50 border-gray-400" : "border-green-500"}`}>
                        <img
                          src={submission.backImageUrl}
                          alt="Submitted back"
                          className="w-full h-full object-contain"
                          data-testid="img-submitted-back"
                        />
                      </div>
                    </label>
                  )}
                </div>

                {/* Override Image URL */}
                <div className="border rounded-lg overflow-hidden">
                  <button
                    type="button"
                    disabled={!!only || reviewBusy}
                    onClick={() => setShowOverride(prev => ({ ...prev, [submission.id]: !prev[submission.id] }))}
                    className="w-full flex flex-wrap gap-2 items-center justify-between px-3 py-2 bg-gray-50 dark:bg-gray-800 text-xs font-medium text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors"
                  >
                    <span className="flex items-center gap-1.5">
                      <Link2 className="w-3 h-3" />
                      Use a different image URL
                    </span>
                    {showOverride[submission.id] ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                  </button>
                  {showOverride[submission.id] && (
                    <div className="p-3 space-y-2 bg-white dark:bg-gray-900">
                      <Input
                        disabled={!!only || reviewBusy}
                        placeholder="Paste image URL here…"
                        value={overrideUrls[submission.id] || ""}
                        onChange={(e) => setOverrideUrls(prev => ({ ...prev, [submission.id]: e.target.value }))}
                        className="text-xs bg-white"
                      />
                      {overrideUrls[submission.id]?.trim() && (
                        <div className="flex gap-2 items-start">
                          <div className="w-16 h-20 flex-shrink-0 rounded border overflow-hidden bg-gray-100 dark:bg-gray-800">
                            <img
                              src={overrideUrls[submission.id]}
                              alt="Preview"
                              className="w-full h-full object-contain"
                              onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }}
                            />
                          </div>
                          <p className="text-xs text-gray-500 dark:text-gray-400 pt-1">
                            Clicking <strong>Approve</strong> below will use this URL instead of the submitted image.
                          </p>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Action Buttons */}
                <div className="flex gap-2 flex-wrap pt-2">
                  <Button
                    onClick={() => handleApprove(submission)}
                    disabled={reviewBusy || !canApproveImageReview(submission, overrideUrls[submission.id])}
                    className="flex-1 h-auto min-h-10 whitespace-normal bg-green-600 hover:bg-green-700"
                    data-testid="button-approve"
                  >
                    {approveMutation.isPending ? (
                      <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                    ) : (
                      <CheckCircle className="w-4 h-4 mr-2" />
                    )}
                    {only ? `Approve ${only} only` : overrideUrls[submission.id]?.trim() ? "Approve with Custom Image" : paired ? "Approve both" : "Approve"}
                  </Button>
                  <Button
                    onClick={() => handleReject(submission)}
                    disabled={reviewBusy}
                    variant="destructive"
                    className="flex-1 min-w-24"
                    data-testid="button-reject"
                  >
                    {rejectMutation.isPending ? (
                      <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                    ) : (
                      <XCircle className="w-4 h-4 mr-2" />
                    )}
                    Reject
                  </Button>
                </div>
              </CardContent>
            </Card>
            );
          })}
        </div>
      )}

      {/* Recently Reviewed */}
      {reviewedSubmissions.length > 0 && (
        <div className="space-y-4">
          <h2 className="text-xl font-semibold text-gray-900 dark:text-white">Recently Reviewed</h2>
          <div className="space-y-2">
            {reviewedSubmissions.slice(0, 10).map((submission) => (
              <Card key={submission.id} className={submission.status === 'approved' ? 'bg-green-50 dark:bg-green-950/20' : 'bg-red-50 dark:bg-red-950/20'}>
                <CardContent className="py-3">
                  <div className="flex flex-wrap gap-2 items-center justify-between">
                    <div className="flex-1">
                      <p className="font-medium text-gray-900 dark:text-white">
                        {submission.card.name} #{submission.card.cardNumber}
                      </p>
                      <p className="text-sm text-gray-600 dark:text-gray-300">
                        Submitted by <a href={`/admin/users?user=${submission.userId}`} target="_blank" rel="noopener noreferrer" className="hover:underline">{submission.user.username}</a>
                      </p>
                      {isWrongImageReport(submission) && <p className="text-xs text-gray-600 dark:text-gray-300">Wrong image · {imageReportReasonLabel(submission.reviewReason ?? submission.source.replace(/^wrong_image:/, ""))}{!submission.frontImageUrl && " · No photo supplied"}</p>}
                    </div>
                    <Badge className={submission.status === 'approved' ? 'bg-green-600' : 'bg-red-600'}>
                      {submission.status === 'approved' ? 'Approved' : 'Rejected'}
                    </Badge>
                  </div>
                  {submission.rejectionReason && (
                    <p className="text-sm text-red-600 dark:text-red-400 mt-2">
                      Reason: {submission.rejectionReason}
                    </p>
                  )}
                </CardContent>
              </Card>
            ))}
          </div>
        </div>
      )}

    </div>
  );
}
