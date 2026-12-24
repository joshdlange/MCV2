import test from 'node:test';
import assert from 'node:assert/strict';
import { LIFECYCLE_EMAILS } from '../jobs/lifecycleEmails';
import { passwordResetTemplate, passwordResetConfirmationTemplate, inactiveUserTemplate, weeklyDigestTemplate, thanks2uCouponTemplate, vaultUpgradeAnnouncementTemplate } from '../services/emailTemplates';
import { renderChristmas } from '../holiday/template';

const collector = { displayName: 'Collector' };
test('account security and payment notices omit marketing controls', () => {
  const billing = LIFECYCLE_EMAILS.find(row => row.key === 'payment-failed')!.render(collector);
  for (const body of [billing.html, billing.text, passwordResetTemplate({email:'test@example.invalid'},'https://example.invalid/reset'), passwordResetConfirmationTemplate(collector)]) {
    assert.doesNotMatch(body, /unsubscribe|email preferences/i);
  }
});

test('all nontransactional journeys and campaign templates include unsubscribe', () => {
  for (const row of LIFECYCLE_EMAILS.filter(row => !row.transactional)) {
    const {html, text} = row.render(collector);
    assert.ok(html.includes('{{UNSUBSCRIBE_URL}}'), row.key);
    assert.ok(text.includes('{{UNSUBSCRIBE_URL}}'), row.key);
  }
  for (const html of [renderChristmas({copies:0,offer:true}), inactiveUserTemplate(collector), weeklyDigestTemplate(collector,[]), thanks2uCouponTemplate(collector), vaultUpgradeAnnouncementTemplate().html]) {
    assert.ok(html.includes('{{UNSUBSCRIBE_URL}}'));
  }
});
