import test from "node:test";
import assert from "node:assert/strict";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "../db";
import {
  applyCardMergePairs,
  assertExactPrefixedCardNumbers,
  buildExactDuplicateCardPairs,
  buildExactLenDuplicatePairs,
  buildHildebrandtPowerBlastPairs,
  mergeExactLenDuplicateRows,
  mergeDuplicateLegacySets,
  relocate2023FlairSubsetCards,
} from "../seeds/mergeDuplicateLegacySets";
import {
  cardSets,
  cards,
  feedEvents,
  listings,
  pcBinderCards,
  pcBinders,
  pendingCardImages,
  scanFeedback,
  scanUploads,
  userCollections,
  userWishlists,
  users,
  xpEvents,
} from "../../shared/schema";

const POWERBLAST_SOURCE = "1994-1994-flair-marvel-annual-flair-marvel-universe-powerblast";
const POWERBLAST_TARGET = "1994-flair-marvel-annual-flair-marvel-universe-powerblast";
const LOST_MARVEL_SOURCE = "1994-1994-flair-marvel-annual-base";
const LOST_MARVEL_TARGET = "1992-1992-skybox-marvel-masterpieces-lost-marvel-bonus-cards";
const FLAIR_2023_BASE = "2023-2023-flair-marvel-base";
const FLAIR_2023_CARVED = "2023-2023-flair-marvel-carved";
const FLAIR_2023_FLAIRIUM = "2023-2023-flair-marvel-flairium";
const LENTICULAR_2024 = "2024-2024-upper-deck-marvel-masterpieces-92-platinum-lenticular";

class FixtureRollback extends Error {}

test("2023 Flair checklist guard rejects missing, duplicate, and out-of-range numbers", () => {
  const validCarved = Array.from({ length: 24 }, (_, index) => `CC-${index + 1}`);
  assert.doesNotThrow(() =>
    assertExactPrefixedCardNumbers("valid carved", validCarved, "CC", 24));

  const missingCarved = [...validCarved.slice(0, 23), "CC-25"];
  assert.throws(
    () => assertExactPrefixedCardNumbers("missing carved", missingCarved, "CC", 24),
    /missing \[CC24\].*unexpected \[CC25\]/,
  );

  const duplicateCarved = [...validCarved.slice(0, 23), "CC-23"];
  assert.throws(
    () => assertExactPrefixedCardNumbers("duplicate carved", duplicateCarved, "CC", 24),
    /missing \[CC24\].*duplicates 1/,
  );

  const outOfRangeFlairium = [
    ...Array.from({ length: 59 }, (_, index) => `FT-${index + 1}`),
    "FT-61",
  ];
  assert.throws(
    () => assertExactPrefixedCardNumbers("out of range Flairium", outOfRangeFlairium, "FT", 60),
    /missing \[FT60\].*unexpected \[FT61\]/,
  );
});

