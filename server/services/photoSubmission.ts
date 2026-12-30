import { manualImageOnlySlugs } from "./automaticImagePolicy";
import { createHash } from "node:crypto";
import sharp from "sharp";
import { eq, sql } from "drizzle-orm";
import { adminAuditLogs, cards, pendingCardImages, type InsertPendingCardImage } from "../../shared/schema";
import { db } from "../db";
import { prepareDevScanReference, saveDevScanReference } from "./devScanReferenceSave";
import { bypassEnabled, conflict, lockCollector } from "./picturePerfect";
import { canAutoApproveCardPhoto } from "./cardPhotoReviewPolicy";

export function digest(buffer: Buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}
export async function validatePhoto(file: Express.Multer.File) {
  try {
    const decoder = sharp(file.buffer, { limitInputPixels: 40_000_000 });
    const { format } = await decoder.metadata();
    if (
      !format ||
      !["png", "jpeg", "webp"].includes(format) ||
      file.mimetype.replace("image/jpg", "image/jpeg") !== `image/${format}`
    )
      return false;
    await decoder.resize(8, 8).raw().toBuffer();
    return true;
  } catch {
    return false;
  }
}

// Only invoked with a newly built server-side submission, never a queue ID. Expensive
// reference preparation happens outside the lock; the preliminary read grants nothing.
export async function submitPhoto(data: InsertPendingCardImage, scan = false) {
  const { userId, cardId, frontImageUrl: front, backImageUrl: back } = data;
  if (!["manual_upload", "scan_to_add"].includes(data.source || "") || (!front && !back))
    throw conflict("Invalid contribution", 400);
  const original = (await db.execute(sql`select is_admin,trusted_uploader from users where id=${userId}`))
    .rows[0];
  const candidate = original?.is_admin || (original?.trusted_uploader && bypassEnabled());
  let reference: Awaited<ReturnType<typeof prepareDevScanReference>> = null;
  let prepared = true;
  if (candidate) {
    try {
      reference = await prepareDevScanReference(front ?? undefined);
    } catch {
      prepared = false;
    } // never publish without a required reference; preserve for manual review
  }
  return db.transaction(async (tx) => {
    const u = await lockCollector(tx, userId);
    const response = (record: typeof pendingImage, skipsQueue: boolean) => {
      const { frontDigest, backDigest, reviewMethod, ...submission } = record;
      return { pendingImage: submission, skipsQueue };
    };
    // A lost HTTP response or concurrent submit must not double-queue or award
    // an identical photo. Lock and compare both sides, not just one digest.
    if (!scan && (data.frontDigest || data.backDigest)) {
      const [existing] = await tx.select().from(pendingCardImages).where(sql`
        user_id = ${userId} and card_id = ${cardId} and source = ${data.source}
        and front_image_url is not distinct from ${front ?? null}
        and back_image_url is not distinct from ${back ?? null}
        and front_digest is not distinct from ${data.frontDigest ?? null}
        and back_digest is not distinct from ${data.backDigest ?? null}
        and status = 'pending'`).limit(1);
      if (existing) return response(existing, false);
    }
    const [pendingImage] = await tx.insert(pendingCardImages).values(data).returning();
    const queued = response(pendingImage, false);
    const admin = !!u.is_admin;
    if (
      !prepared ||
      !candidate ||
      !canAutoApproveCardPhoto({ isAdmin: admin, trustedUploader: !!u.trusted_uploader }, bypassEnabled())
    )
      return queued;
    const [card] = await tx.select().from(cards).where(eq(cards.id, cardId)).for("no key update");
    if (!card || card.archivedAt) return queued;
    if (!admin) {
      if (
        (front && (card.frontImageUrl || !data.frontDigest)) ||
        (back && (card.backImageUrl || !data.backDigest))
      )
        return queued;
      const allowed =
        await tx.execute(sql`select 1 from card_sets where id=${card.setId} and is_active and archived_at is null
        and slug not in (${sql.join(
          manualImageOnlySlugs.map((slug) => sql`${slug}`),
          sql`, `,
        )}) for share`);
      if (!allowed.rows.length || (data.frontDigest && data.frontDigest === data.backDigest)) return queued;
      if (
        scan &&
        !(
          await tx.execute(
            sql`select 1 from scan_uploads where user_id=${userId} and image_url=${front} and top_match_card_id=${cardId} limit 1`,
          )
        ).rows.length
      )
        return queued;
      const duplicate =
        await tx.execute(sql`select 1 from pending_card_images where user_id=${userId} and id<>${pendingImage.id}
        and (front_digest in (${data.frontDigest ?? null},${data.backDigest ?? null})
          or back_digest in (${data.frontDigest ?? null},${data.backDigest ?? null}) or front_image_url=${front ?? null}) limit 1`);
      if (duplicate.rows.length) return queued;
    }
    const updates = { ...(front ? { frontImageUrl: front } : {}), ...(back ? { backImageUrl: back } : {}) };
    await tx.update(cards).set(updates).where(eq(cards.id, cardId));
    await saveDevScanReference(tx, cardId, reference);
    const [approved] = await tx
      .update(pendingCardImages)
      .set({
        status: "approved",
        reviewedBy: userId,
        reviewedAt: new Date(),
        reviewMethod: admin ? "admin_auto" : "automatic",
      })
      .where(eq(pendingCardImages.id, pendingImage.id))
      .returning();
    if (front && !scan && admin)
      await tx.execute(
        sql`update card_sets set image_url=${front} where id=${card.setId} and coalesce(image_url,'')=''`,
      );
    await tx
      .insert(adminAuditLogs)
      .values({
        adminUserId: admin ? userId : null,
        actionType: "photo_auto",
        entityType: "card",
        entityId: cardId,
        notes: JSON.stringify({ userId, pendingImageId: approved.id, sides: Object.keys(updates) }),
      });
    return response(approved, true);
  });
}
