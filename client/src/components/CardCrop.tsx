import { suggestCardFrame } from "@/lib/suggestCardFrame";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Loader2, RotateCw } from "lucide-react";
import { cardCropRatio, cropForCard, moveCrop, resizeCrop, type CardOrientation, type CardCropFormat, type CropRect } from "@/lib/cardCrop";
import { encodePhotoCrop, photoRegion } from "@/lib/photoCrop";
import { scanFailureMessage } from "@/lib/scanRecovery";
import { prepareScanImage, scanCanvasBlob } from "@/lib/scanImage";

type OrientedImage = { canvas: HTMLCanvasElement; url: string };

export function CardCrop({
  file,
  onConfirm,
  onCancel,
  side = "front",
  format = "legacy",
  onSearchInstead,
  onDecodeError,
  uploadGuide = false,
}: {
  file: File;
  onConfirm: (cropped: File, preview: string) => void;
  onCancel: () => void;
  side?: "front" | "back";
  format?: CardCropFormat;
  onSearchInstead?: () => void;
  onDecodeError?: () => void;
  uploadGuide?: boolean;
}) {
  const [image, setImage] = useState<OrientedImage | null>(null);
  const [crop, setCrop] = useState<CropRect | null>(null);
  const [rotation, setRotation] = useState(0);
  const [orientation, setOrientation] = useState<CardOrientation>("portrait");
  const [error, setError] = useState("");
  const [source, setSource] = useState<{blob: Blob; width: number; height: number} | null>(null);
  const [suggested, setSuggested] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [retry, setRetry] = useState(0);
  const displayRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ x: number; y: number; crop: CropRect } | null>(null);
  const activeRef = useRef(true);
  const onDecodeErrorRef = useRef(onDecodeError);
  onDecodeErrorRef.current = onDecodeError;

  useEffect(() => {
    activeRef.current = true;
    return () => { activeRef.current = false; };
  }, []);

  useEffect(() => {
    let active = true;
    setImage(null);
    setSource(null);
    setCrop(null);
    if (format === "visual-v1") {
      setError("");
      let prepared: HTMLCanvasElement | null = null;
      let preview: string | null = null;
      void (async () => {
        try {
          prepared = await prepareScanImage(file, rotation, {
            onSource: (blob, width, height) => { if (active) setSource({blob, width, height}); },
          });
          if (!active) { prepared.width = prepared.height = 0; return; }
          const blob = await scanCanvasBlob(prepared);
          if (!active) { prepared.width = prepared.height = 0; return; }
          preview = URL.createObjectURL(blob);
          setImage({ canvas: prepared, url: preview });
          const suggestion = uploadGuide ? suggestCardFrame(
            prepared.getContext("2d")!.getImageData(0, 0, prepared.width, prepared.height).data,
            prepared.width, prepared.height,
          ) : null;
          setSuggested(!!suggestion);
          if (suggestion) setOrientation(suggestion.orientation);
          setCrop(suggestion?.crop ?? cropForCard(prepared.width, prepared.height, uploadGuide ? 1 : 0.9, orientation, format));
        } catch (error) {
          if (active) {
            setError(scanFailureMessage(error));
            onDecodeErrorRef.current?.();
          }
        }
      })();
      return () => {
        active = false;
        if (preview) URL.revokeObjectURL(preview);
        if (prepared) prepared.width = prepared.height = 0;
      };
    }
    const sourceUrl = URL.createObjectURL(file);
    const source = new Image();
    source.onload = () => {
      if (!active) return;
      if (!source.naturalWidth || !source.naturalHeight) {
        setError("This image has no usable pixels. Please choose another photo.");
        return;
      }
      // Orient the pixels before positioning the crop. The same canvas is used to
      // render the final upload, so the preview rectangle cannot include the background.
      const sideways = rotation % 180 !== 0;
      const maxSide = Math.max(source.naturalWidth, source.naturalHeight);
      const factor = Math.min(1, 2400 / maxSide);
      const w = Math.round(source.naturalWidth * factor);
      const h = Math.round(source.naturalHeight * factor);
      const canvas = document.createElement("canvas");
      canvas.width = sideways ? h : w;
      canvas.height = sideways ? w : h;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        setError("Your browser could not prepare the image. Please try another photo.");
        return;
      }
      ctx.translate(canvas.width / 2, canvas.height / 2);
      ctx.rotate(rotation * Math.PI / 180);
      ctx.drawImage(source, -w / 2, -h / 2, w, h);
      setImage({ canvas, url: canvas.toDataURL("image/jpeg", 0.88) });
      setCrop(cropForCard(canvas.width, canvas.height, uploadGuide ? 1 : 0.9, orientation, format));
      setError("");
    };
    source.onerror = () => {
      if (active) setError("Could not open this image. Please choose a JPEG, PNG, or WebP photo.");
    };
    source.src = sourceUrl;
    return () => {
      active = false;
      URL.revokeObjectURL(sourceUrl);
    };
  }, [file, rotation, format, retry, uploadGuide]);

  function changeOrientation(next: CardOrientation) {
    setSuggested(false);
    setOrientation(next);
    if (image) setCrop(cropForCard(image.canvas.width, image.canvas.height, uploadGuide ? 1 : 0.9, next, format));
  }

  function onPointerMove(event: React.PointerEvent<HTMLDivElement>) {
    if (!dragRef.current || !image || !displayRef.current) return;
    const bounds = displayRef.current.getBoundingClientRect();
    setSuggested(false);
    setCrop(moveCrop(dragRef.current.crop,
      (event.clientX - dragRef.current.x) * image.canvas.width / bounds.width,
      (event.clientY - dragRef.current.y) * image.canvas.height / bounds.height,
      image.canvas.width, image.canvas.height));
  }

  function confirm() {
    if (!image || !crop || processing) return;
    if (format === "visual-v1") {
      setProcessing(true);
      setError("");
      void (async () => {
        try {
          if (!source) throw new Error("The original photo isn't ready.");
          const blob = await encodePhotoCrop(source.blob, image.canvas, crop, rotation);
          if (!activeRef.current) return;
          onConfirm(new File([blob], "card-scan.jpg", { type: "image/jpeg" }), URL.createObjectURL(blob));
        } catch (error) {
          if (activeRef.current) setError(scanFailureMessage(error));
        } finally {
          if (activeRef.current) setProcessing(false);
        }
      })();
      return;
    }
    setProcessing(true);
    const output = document.createElement("canvas");
    // Avoid upscaling a small image; output uses the same ratio as the frame.
    output.width = Math.max(2, Math.round(crop.width));
    output.height = Math.max(2, Math.round(output.width / cardCropRatio(orientation, format)));
    const ctx = output.getContext("2d");
    if (!ctx) {
      setError("Could not crop this image. Please try again.");
      setProcessing(false);
      return;
    }
    ctx.drawImage(image.canvas, crop.x, crop.y, crop.width, crop.height,
      0, 0, output.width, output.height);
    output.toBlob((blob) => {
      if (!activeRef.current) return;
      setProcessing(false);
      if (!blob) {
        setError("Could not save the cropped image. Please try again.");
        return;
      }
      onConfirm(new File([blob], "card-scan.jpg", { type: "image/jpeg" }), URL.createObjectURL(blob));
    }, "image/jpeg", 0.88);
  }

  const region = image && crop && source ? photoRegion(source, image.canvas, crop, rotation) : null;
  return (
    <div className="space-y-4">
      <div>
        <h2 className="font-semibold text-gray-900 dark:text-white">Crop your card {side}</h2>
        <p className="text-sm text-gray-500 dark:text-gray-300">{uploadGuide
          ? suggested ? "Check the suggested crop. Keep every corner and the full border inside. Drag or resize to adjust." : "Drag and resize the frame to all four corners. Keep the full border and card number inside."
          : `Drag the frame over the ${side} of one card. Keep visible background outside the frame. Rotate if needed.`}</p>
      </div>
      {error && (
        <div role="alert" className="space-y-2">
          <p className="text-sm text-red-600">{error}</p>
          {format === "visual-v1" && (
            <>
              <p className="text-sm text-gray-500">Your selected photo is still here.</p>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" type="button" disabled={processing} onClick={() => {
                  setError("");
                  if (image && crop) confirm();
                  else setRetry((value) => value + 1);
                }}>Try again</Button>
                {onSearchInstead && <Button variant="outline" type="button" onClick={onSearchInstead}>Search instead</Button>}
              </div>
            </>
          )}
        </div>
      )}
      {!image && !error && <Loader2 className="animate-spin text-red-500 mx-auto" />}
      {image && crop && (
        <>
          <div
            ref={displayRef}
            className="relative mx-auto max-w-full select-none touch-none overflow-hidden"
            style={{ width: "fit-content" }}
            onPointerMove={onPointerMove}
            onPointerUp={(e) => { dragRef.current = null; e.currentTarget.releasePointerCapture(e.pointerId); }}
            onPointerCancel={() => { dragRef.current = null; }}
          >
            <img src={image.url} alt="Photo to crop" className={`block max-w-full w-auto h-auto ${uploadGuide ? "max-h-[43dvh]" : "max-h-[55vh]"}`} draggable={false} />
            <div
              aria-label="Drag to position card crop"
              role="slider"
              tabIndex={0}
              aria-valuetext={`Crop at ${Math.round(crop.x / image.canvas.width * 100)}% from left, ${Math.round(crop.y / image.canvas.height * 100)}% from top`}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(crop.x / Math.max(1, image.canvas.width - crop.width) * 100)}
              onKeyDown={(event) => {
                const steps: Record<string, [number, number]> = {
                  ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1],
                };
                const direction = steps[event.key];
                if (!direction) return;
                event.preventDefault();
                const step = event.shiftKey ? 0.05 : 0.01;
                setCrop(moveCrop(crop, direction[0] * image.canvas.width * step,
                  direction[1] * image.canvas.height * step, image.canvas.width, image.canvas.height));
              }}
              className="absolute border-2 border-white shadow-[0_0_0_9999px_rgba(0,0,0,0.55)] cursor-move"
              style={{
                left: `${crop.x / image.canvas.width * 100}%`,
                top: `${crop.y / image.canvas.height * 100}%`,
                width: `${crop.width / image.canvas.width * 100}%`,
                height: `${crop.height / image.canvas.height * 100}%`,
              }}
              onPointerDown={(e) => {
                e.currentTarget.parentElement?.setPointerCapture(e.pointerId);
                dragRef.current = { x: e.clientX, y: e.clientY, crop };
              }}
            >
              <div className="absolute inset-0 border border-dashed border-white/60 pointer-events-none" />
              {uploadGuide && ['top-0 left-0 border-t-4 border-l-4', 'top-0 right-0 border-t-4 border-r-4',
                'bottom-0 left-0 border-b-4 border-l-4', 'bottom-0 right-0 border-b-4 border-r-4'].map(edges =>
                <span key={edges} aria-hidden className={`pointer-events-none absolute w-5 h-5 border-yellow-300 drop-shadow-md ${edges}`} />)}
            </div>
          </div>
          <label className="block text-sm text-gray-600 dark:text-gray-300">
            Frame size
            <input
              type="range" min="30" max="100" step="1"
              value={Math.round(crop.width / Math.min(image.canvas.width, image.canvas.height * cardCropRatio(orientation, format)) * 100)}
              onChange={(e) => { setSuggested(false); setCrop(resizeCrop(crop, image.canvas.width, image.canvas.height, Number(e.target.value) / 100, orientation, format)); }}
              className="w-full accent-red-600"
            />
          </label>
          {region?.small && <p role="status" className="text-sm font-medium text-amber-800 dark:text-amber-300">
            Low resolution ({region.output.width} × {region.output.height}). Fine print may look blurry. For a sharper image, retake the photo closer to the card.
          </p>}
        </>
      )}
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" type="button" disabled={processing} onClick={() => setRotation((r) => (r + 90) % 360)}>
          <RotateCw className="w-4 h-4 mr-1" /> Rotate
        </Button>
        <Button variant="outline" type="button" disabled={processing} onClick={() => changeOrientation(orientation === "portrait" ? "landscape" : "portrait")}>
          {orientation === "portrait"
            ? `Landscape ${format === "visual-v1" ? "7:5" : "3:2"}`
            : `Portrait ${format === "visual-v1" ? "5:7" : "2:3"}`}
        </Button>
        <Button variant="outline" type="button" onClick={onCancel}>Cancel</Button>
        <Button type="button" className="flex-1 min-w-32 bg-red-600 hover:bg-red-700" onClick={confirm} disabled={!image || processing}>
          {processing ? "Cropping…" : `Use ${side} crop`}
        </Button>
      </div>
    </div>
  );
}