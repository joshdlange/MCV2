import { ShareLinkModal } from "./share-link-modal";

interface WishlistShareModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export function WishlistShareModal({ isOpen, onClose }: WishlistShareModalProps) {
  return (
    <ShareLinkModal
      isOpen={isOpen}
      onClose={onClose}
      config={{
        linkEndpoint: "/api/wishlist-share-link",
        queryKey: ["/api/wishlist-share-link"],
        shareClickPath: (token) => `/api/wishlist-share/${token}/share-click`,
        dialogTitle: "Share My Wishlist",
        description: (
          <>
            Create a shareable link for your <span className="font-semibold">Wishlist</span>.
            Anyone with the link can see the cards you're hunting for.
          </>
        ),
        headline: "BEHOLD my MCV Wishlist!",
        nativeTitle: "My MCV Wishlist",
        nativeButtonLabel: "Share Wishlist",
        nativeSharedToast: "Wishlist shared!",
        footerNote: "No prices or personal info are shown on shared pages. Your shared Wishlist always shows your latest cards.",
      }}
    />
  );
}
