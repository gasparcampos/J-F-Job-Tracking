// One-off: import the Access material stock (exported by export-materials.ps1)
// into the `materials` collection. Each doc's id is the material number
// (Access CONTADOR), so a re-run overwrites the same docs instead of
// duplicating them. The app's next new material gets the number after the
// highest one imported.
// Usage: node scripts/legacy/import-materials.mjs <materials.json> [--write]
import { readFileSync } from 'node:fs';
import { db } from './db.mjs';

const [file, flag] = process.argv.slice(2);
const write = flag === '--write';
const rows = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));

const clean = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== ''));
const up = (s) => (s ? String(s).toUpperCase().replace(/\s+/g, ' ').trim() : undefined);
// "N/A" and the like mean nothing was there.
const val = (s) => (s == null || /^(N\/?A|-+|\.)$/i.test(String(s).trim()) ? undefined : String(s).trim());

const docs = rows.map((r) => {
  const number = Number(r.CONTADOR);
  const code = val(r.CODE);
  const active = r.ACTIVE === true;
  // No date in Access -> sort below everything dated.
  const stamp = r.IN ? `${r.IN}T12:00:00.000Z` : '2000-01-01T00:00:00.000Z';
  return {
    id: String(number),
    data: clean({
      number,
      oldCode: code && code !== String(number) ? code : undefined,
      qty: r.QTY,
      heat: val(r.HEAT),
      od: r.OD,
      innerD: r.ID,
      length: r.LONG,
      poNumber: val(r.PO),
      jobNumber: val(r.REF_JF),
      dateIn: r.IN,
      place: up(val(r.PLACE)),
      type: up(r.TYPEE),
      spec: r.SPECT,
      shape: up(r.CLASE),
      employee: up(r.EMPLOYEE),
      notes: r.NOTAS,
      active,
      dateOut: r['MATERIAL EXIT'],
      source: 'access-tblSuppliers',
      createdAt: stamp,
      updatedAt: stamp,
    }),
  };
});

const bad = docs.filter((d) => !Number.isInteger(d.data.number) || d.data.number <= 0);
const ids = new Set(docs.map((d) => d.id));
const last = Math.max(...docs.map((d) => d.data.number));
console.log(`rows: ${docs.length}  unique numbers: ${ids.size}  bad numbers: ${bad.length}`);
console.log(`in stock: ${docs.filter((d) => d.data.active).length}  out: ${docs.filter((d) => !d.data.active).length}`);
console.log(`old CODE kept (differs from number): ${docs.filter((d) => d.data.oldCode).length}`);
console.log(`highest number: ${last} -> next new material: ${last + 1}`);
console.log('sample:', JSON.stringify(docs.at(-1)));
if (bad.length || ids.size !== docs.length) {
  console.error('Stopping: numbers must be unique positive integers.');
  process.exit(1);
}
if (!write) process.exit(0);

for (let i = 0; i < docs.length; i += 400) {
  const batch = db.batch();
  for (const d of docs.slice(i, i + 400)) batch.set(db.collection('materials').doc(d.id), d.data);
  await batch.commit();
  process.stdout.write(`\rwrote ${Math.min(i + 400, docs.length)}/${docs.length}`);
}
// The counter never goes down (materials added in the app keep their numbers).
const stateRef = db.collection('materialsMeta').doc('state');
await db.runTransaction(async (tx) => {
  const cur = Number((await tx.get(stateRef)).data()?.lastNumber ?? 0);
  tx.set(stateRef, { lastNumber: Math.max(cur, last) }, { merge: true });
});
console.log('\ndone');
