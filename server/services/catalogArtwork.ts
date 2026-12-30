import { sql } from "drizzle-orm";
import { cards } from "../../shared/schema";

// Keep historical memberships/counts intact; suppress just their tile URLs.
export const visibleSetIds = sql`select vs.id from card_sets vs
  left join main_sets vm on vm.id = vs.main_set_id
  where vs.is_active and vs.archived_at is null
    and (vs.main_set_id is null or (vm.is_active and vm.archived_at is null))`;
export const visibleCard = sql`${cards.archivedAt} is null and ${cards.setId} in (${visibleSetIds})`;
export const tileFront = sql<
  string | null
>`case when ${visibleCard} then ${cards.frontImageUrl} end`;
export const tileBack = sql<
  string | null
>`case when ${visibleCard} then ${cards.backImageUrl} end`;
