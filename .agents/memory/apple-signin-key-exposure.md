---
name: Apple Sign in with Apple key exposure
description: The committed .p8 is the Sign in with Apple key used only in Firebase's Apple provider; app code never reads it.
---
The Apple key in attached_assets (key ID QKK685YD3G, "appleMCVkey") is a Sign in with Apple key, pasted into Firebase Auth's Apple provider (OAuth code flow). No server code, env secret, RevenueCat, APNs or App Store Connect automation uses it; native iOS sign-in verifies Apple identity tokens against Apple's public JWKS.
**Why:** committed 2026-03-08 by mistake; removed only on the release branches (2026-11-18), still tracked on main and present in all history as of Dec 2026.
**How to apply:** rotating it means creating a new Sign in with Apple key in Apple Developer → Keys, updating Firebase → Authentication → Sign-in method → Apple, then revoking the old key. Never commit .p8 files; owner approval needed for history rewrite.
Dec 2026: .gitignore now blocks *.p8/*.pem/*.key/keystores/AuthKey_*; owner approved removing the old .p8 from the codebase (done, no history rewrite); key rotation deferred by owner — do not touch Apple/Firebase/auth/native config.
