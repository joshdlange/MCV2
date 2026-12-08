import { ShareLinkModal } from "./share-link-modal";

interface PcBinderShareModalProps {
  isOpen: boolean;
  onClose: () => void;
  binderId: number;
  binderName: string;
}

export function PcBinderShareModal({ isOpen, onClose, binderId, binderName }: PcBinderShareModalProps) {
  return (
    <ShareLinkModal
      isOpen={isOpen}
      onClose={onClose}
      config={{
        linkEndpoint: `/api/pc-binders/${binderId}/share-link`,
        queryKey: ["/api/pc-binders", String(binderId), "share-link"],
        shareClickPath: (token) => `/api/pc-share/${token}/share-click`,
        dialogTitle: "Share This PC Binder",
        description: (
          <>
            Create a shareable link for your <span className="font-semibold">{binderName}</span> PC
            binder. Anyone with the link can see the cards in it and which ones you own.
          </>
        ),
        headline: `BEHOLD my ${binderName} PC binder!`,
        nativeTitle: `My ${binderName} PC binder`,
        nativeButtonLabel: "Share Binder",
        nativeSharedToast: "Binder shared!",
        footerNote: "No prices or personal info are shown on shared pages. Your binder always shows your latest collection.",
      }}
    />
  );
}
