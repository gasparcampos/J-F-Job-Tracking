// One-off: import the Access extra parts (exported by export-extra-parts.ps1)
// into the `extraParts` collection. Doc ids are `legacy-xp-<MASTER ID>`, so a
// re-run overwrites the same docs instead of duplicating them.
// Usage: node scripts/legacy/import-extra-parts.mjs <extra-parts.json> [--write]
import { readFileSync } from 'node:fs';
import { db } from './db.mjs';

const [file, flag] = process.argv.slice(2);
const write = flag === '--write';
const rows = JSON.parse(readFileSync(file, 'utf8').replace(/^﻿/, ''));

// Same list as src/lib/extra-parts-places.ts. Access spells racks loosely
// ("RACK - A--4", "RACK-  A--3"); those snap to the dropdown's spelling.
const PLACE_OPTIONS = [
  'AA-2', 'AA-3', 'AA-4', 'AA-5', 'AA-6', 'AA-7', 'AA-8',
  'RACK-A', 'RACK-A--1', 'RACK-A--2', 'RACK-A--3', 'RACK-A--4', 'RACK-A--5',
  'RACK-B', 'RACK-B--1', 'RACK-B--2', 'RACK-B--3', 'RACK-B--4', 'RACK-B--5',
  '#39', '#40', '#41', '#42', '#43', '#44', '#45',
];
const placeKey = (s) => s.toUpperCase().replace(/\s+/g, '').replace(/^RACK-*/, 'RACK-');
const byKey = new Map(PLACE_OPTIONS.map((p) => [placeKey(p), p]));
// Places off the list keep their Access name, uppercased, with the RACK
// spacing variants merged ("RACK C--4" / "RACK- C--4" -> "RACK-C--4").
const normPlace = (s) => {
  if (!s || /^[.0]$/.test(s)) return undefined;
  const key = placeKey(s);
  if (byKey.has(key)) return byKey.get(key);
  return /^RACK/i.test(s) ? key : s.toUpperCase().replace(/\s+/g, ' ');
};

const clean = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== ''));
const iso = (d) => (d ? `${d}T12:00:00.000Z` : undefined);

// Link to the board job when that job is still on the board.
const boardIds = new Set((await db.collection('jobs').select().get()).docs.map((d) => d.id));

const docs = rows.map((r) => {
  const notes = [r.PART_NOTES, r.PART_JF && `PART JF: ${r.PART_JF}`].filter(Boolean).join(' | ');
  const active = r['PART-ACTIVE'] === true;
  // No date in Access -> sort below everything dated (list is newest first).
  const stamp = iso(r.PART_DATE || r['OERDER DATE']) ?? '2000-01-01T00:00:00.000Z';
  return {
    id: `legacy-xp-${r.ID}`,
    data: clean({
      jobId: boardIds.has(`legacy-${r.ID}`) ? `legacy-${r.ID}` : undefined,
      jobNumber: r['JOB#'],
      company: r.COMPANY,
      dwgNumber: r['DWG#'],
      partNumber: r['PART#'],
      poNumber: r['PO##'],
      name: r.NAME,
      heatNumber: r['HEAT#'],
      partQty: r.PART_QTY,
      place: normPlace(r.PART_UBICACION),
      partDate: r.PART_DATE,
      employeeName: r.EMPP_,
      partNotes: notes,
      active,
      exitDate: active ? undefined : r.PART_EXIT,
      source: 'access-master',
      legacyId: `legacy-${r.ID}`,
      createdAt: stamp,
      updatedAt: stamp,
    }),
  };
});

const active = docs.filter((d) => d.data.active).length;
const offList = new Map();
for (const d of docs) {
  const p = d.data.place;
  if (p && !PLACE_OPTIONS.includes(p)) offList.set(p, (offList.get(p) || 0) + 1);
}
console.log(`rows: ${docs.length}  active: ${active}  inactive: ${docs.length - active}`);
console.log(`linked to board job: ${docs.filter((d) => d.data.jobId).length}`);
console.log(`places snapped to dropdown: ${docs.filter((d) => d.data.place && PLACE_OPTIONS.includes(d.data.place)).length}`);
console.log(`places not in dropdown (${offList.size}):`, [...offList].sort((a, b) => b[1] - a[1]).map(([p, n]) => `${p}=${n}`).join(', '));
console.log('sample:', JSON.stringify(docs.at(-1)));
if (!write) process.exit(0);

for (let i = 0; i < docs.length; i += 400) {
  const batch = db.batch();
  for (const d of docs.slice(i, i + 400)) batch.set(db.collection('extraParts').doc(d.id), d.data);
  await batch.commit();
  process.stdout.write(`\rwrote ${Math.min(i + 400, docs.length)}/${docs.length}`);
}
console.log('\ndone');
