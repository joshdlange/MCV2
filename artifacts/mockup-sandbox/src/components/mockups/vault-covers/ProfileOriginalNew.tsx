import { useState } from "react";
import { ArrowLeft, Palette } from "lucide-react";
import { Button } from "@/components/ui/button";
import { VaultCoverBanner } from "./_x/VaultCoverBanner";
import { VaultCoverGallery } from "./_x/VaultCoverGallery";
import { setPreviewState } from "./_x/stubs";

setPreviewState(1, { selected: "original", galleryNew: true });

// Banner + header rendered with the real VaultCoverBanner; identity row is a simplified stand-in for the profile page.
export default function Preview() {
  const [open, setOpen] = useState(false);
  return (
    <div className="min-h-screen bg-gray-50">
      <VaultCoverBanner coverId={null} className="h-44 md:h-56">
        <div className="absolute top-4 left-4">
          <Button size="sm" className="bg-white/95 text-gray-900 hover:bg-white shadow-md font-semibold rounded-full px-4"><ArrowLeft className="w-4 h-4 mr-1" /> Back</Button>
        </div>
        <div className="absolute top-4 right-4">
          <Button size="sm" onClick={() => setOpen(true)} className="relative bg-black/60 hover:bg-black/75 text-white border border-white/40 backdrop-blur-sm shadow-md font-semibold rounded-full px-3">
            <Palette className="w-4 h-4 mr-1.5" /> Edit Cover
            <span className="absolute -top-2 -right-2 bg-yellow-400 text-yellow-950 text-[10px] font-black px-1.5 py-0.5 rounded-full shadow">NEW</span>
          </Button>
        </div>
      </VaultCoverBanner>
      <div className="max-w-4xl mx-auto px-4">
        <div className="relative -mt-16 md:-mt-20 flex items-end gap-4">
          <div className="relative w-28 h-28 md:w-36 md:h-36 rounded-full border-4 border-yellow-400 bg-zinc-800 shadow-lg" />
          <div className="pb-2"><p className="text-xl font-black text-gray-900">wolverinefan</p><p className="text-sm text-gray-500">@wolverinefan · LVL 1</p></div>
        </div>
        <div className="mt-6 h-24 rounded-xl bg-red-600" />
      </div>
      <VaultCoverGallery open={open} onOpenChange={setOpen} />
    </div>
  );
}
