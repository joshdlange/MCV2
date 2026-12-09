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

## Shipped implementation rules (Dec 2026, owner-approved)
- Facts come from one read-only endpoint loaded separately from /api/stats; copy is built client-side so the server never writes prose. Never trigger pricing calls from it.
- Price wording must follow the basis: sold vs asking vs limited vs legacy (method NULL). "Highest-valued" only when ≥90% of owned rows are priced with sold/estimate evidence and no excluded value is higher.
- "Missing" counts must exclude archived cards everywhere (insight and the My Collection missing view) or the deep link disagrees with the headline.
- Milestone thresholds must mirror the collection-count badges; rarity is always qualified as "within MCV".
- Catalog updates count only cards created after the collector's first add in that subset, within 30 days, so whole new releases never read as "new cards joined".
- **Why:** owner required no invented or misleading statistics and approved limited-confidence eBay estimates only with honest wording.
