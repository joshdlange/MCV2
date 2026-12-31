import { eq, sql } from "drizzle-orm";
import { db } from "../db";
import { cards, cardSets, mainSets } from "../../shared/schema";
import { catalogSlug } from "../../shared/upcomingRelease";
import source from "./data/overpower-1996.json";

const slug = "1996-fleer-marvel-overpower";
const title = "1996 Fleer Marvel OverPower";
const marker = "populate_overpower_1996_owner_checklist";
const baseSlug = `${slug}-${slug}-base`;

// Game codes denote effects, not unique collector numbers. Keep each named card.
export function overPowerChecklist() {
  const sets = Object.entries(source).map(([name, rows]) => ({
    name,
    slug:
      name === "Character Cards" ? baseSlug : `${slug}-${catalogSlug(name)}`,
    rows: rows.map(([number, name, description]) => {
      const rarity =
        description === "Rules Card"
          ? "Common"
          : description.match(/\bRarity: (Common|Uncommon|Rare)(?:;|$)/)?.[1];
      if (!rarity || !name) throw Error("Invalid OverPower entry");
      return {
        name,
        cardNumber: number || "NNO",
        rarity,
        description,
        isInsert: false,
      };
    }),
  }));
  const all = sets.flatMap((s) => s.rows);
  if (
    sets.length !== 15 ||
    new Set(sets.map((s) => s.slug)).size !== 15 ||
    all.length !== 143 ||
    new Set(all.map((c) => c.name)).size !== 143 ||
    all.filter((c) => c.cardNumber === "NNO").length !== 61
  )
    throw Error("Unexpected OverPower checklist");
  return sets;
}

export async function populateOverPower1996(
  database: Pick<typeof db, "transaction" | "execute"> = db,
) {
  const done = sql`select 1 from startup_migrations where name=${marker}`;
  if ((await database.execute(done)).rows.length) return false;
  const data = overPowerChecklist();
  return database.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${marker}))`);
    if ((await tx.execute(done)).rows.length) return false;
    const [main] = await tx
      .select()
      .from(mainSets)
      .where(eq(mainSets.slug, slug))
      .for("update");
    if (!main || main.name !== title || !main.isActive || main.archivedAt)
      throw Error("Expected the existing 1996 Fleer Marvel OverPower set");
    const children = await tx
      .select()
      .from(cardSets)
      .where(eq(cardSets.mainSetId, main.id))
      .for("update");
    const base = children.find((s) => s.slug === baseSlug);
    if (
      !base ||
      base.name !== `${title} - ${title}` ||
      !base.isActive ||
      base.archivedAt ||
      base.year !== 1996 ||
      base.totalCards !== 0 ||
      (
        await tx
          .select({ id: cards.id })
          .from(cards)
          .where(eq(cards.setId, base.id))
          .limit(1)
      ).length
    )
      throw Error("OverPower base is no longer an empty placeholder");
    const labels = new Set(data.map((s) => catalogSlug(s.name)));
    if (
      children.some((s) =>
        labels.has(catalogSlug(s.name.replace(`${title} - `, ""))),
      )
    )
      throw Error("OverPower subset already present");
    const rows: (typeof cards.$inferInsert)[] = [];
    for (const group of data) {
      const fields = {
        name: group.name,
        totalCards: group.rows.length,
        isInsertSubset: false,
        isCanonical: true,
        canonicalSource: "owner_checklist",
      };
      let setId = base.id;
      if (group.slug === base.slug)
        await tx.update(cardSets).set(fields).where(eq(cardSets.id, base.id));
      else {
        const [child] = await tx
          .insert(cardSets)
          .values({
            ...fields,
            year: 1996,
            slug: group.slug,
            mainSetId: main.id,
          })
          .returning({ id: cardSets.id });
        setId = child.id;
      }
      rows.push(...group.rows.map((c) => ({ ...c, setId })));
    }
    await tx.insert(cards).values(rows);
    // The three pre-existing Mission Control groups are separate from this file.
    // Keep all their IDs, art and cards. Hide only untouched empty duplicate tiles.
    for (const suffix of ["events", "hero", "mission-powerblast"]) {
      const original = `${slug}-mission-control-expansion-overpower-${suffix}`;
      const live = children.find(
        (s) => s.slug === original && s.isActive && !s.archivedAt,
      );
      const empty = children.find(
        (s) => s.slug === `1996-${original}` && s.isActive && !s.archivedAt,
      );
      if (
        !live ||
        !empty ||
        empty.totalCards ||
        empty.imageUrl ||
        empty.description
      )
        continue;
      await tx.execute(sql`update card_sets set is_active=false where id=${empty.id}
        and exists(select 1 from cards where set_id=${live.id} and archived_at is null)
        and not exists(select 1 from cards where set_id=${empty.id})
        and not exists(select 1 from share_links where card_set_id=${empty.id})
        and not exists(select 1 from user_favorite_sets where set_id=${empty.id})
        and not exists(select 1 from catalog_image_imports where subset_id=${empty.id})
        and not exists(select 1 from xp_events where card_set_id=${empty.id})`);
    }
    await tx.execute(
      sql`insert into startup_migrations(name) values(${marker})`,
    );
    return true;
  });
}
