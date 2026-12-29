---
name: Vault Covers policy
description: Owner decisions for level-earned profile banners and how unlock notifications avoid launch floods.
---

One cover per Collector Level (owner's change to the original brief); level 1 = original red. Owner supplies more art as collectors reach higher levels; ask who is highest when asked.
**Why:** owner wants every level to unlock something and plans to keep adding art.
**How to apply:** level covers = registry entry + webp pair only; never gate earned rewards by subscription or award XP; level→art mapping was the agent's choice and owner may reorder.

The owner chose “SUPER_HERO exclusive” rather than early access for the 12 unmarked designs in the December 29 pack. The 7 marked Free need no collection activity.
**Why:** encourage collectors to change artwork and offer a distinct upgrade benefit.
**How to apply:** keep pack and free art separate from XP level rewards, including in counts and notifications.

Notification baseline: a null notified-level is set silently, so existing collectors never get a backlog; only later level gains notify (one consolidated notice).
**Why:** brief forbids launch notification floods and mass backfill writes.
**How to apply:** any new level-up path must call the same level-up handler rather than notify directly.

Color covers (owner-approved preset swatches, not a free color wheel): free for every collector once they add their first card; they stay unlocked if the collection is emptied, are listed separately from earned art, and don't count toward the "X of N unlocked" total or the next-level unlock.
**Why:** the owner wants many more free options without diluting the earned art covers or the brand look.
**How to apply:** add new colors as registry entries with a swatch, never as level rewards.

Button-contrast trap: the app's `ghost` Button variant has a light grey background, so passing light text classes to it (written as if ghost were transparent) gives grey-on-grey text. On dark surfaces, give the button an explicit dark background as well.

**Counting rule (owner-confirmed Dec 2026):** "earned/unlocked" counts shown to collectors cover only level-earned art. The 14 free color covers (unlocked by a first card) are never added to that number. The popup excludes the original red; the gallery's "N of M" includes it.
**Why:** a Level 2 collector was told they had 15 covers because the color swatches were counted.
