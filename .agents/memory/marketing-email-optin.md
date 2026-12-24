---
name: Marketing email opt-in & unsubscribe
description: How marketing opt-in, the unsubscribe mechanism, and List-Unsubscribe headers are wired together.
---

# Marketing email opt-in & unsubscribe

- **`marketingOptIn` is the single field that gates marketing sends.** The drip and campaign queries filter on `eq(users.marketingOptIn, true)`. There is a separate, older `emailUpdates`/`emailNotifications` field that does NOT gate marketing — don't confuse them. New signups default `marketingOptIn = true`; users opt out via Account Settings toggle or the unsubscribe link.

- **Unsubscribe link injection is placeholder-driven.** `sendResendEmail` scans the html for the literal `{{UNSUBSCRIBE_URL}}`. If present, it replaces it in html+text with a per-recipient signed URL AND adds `List-Unsubscribe` + `List-Unsubscribe-Post: List-Unsubscribe=One-Click` headers (RFC 8058).
  - **How to apply:** any NEW marketing template must include `{{UNSUBSCRIBE_URL}}` in its footer or it silently ships with no unsubscribe link/headers. Transactional templates (password reset, etc.) intentionally omit it.

- **Unsubscribe tokens are stateless HMAC.** `unsubscribeToken(email)` = HMAC-SHA256(`SESSION_SECRET`, lowercased+trimmed email), first 32 hex chars. Verified with `timingSafeEqual`.
  - **Why:** it hard-fails (throws) if `SESSION_SECRET` is absent rather than falling back to a guessable secret — a fallback would make the unauthenticated `/api/unsubscribe` state change trivially forgeable.

- **Public `/api/unsubscribe`** handles GET (link click → white-bg confirmation page) and POST (one-click). Matches user by `lower(trim(email))` and sets `marketingOptIn=false`.

- **Owner direction:** one email option on by default for new accounts, no email checkbox during onboarding, editable in private collector settings. Password resets, receipts and other essential system messages must not carry a marketing opt-out or depend on the marketing switch.
  **Why:** The owner wants anyone with an email option on to hear from MCV except deliberate opt-outs, deleted accounts and other exclusions. Historical unsubscribes left the separate email-updates flag on; the old state alone cannot distinguish a deliberate unsubscribe from an inherited default.
  **How to apply:** Preserve deliberate opt-outs and suppression checks. Don't infer an individual collector's historical choice from the legacy email-updates default.

- **Christmas 2026 was MCV’s first-year celebration, not a general frequency exemption.**
  **Why:** The owner authorized a one-time exception for the Christmas 2026 campaign only. Normal consent, suppression and subsequent 14-day restrictions still apply. Publishing is not permission to send.
  **How to apply:** Do not carry the exception over to future holiday or recap mail. The existing Resend integration returned restricted access on a usage read; verify provider capacity separately rather than equating MCV's monthly budget with the paid plan.
