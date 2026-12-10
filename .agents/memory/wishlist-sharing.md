---
name: Wishlist sharing
description: Decisions behind collector Wishlist share links and how they relate to PC Binder sharing.
---
Wishlist share links mirror PC Binder share links (token, revoke/regenerate, raw view/share counters, live content, no prices), share one owner modal component with binders, and are open to SIDE_KICK and SUPER_HERO.
**Why:** owner brief (Dec 2026) required wishlist sharing to feel exactly like PC Binder sharing without changing binder plan limits; no XP, no feed event, no public discovery.
**How to apply:** owner routes must stay off the `/api/wishlist/...` path (DELETE `/api/wishlist/:id` would capture them). Wishlist links do not feed the signup-attribution funnel (auth sync validates only binder tokens) — extending that needs owner approval.

Public shared wishlist (Dec 10 2026 owner brief): grouped by release (year + master set) → subset ("Base" for base) → natural card-number order; oldest-first default; search; tiles open a read-only public detail dialog (no prices, no account actions). The public endpoint exposes public catalog fields only. Owner said: no Trade Block, messaging, trading or collection matching here.
**How to apply:** preview with real data via the /__dev/wishlist-share harness (vite dev on 5173 + playwright); fixture is a read-only prod snapshot.
