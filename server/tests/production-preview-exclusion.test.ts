import test from 'node:test';
import assert from 'node:assert/strict';
import { previewEnabled, acceptanceUser, sampleImage } from '../devAcceptance';
import { pool } from '../db';
import { binderExportEnabled } from '../pcBinderExport';
import { liveEnabled, bypassEnabled } from '../services/picturePerfect';
import { historyPage } from '../services/photoHistory';

// Defense in depth for unbundled source. The release build additionally checks
// the actual JS for the absence of these routes and selectors.
test('production rejects preview roles even with the preview variable enabled', async t => {
  t.after(() => pool.end());
  for (const flag of ['PC_BINDER_EXPORT_ENABLED','PICTURE_PERFECT_ENABLED','TRUSTED_PHOTOS_ENABLED','PICTURE_HISTORY_ENABLED']) delete process.env[flag];
  process.env.NODE_ENV = 'production';
  process.env.MCV_PREVIEW_ROLES = 'true';
  assert.equal(binderExportEnabled(), false);
  assert.equal(liveEnabled(), false);
  assert.equal(bypassEnabled(), false);
  await assert.rejects(historyPage(0,true),/History disabled/);
  for (const deployment of ['', '1']) {
    process.env.REPLIT_DEPLOYMENT = deployment;
    assert.equal(previewEnabled(), false);
    for (const role of ['super','side','review','photo','exit','1']) {
      assert.equal(await acceptanceUser('fixture-admin',role),null);
    }
    await assert.rejects(sampleImage(1), /Invalid sample/);
  }
  process.env.NODE_ENV = 'development';
  assert.equal(previewEnabled(),false);
  assert.equal(pool.totalCount,0);
});