test("2023 Flair relocates all 84 real-subset cards once, without losing references or unrelated cards", async () => {
  const tag = `flair-2023-relocation-${Date.now()}`;
  const normalize = (value: string) => value.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const byId = <T extends { id: number }>(rows: T[]) => rows.sort((a, b) => a.id - b.id);

  await assert.rejects(
    db.transaction(async (tx) => {
      const subsets = await tx.select().from(cardSets).where(inArray(cardSets.slug, [
        FLAIR_2023_BASE, FLAIR_2023_CARVED, FLAIR_2023_FLAIRIUM,
      ]));
      assert.equal(subsets.length, 3, "real Flair subsets must exist");
      const base = subsets.find((set) => set.slug === FLAIR_2023_BASE)!;
      const carved = subsets.find((set) => set.slug === FLAIR_2023_CARVED)!;
      const flairium = subsets.find((set) => set.slug === FLAIR_2023_FLAIRIUM)!;
      assert.ok(base.isActive && carved.isActive && flairium.isActive);
      assert.ok(base.mainSetId != null);
      assert.equal(carved.mainSetId, base.mainSetId);
      assert.equal(flairium.mainSetId, base.mainSetId);

      const allProductSubsets = await tx.select().from(cardSets)
        .where(eq(cardSets.mainSetId, base.mainSetId));
      const otherIds = allProductSubsets.map((set) => set.id)
        .filter((id) => ![base.id, carved.id, flairium.id].includes(id));
      const otherCardsBefore = otherIds.length
        ? byId(await tx.select().from(cards).where(inArray(cards.setId, otherIds)))
        : [];
      const otherSetsBefore = byId(allProductSubsets.filter((set) => otherIds.includes(set.id)));

      const targetCards = await tx.select().from(cards)
        .where(inArray(cards.setId, [carved.id, flairium.id]));
      const activeTargets = targetCards.filter((card) => card.archivedAt === null);
      assert.equal(activeTargets.filter((card) => card.setId === carved.id).length, 24);
      assert.equal(activeTargets.filter((card) => card.setId === flairium.id).length, 60);
      const targets = new Map(activeTargets.map((card) => [normalize(card.cardNumber), card]));
      assert.equal(targets.size, 84);
      for (const [prefix, count, setId] of [["CC", 24, carved.id], ["FT", 60, flairium.id]] as const) {
        for (let n = 1; n <= count; n++) {
          assert.equal(targets.get(`${prefix}${n}`)?.setId, setId);
        }
      }
      assert.equal(targets.get("FT53")!.name, "Bucky Barnes");

      const baseCardsBefore = await tx.select().from(cards).where(eq(cards.setId, base.id));
      const originalBase = baseCardsBefore.filter((card) => card.archivedAt === null
        && /^\d+$/.test(card.cardNumber.trim()));
      assert.equal(originalBase.length, 90);
      const existingSources = baseCardsBefore.filter((card) => card.archivedAt === null
        && /^(CC|FT)/.test(normalize(card.cardNumber)));
      assert.ok(existingSources.length === 0 || existingSources.length === 84);

      // Repaired dev databases have archived the originals. Clone their real
      // checklist identities into the actual base subset, never unarchive or
      // alter committed data; every fixture change is rolled back below.
      if (existingSources.length === 0) {
        const archived = new Map(baseCardsBefore.filter((card) => card.archivedAt !== null)
          .map((card) => [normalize(card.cardNumber), card]));
        await tx.insert(cards).values([...targets].map(([number, target]) => {
          const original = archived.get(number);
          return {
            setId: base.id,
            cardNumber: original?.cardNumber ?? target.cardNumber,
            name: original?.name ?? (number === "FT53" ? "Bucky" : target.name),
            rarity: original?.rarity ?? target.rarity,
            isInsert: original?.isInsert ?? target.isInsert,
            frontImageUrl: original?.frontImageUrl ?? null,
            backImageUrl: original?.backImageUrl ?? null,
          };
        }));
      }
      const sources = (await tx.select().from(cards).where(eq(cards.setId, base.id)))
        .filter((card) => card.archivedAt === null && /^(CC|FT)/.test(normalize(card.cardNumber)));
      assert.equal(sources.length, 84);
      const sourceByNumber = new Map(sources.map((card) => [normalize(card.cardNumber), card]));
      assert.equal(sourceByNumber.size, 84);
      assert.equal(sourceByNumber.get("FT53")!.name, "Bucky");
      const cc1 = sourceByNumber.get("CC1")!;
      const cc2 = sourceByNumber.get("CC2")!;
      const cc3 = sourceByNumber.get("CC3")!;
      const ft53 = sourceByNumber.get("FT53")!;
      const cc1Target = targets.get("CC1")!;
      const cc2Target = targets.get("CC2")!;
      const cc3Target = targets.get("CC3")!;
      const ft53Target = targets.get("FT53")!;

      // Number punctuation/case is immaterial; identity is checked by both
      // normalized number and normalized name (except verified FT53).
      await tx.update(cards).set({ cardNumber: "cc-1" }).where(eq(cards.id, cc1.id));
      await tx.update(cards).set({ cardNumber: "fT-53" }).where(eq(cards.id, ft53.id));
      await tx.update(cards).set({ name: "Wrong Character" }).where(eq(cards.id, cc2.id));
      await assert.rejects(relocate2023FlairSubsetCards(tx), /name mismatch.*CC.*2/i);
      assert.equal((await tx.select().from(cards).where(eq(cards.id, cc1.id)))[0].archivedAt, null);
      assert.equal((await tx.select().from(cards).where(eq(cards.id, cc2Target.id)))[0].name, cc2Target.name);
      await tx.update(cards).set({ name: cc2.name }).where(eq(cards.id, cc2.id));

      // Exercise each front/back direction independently, including blank
      // target slots that must be filled and blank source slots that must not.
      await tx.update(cards).set({
        frontImageUrl: "/mcv/sets/flair-cc1-source-front.webp",
        backImageUrl: "/mcv/sets/flair-cc1-source-back.webp",
      }).where(eq(cards.id, cc1.id));
      await tx.update(cards).set({
        frontImageUrl: "https://example.invalid/cc1-existing-front.jpg",
        backImageUrl: null,
      }).where(eq(cards.id, cc1Target.id));
      await tx.update(cards).set({
        frontImageUrl: "/mcv/sets/flair-cc2-source-front.webp",
        backImageUrl: "/mcv/sets/flair-cc2-source-back.webp",
      }).where(eq(cards.id, cc2.id));
      await tx.update(cards).set({
        frontImageUrl: null,
        backImageUrl: "https://example.invalid/cc2-existing-back.jpg",
      }).where(eq(cards.id, cc2Target.id));
      await tx.update(cards).set({
        frontImageUrl: "/mcv/sets/flair-cc3-source-front.webp",
        backImageUrl: "/mcv/sets/flair-cc3-source-back.webp",
      }).where(eq(cards.id, cc3.id));
      await tx.update(cards).set({ frontImageUrl: "", backImageUrl: "" })
        .where(eq(cards.id, cc3Target.id));
      await tx.update(cards).set({ frontImageUrl: "", backImageUrl: "" })
        .where(eq(cards.id, ft53.id));
      await tx.update(cards).set({ frontImageUrl: null, backImageUrl: "" })
        .where(eq(cards.id, ft53Target.id));

      const [user] = await tx.insert(users).values({
        firebaseUid: tag, username: tag, email: `${tag}@example.invalid`,
      }).returning();
      const collectionRows = await tx.insert(userCollections).values([
        { userId: user.id, cardId: cc1.id, quantity: 2 },
        { userId: user.id, cardId: cc1Target.id, quantity: 3 },
        { userId: user.id, cardId: ft53.id, quantity: 4 },
      ]).returning();
      const targetCollection = collectionRows.find((row) => row.cardId === cc1Target.id)!;
      const sourceCollection = collectionRows.find((row) => row.cardId === cc1.id)!;
      await tx.insert(userWishlists).values([
        { userId: user.id, cardId: cc1.id }, { userId: user.id, cardId: cc1Target.id },
        { userId: user.id, cardId: ft53.id },
      ]);
      const [binder] = await tx.insert(pcBinders)
        .values({ userId: user.id, name: tag }).returning();
      await tx.insert(pcBinderCards).values([
        { binderId: binder.id, cardId: cc1.id },
        { binderId: binder.id, cardId: cc1Target.id },
        { binderId: binder.id, cardId: ft53.id },
      ]);
      await tx.insert(xpEvents).values([
        { userId: user.id, eventType: "card_added", cardId: cc1.id, points: 1 },
        { userId: user.id, eventType: "card_added", cardId: cc1Target.id, points: 1 },
        { userId: user.id, eventType: "card_added", cardId: ft53.id, points: 1 },
      ]);
      await tx.insert(listings).values({
        sellerId: user.id, userCollectionId: sourceCollection.id, cardId: cc1.id,
        price: "5.00", conditionSnapshot: "Near Mint", description: tag,
      });
      await tx.insert(pendingCardImages).values({
        userId: user.id, cardId: cc2.id, frontImageUrl: "/mcv/sets/cc2-pending.webp",
      });
      const [scan] = await tx.insert(scanUploads).values({
        userId: user.id, confidenceLevel: "high", topMatchCardId: cc2.id,
      }).returning();
      await tx.insert(scanFeedback).values({
        userId: user.id, scanUploadId: scan.id, feedbackType: "wrong", selectedCardId: ft53.id,
      });
      await tx.insert(feedEvents).values({
        userId: user.id, eventType: "first_card", title: tag,
        relatedType: "card", relatedId: cc3.id, dedupeKey: tag,
      });

      const snapshot = async () => ({
        sets: byId(await tx.select().from(cardSets).where(inArray(cardSets.id, subsets.map((set) => set.id)))),
        cards: byId(await tx.select().from(cards).where(inArray(cards.setId, subsets.map((set) => set.id)))),
        collections: byId(await tx.select().from(userCollections).where(eq(userCollections.userId, user.id))),
        wishlists: byId(await tx.select().from(userWishlists).where(eq(userWishlists.userId, user.id))),
        binderCards: byId(await tx.select().from(pcBinderCards).where(eq(pcBinderCards.binderId, binder.id))),
        xp: byId(await tx.select().from(xpEvents).where(eq(xpEvents.userId, user.id))),
        listings: byId(await tx.select().from(listings).where(eq(listings.sellerId, user.id))),
        pending: byId(await tx.select().from(pendingCardImages).where(eq(pendingCardImages.userId, user.id))),
        scans: byId(await tx.select().from(scanUploads).where(eq(scanUploads.userId, user.id))),
        feedback: byId(await tx.select().from(scanFeedback).where(eq(scanFeedback.userId, user.id))),
        feeds: byId(await tx.select().from(feedEvents).where(eq(feedEvents.userId, user.id))),
      });
      await relocate2023FlairSubsetCards(tx);
      const first = await snapshot();
      for (const [slug, total] of [
        [FLAIR_2023_BASE, 90], [FLAIR_2023_CARVED, 24], [FLAIR_2023_FLAIRIUM, 60],
      ] as const) {
        assert.equal(first.sets.find((set) => set.slug === slug)?.totalCards, total);
      }
      assert.equal(first.cards.filter((card) => card.setId === base.id && card.archivedAt === null).length, 90);
      assert.equal(first.cards.filter((card) => card.setId === base.id && card.archivedAt !== null).length,
        baseCardsBefore.filter((card) => card.archivedAt !== null).length + 84);
      assert.equal(first.cards.filter((card) => card.setId === carved.id && card.archivedAt === null).length, 24);
      assert.equal(first.cards.filter((card) => card.setId === flairium.id && card.archivedAt === null).length, 60);
      assert.deepEqual(
        byId(first.cards.filter((card) => originalBase.some((baseCard) => baseCard.id === card.id))),
        byId(originalBase),
      );
      for (const source of sources) {
        const number = normalize(source.cardNumber);
        const survivor = targets.get(number)!;
        assert.ok(first.cards.find((card) => card.id === source.id)?.archivedAt, number);
        const retained = first.cards.find((card) => card.id === survivor.id)!;
        assert.equal(retained.archivedAt, null, number);
        assert.equal(retained.setId, number.startsWith("CC") ? carved.id : flairium.id, number);
        assert.equal(normalize(retained.cardNumber), number);
        assert.equal(retained.name, survivor.name, number);
      }
      const finalCard = (id: number) => first.cards.find((card) => card.id === id)!;
      assert.equal(finalCard(cc1Target.id).frontImageUrl, "https://example.invalid/cc1-existing-front.jpg");
      assert.equal(finalCard(cc1Target.id).backImageUrl, "/mcv/sets/flair-cc1-source-back.webp");
      assert.equal(finalCard(cc2Target.id).frontImageUrl, "/mcv/sets/flair-cc2-source-front.webp");
      assert.equal(finalCard(cc2Target.id).backImageUrl, "https://example.invalid/cc2-existing-back.jpg");
      assert.equal(finalCard(cc3Target.id).frontImageUrl, "/mcv/sets/flair-cc3-source-front.webp");
      assert.equal(finalCard(cc3Target.id).backImageUrl, "/mcv/sets/flair-cc3-source-back.webp");
      assert.equal(finalCard(ft53Target.id).frontImageUrl, null);
      assert.equal(finalCard(ft53Target.id).backImageUrl, "");
      assert.equal(finalCard(ft53Target.id).name, "Bucky Barnes");

      assert.deepEqual(first.collections.map((row) => [row.cardId, row.quantity]).sort((a, b) => a[0] - b[0]),
        [[cc1Target.id, 5], [ft53Target.id, 4]].sort((a, b) => a[0] - b[0]));
      assert.equal(first.collections.find((row) => row.cardId === cc1Target.id)!.id, targetCollection.id);
      assert.deepEqual(first.wishlists.map((row) => row.cardId).sort((a, b) => a - b),
        [cc1Target.id, ft53Target.id].sort((a, b) => a - b));
      assert.deepEqual(first.binderCards.map((row) => row.cardId).sort((a, b) => a - b),
        [cc1Target.id, ft53Target.id].sort((a, b) => a - b));
      assert.deepEqual(first.xp.map((row) => row.cardId).sort((a, b) => a! - b!),
        [cc1Target.id, ft53Target.id].sort((a, b) => a - b));
      assert.equal(first.listings[0].userCollectionId, targetCollection.id);
      assert.equal(first.listings[0].cardId, cc1Target.id);
      assert.equal(first.pending[0].cardId, cc2Target.id);
      assert.equal(first.scans[0].topMatchCardId, cc2Target.id);
      assert.equal(first.feedback[0].selectedCardId, ft53Target.id);
      assert.equal(first.feeds[0].relatedId, cc3Target.id);
      const sourceIds = new Set(sources.map((card) => card.id));
      for (const ids of [
        first.collections.map((row) => row.cardId), first.wishlists.map((row) => row.cardId),
        first.binderCards.map((row) => row.cardId), first.xp.map((row) => row.cardId),
        first.listings.map((row) => row.cardId), first.pending.map((row) => row.cardId),
        first.scans.map((row) => row.topMatchCardId),
        first.feedback.map((row) => row.selectedCardId), first.feeds.map((row) => row.relatedId),
      ]) assert.ok(ids.every((id) => id == null || !sourceIds.has(id)));

      if (otherIds.length) {
        assert.deepEqual(byId(await tx.select().from(cardSets).where(inArray(cardSets.id, otherIds))),
          otherSetsBefore);
        assert.deepEqual(byId(await tx.select().from(cards).where(inArray(cards.setId, otherIds))),
          otherCardsBefore);
      }
      await relocate2023FlairSubsetCards(tx);
      assert.deepEqual(await snapshot(), first, "repeat call must not alter any cards, totals or references");
      throw new FixtureRollback();
    }),
    (error: unknown) => error instanceof FixtureRollback,
  );
});

