import { useState, type ReactNode } from "react";
import { recordDashboardOutcome } from "@/lib/dashboardAnalytics";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import {
  Share2,
  Copy,
  RefreshCw,
  XCircle,
  ExternalLink,
  Check,
  Loader2,
} from "lucide-react";
import { SiFacebook, SiX, SiReddit, SiInstagram } from "react-icons/si";

// Shared share-link modal used by PC Binder sharing and Wishlist sharing.
// Each caller supplies its endpoints and wording; the behavior (create,
// copy, native/social share, regenerate, revoke, view/share counters) is
// identical for every share surface.
export interface ShareLinkModalConfig {
  /** Owner endpoint: GET current link, POST create, DELETE revoke; POST {linkEndpoint}/regenerate */
  linkEndpoint: string;
  queryKey: readonly unknown[];
  /** Public share-tap counter endpoint for a token */
  shareClickPath: (token: string) => string;
  dialogTitle: string;
  description: ReactNode;
  /** e.g. "BEHOLD my Spider-Man PC binder!" */
  headline: string;
  nativeTitle: string;
  nativeButtonLabel: string;
  nativeSharedToast: string;
  footerNote: string;
}

interface ShareLinkModalProps {
  isOpen: boolean;
  onClose: () => void;
  config: ShareLinkModalConfig;
}

