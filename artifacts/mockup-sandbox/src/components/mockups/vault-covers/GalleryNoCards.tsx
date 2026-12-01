import { VaultCoverGallery } from "./_x/VaultCoverGallery";
import { setPreviewState } from "./_x/stubs";
setPreviewState(1, { hasCard: false });
export default function Preview() {
  return <div className="min-h-screen bg-gray-100"><VaultCoverGallery open onOpenChange={() => {}} /></div>;
}
