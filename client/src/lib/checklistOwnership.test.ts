import test from 'node:test';
import assert from 'node:assert/strict';
import type { CollectionItem } from '@shared/schema';
import { checklistOwnership } from './checklistOwnership';

function item(id: number, quantity = 1, set = 2616, archivedAt: Date | null = null) {
  return { quantity, cardId: id, card: { id, set: { id: set }, archivedAt, frontImageUrl: null, cardNumber: 'MH1' } } as CollectionItem;
}

test('progress counts distinct positive holdings, independent of photos and copies', () => {
  const collection = [item(15678, 3), item(15678), item(15679), item(15680), item(15681),
    item(15682, 0), item(999, 1, 2616, new Date()), item(1000, 1, 2617)];
  const index = checklistOwnership(collection);
  assert.deepEqual([...index.get(2616)!.keys()], [15678,15679,15680,15681]);
  assert.equal(index.get(2617)?.size, 1);
  assert.equal(collection.length, 8);
});

test('separate parallels with the same number do not collapse', () => {
  const index = checklistOwnership([item(1), item(2), item(3, 1, 100)]);
  assert.equal(index.get(2616)?.size, 2);
  assert.equal(index.get(100)?.size, 1);
});
