import { VaultCoverGallery } from "./_x/VaultCoverGallery";
import { setPreviewState } from "./_x/stubs";
setPreviewState(7, { selected: "color-royal-purple" });
export default function Preview() {
  return <div className="min-h-screen bg-gray-100"><VaultCoverGallery open onOpenChange={() => {}} /></div>;
}
