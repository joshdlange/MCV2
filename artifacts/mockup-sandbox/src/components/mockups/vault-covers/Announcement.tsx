import { useEffect } from "react";
import { VaultCoversAnnouncement } from "./_x/VaultCoversAnnouncement";
import { setPreviewState } from "./_x/stubs";
setPreviewState(15);
export default function Preview() {
  return <div className="min-h-screen bg-gray-100"><VaultCoversAnnouncement /></div>;
}
