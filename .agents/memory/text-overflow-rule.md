---
name: Text overflow rule
description: Owner rule that text must never spill, clip or squeeze outside its container at any screen width.
---
The owner (Dec 2026) requires that text never sits outside its container, at any screen width. They reported two "tipping point" widths between phone and desktop that should never have passed QA: the set header squeezed the title to one letter per line, and the countdown's "Min" spilled out of its box.
**Why:** the owner considers this a QA failure regardless of how rare the width is.
**How to apply:** check layout changes at intermediate widths (768–1280, where the sidebar appears) as well as phone and desktop. The dev checker script reports spilled, clipped and squeezed text. A plain screenshot at 390/1440 misses these bugs.

**Missed live bug (Dec 2026):** the collector profile snapshot tiles collapsed to one-letter-wide labels in production because the sweep loaded the profile through a harness URL that rendered "Collector not found", so it reported 0 issues. A clean result is only trustworthy if the page actually rendered. Screenshot each route at least once, or confirm the expected content is present. A size container (`container-type: inline-size`) has zero content width, so inside a column flex layout it must be stretched explicitly.

**Owner clarification (Dec 2, 2026):** when text doesn't fit, shrink the font size (scale to the box) or wrap at word boundaries. Words must never be cut off, break mid-word, or bleed out of their box. Never fix overflow by narrowing the text's box.
**Why:** the owner's own words, after the snapshot-tile regression.
