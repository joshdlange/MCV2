import {sql, eq} from 'drizzle-orm';
import {db} from './db';
import {users} from '../shared/schema';

export function previewEnabled() {
  return process.env.NODE_ENV === 'development' && !process.env.REPLIT_DEPLOYMENT &&
    process.env.MCV_PREVIEW_ROLES === 'true';
}

// A normal verified Firebase admin is mandatory on EVERY request. No session,
// credential or privilege is created for a fixture. Never accept arbitrary IDs.
export async function acceptanceUser(uid: string, role: string) {
  if (!previewEnabled() || !['super','side','photo','review'].includes(role)) return null;
  const {rows:[fixture]} = await db.execute<{id:number}>(sql`
    select f.id from users f where current_database()='heliumdb'
    and exists(select 1 from users where firebase_uid=${uid} and is_admin=true)
    and f.firebase_uid is null and f.username=${'mcvqa_'+role}
    and f.email=${'mcvqa_'+role+'@acceptance.invalid'} and f.is_admin=${role==='review'}
    and f.stripe_customer_id is null and f.stripe_subscription_id is null`);
  if (!fixture) return null;
  const [user] = await db.select().from(users).where(eq(users.id,fixture.id));
  return user;
}

export async function allowedPreviewRequest(req: any) {
  if (req.method==='GET' || req.method==='HEAD') return true;
  if (req.method!=='POST') return false;
  const path = req.path;
  if (/^\/api\/(pc-binders\/\d+\/export|picture-perfect|social\/check-badges)$/.test(path)) return true;
  const card = path.match(/^\/api\/cards\/(\d+)\/(upload|submit-scan-image)$/);
  if (card) return (await db.execute(sql`select 1 from cards c join card_sets s on s.id=c.set_id
    where c.id=${card[1]} and s.slug='mcv-preview-lab-base'`)).rows.length===1;
  const review=path.match(/^\/api\/admin\/pending-images\/(\d+)\/(approve|reject)$/);
  if(review) return (await db.execute(sql`select 1 from pending_card_images p join users u on p.user_id=u.id
    join cards c on c.id=p.card_id join card_sets s on c.set_id=s.id where p.id=${review[1]}
    and u.username='mcvqa_photo' and u.firebase_uid is null and s.slug='mcv-preview-lab-base'`)).rows.length===1;
  if(path==='/api/admin/trusted-uploaders') {
    const {rows:[photo]}=await db.execute(sql`select id from users where username='mcvqa_photo' and firebase_uid is null`);
    return photo && (req.body?.userId === photo.id || (req.body?.userId == null && req.body?.identifier==='mcvqa_photo'));
  }
  return false;
}

// Numbered synthetic originals for the approval history and owner upload tests.
export async function sampleImage(n:number) {
  if (!previewEnabled() || !Number.isInteger(n) || n<1 || n>40) throw Error('Invalid sample');
  const {default:sharp} = await import('sharp');
  const hue=(n*137)%360;
  return sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="400" height="560"><rect width="400" height="560" fill="#101926"/><rect x="16" y="16" width="368" height="528" rx="24" fill="hsl(${hue},65%,30%)"/><g fill="white" text-anchor="middle" font-family="sans-serif" font-weight="bold"><text x="200" y="110" font-size="30">MCV TEST CARD</text><text x="200" y="340" font-size="150">${n}</text><text x="200" y="490" font-size="24">PREVIEW ONLY</text></g></svg>`)).png().toBuffer();
}
