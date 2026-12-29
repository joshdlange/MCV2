// Verify the actual compiler output, not the build machine's environment flags.
import assert from 'node:assert/strict';
import {readFile, readdir, access} from 'node:fs/promises';
const forbidden = /card-navigation-harness|__dev\/card-navigation|billing-harness|Simulated Stripe Checkout|__dev\/billing|previewAs|mcv-preview-role|x-mcv-preview|mcvqa_|MCV_PREVIEW_ROLES|__preview\/sample|acceptanceFixture|acceptanceUser|allowedPreviewRequest|dev_scan_review\/mcv-preview|CONFIRM-HISTORY|CONFIRM-DEFINITION/i;
const server = await readFile('dist/index.js','utf8');
assert.ok(!forbidden.test(server),'Preview functionality or manual history command in production server');
for (const key of ['verifyIdToken','/api/auth/sync','/api/picture-perfect','/api/pc-binders/:id/export']) {
  assert.ok(server.includes(key),`Missing production code: ${key}`);
}
for (const file of await readdir('dist/public',{recursive:true})) {
  if (/\.(js|html|mjs)$/.test(file)) {
    assert.ok(!forbidden.test(await readFile(`dist/public/${file}`,'utf8')), `Forbidden preview code: ${file}`);
  }
}
await access('badge_images/picture_perfect.webp');
console.log('Release boundary passed: no preview selectors, fixture identities, sample routes or manual reconciliation commands.');