test("2024 Lenticular LEN guard requires exact one-to-one name and number pairs", () => {
  const validCards = [
    { id: 1, cardNumber: "1", name: "Blob" },
    { id: 2, cardNumber: "1", name: "BlobLEN" },
    { id: 3, cardNumber: "2", name: "Johnny Blaze" },
    { id: 4, cardNumber: "2", name: "Johnny BlazeLEN" },
  ];
  assert.deepEqual(
    buildExactLenDuplicatePairs("valid Lenticular", validCards, 2),
    [{ dup: 2, surv: 1 }, { dup: 4, surv: 3 }],
  );

  assert.throws(
    () => buildExactLenDuplicatePairs(
      "wrong character",
      validCards.map((card) => card.id === 4 ? { ...card, name: "Black WidowLEN" } : card),
      2,
    ),
    /no exact regular match for 2 Black WidowLEN/,
  );

  assert.throws(
    () => buildExactLenDuplicatePairs(
      "duplicate number",
      validCards.map((card) => card.id >= 3 ? { ...card, cardNumber: "1" } : card),
      2,
    ),
    /missing \[2\].*duplicates 1/,
  );

  assert.throws(
    () => buildExactLenDuplicatePairs("missing LEN", validCards.slice(0, 3), 2),
    /expected 2 regular \+ 2 LEN cards/,
  );

  assert.throws(
    () => buildExactLenDuplicatePairs(
      "malformed suffix",
      validCards.map((card) => card.id === 2 ? { ...card, name: "BlobLEN!" } : card),
      2,
    ),
    /malformed LEN suffix/,
  );
});

test("1994 Hildebrandt PowerBlast guard merges numeric duplicates into exact PB1-PB9 survivors", () => {
  const canonical = [
    "Apocalypse",
    "Archangel",
    "Cable",
    "Cyclops",
    "Gambit",
    "Magneto",
    "Rogue",
    "Sabertooth",
    "Wolverine",
  ].map((name, index) => ({ id: index + 1, cardNumber: `PB${index + 1}`, name }));
  const numeric = canonical.map((card, index) => ({
    id: index + 101,
    cardNumber: String(index + 1),
    name: index === 7 ? "Sabretooth" : card.name,
  }));
  numeric.push({
    id: 200,
    cardNumber: "1",
    name: "1994 Marvel Marvel Masterpieces PowerBlast 1 Apocalypse",
  });

  assert.deepEqual(
    buildHildebrandtPowerBlastPairs([...canonical, ...numeric]),
    [
      ...canonical.map((card, index) => ({ dup: index + 101, surv: card.id })),
      { dup: 200, surv: 1 },
    ],
  );

  assert.throws(
    () => buildHildebrandtPowerBlastPairs([
      ...canonical,
      { id: 300, cardNumber: "4", name: "Wolverine" },
    ]),
    /name mismatch/,
  );
  assert.throws(
    () => buildHildebrandtPowerBlastPairs([
      ...canonical.filter((card) => card.cardNumber !== "PB9"),
      ...numeric,
    ]),
    /missing \[PB9\]/,
  );
});

