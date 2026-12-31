import { eq, sql } from "drizzle-orm";
import { db } from "../db";
import { mainSets, cardSets, cards, upcomingSets } from "../../shared/schema";
import { catalogSlug, validateChecklist } from "../../shared/upcomingRelease";
import { upcomingPreviewUpdate } from "./updateOwnerUpcomingPreviews";
import checklist from "./data/cardfun-spider-man-rally-2026.json";

const marker = "release_cardfun_spider_man_rally_2026";
const name = "2026 CardFun Spider-Man Rally";
const slug = catalogSlug(name);

// Only the 24 explicitly unresolved printed numbers use within-subset TBD labels.
// The design references in Notes are not authenticated printed card numbers.
export function rallyChecklist() {
  validateChecklist(checklist);
  const unresolved = new Map([
    ["Iconic Event - Golden Foil", 12],
    ["Spider Multi-Signature - Black Foil", 6],
    ["Spider Multi-Signature - Spider-Web Foil", 6],
  ]);
  if (
    checklist.length !== 49 ||
    checklist.flatMap((s) => s.cards).length !== 804 ||
    checklist.find((s) => s.name === "Classic Illustration")?.cards.length !==
      42
  )
    throw Error("Unexpected Spider-Man Rally totals");
  for (const group of checklist) {
    if (group.isInsert !== (group.name !== "Classic Illustration"))
      throw Error(`Wrong classification: ${group.name}`);
    const pending = unresolved.get(group.name);
    if (pending && group.cards.length !== pending)
      throw Error(`Wrong foil count: ${group.name}`);
    group.cards.forEach((card, i) => {
      if (
        pending
          ? card.number !== `TBD-${String(i + 1).padStart(2, "0")}` ||
            !card.description?.includes("Printed number unresolved")
          : !/^SPM-[A-Z]+-\d+$/.test(card.number)
      )
        throw Error(`Unexpected number in ${group.name}`);
    });
    unresolved.delete(group.name);
  }
  if (unresolved.size) throw Error("Missing unresolved foil groups");
  return checklist;
}

export async function releaseSpiderManRally(
  database: Pick<typeof db, "transaction" | "execute"> = db,
) {
  const done = sql`SELECT 1 FROM startup_migrations WHERE name=${marker}`;
  if ((await database.execute(done)).rows.length) return false;
  const data = rallyChecklist();
  return database.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtext('upcoming-candidate-approval'))`,
    );
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtext('upcoming-catalog-publication'))`,
    );
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${marker}))`);
    if ((await tx.execute(done)).rows.length) return false;
    const old = upcomingPreviewUpdate.rallyName;
    const announcements = await tx
      .select()
      .from(upcomingSets)
      .where(
        sql`lower(trim(${upcomingSets.setName})) in (lower(${old}), lower(${name}))`,
      )
      .for("update");
    const entry = announcements[0];
    if (
      announcements.length !== 1 ||
      entry.publishedMainSetId ||
      entry.stagedChecklist ||
      entry.status !== "upcoming"
    ) {
      throw Error(
        "Spider-Man Rally announcement changed; reconcile before importing",
      );
    }
    const collisions =
      await tx.execute(sql`SELECT 1 FROM main_sets WHERE slug IN (${slug},${catalogSlug(old)})
      OR lower(trim(name)) IN (lower(${name}),lower(${old}))`);
    if (collisions.rows.length)
      throw Error("Spider-Man Rally already exists; refusing a second catalog");
    const canonical = {
      isActive: true,
      isCanonical: true,
      canonicalSource: "owner_checklist",
    };
    const [main] = await tx
      .insert(mainSets)
      .values({
        ...canonical,
        name,
        slug,
        thumbnailImageUrl:
          entry.thumbnailUrl || upcomingPreviewUpdate.rallyImage,
      })
      .returning({ id: mainSets.id });
    const subsets = await tx
      .insert(cardSets)
      .values(
        data.map((group) => ({
          ...canonical,
          name: group.name,
          slug: `${slug}-${catalogSlug(group.name)}`,
          year: 2026,
          mainSetId: main.id,
          isInsertSubset: group.isInsert,
          totalCards: group.cards.length,
        })),
      )
      .returning({ id: cardSets.id, name: cardSets.name });
    const ids = new Map(subsets.map((s) => [s.name, s.id]));
    const rows = data.flatMap((group) =>
      group.cards.map((card) => ({
        setId: ids.get(group.name)!,
        cardNumber: card.number,
        name: card.name,
        description: card.description ?? null,
        isInsert: group.isInsert,
        rarity: group.isInsert ? "Insert" : "Common",
      })),
    );
    await tx.insert(cards).values(rows);
    await tx
      .update(upcomingSets)
      .set({
        setName: name,
        status: "released",
        isActive: false,
        publishedMainSetId: main.id,
        stagedChecklist: data,
        releaseError: null,
        updatedAt: new Date(),
        ...(entry.keyHighlights === "Checklist not yet available."
          ? { keyHighlights: "804 cards across 49 subsets." }
          : {}),
      })
      .where(eq(upcomingSets.id, entry.id));
    await tx.execute(
      sql`INSERT INTO startup_migrations(name) VALUES (${marker})`,
    );
    return true;
  });
}
