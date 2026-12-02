---
name: Zero-error deployment handoff
description: Startup and stale-client constraints that prevent generic error pages during a Replit publish.
---

Open the production HTTP listener before database warm-up, startup migrations, seeds, route registration, or other expensive initialization. Until initialization finishes, liveness must stay available, the root must serve an auto-refreshing update page, and API traffic must receive a controlled retryable 503. Mark the app ready only after API routes and SPA serving are installed.

**Why:** Replit sends health traffic to a newly starting instance before the old deployment handoff is complete. Waiting to listen until all startup work finishes produced a burst of generic 500 pages for users on every publish. Browsers already open during a publish can also request hashed chunks from the previous build, so deployment-shaped chunk failures need one guarded automatic reload.

**How to apply:** Keep new startup work behind the readiness gate rather than moving it before the listener. Preserve immediate `/health`, readiness signaling, early hashed-asset serving, retry headers, and the one-reload-per-build/session guard for dynamic-import failures. Ordinary application errors must continue to use the normal error boundary.
**Dec 2, 2026 slow-gate incident:** a publish left production on the updating screen for minutes. An instance replaced mid-publish left a full catalog read orphaned (ClientWrite) on `cards`. The new instance's no-op `ALTER TABLE cards ADD COLUMN IF NOT EXISTS` queued for an ACCESS EXCLUSIVE lock behind it, and every cards query queued behind the ALTER. Terminating the orphan freed it instantly. Startup DDL must skip satisfied statements before locking and use a short lock_timeout; the startup DDL helper does both.
**How to apply:** when the gate is stuck, check prod pg_stat_activity for `Lock|relation` waiters and long ClientWrite readers before anything else.