test("exact duplicate card pairing prefers the image-bearing survivor", () => {
  assert.deepEqual(
    buildExactDuplicateCardPairs([
      {
        id: 10,
        cardNumber: "IC14",
        name: "Amazing Fantasy (1962) #15",
        variation: null,
        frontImageUrl: "https://example.com/front.jpg",
        backImageUrl: "https://example.com/back.jpg",
      },
      {
        id: 20,
        cardNumber: "IC14",
        name: "Amazing Fantasy (1962) #15",
        variation: null,
        frontImageUrl: null,
        backImageUrl: null,
      },
      {
        id: 30,
        cardNumber: "IC15",
        name: "Different card",
        variation: null,
        frontImageUrl: null,
        backImageUrl: null,
      },
    ]),
    [{ dup: 20, surv: 10 }],
  );
});

test("card-pair merge preserves quantities and repoints every live reference", async () => {
  const tag = `legacy-merge-fixture-${Date.now()}`;

  await assert.rejects(
    db.transaction(async (tx) => {
      const [sourceSet, targetSet] = await tx.insert(cardSets).values([
        { name: `${tag} source`, slug: `${tag}-source`, year: 1994, totalCards: 3 },
        { name: `${tag} target`, slug: `${tag}-target`, year: 1994, totalCards: 2 },
      ]).returning({ id: cardSets.id });

      const fixtureCards = await tx.insert(cards).values([
        {
          setId: sourceSet.id,
          cardNumber: "2",
          name: "Punisher",
          rarity: "Common",
        },
        {
          setId: sourceSet.id,
          cardNumber: "10",
          name: "Punisher",
          rarity: "Common",
        },
        {
          setId: sourceSet.id,
          cardNumber: "6",
          name: "Spider-Man",
          rarity: "Common",
          frontImageUrl: "/mcv/sets/fixture-spider.webp",
          backImageUrl: "/mcv/sets/fixture-spider-back.webp",
        },
        {
          setId: targetSet.id,
          cardNumber: "10",
          name: "Punisher",
          rarity: "Common",
        },
        {
          setId: targetSet.id,
          cardNumber: "15",
          name: "Spider-Man",
          rarity: "Common",
          frontImageUrl: "https://images.example.invalid/existing-spider.jpg",
        },
      ]).returning({
        id: cards.id,
        setId: cards.setId,
        cardNumber: cards.cardNumber,
        name: cards.name,
      });

      const sourcePunisher2 = fixtureCards.find(
        (card) => card.setId === sourceSet.id && card.cardNumber === "2",
      )!;
      const sourcePunisher10 = fixtureCards.find(
        (card) => card.setId === sourceSet.id && card.cardNumber === "10",
      )!;
      const sourceSpider6 = fixtureCards.find(
        (card) => card.setId === sourceSet.id && card.cardNumber === "6",
      )!;
      const targetPunisher10 = fixtureCards.find(
        (card) => card.setId === targetSet.id && card.cardNumber === "10",
      )!;
      const targetSpider15 = fixtureCards.find(
        (card) => card.setId === targetSet.id && card.cardNumber === "15",
      )!;

      const [userA, userB] = await tx.insert(users).values([
        {
          firebaseUid: `${tag}-a`,
          username: `${tag}-a`,
          email: `${tag}-a@example.invalid`,
        },
        {
          firebaseUid: `${tag}-b`,
          username: `${tag}-b`,
          email: `${tag}-b@example.invalid`,
        },
      ]).returning({ id: users.id });

      const collectionFixtures = await tx.insert(userCollections).values([
        { userId: userA.id, cardId: sourcePunisher2.id, quantity: 2 },
        { userId: userA.id, cardId: sourcePunisher10.id, quantity: 1 },
        { userId: userA.id, cardId: targetPunisher10.id, quantity: 3 },
        { userId: userB.id, cardId: sourceSpider6.id, quantity: 4 },
      ]).returning({
        id: userCollections.id,
        userId: userCollections.userId,
        cardId: userCollections.cardId,
      });
      const userASourceCollection = collectionFixtures.find(
        (row) => row.userId === userA.id && row.cardId === sourcePunisher2.id,
      )!;
      const userATargetCollection = collectionFixtures.find(
        (row) => row.userId === userA.id && row.cardId === targetPunisher10.id,
      )!;
      const userBSourceCollection = collectionFixtures.find(
        (row) => row.userId === userB.id && row.cardId === sourceSpider6.id,
      )!;

      await tx.insert(userWishlists).values([
        { userId: userA.id, cardId: sourcePunisher2.id },
        { userId: userA.id, cardId: targetPunisher10.id },
      ]);
      const [binder] = await tx.insert(pcBinders)
        .values({ userId: userA.id, name: `${tag} binder` })
        .returning({ id: pcBinders.id });
      await tx.insert(pcBinderCards).values([
        { binderId: binder.id, cardId: sourcePunisher10.id },
        { binderId: binder.id, cardId: targetPunisher10.id },
      ]);
      await tx.insert(xpEvents).values([
        { userId: userA.id, eventType: "card_added", cardId: sourcePunisher2.id, points: 1 },
        { userId: userA.id, eventType: "card_added", cardId: sourcePunisher10.id, points: 1 },
        { userId: userA.id, eventType: "card_added", cardId: targetPunisher10.id, points: 1 },
        { userId: userB.id, eventType: "card_added", cardId: sourceSpider6.id, points: 1 },
      ]);
      await tx.insert(feedEvents).values({
        userId: userB.id,
        eventType: "first_card",
        title: "Fixture card",
        relatedType: "card",
        relatedId: sourceSpider6.id,
        dedupeKey: `${tag}-feed`,
      });
      await tx.insert(pendingCardImages).values({
        userId: userB.id,
        cardId: sourceSpider6.id,
        frontImageUrl: "/mcv/sets/fixture-upload.webp",
      });
      const [scan] = await tx.insert(scanUploads).values({
        userId: userB.id,
        confidenceLevel: "high",
        topMatchCardId: sourceSpider6.id,
      }).returning({ id: scanUploads.id });
      await tx.insert(scanFeedback).values({
        scanUploadId: scan.id,
        userId: userB.id,
        feedbackType: "wrong",
        selectedCardId: sourcePunisher2.id,
      });
      await tx.insert(listings).values([
        {
          sellerId: userA.id,
          userCollectionId: userASourceCollection.id,
          cardId: sourcePunisher2.id,
          price: "5.00",
          description: "Fixture listing A",
          conditionSnapshot: "Near Mint",
        },
        {
          sellerId: userB.id,
          userCollectionId: userBSourceCollection.id,
          cardId: sourceSpider6.id,
          price: "6.00",
          description: "Fixture listing B",
          conditionSnapshot: "Near Mint",
        },
      ]);

      const pairs = [
        { dup: sourcePunisher2.id, surv: targetPunisher10.id },
        { dup: sourcePunisher10.id, surv: targetPunisher10.id },
        { dup: sourceSpider6.id, surv: targetSpider15.id },
      ];
      await applyCardMergePairs(
        tx,
        pairs,
        "Isolated fixture merge",
        { imageTransferMode: "missing-only" },
      );

      const mergedCollections = await tx.select().from(userCollections)
        .where(inArray(userCollections.userId, [userA.id, userB.id]));
      assert.equal(mergedCollections.length, 2);
      const mergedA = mergedCollections.find((row) => row.userId === userA.id)!;
      const mergedB = mergedCollections.find((row) => row.userId === userB.id)!;
      assert.equal(mergedA.id, userATargetCollection.id);
      assert.equal(mergedA.cardId, targetPunisher10.id);
      assert.equal(mergedA.quantity, 6);
      assert.equal(mergedB.id, userBSourceCollection.id);
      assert.equal(mergedB.cardId, targetSpider15.id);
      assert.equal(mergedB.quantity, 4);

      const mergedListings = await tx.select().from(listings)
        .where(inArray(listings.sellerId, [userA.id, userB.id]));
      const listingA = mergedListings.find((row) => row.sellerId === userA.id)!;
      const listingB = mergedListings.find((row) => row.sellerId === userB.id)!;
      assert.equal(listingA.userCollectionId, userATargetCollection.id);
      assert.equal(listingA.cardId, targetPunisher10.id);
      assert.equal(listingB.userCollectionId, userBSourceCollection.id);
      assert.equal(listingB.cardId, targetSpider15.id);

      const [wishlistRows, binderRows, xpRows, feedRows, pendingRows, scanRows, feedbackRows] =
        await Promise.all([
          tx.select().from(userWishlists).where(eq(userWishlists.userId, userA.id)),
          tx.select().from(pcBinderCards).where(eq(pcBinderCards.binderId, binder.id)),
          tx.select().from(xpEvents).where(inArray(xpEvents.userId, [userA.id, userB.id])),
          tx.select().from(feedEvents).where(eq(feedEvents.userId, userB.id)),
          tx.select().from(pendingCardImages).where(eq(pendingCardImages.userId, userB.id)),
          tx.select().from(scanUploads).where(eq(scanUploads.userId, userB.id)),
          tx.select().from(scanFeedback).where(eq(scanFeedback.userId, userB.id)),
        ]);
      assert.deepEqual(wishlistRows.map((row) => row.cardId), [targetPunisher10.id]);
      assert.deepEqual(binderRows.map((row) => row.cardId), [targetPunisher10.id]);
      assert.deepEqual(
        xpRows.map((row) => row.cardId).sort((a, b) => Number(a) - Number(b)),
        [targetPunisher10.id, targetSpider15.id].sort((a, b) => a - b),
      );
      assert.equal(feedRows[0].relatedId, targetSpider15.id);
      assert.equal(pendingRows[0].cardId, targetSpider15.id);
      assert.equal(scanRows[0].topMatchCardId, targetSpider15.id);
      assert.equal(feedbackRows[0].selectedCardId, targetPunisher10.id);

      const sourceIds = pairs.map((pair) => pair.dup);
      const archivedSources = await tx.select().from(cards).where(inArray(cards.id, sourceIds));
      assert.equal(archivedSources.length, 3);
      assert.ok(archivedSources.every((card) => card.archivedAt !== null));
      const [imageTarget] = await tx.select().from(cards)
        .where(and(eq(cards.id, targetSpider15.id), eq(cards.setId, targetSet.id)));
      assert.equal(imageTarget.frontImageUrl, "https://images.example.invalid/existing-spider.jpg");
      assert.equal(imageTarget.backImageUrl, "/mcv/sets/fixture-spider-back.webp");

      const lingering: any = await tx.execute(sql`
        SELECT
          (SELECT count(*) FROM user_collections WHERE card_id IN (${sql.join(sourceIds.map((id) => sql`${id}`), sql`, `)}))
        + (SELECT count(*) FROM user_wishlists WHERE card_id IN (${sql.join(sourceIds.map((id) => sql`${id}`), sql`, `)}))
        + (SELECT count(*) FROM pc_binder_cards WHERE card_id IN (${sql.join(sourceIds.map((id) => sql`${id}`), sql`, `)}))
        + (SELECT count(*) FROM listings WHERE card_id IN (${sql.join(sourceIds.map((id) => sql`${id}`), sql`, `)}))
        + (SELECT count(*) FROM xp_events WHERE card_id IN (${sql.join(sourceIds.map((id) => sql`${id}`), sql`, `)}))
        + (SELECT count(*) FROM pending_card_images WHERE card_id IN (${sql.join(sourceIds.map((id) => sql`${id}`), sql`, `)}))
        + (SELECT count(*) FROM scan_uploads WHERE top_match_card_id IN (${sql.join(sourceIds.map((id) => sql`${id}`), sql`, `)}))
        + (SELECT count(*) FROM scan_feedback WHERE selected_card_id IN (${sql.join(sourceIds.map((id) => sql`${id}`), sql`, `)}))
        + (SELECT count(*) FROM feed_events
           WHERE related_type = 'card' AND related_id IN (${sql.join(sourceIds.map((id) => sql`${id}`), sql`, `)})) AS count`);
      assert.equal(Number(lingering.rows[0].count), 0);

      throw new FixtureRollback();
    }),
    (error: unknown) => error instanceof FixtureRollback,
  );
});

