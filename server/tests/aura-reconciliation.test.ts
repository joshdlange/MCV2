import assert from 'node:assert/strict';
import test from 'node:test';
import { eq, sql } from 'drizzle-orm';
import { db, pool } from '../db';
import {
  cards,
  cardSets,
  users,
  userCollections,
  userWishlists,
  pcBinders,
  pcBinderCards,
  xpEvents,
  listings,
  pendingCardImages,
  scanUploads,
  feedEvents,
  cardPriceCache,
} from '../../shared/schema';
import { mergeAuraCards } from '../seeds/auraMerge2025';
import data from '../seeds/aura2025.json';
import reviewed from '../seeds/auraReviewedFronts.json';

test('Aura owner manifest has one target per code, including all ten Gold Iron Man cards', () => {
  assert.equal(new Set(data.map((g) => g.slug)).size, 139);
  const numbers = data.flatMap((g) => Object.keys(g.cards));
  assert.equal(numbers.length, 2591);
  assert.equal(new Set(numbers).size, 2591);
  assert.equal(numbers.filter((n) => n.startsWith('AM-IIGI-')).length, 10);
  assert.equal(numbers.filter((n) => n.startsWith('AM-IIG-')).length, 0);
  assert.equal(data.filter((g) => g.new).length, 20);
});

test('Aura merge preserves owner quantities, XP, references, prices and reviewed artwork', async () => {
  assert(!process.env.REPLIT_DEPLOYMENT);
  const rollback = new Error('fixture rollback');
  try {
    await db.transaction(async (tx) => {
      const tag = `aura${Date.now()}`;
      const [set] = await tx.insert(cardSets).values({ name: tag, slug: tag, year: 2025 }).returning();
      const [user] = await tx
        .insert(users)
        .values({ firebaseUid: tag, username: tag, email: `${tag}@example.invalid` })
        .returning();
      const [name, front] = Object.entries(reviewed)[0];
      const fixture = await tx
        .insert(cards)
        .values(
          Array.from({ length: 460 }, (_, i) => ({
            setId: set.id,
            cardNumber: String(i),
            rarity: 'Common',
            name: i === 0 ? name : tag,
            frontImageUrl: i === 0 ? front : i === 1 ? '/unreviewed.png' : null,
          })),
        )
        .returning();
      const plan = fixture.slice(0, 230).map((source, i) => ({ source, target: fixture[230 + i] }));
      const [dup, keep] = [plan[0].source.id, plan[0].target.id];
      const [first, last] = await tx
        .insert(userCollections)
        .values(
          [dup, keep].map((cardId, i) => ({
            userId: user.id,
            cardId,
            quantity: i + 2,
            notes: i ? 'original' : 'private',
          })),
        )
        .returning();
      await tx.insert(userWishlists).values([dup, keep].map((cardId) => ({ userId: user.id, cardId })));
      const [binder] = await tx.insert(pcBinders).values({ userId: user.id, name: tag }).returning();
      await tx.insert(pcBinderCards).values([dup, keep].map((cardId) => ({ binderId: binder.id, cardId })));
      await tx
        .insert(xpEvents)
        .values(
          [dup, keep].map((cardId) => ({ userId: user.id, eventType: 'card_added', cardId, points: 1 })),
        );
      await tx
        .insert(listings)
        .values({
          sellerId: user.id,
          cardId: dup,
          userCollectionId: first.id,
          price: '4.00',
          description: tag,
          conditionSnapshot: 'Mint',
        });
      await tx
        .insert(pendingCardImages)
        .values({ userId: user.id, cardId: dup, frontImageUrl: '/fixture.png' });
      await tx.insert(scanUploads).values({ userId: user.id, confidenceLevel: 'high', topMatchCardId: dup });
      await tx
        .insert(feedEvents)
        .values({
          userId: user.id,
          eventType: 'first_card',
          title: tag,
          relatedType: 'card',
          relatedId: dup,
          dedupeKey: tag,
        });
      await tx
        .insert(cardPriceCache)
        .values(
          [dup, keep, plan[1].source.id].map((cardId) => ({ cardId, avgPrice: '5.00', salesCount: 1 })),
        );
      await mergeAuraCards(tx, plan);
      const owned = await tx.select().from(userCollections).where(eq(userCollections.userId, user.id));
      assert.equal(owned.length, 1);
      assert.equal(owned[0].id, last.id);
      assert.equal(owned[0].quantity, 5);
      assert.equal(owned[0].notes, 'original');
      const xp = await tx.select().from(xpEvents).where(eq(xpEvents.userId, user.id));
      assert.equal(xp.length, 1);
      assert.equal(xp[0].points, 2);
      assert.equal(xp[0].cardId, keep);
      const image = async (id: number) =>
        (await tx.select().from(cards).where(eq(cards.id, id)))[0].frontImageUrl;
      assert.equal(await image(keep), front);
      assert.equal(await image(plan[1].target.id), null);
      assert.equal(
        (
          await tx.execute(
            sql`select id from card_price_cache where card_id in (${dup},${keep},${plan[1].target.id})`,
          )
        ).rows.length,
        3,
      );
      throw rollback;
    });
  } catch (e) {
    if (e !== rollback) throw e;
  } finally {
    await pool.end();
  }
});
