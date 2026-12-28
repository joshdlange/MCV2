import { useRef, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { Download, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";

const browserHelp =
  "Open app.marvelcardvault.com in Safari or Chrome, sign in, and choose Export Binder in this binder.";

export function ExportBinder({ binderId, empty }: { binderId: number; empty: boolean }) {
  const { toast } = useToast();
  const busy = useRef(false);
  const [pending, setPending] = useState(false);

  async function download() {
    if (busy.current) return;
    if (empty) return toast({ title: "This binder is empty", description: "Add a card before exporting." });
    const native = Capacitor.isNativePlatform();
    if (native && (!navigator.canShare || !navigator.share)) {
      return toast({ title: "Export on the web", description: browserHelp });
    }
    busy.current = true;
    setPending(true);
    try {
      const response = await apiRequest("POST", `/api/pc-binders/${binderId}/export`);
      const name = response.headers
        .get("Content-Disposition")
        ?.match(/^attachment; filename="(MCV - [\w -]+\.csv)"$/)?.[1];
      if (!name || !response.headers.get("Content-Type")?.startsWith("text/csv"))
        throw new Error("Invalid file");
      const blob = await response.blob();
      if (native) {
        const files = [new File([blob], name, { type: "text/csv" })];
        if (!navigator.canShare({ files }))
          return toast({ title: "Export on the web", description: browserHelp });
        await navigator.share({ files });
        toast({ title: "Binder CSV sent to the share sheet" });
      } else {
        const link = document.createElement("a");
        link.href = URL.createObjectURL(blob);
        link.download = name;
        document.body.appendChild(link);
        try {
          link.click();
        } finally {
          link.remove();
          setTimeout(() => URL.revokeObjectURL(link.href), 60000);
        }
        toast({
          title: "Binder CSV ready",
          description: "Check your downloads for this binder’s saved cards.",
        });
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      const message = error instanceof Error ? error.message : "";
      const description = message.startsWith("401:")
        ? "Sign in again to export this binder."
        : /^(403|404|409|429): /.test(message)
          ? message.slice(5)
          : native
            ? browserHelp
            : "Please try again. If this continues, refresh the page.";
      toast({
        title: message.startsWith("429:") ? "Export limit reached" : "Could not export binder",
        description,
        variant: "destructive",
      });
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  return (
    <Button
      variant="outline"
      disabled={pending}
      aria-busy={pending}
      onClick={download}
      title="Export all saved cards in this binder only as CSV"
      data-testid="button-export-binder"
    >
      {pending ? <Loader2 className="animate-spin" /> : <Download />}
      {pending ? "Exporting…" : "Export Binder"}
    </Button>
  );
}
