import pg from "pg"; import fs from "node:fs";
const rows=fs.readFileSync("generated-artifacts/catalog-images/batch6/consolidated_20261209_113816_production_manifest.csv","utf8").trim().split("\n").slice(1).map(l=>l.match(/"([^"]*)"/g).map(s=>s.slice(1,-1)));
const db=new pg.Client({connectionString:process.env.NEON_DATABASE_URL}); await db.connect(); await db.query("BEGIN READ ONLY");
const ids=rows.map(r=>+r[0]);
const live=new Map((await db.query("SELECT id, coalesce(front_image_url,'') u FROM cards WHERE id=ANY($1)",[ids])).rows.map(r=>[r.id,r.u]));
let mism=0, addHasImg=0; for(const r of rows){const exp=r[16]||"", u=live.get(+r[0]); if(exp!==u){mism++; if(mism<4)console.log(r[0],r[4],JSON.stringify(exp).slice(0,80),'->',u.slice(0,80));} }
console.log({mismatched:mism});
console.log((await db.query("SELECT count(*) refs FROM dev_scan_reference_overrides WHERE card_id=ANY($1)",[ids])).rows, (await db.query("SELECT count(*) total FROM dev_scan_reference_overrides")).rows);
console.log((await db.query("SELECT count(*) prior FROM catalog_image_imports WHERE card_id=ANY($1)",[ids])).rows);
await db.query("ROLLBACK"); await db.end();