export function ShareLinkModal({ isOpen, onClose, config }: ShareLinkModalProps) {
  const [copied, setCopied] = useState(false);
  const [showRegenerateConfirm, setShowRegenerateConfirm] = useState(false);
  const [showRevokeConfirm, setShowRevokeConfirm] = useState(false);
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const shareLinkKey = config.queryKey as unknown[];
  const { linkEndpoint, headline } = config;

  const { data: shareLinkData, isLoading } = useQuery<{ shareLink: { token: string; url: string; id: number; createdAt: string; viewCount?: number; shareCount?: number } | null }>({
    queryKey: shareLinkKey,
    queryFn: async () => {
      const res = await apiRequest("GET", linkEndpoint);
      return res.json();
    },
    enabled: isOpen,
  });

  const createMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", linkEndpoint);
      return res.json();
    },
    onSuccess: async (data) => {
      queryClient.invalidateQueries({ queryKey: shareLinkKey });
      const url = data?.url;
      if (url) {
        try {
          await navigator.clipboard.writeText(url);
          setCopied(true);
          setTimeout(() => setCopied(false), 2000);
          toast({ title: "Share link created and copied!" });
        } catch {
          toast({ title: "Share link created" });
        }
      } else {
        toast({ title: "Share link created" });
      }
    },
    onError: () => {
      toast({ title: "Failed to create share link", variant: "destructive" });
    },
  });

  const regenerateMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", `${linkEndpoint}/regenerate`);
      return res.json();
    },
    onSuccess: async (data) => {
      queryClient.invalidateQueries({ queryKey: shareLinkKey });
      setShowRegenerateConfirm(false);
      const url = data?.url;
      if (url) {
        try {
          await navigator.clipboard.writeText(url);
          setCopied(true);
          setTimeout(() => setCopied(false), 2000);
          toast({ title: "New link generated and copied!" });
        } catch {
          toast({ title: "New share link generated. The old link no longer works." });
        }
      }
    },
    onError: () => {
      toast({ title: "Failed to regenerate link", variant: "destructive" });
    },
  });

  const revokeMutation = useMutation({
    mutationFn: async () => {
      await apiRequest("DELETE", linkEndpoint);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: shareLinkKey });
      setShowRevokeConfirm(false);
      toast({ title: "Share link revoked. The page is no longer accessible." });
    },
    onError: () => {
      toast({ title: "Failed to revoke link", variant: "destructive" });
    },
  });

  const shareLink = shareLinkData?.shareLink;
  const shareUrl = shareLink?.url || "";

  // Analytics: count every share-button tap (fire-and-forget, never blocks UX)
  const recordShare = () => {
    if (!shareLink?.token) return;
    fetch(config.shareClickPath(shareLink.token), { method: "POST" }).catch(() => {});
    recordDashboardOutcome("share_completed");
  };

  const buildShareMessage = () =>
    `${headline} ${shareUrl}\n\nTrack your collection and its value at marvelcardvault.com`;

  // Native share (iOS/mobile browsers). Android WebView generally lacks
  // navigator.share, so the button only renders when it's available —
  // copy-link below is the universal fallback.
  const canNativeShare = typeof navigator !== "undefined" && typeof navigator.share === "function";

  const handleNativeShare = async () => {
    recordShare();
    try {
      await navigator.share({
        title: config.nativeTitle,
        text: `${headline} Track your collection and its value at marvelcardvault.com`,
        url: shareUrl,
      });
      toast({ title: config.nativeSharedToast });
    } catch (err: any) {
      if (err?.name === "AbortError") return;
      toast({ title: "Couldn't open share menu — try Copy instead", variant: "destructive" });
    }
  };

  const handleCopy = async () => {
    recordShare();
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
      toast({ title: "Link copied to clipboard!" });
    } catch {
      toast({ title: "Failed to copy", variant: "destructive" });
    }
  };

  const handleFacebookShare = () => {
    recordShare();
    window.open(
      `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(shareUrl)}&quote=${encodeURIComponent(`${headline}\n\nTrack your collection and its value at marvelcardvault.com`)}`,
      "_blank",
      "noopener,noreferrer,width=600,height=400"
    );
  };

  const handleTwitterShare = () => {
    recordShare();
    const tweetText = `${headline}\n\nTrack your collection and its value at marvelcardvault.com`;
    window.open(
      `https://twitter.com/intent/tweet?text=${encodeURIComponent(tweetText)}&url=${encodeURIComponent(shareUrl)}`,
      "_blank",
      "noopener,noreferrer,width=600,height=400"
    );
  };

  const handleRedditShare = () => {
    recordShare();
    window.open(
      `https://www.reddit.com/submit?url=${encodeURIComponent(shareUrl)}&title=${encodeURIComponent(headline)}`,
      "_blank",
      "noopener,noreferrer"
    );
  };

  const handleInstagramShare = async () => {
    recordShare();
    try {
      await navigator.clipboard.writeText(buildShareMessage());
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
      toast({ title: "Share message copied for Instagram!" });
      window.open("https://www.instagram.com/", "_blank", "noopener,noreferrer");
    } catch {
      toast({ title: "Failed to copy link", variant: "destructive" });
    }
  };

  const handlePreview = () => {
    window.open(shareUrl, "_blank", "noopener,noreferrer");
  };

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Share2 className="w-5 h-5 text-red-600" />
            {config.dialogTitle}
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-4">
          <p className="text-sm text-gray-600">
            {config.description}
          </p>

          {isLoading ? (
            <div className="flex items-center justify-center py-8">
              <Loader2 className="w-6 h-6 animate-spin text-gray-400" />
            </div>
          ) : !shareLink ? (
            <Button
              onClick={() => createMutation.mutate()}
              disabled={createMutation.isPending}
              className="w-full bg-red-600 hover:bg-red-700"
            >
              {createMutation.isPending ? (
                <Loader2 className="w-4 h-4 animate-spin mr-2" />
              ) : (
                <Share2 className="w-4 h-4 mr-2" />
              )}
              Create Share Link
            </Button>
          ) : (
            <>
              {/* Link analytics — visible to the link owner */}
              <div className="flex items-center justify-center gap-6 rounded-lg border border-gray-200 bg-gray-50 py-2.5" data-testid="share-link-stats">
                <div className="text-center">
                  <p className="text-lg font-bold text-gray-900 leading-none">{shareLink.viewCount ?? 0}</p>
                  <p className="text-[11px] text-gray-500 mt-0.5">Link views</p>
                </div>
                <div className="w-px h-8 bg-gray-200" />
                <div className="text-center">
                  <p className="text-lg font-bold text-gray-900 leading-none">{shareLink.shareCount ?? 0}</p>
                  <p className="text-[11px] text-gray-500 mt-0.5">Times shared</p>
                </div>
              </div>

              {canNativeShare && (
                <Button
                  onClick={handleNativeShare}
                  className="w-full bg-red-600 hover:bg-red-700 text-white"
                >
                  <Share2 className="w-4 h-4 mr-2" />
                  {config.nativeButtonLabel}
                </Button>
              )}

              <div className="flex gap-2">
                <Input
                  value={shareUrl}
                  readOnly
                  className="flex-1 bg-white text-gray-800 text-xs"
                  onClick={(e) => (e.target as HTMLInputElement).select()}
                />
                <Button
                  size="sm"
                  variant="outline"
                  onClick={handleCopy}
                  className="shrink-0"
                >
                  {copied ? <Check className="w-4 h-4 text-green-600" /> : <Copy className="w-4 h-4" />}
                </Button>
              </div>

              <div>
                <p className="text-xs text-gray-500 text-center mb-2">Share on social media</p>
                <div className="flex items-center justify-center gap-3">
                  <button
                    onClick={handleFacebookShare}
                    className="w-10 h-10 rounded-full bg-[#1877F2] hover:bg-[#1565C0] text-white flex items-center justify-center transition-colors"
                    title="Share on Facebook"
                  >
                    <SiFacebook className="w-5 h-5" />
                  </button>
                  <button
                    onClick={handleTwitterShare}
                    className="w-10 h-10 rounded-full bg-black hover:bg-gray-800 text-white flex items-center justify-center transition-colors"
                    title="Share on X"
                  >
                    <SiX className="w-4 h-4" />
                  </button>
                  <button
                    onClick={handleRedditShare}
                    className="w-10 h-10 rounded-full bg-[#FF4500] hover:bg-[#E03D00] text-white flex items-center justify-center transition-colors"
                    title="Share on Reddit"
                  >
                    <SiReddit className="w-5 h-5" />
                  </button>
                  <button
                    onClick={handleInstagramShare}
                    className="w-10 h-10 rounded-full bg-gradient-to-br from-[#833AB4] via-[#FD1D1D] to-[#F77737] hover:opacity-90 text-white flex items-center justify-center transition-colors"
                    title="Copy link & open Instagram"
                  >
                    <SiInstagram className="w-5 h-5" />
                  </button>
                </div>
              </div>

              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={handlePreview}
                  className="flex-1"
                >
                  <ExternalLink className="w-4 h-4 mr-1" />
                  Preview
                </Button>
                {!showRegenerateConfirm ? (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setShowRegenerateConfirm(true)}
                    className="flex-1"
                  >
                    <RefreshCw className="w-4 h-4 mr-1" />
                    New Link
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    variant="destructive"
                    onClick={() => regenerateMutation.mutate()}
                    disabled={regenerateMutation.isPending}
                    className="flex-1"
                  >
                    {regenerateMutation.isPending ? <Loader2 className="w-4 h-4 animate-spin mr-1" /> : null}
                    Confirm
                  </Button>
                )}
                {!showRevokeConfirm ? (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setShowRevokeConfirm(true)}
                    className="flex-1 text-red-600 hover:text-red-700"
                  >
                    <XCircle className="w-4 h-4 mr-1" />
                    Revoke
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    variant="destructive"
                    onClick={() => revokeMutation.mutate()}
                    disabled={revokeMutation.isPending}
                    className="flex-1"
                  >
                    {revokeMutation.isPending ? <Loader2 className="w-4 h-4 animate-spin mr-1" /> : null}
                    Confirm
                  </Button>
                )}
              </div>

              {(showRegenerateConfirm || showRevokeConfirm) && (
                <p className="text-xs text-amber-600 text-center">
                  {showRegenerateConfirm
                    ? "This will create a new link. The old link will stop working."
                    : "This will turn off sharing. The link will no longer be accessible."}
                </p>
              )}
            </>
          )}

          <p className="text-xs text-gray-400 text-center">
            {config.footerNote}
          </p>
        </div>
      </DialogContent>
    </Dialog>
  );
}
