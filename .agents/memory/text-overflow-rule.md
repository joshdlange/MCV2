---
name: Text overflow rule
description: Owner rule that text must never spill, clip or squeeze outside its container at any screen width.
---
The owner (Dec 2026) requires that text never sits outside its container, at any screen width. They reported two "tipping point" widths between phone and desktop that should never have passed QA: the set header squeezed the title to one letter per line, and the countdown's "Min" spilled out of its box.
**Why:** the owner considers this a QA failure regardless of how rare the width is.
**How to apply:** check layout changes at intermediate widths (768–1280, where the sidebar appears) as well as phone and desktop. The dev checker script reports spilled, clipped and squeezed text. A plain screenshot at 390/1440 misses these bugs.
