---
name: Bulk client writes exhaust the DB pool
description: Why whole-set adds (and similar bulk actions) must be one server endpoint, not many parallel per-item POSTs.
---
Client loops that fire one POST per card in parallel (e.g. "Add All to Collection") exhaust the Postgres pool: each add takes a per-user advisory lock, requests queue for seconds and some fail with 500 "timeout exceeded when trying to connect" (seen in prod, Dec 2026).

**Why:** a collector's full-set add timed out, half-applied, and returned "failed to add".

**How to apply:** bulk actions get one server endpoint doing a single transaction (same per-user lock as single adds, bulk insert with on-conflict-do-nothing, bulk XP rows). The whole-set add is all-or-nothing against the Side Kick limit — no partial adds.