test("Lenticular LEN merge wiring preserves references and target images", async () => {
  const tag = `lenticular-len-fixture-${Date.now()}`;

  await assert.rejects(
    db.transaction(async (tx) => {
      const [subset] = await tx.insert(cardSets).values({
        name: `${tag} Lenticular`,
        slug: tag,
        year: 2024,
        totalCards: 4,
      }).returning();
      const fixtureCards = await tx.insert(cards).values([
        {
          setId: subset.id,
          cardNumber: "1",
          name: "Blob",
          rarity: "Common",
          frontImageUrl: "/mcv/sets/existing-blob-front.webp",
        },
        {
          setId: subset.id,
          cardNumber: "1",
          name: "BlobLEN",
          rarity: "Common",
          frontImageUrl: "/mcv/sets/source-blob-front.webp",
          backImageUrl: "/mcv/sets/source-blob-back.webp",
        },
        {
          setId: subset.id,
          cardNumber: "2",
          name: "Johnny Blaze",
          rarity: "Common",
          backImageUrl: "/mcv/sets/existing-blaze-back.webp",
        },
        {
          setId: subset.id,
          cardNumber: "2",
          name: "Johnny BlazeLEN",
          rarity: "Common",
          frontImageUrl: "/mcv/sets/source-blaze-front.webp",
          backImageUrl: "/mcv/sets/source-blaze-back.webp",
        },
      ]).returning();
      const blob = fixtureCards.find((card) => card.name === "Blob")!;
      const blobLen = fixtureCards.find((card) => card.name === "BlobLEN")!;
      const blaze = fixtureCards.find((card) => card.name === "Johnny Blaze")!;
      const blazeLen = fixtureCards.find((card) => card.name === "Johnny BlazeLEN")!;

      const [user] = await tx.insert(users).values({
        firebaseUid: tag,
        username: tag,
        email: `${tag}@example.invalid`,
      }).returning();
      const collections = await tx.insert(userCollections).values([
        { userId: user.id, cardId: blob.id, quantity: 3 },
        { userId: user.id, cardId: blobLen.id, quantity: 2 },
      ]).returning();
      const targetCollection = collections.find((row) => row.cardId === blob.id)!;
      const sourceCollection = collections.find((row) => row.cardId === blobLen.id)!;

      await tx.insert(userWishlists).values([
        { userId: user.id, cardId: blob.id },
        { userId: user.id, cardId: blobLen.id },
      ]);
      const [binder] = await tx.insert(pcBinders)
        .values({ userId: user.id, name: `${tag} binder` })
        .returning();
      await tx.insert(pcBinderCards).values([
        { binderId: binder.id, cardId: blob.id },
        { binderId: binder.id, cardId: blobLen.id },
      ]);
      await tx.insert(xpEvents).values([
        { userId: user.id, eventType: "card_added", cardId: blob.id, points: 1 },
        { userId: user.id, eventType: "card_added", cardId: blobLen.id, points: 1 },
      ]);
      await tx.insert(feedEvents).values({
        userId: user.id,
        eventType: "first_card",
        title: "LEN fixture",
        relatedType: "card",
        relatedId: blazeLen.id,
        dedupeKey: `${tag}-feed`,
      });
      await tx.insert(pendingCardImages).values({
        userId: user.id,
        cardId: blazeLen.id,
        frontImageUrl: "/mcv/sets/pending-len.webp",
      });
      const [scan] = await tx.insert(scanUploads).values({
        userId: user.id,
        confidenceLevel: "high",
        topMatchCardId: blazeLen.id,
      }).returning();
      await tx.insert(scanFeedback).values({
        scanUploadId: scan.id,
        userId: user.id,
        feedbackType: "wrong",
        selectedCardId: blobLen.id,
      });
      await tx.insert(listings).values({
        sellerId: user.id,
        userCollectionId: sourceCollection.id,
        cardId: blobLen.id,
        price: "5.00",
        description: "LEN fixture listing",
        conditionSnapshot: "Near Mint",
      });

      const result = await mergeExactLenDuplicateRows(tx, subset, 2, "LEN fixture");
      assert.deepEqual(result, {
        merged: 2,
        frontImagesCopied: 1,
        backImagesCopied: 1,
      });

      const remainingCards = await tx.select().from(cards)
        .where(eq(cards.setId, subset.id));
      const mergedBlob = remainingCards.find((card) => card.id === blob.id)!;
      const mergedBlaze = remainingCards.find((card) => card.id === blaze.id)!;
      assert.equal(mergedBlob.frontImageUrl, "/mcv/sets/existing-blob-front.webp");
      assert.equal(mergedBlob.backImageUrl, "/mcv/sets/source-blob-back.webp");
      assert.equal(mergedBlaze.frontImageUrl, "/mcv/sets/source-blaze-front.webp");
      assert.equal(mergedBlaze.backImageUrl, "/mcv/sets/existing-blaze-back.webp");
      assert.ok(remainingCards.find((card) => card.id === blobLen.id)!.archivedAt);
      assert.ok(remainingCards.find((card) => card.id === blazeLen.id)!.archivedAt);

      const [mergedCollection] = await tx.select().from(userCollections)
        .where(eq(userCollections.userId, user.id));
      assert.equal(mergedCollection.id, targetCollection.id);
      assert.equal(mergedCollection.cardId, blob.id);
      assert.equal(mergedCollection.quantity, 5);
      const [listing] = await tx.select().from(listings).where(eq(listings.sellerId, user.id));
      assert.equal(listing.userCollectionId, targetCollection.id);
      assert.equal(listing.cardId, blob.id);

      const [wishlistRows, binderRows, xpRows, feedRows, pendingRows, scanRows, feedbackRows] =
        await Promise.all([
          tx.select().from(userWishlists).where(eq(userWishlists.userId, user.id)),
          tx.select().from(pcBinderCards).where(eq(pcBinderCards.binderId, binder.id)),
          tx.select().from(xpEvents).where(eq(xpEvents.userId, user.id)),
          tx.select().from(feedEvents).where(eq(feedEvents.userId, user.id)),
          tx.select().from(pendingCardImages).where(eq(pendingCardImages.userId, user.id)),
          tx.select().from(scanUploads).where(eq(scanUploads.userId, user.id)),
          tx.select().from(scanFeedback).where(eq(scanFeedback.userId, user.id)),
        ]);
      assert.deepEqual(wishlistRows.map((row) => row.cardId), [blob.id]);
      assert.deepEqual(binderRows.map((row) => row.cardId), [blob.id]);
      assert.deepEqual(xpRows.map((row) => row.cardId), [blob.id]);
      assert.equal(feedRows[0].relatedId, blaze.id);
      assert.equal(pendingRows[0].cardId, blaze.id);
      assert.equal(scanRows[0].topMatchCardId, blaze.id);
      assert.equal(feedbackRows[0].selectedCardId, blob.id);

      const [refreshedSubset] = await tx.select().from(cardSets)
        .where(eq(cardSets.id, subset.id));
      assert.equal(refreshedSubset.totalCards, 2);
      assert.deepEqual(
        await mergeExactLenDuplicateRows(tx, refreshedSubset, 2, "LEN fixture"),
        { merged: 0, frontImagesCopied: 0, backImagesCopied: 0 },
      );
      // A repeat run must leave the entire completed state unchanged, not
      // merely report zero merges (especially quantities and archive dates).
      const repeatedCards = await tx.select().from(cards)
        .where(eq(cards.setId, subset.id));
      assert.deepEqual(
        repeatedCards.sort((a, b) => a.id - b.id),
        remainingCards.sort((a, b) => a.id - b.id),
      );
      assert.deepEqual(
        await tx.select().from(userCollections).where(eq(userCollections.userId, user.id)),
        [mergedCollection],
      );
      const [repeatedSubset] = await tx.select().from(cardSets)
        .where(eq(cardSets.id, subset.id));
      assert.deepEqual(repeatedSubset, refreshedSubset);

      throw new FixtureRollback();
    }),
    (error: unknown) => error instanceof FixtureRollback,
  );
});

