---
name: Vault Intel direction
description: Owner's design verdict replacing Today's Mission, and data-coverage facts for personalized dashboard insights.
---
The owner rejected the icon-tile Mission panel and three comic concepts (splash panel, speech balloon, cover corner) as overly illustrated, generic and cluttered. The replacement direction is "Vault Intel": one understated, editorial, personalized insight with a real catalog card image and one subtle text action.

**Why:** the owner wants the collector's own content to be the focal point, not the container.

**How to apply:** no cartoon art, sound effects, speech balloons, loud borders, oversized buttons, XP/reward mechanics, artificial urgency or AI-generated copy. No new tables or background jobs. Keep useNativeReview mounted on the dashboard if MissionCard is removed.

Production coverage facts (read-only audit, Dec 2026) that shape which insights are worth building:
- card_price_cache holds one row per card, so there is no price history; "your card went up" insights are not supported.
- Wishlist max_price is never set; only ~5% of users have a wishlist.
- Almost every user has a mutual follow (likely an official account), so "friends" counts must exclude that account.
- collector_focus is mostly blank; user_favorite_sets and card favorites are rarely used; onboarding favorite_sets is free text.
- Many collection rows arrive in bulk same-second adds, so "added this month" counts include whole-set adds.
