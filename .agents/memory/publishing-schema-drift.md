---
name: Publishing schema drift
description: Runtime-created tables and partial database changes during failed publishing.
---

Declare durable runtime tables in the schema source and ensure they exist in development before publishing. Runtime CREATE IF NOT EXISTS alone is not protection from a publish-time DROP.

**Why:** A failed publish listed pricing guard tables for deletion; subsequent production inspection and user-provided logs confirmed missing eBay quota tables while the older app continued serving. A failed publish does not imply that production schema changes were rolled back.

**How to apply:** Inspect the development-to-production schema diff before retrying. Preserve production tables rather than approving unintended drops. Apply additive development definitions, then let Publish restore missing production structures. Separately verify runtime behavior after publishing; a successful homepage does not prove background pricing is healthy.

Runtime DDL guards must skip no-op ALTER/CREATE INDEX statements (check information_schema/to_regclass first): even no-op forms take table locks and deadlocked with in-flight Check Value transactions in tests. SoldGraph tables are declared in shared/schema.ts with the database's existing constraint names (`*_fkey`, `*_pkey`) so publishing sees no renames.

Publish diffs the development DATABASE against production (not shared/schema.ts). shared/schema.ts matters because the post-merge `npm run db:push` could drop undeclared dev tables/columns, which the next publish would then drop in production. Pre-publish audit recipe: compare information_schema columns/indexes/constraints dev vs prod (coalesce nullable parts — a NULL key silently hides `numeric` columns). Dec 2026 audit: prod had zero objects missing from dev; all runtime tables now declared. Remaining undeclared (empty) columns: users.password, users.vault_regular_moment_*, upcoming_sets.description. Old FK/unique names (`*_fkey`, `*_key`) differ from Drizzle names — harmless for publish, only matters to db:push.