test("Lenticular LEN merge rejects malformed pairs before changing cards", async () => {
  const tag = `lenticular-len-invalid-${Date.now()}`;

  await assert.rejects(
    db.transaction(async (tx) => {
      const [subset] = await tx.insert(cardSets).values({
        name: tag,
        slug: tag,
        year: 2024,
        totalCards: 4,
      }).returning();
      await tx.insert(cards).values([
        { setId: subset.id, cardNumber: "1", name: "Blob", rarity: "Common" },
        { setId: subset.id, cardNumber: "1", name: "BlobLEN", rarity: "Common" },
        { setId: subset.id, cardNumber: "2", name: "Johnny Blaze", rarity: "Common" },
        { setId: subset.id, cardNumber: "2", name: "Black WidowLEN", rarity: "Common" },
      ]);

      await assert.rejects(
        mergeExactLenDuplicateRows(tx, subset, 2, "invalid LEN fixture"),
        /no exact regular match/,
      );
      const untouched = await tx.select().from(cards).where(eq(cards.setId, subset.id));
      assert.equal(untouched.length, 4);
      assert.ok(untouched.every((card) => card.archivedAt === null));

      const [terminalSubset] = await tx.insert(cardSets).values({
        name: `${tag} terminal`,
        slug: `${tag}-terminal`,
        year: 2024,
        totalCards: 2,
      }).returning();
      await tx.insert(cards).values([
        { setId: terminalSubset.id, cardNumber: "1", name: "BlobL.E.N.", rarity: "Common" },
        { setId: terminalSubset.id, cardNumber: "2", name: "Johnny Blaze", rarity: "Common" },
      ]);
      await assert.rejects(
        mergeExactLenDuplicateRows(tx, terminalSubset, 2, "invalid terminal LEN fixture"),
        /malformed LEN suffix remains in terminal checklist/,
      );
      const terminalUntouched = await tx.select().from(cards)
        .where(eq(cards.setId, terminalSubset.id));
      assert.equal(terminalUntouched.length, 2);
      assert.ok(terminalUntouched.every((card) => card.archivedAt === null));

      throw new FixtureRollback();
    }),
    (error: unknown) => error instanceof FixtureRollback,
  );
});

