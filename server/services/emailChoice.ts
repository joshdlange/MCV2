import { and, eq } from 'drizzle-orm';
import { users } from '../../shared/schema';
import type { db } from '../db';

// Once both flags agree, an old popup must not undo a newer profile change
// or one-click unsubscribe. Only the profile switch can change it again.
export function saveEmailChoice(client: Pick<typeof db, 'update'>, userId: number, enabled: boolean) {
  return client.update(users).set({ emailUpdates: enabled, marketingOptIn: enabled })
    .where(and(eq(users.id, userId), eq(users.emailUpdates, true), eq(users.marketingOptIn, false)));
}
