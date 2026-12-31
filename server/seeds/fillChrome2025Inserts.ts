import { eq, inArray, sql } from 'drizzle-orm';
import { db } from '../db';
import { cards, cardSets, mainSets } from '../../shared/schema';

// Printed IDs: Topps_Marvel_Chrome_Checklist_2025.pdf (Topps, June 2025).
// Parallel coverage: https://www.tradercracks.com/2025-topps-chrome-marvel-trading-cards-checklist
// No inferred plain versions, Red vs Red Wave, or unnumbered art.
const marker = 'chrome2025_verified_locked_inserts';
const parent = '2025 Topps Chrome Marvel';
const relic = ['Gold Wave', 'Orange', 'Black', 'Red Wave', 'SuperFractor'];
const multi = ['Black', 'Orange', 'Superfractor'];
const groups: [string, string[], Record<string, string>][] = [
  ['60 Years of S.H.I.E.L.D.', ['Black Refractor', 'Red Wave Refractor', 'Superfractor'], {'TS-1': '60 Years of S.H.I.E.L.D.'}],
  ['Marvel Comics Facsimile Dual Autographs', multi, {
    'FD-DS': 'Silver Surfer and Doctor Doom', 'FD-RG': 'Rocket Raccoon and Groot',
    'FD-SP': 'Tony Stark and Peter Parker', 'FD-WW': 'Black Widow and Scarlet Witch',
  }],
  ['Marvel Comics Facsimile Triple Autographs', multi, {
    'FT-CIB': 'Captain America, Black Panther and Iron Man', 'FT-HSW': 'Spider-Man, Wolverine and Hulk',
    'FT-PBG': 'Ghost-Spider, Black Cat and Psylocke', 'FT-SGD': 'Star-Lord, Gamora and Drax',
  }],
  ['Marvel Comics Facsimile Quad Autographs', ['Superfractor'], {'FQ-FF': 'The Thing, Human Torch, Invisible Woman and Mister Fantastic'}],
  ['Marvel Zombies 20th Anniversary Relics', relic, {'MZ-1': 'Marvel Zombies'}],
  ["Reed and Sue's 60th Anniversary Diamond Relics", [...relic, 'Confetti'], {'RS-1': 'Reed and Sue'}],
  ['The New Avengers 20th Anniversary Autograph Relics', relic, {'AR-1': 'Steve McNiven'}],
  ['X-Men Giant Size 50th Anniversary Relics', [...relic, 'X-Fractor'], {'XGS-1': 'X-Men'}],
];
export const verifiedChrome = groups.flatMap(([title, variants, subjects]) => variants.map(variant => ({
  name: `${parent} - ${title} ${variant}`, subjects,
})));

export async function fillChrome2025Inserts(database: Pick<typeof db,'execute'|'transaction'> = db) {
  const done = sql`select 1 from startup_migrations where name=${marker}`;
  if ((await database.execute(done)).rows.length) return 0;
  return database.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${marker}))`);
    if ((await tx.execute(done)).rows.length) return 0;
    const targets = await tx.select({id:cardSets.id,name:cardSets.name}).from(cardSets)
      .innerJoin(mainSets,eq(cardSets.mainSetId,mainSets.id))
      .where(sql`${mainSets.slug}='2025-topps-chrome-marvel' and ${mainSets.name}=${parent}
        and ${mainSets.isActive} and ${mainSets.archivedAt} is null and ${cardSets.isActive}
        and ${cardSets.archivedAt} is null and ${cardSets.totalCards}=0
        and ${inArray(cardSets.name,verifiedChrome.map(s=>s.name))}`).orderBy(cardSets.id).for('update');
    const ids = new Map(targets.map(s=>[s.name,s.id]));
    if (targets.length!==32 || ids.size!==32 || verifiedChrome.length!==32) throw Error('Chrome 2025 target list changed');
    const conflict = await tx.execute(sql`select 1 from cards c join card_sets s on s.id=c.set_id
      join main_sets m on m.id=s.main_set_id where m.slug='2025-topps-chrome-marvel' and
      (${inArray(sql`c.set_id`,targets.map(s=>s.id))} or (c.card_number||' '||c.name) ~*
      '(FD-(DS|RG|SP|WW)|FT-(CIB|HSW|PBG|SGD)|FQ-FF|(AR|TS|MZ|XGS|RS)-1)($|[^A-Za-z0-9])') limit 1`);
    if (conflict.rows.length) throw Error('Chrome 2025 insert overlap; review before adding');
    const rows = verifiedChrome.flatMap(s=>Object.entries(s.subjects).map(([cardNumber,name])=>({
      setId:ids.get(s.name)!,cardNumber,name,isInsert:true,rarity:'Insert',
    })));
    if (rows.length!==50) throw Error('Unexpected Chrome checklist size');
    await tx.insert(cards).values(rows);
    for (const count of [1,4]) {
      const setIds=verifiedChrome.filter(s=>Object.keys(s.subjects).length===count).map(s=>ids.get(s.name)!);
      await tx.update(cardSets).set({totalCards:count,isInsertSubset:true}).where(inArray(cardSets.id,setIds));
    }
    await tx.execute(sql`insert into startup_migrations(name) values(${marker})`);
    return rows.length;
  });
}
