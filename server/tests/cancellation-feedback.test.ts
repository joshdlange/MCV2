import assert from "node:assert/strict";
import test from "node:test";

process.env.SESSION_SECRET ||= "test-session-secret";

const fb = await import("../services/cancellationFeedback");
const { getLifecycleEmail } = await import("../jobs/lifecycleEmails");

const now = new Date("2026-12-11T18:00:00Z");
const base = {
  provider: "stripe", status: "cancellation_scheduled", occurredAt: new Date("2026-12-11T17:00:00Z"),
  activatedAt: new Date("2026-12-10T00:00:00Z"), now, isProduction: true,
};

test("feedback token round-trips and rejects tampering", () => {
  const t = fb.createFeedbackToken(42, "apple", now);
  assert.deepEqual(fb.verifyFeedbackToken(t, now), { userId: 42, provider: "apple" });
  assert.equal(fb.verifyFeedbackToken(t.replace("42.", "43."), now), null);
  assert.equal(fb.verifyFeedbackToken(t.replace("apple", "stripe"), now), null);
  assert.equal(fb.verifyFeedbackToken("garbage", now), null);
  assert.equal(fb.verifyFeedbackToken("", now), null);
});

test("feedback token expires after 60 days", () => {
  const t = fb.createFeedbackToken(7, "stripe", now);
  assert.ok(fb.verifyFeedbackToken(t, new Date(now.getTime() + fb.TOKEN_TTL_MS - 1000)));
  assert.equal(fb.verifyFeedbackToken(t, new Date(now.getTime() + fb.TOKEN_TTL_MS + 1000)), null);
});

test("unsubscribe-style signatures cannot be reused as feedback tokens", () => {
  // Different message prefix means an HMAC over another payload never verifies.
  const t = fb.createFeedbackToken(1, "stripe", now);
  const [a, b, c] = t.split(".");
  assert.equal(fb.verifyFeedbackToken(`${a}.${b}.${c}.${"0".repeat(32)}`, now), null);
});

test("only recent cancellations after activation, in production, trigger", () => {
  assert.equal(fb.shouldRequestFeedback(base), true);
  assert.equal(fb.shouldRequestFeedback({ ...base, provider: "apple", status: "churned_canceled" }), true);
  assert.equal(fb.shouldRequestFeedback({ ...base, isProduction: false }), false);
  assert.equal(fb.shouldRequestFeedback({ ...base, activatedAt: null }), false, "switched off");
  assert.equal(fb.shouldRequestFeedback({ ...base, occurredAt: new Date("2026-12-09T00:00:00Z") }), false, "before activation");
  assert.equal(fb.shouldRequestFeedback({ ...base, activatedAt: new Date("2026-11-01T00:00:00Z"), occurredAt: new Date("2026-12-01T00:00:00Z") }), false, "older than 7 days");
  assert.equal(fb.shouldRequestFeedback({ ...base, status: "churned_declined" }), false, "payment failure is not a cancellation");
  assert.equal(fb.shouldRequestFeedback({ ...base, status: "payment_declined" }), false);
  assert.equal(fb.shouldRequestFeedback({ ...base, status: "paying" }), false);
  assert.equal(fb.shouldRequestFeedback({ ...base, provider: "complimentary" }), false);
});

test("submission validation requires a known reason and caps the note", () => {
  assert.deepEqual(fb.validateSubmission("too_expensive", "  "), { reason: "too_expensive", details: null });
  assert.deepEqual(fb.validateSubmission("other", " hi "), { reason: "other", details: "hi" });
  assert.ok("error" in fb.validateSubmission("", "x"));
  assert.ok("error" in fb.validateSubmission("free_month", ""));
  assert.ok("error" in fb.validateSubmission("other", "x".repeat(fb.DETAILS_MAX + 1)));
});

test("feedback page escapes stored text and token", () => {
  const html = fb.renderFeedbackForm('a"b', { selected: "other", details: "<script>alert(1)</script>" });
  assert.ok(!html.includes("<script>alert"));
  assert.ok(html.includes("&lt;script&gt;"));
  assert.ok(html.includes('value="a&quot;b"'));
  assert.ok(html.includes('value="other" checked'));
});

test("email is a draft, cap-exempt, has unsubscribe and no offers", () => {
  const def = getLifecycleEmail("cancellation-feedback");
  assert.ok(def);
  assert.equal(def!.active, false);
  assert.equal(def!.exemptFromCap, true);
  assert.equal(def!.transactional, undefined, "marketing opt-in must still apply");
  assert.ok(def!.jobName.startsWith("lifecycle-"));
  const { html, text } = def!.render({ ctx: { feedbackUrl: "https://app.marvelcardvault.com/api/cancellation-feedback?t=abc" } });
  assert.ok(html.includes("{{UNSUBSCRIBE_URL}}"));
  assert.ok(html.includes("cancellation-feedback?t=abc"));
  assert.ok(!html.includes("—") && !text.includes("—"), "no em dashes");
  for (const banned of ["/subscribe", "discount", "% off", "coupon", "Restart Super Hero"]) {
    assert.ok(!html.includes(banned), `must not contain ${banned}`);
  }
  assert.ok(!html.includes("www.marvelcardvault.com"), "links must point to the app domain");
});
