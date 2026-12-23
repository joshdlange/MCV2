import type { CollectionItem } from '@shared/schema';

// Only progress uses this index. Keep the collection itself intact, including
// archived items that collectors may still need to view or manage.
export function checklistOwnership(items: CollectionItem[]) {
  const bySet = new Map<number, Map<number, CollectionItem>>();
  for (const item of items) {
    const card = item.card;
    if (!card?.set?.id || !card.id || card.archivedAt || !(item.quantity > 0)) continue;
    const owned = bySet.get(card.set.id) ?? new Map<number, CollectionItem>();
    owned.set(card.id, item);
    bySet.set(card.set.id, owned);
  }
  return bySet;
}
