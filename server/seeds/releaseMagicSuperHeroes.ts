import { eq, sql } from "drizzle-orm";
import { db } from "../db";
import { cards, cardSets, mainSets, upcomingSets } from "../../shared/schema";
import { catalogSlug, validateChecklist } from "../../shared/upcomingRelease";
import data from "./data/mtg-marvel-super-heroes-2026.json";

const name = "2026 Magic: Marvel Super Heroes";
const old = "Magic: The Gathering Marvel Super Heroes";
const slug = catalogSlug(name);
const marker = "release_mtg_marvel_super_heroes_2026";
const art = "/mtg-marvel-super-heroes-2026.webp";
const expected = new Map([
  ["Marvel Super Heroes", 453],
  ["Marvel Super Heroes Art Series", 66],
  ["Marvel Super Heroes Commander", 866],
  ["Marvel Super Heroes Tokens", 27],
  ["Marvel Super Heroes Commander Tokens", 32],
]);

export function magicChecklist() {
  validateChecklist(data);
  if (
    data.length !== expected.size ||
    data.some(
      (s) =>
        s.cards.length !== expected.get(s.name) ||
        s.isInsert !== (s.name === "Marvel Super Heroes Art Series"),
    )
  )
    throw Error("Unexpected MTG checklist");
  // Preserve the original notes, suffixes, number gaps and double-faced names.
  return data;
}

export async function releaseMagicSuperHeroes(
  database: Pick<typeof db, "execute" | "transaction"> = db,
) {
  const done = sql`select 1 from startup_migrations where name=${marker}`;
  if ((await database.execute(done)).rows.length) return false;
  const groups = magicChecklist();
  return database.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext('upcoming-candidate-approval'))`,
    );
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext('upcoming-catalog-publication'))`,
    );
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${marker}))`);
    if ((await tx.execute(done)).rows.length) return false;
    const aliases = sql`(${old},${name},'2026 MTG Marvel Super Heroes',${"2026 " + old})`;
    const announcements = await tx
      .select()
      .from(upcomingSets)
      .where(sql`${upcomingSets.setName} in ${aliases}`)
      .for("update");
    const entry = announcements[0];
    if (
      announcements.length !== 1 ||
      entry.status !== "released" ||
      entry.publishedMainSetId ||
      entry.stagedChecklist
    )
      throw Error("MTG release record needs reconciliation");
    if (
      (
        await tx.execute(
          sql`select 1 from main_sets where name in ${aliases} or slug in (${slug},${catalogSlug(old)},'2026-mtg-marvel-super-heroes',${catalogSlug("2026 " + old)})`,
        )
      ).rows.length
    )
      throw Error("MTG listing already exists");
    const canonical = {
      isCanonical: true,
      isActive: true,
      canonicalSource: "owner_checklist",
    };
    // Same Play Booster artwork as the announcement, saved locally, without recompression.
    const [main] = await tx
      .insert(mainSets)
      .values({ ...canonical, name, slug, thumbnailImageUrl: art })
      .returning({ id: mainSets.id });
    for (const group of groups) {
      const [child] = await tx
        .insert(cardSets)
        .values({
          ...canonical,
          name: group.name,
          slug: `${slug}-${catalogSlug(group.name)}`,
          year: 2026,
          mainSetId: main.id,
          totalCards: group.cards.length,
          isInsertSubset: group.isInsert,
        })
        .returning({ id: cardSets.id });
      await tx
        .insert(cards)
        .values(
          group.cards.map((c) => ({
            setId: child.id,
            cardNumber: c.number,
            name: c.name,
            description: c.description ?? null,
            isInsert: group.isInsert,
            rarity: group.isInsert ? "Insert" : "Common",
          })),
        );
    }
    await tx
      .update(upcomingSets)
      .set({
        publishedMainSetId: main.id,
        stagedChecklist: groups,
        isActive: false,
        releaseError: null,
        updatedAt: new Date(),
      })
      .where(eq(upcomingSets.id, entry.id));
    await tx.execute(
      sql`insert into startup_migrations(name) values(${marker})`,
    );
    return true;
  });
}
