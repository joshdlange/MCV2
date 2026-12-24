import test from 'node:test';
import assert from 'node:assert/strict';
import { sql } from 'drizzle-orm';
import { db, pool } from '../db';
import { giftStart, giftEnd } from '../../shared/holiday';
import { queueCatchUp, catchUpRecheck } from '../holiday/catchUp';
import { audience } from '../holiday/audience';
import { renderChristmas } from '../holiday/template';
import { saveEmailChoice } from '../services/emailChoice';
import { accountDeletionRecipientHash } from '../services/accountDeletion';

test('Christmas second wave: engagement, duplicate guards, concurrent startup, preference changes', async t => {
  t.after(() => pool.end());
  await db.transaction(async tx => {
    await tx.execute(sql`set local search_path = pg_temp, pg_catalog`);
    const fixtures = [
      `create temp table holiday_campaign(id int primary key, community jsonb) on commit drop`,
      `create temp table holiday_queue(user_id int primary key,recipient_hash text unique,state text default 'pending') on commit drop`,
      `create temp table users(id int, email text, email_updates boolean, marketing_opt_in boolean,total_logins int, firebase_uid text default 'fixture', plan text, is_admin boolean, complimentary_access_granted_at timestamp, upgraded_at timestamp, stripe_customer_id text, stripe_subscription_id text, apple_original_transaction_id text) on commit drop`,
      `create temp table email_logs(id int,user_id int,email text,job_name text,status text,provider_message_id text,sent_at timestamp) on commit drop`,
      `create temp table email_events(email text,event_type text,provider_message_id text) on commit drop`,
      `create temp table user_collections(user_id int,quantity int) on commit drop`,
      `create temp table subscription_truth_snapshots(user_id int) on commit drop`,
      `create temp table account_deletion_jobs(user_id int) on commit drop`,
      `create temp table account_deletion_email_suppressions(recipient_hash text) on commit drop`,
      `insert into users(id,email,email_updates,marketing_opt_in,total_logins) select n,n||'@example.invalid',n<>2,n=3,case when n=12 then 1 else 2 end from generate_series(1,14) n`,
      `insert into holiday_campaign values(2026,'{}')`,
      `insert into holiday_queue values(1,'previous','sent')`,
      `insert into email_logs values(1,44,' 4@EXAMPLE.invalid ','campaign-christmas-2026','sent',null,now())`,
      `insert into email_events values('5@example.invalid','complained',null),('6@example.invalid','bounced',null),('13@example.invalid','unsubscribed',null)`,
      `insert into account_deletion_jobs values(7)`,
      `update users set email='9@example.invalid' where id=10`,
    ];
    for(const stmt of fixtures) await tx.execute(sql.raw(stmt));
    await tx.execute(sql`insert into account_deletion_email_suppressions values(${accountDeletionRecipientHash('8@example.invalid')})`);
    assert.equal(await queueCatchUp(tx,10,giftStart-1),0);
    assert.equal(await queueCatchUp(tx,10,giftEnd-60000),0);
    assert.equal(await queueCatchUp(tx,1,giftStart),'wait');
    assert.equal(await db.transaction(other=>queueCatchUp(other,10,giftStart)),'wait');
    assert.equal(await queueCatchUp(tx,10,giftStart),2);
    const result = await tx.execute(sql`select user_id from holiday_queue where state='pending' order by user_id`);
    assert.deepEqual(result.rows,[{user_id:11},{user_id:14}]);
    const check = async () => (await tx.execute(sql`select id from users u where id=11 and ${catchUpRecheck(11,'11@example.invalid',2)}`)).rows.length;
    assert.equal(await check(),1);
    assert.equal((await audience(11,false,tx)).people.length,0);
    assert.equal((await audience(11,true,tx)).people.length,1);
    await saveEmailChoice(tx,11,false);
    await saveEmailChoice(tx,11,true); // stale popup cannot reverse a no
    assert.equal(await check(),0);
    assert.equal((await audience(11,true,tx)).people.length,0);
    await saveEmailChoice(tx,14,true);
    assert.equal((await audience(14,false,tx)).people.length,1);
    await tx.execute(sql`update holiday_queue set state='sent'`);
    await tx.execute(sql`update users set total_logins=3`);
    assert.equal(await queueCatchUp(tx,10,giftStart),0);
  });
});

test('one-time email has an accurate footer, unsubscribe, and original offer',()=>{
  const html=renderChristmas({copies:0,offer:true},true);
  assert.doesNotMatch(html,/You opted in/);
  assert.match(html,/XMAS2026/);
  assert.ok(html.includes('{{UNSUBSCRIBE_URL}}'));
});
