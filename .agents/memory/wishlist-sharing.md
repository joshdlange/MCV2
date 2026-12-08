---
name: Wishlist sharing
description: Decisions behind collector Wishlist share links and how they relate to PC Binder sharing.
---
Wishlist share links mirror PC Binder share links (token, revoke/regenerate, raw view/share counters, live content, no prices), share one owner modal component with binders, and are open to SIDE_KICK and SUPER_HERO.
**Why:** owner brief (Dec 2026) required wishlist sharing to feel exactly like PC Binder sharing without changing binder plan limits; no XP, no feed event, no public discovery.
**How to apply:** owner routes must stay off the `/api/wishlist/...` path (DELETE `/api/wishlist/:id` would capture them). Wishlist links do not feed the signup-attribution funnel (auth sync validates only binder tokens) — extending that needs owner approval.