async function getMergeState() {
  const result = await db.execute(sql`
    WITH power_source AS (
      SELECT id FROM card_sets WHERE slug = ${POWERBLAST_SOURCE}
    ),
    power_target AS (
      SELECT id, is_active, is_canonical, is_insert_subset, total_cards
      FROM card_sets WHERE slug = ${POWERBLAST_TARGET}
    ),
    lost_source AS (
      SELECT id, is_active, total_cards FROM card_sets WHERE slug = ${LOST_MARVEL_SOURCE}
    ),
    lost_target AS (
      SELECT id, is_active, total_cards FROM card_sets WHERE slug = ${LOST_MARVEL_TARGET}
    ),
    flair_base AS (
      SELECT id, is_active, total_cards FROM card_sets WHERE slug = ${FLAIR_2023_BASE}
    ),
    flair_carved AS (
      SELECT id, is_active, total_cards FROM card_sets WHERE slug = ${FLAIR_2023_CARVED}
    ),
    flair_flairium AS (
      SELECT id, is_active, total_cards FROM card_sets WHERE slug = ${FLAIR_2023_FLAIRIUM}
    ),
    lenticular_2024 AS (
      SELECT id, is_active, total_cards FROM card_sets WHERE slug = ${LENTICULAR_2024}
    ),
    retired_cards AS (
      SELECT c.id
      FROM cards c
      WHERE c.set_id = (SELECT id FROM power_source)
         OR (
           c.set_id = (SELECT id FROM lost_source)
           AND c.card_number IN ('LM-1', 'LM-2', 'LM-3', 'LM-4', 'LM-5')
         )
         OR (
           c.set_id = (SELECT id FROM flair_base)
           AND (upper(c.card_number) LIKE 'CC%' OR upper(c.card_number) LIKE 'FT%')
         )
         OR (
           c.set_id = (SELECT id FROM lenticular_2024)
           AND upper(trim(c.name)) ~ 'LEN$'
         )
    )
    SELECT
      (SELECT is_active FROM card_sets WHERE id = (SELECT id FROM power_source)) AS power_source_active,
      (SELECT count(*)::int FROM cards
       WHERE set_id = (SELECT id FROM power_source) AND archived_at IS NULL) AS power_source_active_cards,
      (SELECT count(*)::int FROM cards
       WHERE set_id = (SELECT id FROM power_source) AND archived_at IS NOT NULL) AS power_source_archived_cards,
      (SELECT is_active FROM power_target) AS power_target_active,
      (SELECT is_canonical FROM power_target) AS power_target_canonical,
      (SELECT is_insert_subset FROM power_target) AS power_target_insert_subset,
      (SELECT total_cards FROM power_target) AS power_target_total,
      (SELECT count(*)::int FROM cards
       WHERE set_id = (SELECT id FROM power_target) AND archived_at IS NULL) AS power_target_active_cards,
      (SELECT count(*)::int FROM cards
       WHERE set_id = (SELECT id FROM power_target) AND archived_at IS NULL AND is_insert = false) AS power_target_non_insert_cards,
      (SELECT is_active FROM lost_source) AS lost_source_active,
      (SELECT total_cards FROM lost_source) AS lost_source_total,
      (SELECT count(*)::int FROM cards
       WHERE set_id = (SELECT id FROM lost_source) AND archived_at IS NULL) AS lost_source_active_cards,
      (SELECT count(*)::int FROM cards
       WHERE set_id = (SELECT id FROM lost_source)
         AND card_number IN ('LM-1', 'LM-2', 'LM-3', 'LM-4', 'LM-5')
         AND archived_at IS NULL) AS misplaced_lm_active_cards,
      (SELECT count(*)::int FROM cards
       WHERE set_id = (SELECT id FROM lost_source)
         AND ((card_number = '58' AND name = 'Jubilee') OR (card_number = '62' AND name = 'Typhoid Mary'))
         AND archived_at IS NULL) AS legitimate_base_namesakes,
      (SELECT is_active FROM lost_target) AS lost_target_active,
      (SELECT total_cards FROM lost_target) AS lost_target_total,
      (SELECT count(*)::int FROM cards
       WHERE set_id = (SELECT id FROM lost_target) AND archived_at IS NULL) AS lost_target_active_cards,
      (SELECT is_active FROM flair_base) AS flair_base_active,
      (SELECT total_cards FROM flair_base) AS flair_base_total,
      (SELECT count(*)::int FROM cards
       WHERE set_id = (SELECT id FROM flair_base) AND archived_at IS NULL) AS flair_base_active_cards,
      (SELECT count(*)::int FROM cards
       WHERE set_id = (SELECT id FROM flair_base) AND archived_at IS NULL
         AND card_number ~ '^[0-9]+$' AND card_number::int BETWEEN 1 AND 90) AS flair_base_1_to_90,
      (SELECT count(*)::int FROM cards
       WHERE set_id = (SELECT id FROM flair_base) AND archived_at IS NULL
         AND (upper(card_number) LIKE 'CC%' OR upper(card_number) LIKE 'FT%')) AS flair_misplaced_active_cards,
      (SELECT count(*)::int FROM cards
       WHERE set_id = (SELECT id FROM flair_base) AND archived_at IS NOT NULL
         AND (upper(card_number) LIKE 'CC%' OR upper(card_number) LIKE 'FT%')) AS flair_relocated_archived_cards,
      (SELECT is_active FROM flair_carved) AS flair_carved_active,
      (SELECT total_cards FROM flair_carved) AS flair_carved_total,
      (SELECT count(*)::int FROM cards
       WHERE set_id = (SELECT id FROM flair_carved) AND archived_at IS NULL) AS flair_carved_active_cards,
      (SELECT is_active FROM flair_flairium) AS flair_flairium_active,
      (SELECT total_cards FROM flair_flairium) AS flair_flairium_total,
      (SELECT count(*)::int FROM cards
       WHERE set_id = (SELECT id FROM flair_flairium) AND archived_at IS NULL) AS flair_flairium_active_cards,
      (SELECT count(*)::int FROM cards
       WHERE set_id = (SELECT id FROM flair_flairium) AND archived_at IS NULL
         AND front_image_url IS NOT NULL) AS flair_flairium_front_images,
      (SELECT count(*)::int FROM cards
       WHERE set_id = (SELECT id FROM flair_flairium) AND archived_at IS NULL
         AND back_image_url IS NOT NULL) AS flair_flairium_back_images,
      (SELECT count(*)::int FROM cards
       WHERE set_id = (SELECT id FROM flair_flairium) AND archived_at IS NULL
         AND regexp_replace(upper(card_number), '[^A-Z0-9]', '', 'g') = 'FT53'
         AND name = 'Bucky Barnes') AS flair_ft53_target,
      (SELECT is_active FROM lenticular_2024) AS lenticular_2024_active,
      (SELECT total_cards FROM lenticular_2024) AS lenticular_2024_total,
      (SELECT count(*)::int FROM cards
       WHERE set_id = (SELECT id FROM lenticular_2024) AND archived_at IS NULL) AS lenticular_2024_active_cards,
      (SELECT count(*)::int FROM cards
       WHERE set_id = (SELECT id FROM lenticular_2024) AND archived_at IS NULL
         AND card_number ~ '^[0-9]+$' AND card_number::int BETWEEN 1 AND 100) AS lenticular_2024_numbers_1_to_100,
      (SELECT count(*)::int FROM cards
       WHERE set_id = (SELECT id FROM lenticular_2024) AND archived_at IS NULL
         AND upper(trim(name)) ~ 'LEN$') AS lenticular_2024_active_len_cards,
      (SELECT count(*)::int FROM cards
       WHERE set_id = (SELECT id FROM lenticular_2024) AND archived_at IS NOT NULL
         AND upper(trim(name)) ~ 'LEN$') AS lenticular_2024_archived_len_cards,
      (SELECT count(*)::int FROM cards
       WHERE set_id = (SELECT id FROM lenticular_2024) AND archived_at IS NULL
         AND front_image_url IS NOT NULL) AS lenticular_2024_front_images,
      (SELECT count(*)::int FROM cards
       WHERE set_id = (SELECT id FROM lenticular_2024) AND archived_at IS NULL
         AND back_image_url IS NOT NULL) AS lenticular_2024_back_images,
      (SELECT count(*)::int FROM cards
       WHERE set_id = (SELECT id FROM lenticular_2024) AND archived_at IS NULL
         AND card_number = '1' AND name = 'Blob') AS lenticular_2024_blob_target,
      (SELECT count(*)::int FROM user_collections WHERE card_id IN (SELECT id FROM retired_cards)) AS collection_refs,
      (SELECT count(*)::int FROM user_wishlists WHERE card_id IN (SELECT id FROM retired_cards)) AS wishlist_refs,
      (SELECT count(*)::int FROM pc_binder_cards WHERE card_id IN (SELECT id FROM retired_cards)) AS binder_refs,
      (SELECT count(*)::int FROM listings WHERE card_id IN (SELECT id FROM retired_cards)) AS listing_refs,
      (SELECT count(*)::int FROM xp_events WHERE card_id IN (SELECT id FROM retired_cards)) AS xp_refs,
      (SELECT count(*)::int FROM pending_card_images WHERE card_id IN (SELECT id FROM retired_cards)) AS pending_image_refs,
      (SELECT count(*)::int FROM scan_uploads WHERE top_match_card_id IN (SELECT id FROM retired_cards)) AS scan_upload_refs,
      (SELECT count(*)::int FROM scan_feedback WHERE selected_card_id IN (SELECT id FROM retired_cards)) AS scan_feedback_refs,
      (SELECT count(*)::int FROM feed_events
       WHERE related_type = 'card' AND related_id IN (SELECT id FROM retired_cards)) AS feed_refs,
      (SELECT coalesce(sum(quantity), 0)::int FROM user_collections
       WHERE card_id IN (SELECT id FROM cards WHERE set_id = (SELECT id FROM power_target))) AS power_target_quantity,
      (SELECT coalesce(sum(quantity), 0)::int FROM user_collections
       WHERE card_id IN (SELECT id FROM cards WHERE set_id = (SELECT id FROM lost_target))) AS lost_target_quantity
  `);
  return result.rows[0] as Record<string, unknown>;
}

