import test from 'node:test';
import assert from 'node:assert/strict';
import {pool} from '../db';
import {awardOwnerPicture} from '../services/picturePerfect';
import {computeUserXp} from '../services/xpService';

test('owner-only publication award is quiet, atomic, and survives simultaneous and repeated boots',
  {skip: process.env.OWNER_PICTURE_FIXTURE !== 'yes'}, async t=>{
  t.after(()=>pool.end());
  assert.equal(new URL(pool.options.connectionString!).hostname,'127.0.0.1');
  const q=async(text:string)=>(await pool.query(text)).rows;
  assert.equal((await q('select current_database() d'))[0].d,'owner_picture_fixture');
  const address='owner@example.invalid';
  for(const key of ['PICTURE_PERFECT_ENABLED','TRUSTED_PHOTOS_ENABLED','PICTURE_HISTORY_ENABLED']) delete process.env[key];
  process.env.NODE_ENV='development';
  assert.equal(await awardOwnerPicture(address),'disabled');
  process.env.NODE_ENV='production';delete process.env.REPLIT_DEPLOYMENT;
  assert.equal(await awardOwnerPicture(address),'disabled');
  process.env.REPLIT_DEPLOYMENT='1';
  await q(`insert into users(id,username,email,firebase_uid,is_admin) values
    (1,'owner','owner@example.invalid','fixture1',false),(2,'admin','other@example.invalid','fixture2',true)`);
  await assert.rejects(awardOwnerPicture(address),/Owner unavailable/);
  assert.equal((await q('select 1 from startup_migrations')).length,0);
  await q('update users set is_admin=true where id=1');
  const before=await computeUserXp(1);
  const results=await Promise.all([awardOwnerPicture(address),awardOwnerPicture(address)]);
  assert.deepEqual(results.sort(),['awarded','complete']);
  assert.equal(await awardOwnerPicture(address),'complete');
  assert.deepEqual(await q(`select user_id,retro,name,points from user_badges join badges on badges.id=badge_id`),
    [{user_id:1,retro:true,name:'Picture Perfect',points:250}]);
  assert.equal((await computeUserXp(1)).totalXp-before.totalXp,250);
  for(const table of ['notifications','feed_events','pending_card_images','photo_controls','xp_events'])
    assert.equal((await q(`select 1 from ${table}`)).length,0);
  assert.equal((await q('select 1 from users where trusted_uploader')).length,0);
});
