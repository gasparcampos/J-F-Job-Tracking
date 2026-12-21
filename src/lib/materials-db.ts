/**
 * Material stock (was the Access table tblSuppliers). Each material is a doc
 * in `materials` whose id is its number; the next number comes from a
 * counter in `materialsMeta/state`, so two people adding at once never get
 * the same one.
 */
import { firestore } from './firebase-admin';
import { liveDocs } from './live-version';
import { todayIso } from './po-shared';
import { MATERIAL_TEXT_FIELDS, type Material, type MaterialInput } from '@/types/material';

const MATERIALS = 'materials';
const col = () => firestore.collection(MATERIALS);
const stateRef = () => firestore.collection('materialsMeta').doc('state');

const str = (v: unknown) => (v == null ? '' : String(v).trim());

function docToMaterial(id: string, d: FirebaseFirestore.DocumentData): Material {
  const m: Material = {
    id,
    number: Number(d.number ?? id) || 0,
    active: d.active !== false,
    createdAt: str(d.createdAt),
    updatedAt: str(d.updatedAt),
  };
  for (const k of MATERIAL_TEXT_FIELDS) {
    const v = str(d[k]);
    if (v) m[k] = v;
  }
  return m;
}

/** Only the known fields, trimmed (blank ones are kept as '' so an edit can clear them). */
function clean(body: Record<string, unknown>): MaterialInput {
  const out: MaterialInput = {};
  for (const k of MATERIAL_TEXT_FIELDS) if (k in body) out[k] = str(body[k]);
  if ('active' in body) out.active = body.active !== false;
  return out;
}

/** Turning a material off stamps the day it left; back on clears it. */
function stampOut(data: MaterialInput, before: Material | null) {
  if (data.active === false && (before?.active ?? true) && !data.dateOut) data.dateOut = todayIso();
  if (data.active === true && before && !before.active && data.dateOut === undefined) data.dateOut = '';
}

export const materialsDB = {
  /** Every material, newest number first. `live` serves the listener's copy (no reads). */
  async findAll(opts?: { live?: boolean }): Promise<Material[]> {
    let docs = opts?.live ? await liveDocs(MATERIALS) : null;
    if (!docs) docs = (await col().get()).docs.map((d) => ({ id: d.id, data: d.data() }));
    return docs.map((d) => docToMaterial(d.id, d.data)).sort((a, b) => b.number - a.number);
  },

  async findById(id: string): Promise<Material | null> {
    const d = await col().doc(String(id)).get();
    return d.exists ? docToMaterial(d.id, d.data()!) : null;
  },

  /** New material with the next number. */
  async create(body: Record<string, unknown>): Promise<Material> {
    const data = clean(body);
    if (!data.dateIn) data.dateIn = todayIso();
    if (data.active === undefined) data.active = true;
    stampOut(data, null);
    const now = new Date().toISOString();
    return firestore.runTransaction(async (tx) => {
      const state = await tx.get(stateRef());
      let next = Number(state.data()?.lastNumber ?? 0) + 1;
      // Never reuse a number (e.g. if the counter is behind the data).
      while ((await tx.get(col().doc(String(next)))).exists) next++;
      const doc = { ...data, number: next, createdAt: now, updatedAt: now };
      tx.set(col().doc(String(next)), doc);
      tx.set(stateRef(), { lastNumber: next }, { merge: true });
      return docToMaterial(String(next), doc);
    });
  },

  async update(id: string, body: Record<string, unknown>): Promise<Material | null> {
    const before = await this.findById(id);
    if (!before) return null;
    const data = clean(body);
    stampOut(data, before);
    await col().doc(before.id).set({ ...data, updatedAt: new Date().toISOString() }, { merge: true });
    return this.findById(id);
  },

  async delete(id: string): Promise<boolean> {
    const ref = col().doc(String(id));
    if (!(await ref.get()).exists) return false;
    await ref.delete();
    return true;
  },
};
