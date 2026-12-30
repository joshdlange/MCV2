import { isDevScanVisualEnabled } from "./devScanVisual";
import { liveEnabled, lockCollector, qualify, requireReviewer } from "./picturePerfect";
import { and, eq, isNull } from "drizzle-orm";
import { adminAuditLogs, cards, pendingCardImages, users } from "../../shared/schema";
import { db } from "../db";
import { assertDevScanTelemetryDatabase } from "./devScanTelemetry";
import { prepareDevScanReference, saveDevScanReference } from "./devScanReferenceSave";
import { deleteImageAdminUpload, uploadImageAdminUrl } from "./imageMigration";

/** Actual DEV approval implementation: card, queue decision, vector and audit commit together. */
export async function approveDevCardImage(imageId: number, adminId: number, overrideUrl?: string | null) {
  assertDevScanTelemetryDatabase();
  return approvePhoto(imageId, adminId, "single", overrideUrl);
}

export async function approvePhoto(
  imageId: number,
  adminId: number,
  method: "single" | "bulk",
  overrideUrl?: string | null,
  onlySide?: unknown,
) {
  if (isDevScanVisualEnabled()) assertDevScanTelemetryDatabase();
  const [admin] = await db.select({ isAdmin: users.isAdmin }).from(users).where(eq(users.id, adminId));
  if (!admin?.isAdmin) throw Object.assign(new Error("Admin access required"), { statusCode: 403 });
  const [pending] = await db.select().from(pendingCardImages).where(eq(pendingCardImages.id, imageId));
  if (!pending || pending.status !== "pending")
    throw Object.assign(new Error("Image is not pending"), { statusCode: 409 });
  if (method === "bulk" && pending.source.startsWith("wrong_image:")) throw new Error("Review individually");
  if (onlySide !== undefined && (
    (onlySide !== "front" && onlySide !== "back") || method !== "single" || overrideUrl ||
    pending.source.startsWith("wrong_image:") || !pending.frontImageUrl || !pending.backImageUrl
  )) throw Object.assign(new Error("Choose a side only for a paired submission without an override."), { statusCode: 400 });
  const [card] = await db.select().from(cards).where(eq(cards.id, pending.cardId));
  if (!card) throw Object.assign(new Error("Card not found"), { statusCode: 404 });
  if (!overrideUrl && !pending.frontImageUrl && !pending.backImageUrl) {
    throw Object.assign(
      new Error(
        "This report has no photo. Supply a replacement image or reject the report without changing the image.",
      ),
      { statusCode: 400 },
    );
  }
  let imported: Awaited<ReturnType<typeof uploadImageAdminUrl>> | undefined;
  try {
    if (overrideUrl) imported = await uploadImageAdminUrl(overrideUrl, card.id, "front");
    const front = onlySide === "back" ? undefined : imported?.url ?? pending.frontImageUrl;
    const back = onlySide === "front" ? undefined : pending.backImageUrl;
    const updates = {
      ...(front ? { frontImageUrl: front } : {}),
      ...(back ? { backImageUrl: back } : {}),
    };
    const reference = await prepareDevScanReference(front ?? undefined);
    const reviewMethod = overrideUrl
      ? "override"
      : pending.source.startsWith("wrong_image:")
        ? "report"
        : method;
    const result = await db.transaction(async (tx) => {
      await lockCollector(tx, pending.userId);
      await requireReviewer(tx, adminId);
      const [locked] = await tx
        .select()
        .from(pendingCardImages)
        .where(eq(pendingCardImages.id, imageId))
        .for("update");
      if (
        locked?.status !== "pending" ||
        locked.cardId !== card.id ||
        locked.userId !== pending.userId ||
        locked.source !== pending.source ||
        locked.frontImageUrl !== pending.frontImageUrl ||
        locked.backImageUrl !== pending.backImageUrl
      )
        throw Object.assign(new Error("Already reviewed"), { statusCode: 409 });
      const [updated] = await tx
        .update(cards)
        .set(updates)
        .where(
          and(
            eq(cards.id, card.id),
            card.frontImageUrl !== null
              ? eq(cards.frontImageUrl, card.frontImageUrl)
              : isNull(cards.frontImageUrl),
            card.backImageUrl !== null
              ? eq(cards.backImageUrl, card.backImageUrl)
              : isNull(cards.backImageUrl),
          ),
        )
        .returning();
      if (!updated)
        throw Object.assign(new Error("Card changed during approval; reload it"), { statusCode: 409 });
      await saveDevScanReference(tx, card.id, reference);
      await tx
        .update(pendingCardImages)
        .set({ status: "approved", reviewMethod, reviewedBy: adminId, reviewedAt: new Date(),
          // Only accepted sides count as approved evidence for Picture Perfect.
          ...(onlySide === "back" && { frontImageUrl: null, frontDigest: null }),
          ...(onlySide === "front" && { backImageUrl: null, backDigest: null }),
        })
        .where(eq(pendingCardImages.id, imageId));
      await tx.insert(adminAuditLogs).values({
        adminUserId: adminId,
        actionType: "card_image_update",
        entityType: "card",
        entityId: card.id,
        entityName: `${card.name} #${card.cardNumber}`,
        notes: JSON.stringify({
          source: "photo_approval",
          reviewMethod,
          pendingImageId: imageId,
          sides: Object.keys(updates),
          // Preserve provenance without publishing the unused side or deleting its file.
          ...(onlySide === "back" && { skipped: { side: "front", url: locked.frontImageUrl, digest: locked.frontDigest } }),
          ...(onlySide === "front" && { skipped: { side: "back", url: locked.backImageUrl, digest: locked.backDigest } }),
        }),
      });
      return updated;
    });
    // After commit, a reward error must never remove an already-published image.
    imported = undefined;
    if (
      liveEnabled() &&
      reviewMethod === method &&
      pending.userId !== adminId &&
      ["manual_upload", "scan_to_add"].includes(pending.source)
    ) {
      await qualify(pending.userId, imageId).catch(() =>
        console.warn("[Picture] retry required", pending.userId, imageId),
      );
    }
    return result;
  } catch (error) {
    if (imported?.publicId) await deleteImageAdminUpload(imported.publicId);
    throw error;
  }
}
