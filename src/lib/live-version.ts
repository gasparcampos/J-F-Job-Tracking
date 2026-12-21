import { firestore } from './firebase-admin';

/**
 * Live "data version" for real-time sync between screens.
 *
 * Each server instance keeps ONE Firestore listener per collection (shared by
 * every browser), and tracks a fingerprint of the current data: an XOR of
 * hash(collection + docId + updateTime) over every document. Any create,
 * edit, move or delete changes the fingerprint.
 *
 * The fingerprint depends only on what's in Firestore, so every instance
 * reports the same value for the same data. Browsers poll this tiny value
 * every few seconds and only re-download the full board when it changes.
 */

// poMeta holds a single change counter bumped by every PO / supplier write
// (the ~7,000 POs themselves aren't watched).
const COLLECTIONS = ['jobs', 'departments', 'employees', 'extraParts', 'fixtures', 'gages', 'materials', 'poMeta'];

// 32-bit FNV-1a.
function fnv(str: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

interface LiveState {
  hash: number;
  // collection/docId -> that doc's hash contribution
  entries: Map<string, number>;
  // collection -> docId -> the doc's data, as the listener last saw it. The
  // list endpoints serve from here instead of re-reading Firestore.
  docs: Map<string, Map<string, FirebaseFirestore.DocumentData>>;
  ready: Promise<void>;
  // Collections whose listener has delivered at least one snapshot.
  loaded: Set<string>;
  unsubscribers: Array<() => void>;
  failed: boolean;
}

// Survive Next.js dev hot-reloads without stacking listeners.
const g = globalThis as unknown as { __jfLiveState?: LiveState };

function start(): LiveState {
  let resolveReady!: () => void;
  const state: LiveState = {
    hash: 0,
    entries: new Map(),
    docs: new Map(COLLECTIONS.map((c) => [c, new Map()])),
    ready: new Promise<void>((r) => (resolveReady = r)),
    loaded: new Set(),
    unsubscribers: [],
    failed: false,
  };

  for (const col of COLLECTIONS) {
    const unsub = firestore.collection(col).onSnapshot(
      (snap) => {
        for (const change of snap.docChanges()) {
          const key = `${col}/${change.doc.id}`;
          const old = state.entries.get(key);
          if (old !== undefined) {
            state.hash ^= old;
            state.entries.delete(key);
          }
          const docs = state.docs.get(col)!;
          if (change.type === 'removed') docs.delete(change.doc.id);
          else docs.set(change.doc.id, change.doc.data());
          if (change.type !== 'removed') {
            const t = change.doc.updateTime?.toMillis() ?? 0;
            const h = fnv(`${key}@${t}`);
            state.entries.set(key, h);
            state.hash ^= h;
          }
        }
        state.loaded.add(col);
        if (state.loaded.size === COLLECTIONS.length) resolveReady();
      },
      (err) => {
        // Listener died (network, credentials...). Drop this state so the
        // next request starts fresh listeners.
        console.error(`[live] listener error on ${col}:`, err);
        state.failed = true;
        resolveReady();
      }
    );
    state.unsubscribers.push(unsub);
  }

  return state;
}

function getState(): LiveState {
  const cur = g.__jfLiveState;
  if (cur && !cur.failed) return cur;
  if (cur) cur.unsubscribers.forEach((u) => u());
  g.__jfLiveState = start();
  return g.__jfLiveState;
}

/** Current data fingerprint, or null if the listeners aren't healthy. */
export async function getLiveVersion(): Promise<string | null> {
  const state = getState();
  // Wait (briefly) for the first snapshot of every collection.
  await Promise.race([state.ready, new Promise((r) => setTimeout(r, 8000))]);
  if (state.failed || state.loaded.size < COLLECTIONS.length) return null;
  return `${state.hash.toString(36)}.${state.entries.size}`;
}

/**
 * Every document of a watched collection, straight from this server's
 * listener (no Firestore reads). null when the listener isn't healthy:
 * the caller then reads Firestore itself.
 *
 * Only for what the screens show (the list endpoints): the data is as new as
 * the live version the screens poll, so a screen that reloads because the
 * version changed always gets that change. Code that writes and then reads
 * back must keep reading Firestore.
 */
export async function liveDocs(col: string): Promise<Array<{ id: string; data: FirebaseFirestore.DocumentData }> | null> {
  if (!COLLECTIONS.includes(col)) return null;
  const state = getState();
  await Promise.race([state.ready, new Promise((r) => setTimeout(r, 8000))]);
  if (state.failed || !state.loaded.has(col)) return null;
  return [...state.docs.get(col)!].map(([id, data]) => ({ id, data }));
}
