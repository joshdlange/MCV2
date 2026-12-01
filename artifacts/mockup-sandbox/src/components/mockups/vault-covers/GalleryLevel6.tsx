import { VaultCoverGallery } from "./_x/VaultCoverGallery";
import { setPreviewState } from "./_x/stubs";
setPreviewState(6, { selected: "inferno" });
export default function Preview() {
  return <div className="min-h-screen bg-gray-100"><VaultCoverGallery open onOpenChange={() => {}} highlightId="inferno" /></div>;
}