test("legacy set repair consolidates known duplicate and misplaced checklists idempotently", async () => {
  await mergeDuplicateLegacySets();
  const first = await getMergeState();

  assert.equal(first.power_source_active, false);
  assert.equal(first.power_source_active_cards, 0);
  assert.equal(first.power_source_archived_cards, 20);
  assert.equal(first.power_target_active, true);
  assert.equal(first.power_target_canonical, true);
  assert.equal(first.power_target_insert_subset, true);
  assert.equal(first.power_target_total, 18);
  assert.equal(first.power_target_active_cards, 18);
  assert.equal(first.power_target_non_insert_cards, 0);

  assert.equal(first.lost_source_active, true);
  // 135 original cards plus the 15 owner-approved unnumbered base cards
  // (checklist positions 135–149) added by addFlair1994MissingBase.
  assert.equal(first.lost_source_total, 150);
  assert.equal(first.lost_source_active_cards, 150);
  assert.equal(first.misplaced_lm_active_cards, 0);
  assert.equal(first.legitimate_base_namesakes, 2);
  assert.equal(first.lost_target_active, true);
  assert.equal(first.lost_target_total, 5);
  assert.equal(first.lost_target_active_cards, 5);

  assert.equal(first.flair_base_active, true);
  assert.equal(first.flair_base_total, 90);
  assert.equal(first.flair_base_active_cards, 90);
  assert.equal(first.flair_base_1_to_90, 90);
  assert.equal(first.flair_misplaced_active_cards, 0);
  assert.equal(first.flair_relocated_archived_cards, 84);
  assert.equal(first.flair_carved_active, true);
  assert.equal(first.flair_carved_total, 24);
  assert.equal(first.flair_carved_active_cards, 24);
  assert.equal(first.flair_flairium_active, true);
  assert.equal(first.flair_flairium_total, 60);
  assert.equal(first.flair_flairium_active_cards, 60);
  assert.equal(first.flair_flairium_front_images, 60);
  assert.equal(first.flair_flairium_back_images, 60);
  assert.equal(first.flair_ft53_target, 1);

  assert.equal(first.lenticular_2024_active, true);
  assert.equal(first.lenticular_2024_total, 100);
  assert.equal(first.lenticular_2024_active_cards, 100);
  assert.equal(first.lenticular_2024_numbers_1_to_100, 100);
  assert.equal(first.lenticular_2024_active_len_cards, 0);
  assert.equal(first.lenticular_2024_archived_len_cards, 100);
  // #10 Adam Warlock gained a trusted-uploader front image after this repair
  // shipped; all 100 cards now have fronts (matches production).
  assert.equal(first.lenticular_2024_front_images, 100);
  assert.equal(first.lenticular_2024_back_images, 30);
  assert.equal(first.lenticular_2024_blob_target, 1);

  for (const key of [
    "collection_refs",
    "wishlist_refs",
    "binder_refs",
    "listing_refs",
    "xp_refs",
    "pending_image_refs",
    "scan_upload_refs",
    "scan_feedback_refs",
    "feed_refs",
  ]) {
    assert.equal(first[key], 0, `${key} should be fully repointed`);
  }

  await mergeDuplicateLegacySets();
  assert.deepEqual(await getMergeState(), first);
});