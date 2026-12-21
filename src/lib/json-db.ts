/**
 * Firestore-backed data layer.
 *
 * Keeps the same public API as the previous JSON-file implementation
 * (jobsDB / departmentsDB / employeesDB / seedDB / resetDepartments) so
 * existing API routes only need to `await` the calls.
 */

import { firestore } from './firebase-admin';
import { resolveAssignee, assignmentForDept } from './dept-assignments';
import { FieldValue } from 'firebase-admin/firestore';
import { formatDuration } from './utils';
import { workingMsBetween, shiftForDepartment } from './work-hours';
import { sameName } from './names';
import { liveDocs } from './live-version';

/** Thrown when a machinist tries to take an open-area job someone else already took. */
export class JobTakenError extends Error {
  constructor(public takenBy: string) {
    super(`This job was already taken by ${takenBy}`);
  }
}

// ---------- Types ----------

export interface StoredJob {
  id: string;
  title: string;
  description?: string;
  priority: number;
  departmentId: string;
  order: number;
  assignedTo?: string;
  fileUrl?: string;
  fileName?: string;
  attachmentUrl?: string;
  attachmentName?: string;
  attachments?: Array<{ url: string; name: string }>;
  previewUrl?: string;
  pageCount?: number;
  notes?: string;
  inProgress: boolean;
  inProgressAt?: string;
  // Milliseconds worked per department, keyed by departmentId. The clock runs
  // while the job is In Progress and the elapsed time is banked here whenever
  // work stops (pause, complete/move, ship, or a pending deviation freeze).
  deptTimes?: Record<string, number>;
  jobNumber?: string;
  name?: string;
  customer?: string;
  poNumber?: string;
  line?: string;
  quantity?: string;
  dwgNumber?: string;
  partNumber?: string;
  dueDate?: string;
  materialPo?: string;
  heatNumber?: string;
  hrc?: string;
  outService?: string;
  productionNotes?: string;
  deviation?: string;
  deviationStatus?: 'pending' | 'accepted' | 'rejected' | '';
  deviationHistory?: Array<{ text: string; sentAt?: string; acceptedAt?: string }>;
  deviationSentAt?: string;
  deviationResolvedAt?: string;
  // Set true once the job is shipped (sent) from READY TO SHIP. A shipped job
  // leaves the Kanban board and lives in the Enviados (Shipped) list.
  shipped?: boolean;
  shippedAt?: string;
  shipTicket?: string;
  shipVia?: string;
  history: Array<{
    id: string;
    jobId: string;
    fromDeptId?: string;
    toDeptId: string;
    // Department names at the time of the entry, so the record stays readable
    // even if a department is later renamed or hidden.
    fromDeptName?: string;
    toDeptName?: string;
    employeeId?: string;
    employeeName?: string;
    notes?: string;
    timestamp: string;
  }>;
  createdAt: string;
  updatedAt: string;
}

export interface StoredDepartment {
  id: string;
  name: string;
  color: string;
  order: number;
  defaultEmployee?: string;
}

export interface StoredEmployee {
  id: string;
  name: string;
  email?: string;
  avatar?: string;
  isActive: boolean;
  role?: 'admin' | 'machinist' | '';
}

export interface StoredExtraPart {
  id: string;
  jobId?: string;
  jobNumber?: string;
  company?: string;
  dwgNumber?: string;
  partNumber?: string;
  poNumber?: string;
  name?: string;
  heatNumber?: string;
  partQty?: string;
  place?: string;
  partDate?: string;
  employeeName?: string;
  partNotes?: string;
  active: boolean;
  exitDate?: string;
  createdAt: string;
  updatedAt: string;
}

export interface StoredFixture {
  id: string;
  jobId?: string;
  jobNumber?: string;
  company?: string;
  dwgNumber?: string;
  partNumber?: string;
  name?: string;
  place?: string;
  qty?: string;
  dateIn?: string;
  active: boolean;
  dateOut?: string;
  employeeName?: string;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

// Gages: fixture fields plus ownership and loan dates, own collection.
export interface StoredGage extends StoredFixture {
  ownership?: 'in-house' | 'customer';
  loanedBy?: string;
  receivedDate?: string;
  returnedDate?: string;
}

// ---------- Collections ----------

const JOBS = 'jobs';
const DEPARTMENTS = 'departments';
const EMPLOYEES = 'employees';
const EXTRA_PARTS = 'extraParts';
const FIXTURES = 'fixtures';
const GAGES = 'gages';

const jobsCol = () => firestore.collection(JOBS);
const deptsCol = () => firestore.collection(DEPARTMENTS);
const empsCol = () => firestore.collection(EMPLOYEES);
const extraPartsCol = () => firestore.collection(EXTRA_PARTS);
const fixturesCol = () => firestore.collection(FIXTURES);
const gagesCol = () => firestore.collection(GAGES);

/** For the screens' lists: `live` serves this server's listener copy (no reads). */
type ListOpts = { live?: boolean };

/** Every doc of a collection: from the listener when `live` and it's healthy, else read. */
async function allDocs(col: () => FirebaseFirestore.CollectionReference, opts?: ListOpts) {
  if (opts?.live) {
    const docs = await liveDocs(col().id);
    if (docs) return docs;
  }
  const snap = await col().get();
  return snap.docs.map((d) => ({ id: d.id, data: d.data() }));
}

// ---------- Defaults / Seed data ----------

const DEFAULT_DEPARTMENTS: StoredDepartment[] = [
  { id: 'd1', name: 'NEW MATERIAL', color: '#f59e0b', order: 0, defaultEmployee: 'Gaspar' },
  { id: 'd2', name: 'Cut Saw (Segueta)', color: '#ef4444', order: 1, defaultEmployee: 'Gaspar' },
  { id: 'd3', name: 'WOOD PALLET', color: '#8b5cf6', order: 2, defaultEmployee: 'All' },
  { id: 'd4', name: 'Night shift', color: '#1e293b', order: 3, defaultEmployee: 'Aldo' },
  { id: 'd5', name: 'BLUE PALLET', color: '#3b82f6', order: 4, defaultEmployee: 'All' },
  { id: 'd6', name: 'ARTURO', color: '#10b981', order: 5, defaultEmployee: 'Arturo' },
  { id: 'd7', name: 'CNC Lathe 1', color: '#f97316', order: 6, defaultEmployee: 'German' },
  { id: 'd8', name: 'Manual Lathe', color: '#06b6d4', order: 7, defaultEmployee: 'Romulo' },
  { id: 'd9', name: 'LATHE DEBURR', color: '#84cc16', order: 8, defaultEmployee: 'José Sena' },
  { id: 'd10', name: 'LATHE INSPECTION', color: '#eab308', order: 9, defaultEmployee: 'Estrada' },
  { id: 'd11', name: 'MILL', color: '#ec4899', order: 10, defaultEmployee: 'JR' },
  { id: 'd12', name: 'MILL DEBURR', color: '#a855f7', order: 11, defaultEmployee: 'José Sena' },
  { id: 'd13', name: 'FINAL INSPECTION', color: '#14b8a6', order: 12, defaultEmployee: 'Estrada' },
  { id: 'd18', name: 'KARINA', color: '#d946ef', order: 13, defaultEmployee: 'Karina' },
  { id: 'd14', name: 'STAMP', color: '#f43f5e', order: 14, defaultEmployee: 'Chito' },
  { id: 'd15', name: 'NDE', color: '#6366f1', order: 15, defaultEmployee: '' },
  { id: 'd16', name: 'O.S', color: '#0ea5e9', order: 16, defaultEmployee: '' },
  { id: 'd17', name: 'READY TO SHIP', color: '#22c55e', order: 17, defaultEmployee: 'Karina' },
];

const DEFAULT_EMPLOYEES: StoredEmployee[] = [
  { id: 'e1', name: 'Gaspar', isActive: true },
  { id: 'e2', name: 'Aldo', isActive: true },
  { id: 'e3', name: 'Francisco', isActive: true },
  { id: 'e4', name: 'Arturo', isActive: true },
  { id: 'e5', name: 'German', isActive: true },
  { id: 'e6', name: 'Romulo', isActive: true },
  { id: 'e7', name: 'José Sena', isActive: true },
  { id: 'e8', name: 'Estrada', isActive: true },
  { id: 'e9', name: 'JR', isActive: true },
  { id: 'e10', name: 'Ángel', isActive: true },
  { id: 'e11', name: 'Fedex', isActive: true },
  { id: 'e12', name: 'Chito', isActive: true },
  { id: 'e13', name: 'All', isActive: true },
  { id: 'e14', name: 'Karina', isActive: true },
];

// ---------- Helpers ----------

function generateId(): string {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}

function stripUndefined<T extends Record<string, unknown>>(obj: T): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) out[k] = v;
  }
  return out as T;
}

function docToJob(id: string, data: FirebaseFirestore.DocumentData): StoredJob {
  return {
    id,
    title: data.title ?? '',
    description: data.description,
    priority: data.priority ?? 3,
    departmentId: data.departmentId,
    order: data.order ?? 0,
    assignedTo: data.assignedTo,
    fileUrl: data.fileUrl,
    fileName: data.fileName,
    attachmentUrl: data.attachmentUrl,
    attachmentName: data.attachmentName,
    attachments: Array.isArray(data.attachments) ? data.attachments : undefined,
    previewUrl: data.previewUrl,
    pageCount: data.pageCount,
    notes: data.notes,
    inProgress: data.inProgress ?? false,
    inProgressAt: data.inProgressAt,
    deptTimes: data.deptTimes,
    jobNumber: data.jobNumber,
    name: data.name,
    customer: data.customer,
    poNumber: data.poNumber,
    line: data.line,
    quantity: data.quantity,
    dwgNumber: data.dwgNumber,
    partNumber: data.partNumber,
    dueDate: data.dueDate,
    materialPo: data.materialPo,
    heatNumber: data.heatNumber,
    hrc: data.hrc,
    outService: data.outService,
    productionNotes: data.productionNotes,
    deviation: data.deviation,
    deviationStatus: data.deviationStatus,
    deviationHistory: Array.isArray(data.deviationHistory) ? data.deviationHistory : [],
    deviationSentAt: data.deviationSentAt || undefined,
    deviationResolvedAt: data.deviationResolvedAt || undefined,
    shipped: data.shipped ?? false,
    shippedAt: data.shippedAt,
    shipTicket: data.shipTicket || undefined,
    shipVia: data.shipVia || undefined,
    history: Array.isArray(data.history) ? data.history : [],
    createdAt: data.createdAt ?? new Date().toISOString(),
    updatedAt: data.updatedAt ?? new Date().toISOString(),
  };
}

/**
 * Elapsed WORKING milliseconds of the current In Progress run, or 0 when the
 * job isn't running (or the start timestamp is unusable). Only time inside
 * the shop schedule counts — nights, Sundays and lunch are skipped, so a
 * clock left running overnight or across the weekend doesn't inflate.
 */
function runningElapsedMs(data: FirebaseFirestore.DocumentData): number {
  if (!data.inProgress || !data.inProgressAt) return 0;
  const started = new Date(data.inProgressAt).getTime();
  if (!Number.isFinite(started)) return 0;
  return workingMsBetween(started, Date.now(), shiftForDepartment(data.departmentId));
}

/**
 * Returns the deptTimes map with the current running elapsed time added to
 * the job's current department, or null when there's nothing to bank.
 */
function bankDeptTime(data: FirebaseFirestore.DocumentData): Record<string, number> | null {
  const elapsed = runningElapsedMs(data);
  if (elapsed <= 0 || !data.departmentId) return null;
  const times: Record<string, number> = { ...(data.deptTimes ?? {}) };
  times[data.departmentId] = (times[data.departmentId] ?? 0) + elapsed;
  return times;
}

async function getNextOrder(deptId: string): Promise<number> {
  const snap = await jobsCol().where('departmentId', '==', deptId).get();
  if (snap.empty) return 0;
  let max = -1;
  snap.forEach((d) => {
    const o = (d.data().order as number) ?? 0;
    if (o > max) max = o;
  });
  return max + 1;
}

// Per-area assignee rules (lib/dept-assignments.ts): a job landing in an
// area (Move, Complete, drag, or created there) gets that area's person —
// e.g. NEW MATERIAL → Gaspar, CNC LATHE 1 → German, Karina's areas → Karina,
// WOOD/BLUE PALLET → a machinist or nobody, NIGHT SHIFT → Aldo or Francisco (the mover picks).
/** Assignee for a job entering `deptId`, or undefined when the area has no rule. */
async function assigneeForDept(deptId: string, requested?: string): Promise<string | undefined> {
  const d = await deptsCol().doc(deptId).get();
  const name = String(d.data()?.name ?? '');
  const machinists = assignmentForDept(name)?.kind === 'machinists' ? await machinistNames() : undefined;
  return resolveAssignee(name, requested, machinists);
}

/** Active people with the machinist role (the only ones a pallet can be assigned to). */
async function machinistNames(): Promise<string[]> {
  const snap = await empsCol().where('role', '==', 'machinist').get();
  return snap.docs.filter((d) => d.data().isActive !== false).map((d) => String(d.data().name ?? ''));
}

// ---------- jobsDB ----------

export const jobsDB = {
  async findAll(opts?: ListOpts): Promise<StoredJob[]> {
    const jobs = (await allDocs(jobsCol, opts)).map((d) => docToJob(d.id, d.data));
    return jobs.sort((a, b) => {
      if (a.departmentId !== b.departmentId) {
        return a.departmentId.localeCompare(b.departmentId);
      }
      return (a.order ?? 0) - (b.order ?? 0);
    });
  },

  async findById(id: string): Promise<StoredJob | null> {
    const doc = await jobsCol().doc(id).get();
    if (!doc.exists) return null;
    return docToJob(doc.id, doc.data()!);
  },

  /**
   * Find a job by its JOB# (work number). Case-insensitive, trimmed.
   * Used to block duplicate work numbers on create.
   */
  async findByJobNumber(jobNumber: string): Promise<StoredJob | null> {
    const target = jobNumber.trim().toLowerCase();
    if (!target) return null;
    const snap = await jobsCol().get();
    let match: StoredJob | null = null;
    snap.forEach((d) => {
      if (match) return;
      const jn = (d.data().jobNumber as string | undefined) ?? '';
      if (jn.trim().toLowerCase() === target) {
        match = docToJob(d.id, d.data());
      }
    });
    return match;
  },

  async create(data: {
    title: string;
    description?: string;
    priority?: number;
    departmentId: string;
    assignedTo?: string;
    fileUrl?: string;
    fileName?: string;
    attachmentUrl?: string;
    attachmentName?: string;
    previewUrl?: string;
    pageCount?: number;
    notes?: string;
    jobNumber?: string;
    name?: string;
    customer?: string;
    poNumber?: string;
    line?: string;
    quantity?: string;
    dwgNumber?: string;
    partNumber?: string;
    dueDate?: string;
    materialPo?: string;
    heatNumber?: string;
    hrc?: string;
    outService?: string;
  }): Promise<StoredJob> {
    const id = generateId();
    const order = await getNextOrder(data.departmentId);
    const now = new Date().toISOString();
    // A new job starts in its area's person (e.g. NEW MATERIAL → Gaspar).
    const ruleAssignee = await assigneeForDept(data.departmentId, data.assignedTo);

    const job: StoredJob = {
      id,
      title: data.title,
      description: data.description,
      priority: data.priority || 3,
      departmentId: data.departmentId,
      order,
      assignedTo: ruleAssignee !== undefined ? ruleAssignee || undefined : data.assignedTo,
      fileUrl: data.fileUrl,
      fileName: data.fileName,
      attachmentUrl: data.attachmentUrl,
      attachmentName: data.attachmentName,
      previewUrl: data.previewUrl,
      pageCount: data.pageCount,
      notes: data.notes,
      inProgress: false,
      jobNumber: data.jobNumber,
      name: data.name,
      customer: data.customer,
      poNumber: data.poNumber,
      line: data.line,
      quantity: data.quantity,
      dwgNumber: data.dwgNumber,
      partNumber: data.partNumber,
      dueDate: data.dueDate,
      materialPo: data.materialPo,
      heatNumber: data.heatNumber,
      hrc: data.hrc,
      outService: data.outService,
      history: [
        {
          id: generateId(),
          jobId: id,
          toDeptId: data.departmentId,
          notes: '📄 Job created',
          timestamp: now,
        },
      ],
      createdAt: now,
      updatedAt: now,
    };

    await jobsCol().doc(id).set(stripUndefined(job as unknown as Record<string, unknown>));
    return job;
  },

  async update(
    id: string,
    data: Partial<StoredJob>,
    opts?: { discardDeptTime?: boolean },
  ): Promise<StoredJob | null> {
    const ref = jobsCol().doc(id);
    const doc = await ref.get();
    if (!doc.exists) return null;

    const patch = stripUndefined({ ...data, updatedAt: new Date().toISOString() } as Record<string, unknown>);

    const current = doc.data()!;

    // Moving into an area with an assignee rule applies it.
    if (typeof data.departmentId === 'string' && data.departmentId !== current.departmentId) {
      const owner = await assigneeForDept(data.departmentId, data.assignedTo ?? current.assignedTo);
      if (owner !== undefined) patch.assignedTo = owner;
    } else if (typeof data.assignedTo === 'string' && data.assignedTo !== current.assignedTo) {
      // Re-assigning in place (e.g. Edit Job) still follows a pallet's
      // machinists-only rule.
      const d = await deptsCol().doc(current.departmentId).get();
      if (assignmentForDept(String(d.data()?.name ?? ''))?.kind === 'machinists') {
        patch.assignedTo = await assigneeForDept(current.departmentId, data.assignedTo);
      }
    }

    if (opts?.discardDeptTime) {
      // Reset the stage being left: drop its accumulated time and the running
      // clock entirely. Used when a job is sent back to a prior process, so
      // the time spent in the current area shouldn't count at all.
      const times: Record<string, number> = { ...(current.deptTimes ?? {}) };
      delete times[current.departmentId];
      patch.deptTimes = times;
      patch.inProgress = false;
      patch.inProgressAt = FieldValue.delete();
    } else {
      // Any change that stops active work (explicit pause, department move,
      // shipping, or a pending-deviation freeze) banks the running time into
      // the current department first so the per-department count stays exact.
      const stopsWork =
        data.inProgress === false ||
        data.shipped === true ||
        data.deviationStatus === 'pending' ||
        (typeof data.departmentId === 'string' && data.departmentId !== current.departmentId);
      if (stopsWork && current.inProgress) {
        const times = bankDeptTime(current);
        if (times) patch.deptTimes = times;
        patch.inProgress = false;
        patch.inProgressAt = FieldValue.delete();
      }
    }

    await ref.update(patch);

    const updated = await ref.get();
    return docToJob(updated.id, updated.data()!);
  },

  // Within-department reorder: write order = index for every job in
  // `orderedIds` that really sits in `deptId`, optionally updating the dragged
  // job's priority. Jobs in the department but missing from the list keep
  // their relative order after the listed ones.
  async setDeptOrder(
    jobId: string,
    deptId: string,
    orderedIds: string[],
    priority?: number
  ): Promise<StoredJob | null> {
    const ref = jobsCol().doc(jobId);
    const doc = await ref.get();
    if (!doc.exists) return null;

    const deptSnap = await jobsCol().where('departmentId', '==', deptId).get();
    const current = new Map<string, number>();
    deptSnap.forEach((d) => current.set(d.id, (d.data().order as number) ?? 0));

    const listed = orderedIds.filter((id, i) => current.has(id) && orderedIds.indexOf(id) === i);
    const rest = [...current.keys()]
      .filter((id) => !listed.includes(id))
      .sort((a, b) => (current.get(a) ?? 0) - (current.get(b) ?? 0));
    const finalOrder = [...listed, ...rest];

    const batch = firestore.batch();
    const now = new Date().toISOString();
    finalOrder.forEach((id, idx) => {
      const patch: Record<string, unknown> = {};
      if (current.get(id) !== idx) patch.order = idx;
      if (id === jobId && priority !== undefined) patch.priority = priority;
      if (Object.keys(patch).length) {
        patch.updatedAt = now;
        batch.update(jobsCol().doc(id), patch);
      }
    });
    await batch.commit();

    const updated = await ref.get();
    return docToJob(updated.id, updated.data()!);
  },

  async reorder(jobId: string, targetDeptId: string, newOrder: number): Promise<StoredJob | null> {
    const ref = jobsCol().doc(jobId);
    const doc = await ref.get();
    if (!doc.exists) return null;

    // Re-number every job in the target department so orders stay contiguous.
    const deptSnap = await jobsCol().where('departmentId', '==', targetDeptId).get();
    const others: { id: string; order: number }[] = [];
    deptSnap.forEach((d) => {
      if (d.id !== jobId) {
        others.push({ id: d.id, order: (d.data().order as number) ?? 0 });
      }
    });
    others.sort((a, b) => a.order - b.order);

    const batch = firestore.batch();
    const now = new Date().toISOString();

    // Dragging the card to a different column also ends any running work in
    // the old department, banking the elapsed time there first.
    const data = doc.data()!;
    const jobPatch: Record<string, unknown> = {
      departmentId: targetDeptId,
      order: newOrder,
      updatedAt: now,
    };
    if (targetDeptId !== data.departmentId && data.inProgress) {
      const times = bankDeptTime(data);
      if (times) jobPatch.deptTimes = times;
      jobPatch.inProgress = false;
      jobPatch.inProgressAt = FieldValue.delete();
    }
    // Dragged into an area with an assignee rule: apply it.
    if (targetDeptId !== data.departmentId) {
      const owner = await assigneeForDept(targetDeptId, data.assignedTo);
      if (owner !== undefined) jobPatch.assignedTo = owner;
    }
    batch.update(ref, jobPatch);

    let currentOrder = 0;
    for (const o of others) {
      if (currentOrder === newOrder) currentOrder++;
      if (o.order !== currentOrder) {
        batch.update(jobsCol().doc(o.id), { order: currentOrder, updatedAt: now });
      }
      currentOrder++;
    }

    await batch.commit();
    const updated = await ref.get();
    return docToJob(updated.id, updated.data()!);
  },

  async addHistory(
    jobId: string,
    entry: {
      fromDeptId?: string;
      toDeptId: string;
      employeeId?: string;
      employeeName?: string;
      notes?: string;
    },
  ): Promise<StoredJob | null> {
    const ref = jobsCol().doc(jobId);
    const doc = await ref.get();
    if (!doc.exists) return null;

    // Stamp the department names into a move entry (from → to) so the
    // history always shows where the job went, by name.
    const isMove = !!entry.fromDeptId && entry.fromDeptId !== entry.toDeptId;
    let fromDeptName: string | undefined;
    let toDeptName: string | undefined;
    if (isMove) {
      try {
        const [fromDoc, toDoc] = await Promise.all([
          deptsCol().doc(entry.fromDeptId!).get(),
          deptsCol().doc(entry.toDeptId).get(),
        ]);
        fromDeptName = fromDoc.exists ? (fromDoc.data()!.name as string) : undefined;
        toDeptName = toDoc.exists ? (toDoc.data()!.name as string) : undefined;
      } catch {
        /* names are a convenience — the ids are still recorded */
      }
    }

    const historyEntry = stripUndefined({
      id: generateId(),
      jobId,
      fromDeptId: entry.fromDeptId,
      toDeptId: entry.toDeptId,
      fromDeptName,
      toDeptName,
      employeeId: entry.employeeId,
      employeeName: entry.employeeName,
      notes: entry.notes,
      timestamp: new Date().toISOString(),
    } as Record<string, unknown>);

    await ref.update({
      history: FieldValue.arrayUnion(historyEntry),
      updatedAt: new Date().toISOString(),
    });

    const updated = await ref.get();
    return docToJob(updated.id, updated.data()!);
  },

  async addAnnotation(jobId: string, annotation: string): Promise<StoredJob | null> {
    const ref = jobsCol().doc(jobId);
    const doc = await ref.get();
    if (!doc.exists) return null;
    const data = doc.data()!;

    const historyEntry = {
      id: generateId(),
      jobId,
      toDeptId: data.departmentId,
      notes: annotation,
      timestamp: new Date().toISOString(),
    };

    await ref.update({
      history: FieldValue.arrayUnion(historyEntry),
      updatedAt: new Date().toISOString(),
    });

    const updated = await ref.get();
    return docToJob(updated.id, updated.data()!);
  },

  /**
   * Start / pause a job. `claimFor` (open areas like MILL): the job is still
   * unassigned, so starting it assigns it to that machinist first — atomically,
   * so two people can't take the same job (JobTakenError).
   */
  async toggleInProgress(
    jobId: string,
    startedBy?: string,
    opts?: { claimFor?: string },
  ): Promise<StoredJob | null> {
    const ref = jobsCol().doc(jobId);
    const claimFor = opts?.claimFor;
    if (claimFor) {
      const found = await firestore.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists) return false;
        const cur = snap.data()!;
        const owner = String(cur.assignedTo ?? '').trim();
        if (owner && !sameName(owner, claimFor)) throw new JobTakenError(owner);
        if (cur.inProgress) throw new JobTakenError(owner || 'someone else');
        if (!owner) {
          tx.update(ref, {
            assignedTo: claimFor,
            history: FieldValue.arrayUnion({
              id: generateId(),
              jobId,
              toDeptId: cur.departmentId,
              notes: `🙋 Taken by ${claimFor} (PIN)`,
              timestamp: new Date().toISOString(),
            }),
          });
        }
        return true;
      });
      if (!found) return null;
    }
    const doc = await ref.get();
    if (!doc.exists) return null;
    const data = doc.data()!;

    const inProgress = !(data.inProgress ?? false);
    const now = new Date().toISOString();

    // Pausing banks the elapsed time into the current department and leaves
    // the amount worked in the history note.
    const elapsed = inProgress ? 0 : runningElapsedMs(data);
    const historyEntry = {
      id: generateId(),
      jobId,
      toDeptId: data.departmentId,
      notes: inProgress
        ? `🔥 In Progress started${startedBy ? ` by ${startedBy} (PIN)` : ''}`
        : `⏸️ In Progress stopped${elapsed > 0 ? ` — worked ${formatDuration(elapsed)}` : ''}`,
      timestamp: now,
    };

    const patch: Record<string, unknown> = {
      inProgress,
      updatedAt: now,
      history: FieldValue.arrayUnion(historyEntry),
    };
    if (inProgress) {
      patch.inProgressAt = now;
    } else {
      const times = bankDeptTime(data);
      if (times) patch.deptTimes = times;
      patch.inProgressAt = FieldValue.delete();
    }

    await ref.update(patch);
    const updated = await ref.get();
    return docToJob(updated.id, updated.data()!);
  },

  async delete(id: string): Promise<boolean> {
    const ref = jobsCol().doc(id);
    const doc = await ref.get();
    if (!doc.exists) return false;
    await ref.delete();
    return true;
  },

  async deleteAll(): Promise<void> {
    const snap = await jobsCol().get();
    // Firestore batch limit is 500. Chunk just in case.
    const docs = snap.docs;
    for (let i = 0; i < docs.length; i += 450) {
      const batch = firestore.batch();
      docs.slice(i, i + 450).forEach((d) => batch.delete(d.ref));
      await batch.commit();
    }
  },
};

// ---------- departmentsDB ----------

export const departmentsDB = {
  async findAll(opts?: ListOpts): Promise<StoredDepartment[]> {
    const out: StoredDepartment[] = [];
    (await allDocs(deptsCol, opts)).forEach((d) => {
      const data = d.data;
      out.push({
        id: d.id,
        name: data.name,
        color: data.color,
        order: data.order ?? 0,
        defaultEmployee: data.defaultEmployee ?? '',
      });
    });
    return out.sort((a, b) => a.order - b.order);
  },

  async update(id: string, data: Partial<StoredDepartment>): Promise<StoredDepartment | null> {
    const ref = deptsCol().doc(id);
    const doc = await ref.get();
    if (!doc.exists) return null;
    await ref.update(stripUndefined(data as Record<string, unknown>));
    const updated = await ref.get();
    const d = updated.data()!;
    return {
      id: updated.id,
      name: d.name,
      color: d.color,
      order: d.order ?? 0,
      defaultEmployee: d.defaultEmployee ?? '',
    };
  },

  /**
   * Resolve a department by display name (e.g. for the assistant's
   * move-job action). Case-insensitive exact match first, then falls back
   * to a substring match so loose/partial phrasing still has a chance.
   */
  async findByName(name: string): Promise<StoredDepartment | null> {
    const target = name.trim().toLowerCase();
    if (!target) return null;
    const depts = await this.findAll();
    const exact = depts.find((d) => d.name.toLowerCase() === target);
    if (exact) return exact;
    return (
      depts.find(
        (d) => d.name.toLowerCase().includes(target) || target.includes(d.name.toLowerCase())
      ) ?? null
    );
  },
};

// ---------- employeesDB ----------

export const employeesDB = {
  async findAll(opts?: ListOpts): Promise<StoredEmployee[]> {
    const out: StoredEmployee[] = [];
    (await allDocs(empsCol, opts)).forEach((d) => {
      const data = d.data;
      if (data.isActive === false) return;
      out.push({
        id: d.id,
        name: data.name,
        email: data.email,
        avatar: data.avatar,
        isActive: data.isActive ?? true,
        role: data.role === 'admin' || data.role === 'machinist' ? data.role : '',
      });
    });
    return out.sort((a, b) => a.name.localeCompare(b.name));
  },

  async findById(id: string): Promise<StoredEmployee | null> {
    const doc = await empsCol().doc(id).get();
    if (!doc.exists) return null;
    const data = doc.data()!;
    return {
      id: doc.id,
      name: data.name,
      email: data.email,
      avatar: data.avatar,
      isActive: data.isActive ?? true,
    };
  },

  // Create an employee, reusing the existing record if the name already
  // exists (case-insensitive) so we never end up with duplicates.
  async create(data: { name: string; email?: string }): Promise<StoredEmployee> {
    const name = data.name.trim();
    const snap = await empsCol().get();
    let existing: StoredEmployee | null = null;
    snap.forEach((d) => {
      const v = d.data();
      if (!existing && (v.name ?? '').trim().toLowerCase() === name.toLowerCase()) {
        existing = { id: d.id, name: v.name, email: v.email, avatar: v.avatar, isActive: v.isActive ?? true };
      }
    });
    if (existing) return existing;

    const id = generateId();
    const record = stripUndefined({ name, email: data.email, isActive: true } as Record<string, unknown>);
    await empsCol().doc(id).set(record);
    return { id, name, email: data.email, isActive: true };
  },
};

// ---------- usersDB (PIN login on top of the employee records) ----------

export interface StoredUser {
  id: string;
  name: string;
  isActive: boolean;
  role: 'admin' | 'machinist' | '';
  departmentIds: string[];
  hasPin: boolean;
}

export interface StoredUserAuth extends StoredUser {
  pinHash?: string;
  pinSalt?: string;
  failedAttempts: number;
  lockedUntil?: string;
}

function docToUserAuth(id: string, v: FirebaseFirestore.DocumentData): StoredUserAuth {
  return {
    id,
    name: v.name ?? '',
    isActive: v.isActive ?? true,
    role: v.role === 'admin' || v.role === 'machinist' ? v.role : '',
    departmentIds: Array.isArray(v.departmentIds) ? v.departmentIds : [],
    hasPin: !!v.pinHash,
    pinHash: v.pinHash,
    pinSalt: v.pinSalt,
    failedAttempts: v.failedAttempts ?? 0,
    lockedUntil: v.lockedUntil,
  };
}

// Never hand the PIN hash/salt or lockout counters to a caller that only lists.
const publicUser = ({ id, name, isActive, role, departmentIds, hasPin }: StoredUserAuth): StoredUser => ({
  id, name, isActive, role, departmentIds, hasPin,
});

export const usersDB = {
  /** Every employee record (inactive included) with its login settings. */
  async listAll(opts?: ListOpts): Promise<StoredUser[]> {
    const out = (await allDocs(empsCol, opts)).map((d) => publicUser(docToUserAuth(d.id, d.data)));
    return out.sort((a, b) => a.name.localeCompare(b.name));
  },

  async getAuth(id: string): Promise<StoredUserAuth | null> {
    const doc = await empsCol().doc(id).get();
    return doc.exists ? docToUserAuth(doc.id, doc.data()!) : null;
  },

  async update(
    id: string,
    patch: Partial<{
      name: string;
      isActive: boolean;
      role: 'admin' | 'machinist' | '';
      departmentIds: string[];
      pinHash: string;
      pinSalt: string;
      failedAttempts: number;
      lockedUntil: string | null;
    }>,
  ): Promise<StoredUser | null> {
    const ref = empsCol().doc(id);
    const doc = await ref.get();
    if (!doc.exists) return null;
    const data: Record<string, unknown> = { ...patch };
    if (patch.lockedUntil === null) data.lockedUntil = FieldValue.delete();
    await ref.update(stripUndefined(data));
    const after = await ref.get();
    return publicUser(docToUserAuth(after.id, after.data()!));
  },
};

// ---------- extraPartsDB ----------

function docToExtraPart(id: string, data: FirebaseFirestore.DocumentData): StoredExtraPart {
  return {
    id,
    jobId: data.jobId,
    jobNumber: data.jobNumber,
    company: data.company,
    dwgNumber: data.dwgNumber,
    partNumber: data.partNumber,
    poNumber: data.poNumber,
    name: data.name,
    heatNumber: data.heatNumber,
    partQty: data.partQty,
    place: data.place,
    partDate: data.partDate,
    employeeName: data.employeeName,
    partNotes: data.partNotes,
    active: data.active ?? true,
    exitDate: data.exitDate,
    createdAt: data.createdAt ?? new Date().toISOString(),
    updatedAt: data.updatedAt ?? new Date().toISOString(),
  };
}

export const extraPartsDB = {
  async findAll(opts?: ListOpts): Promise<StoredExtraPart[]> {
    const out = (await allDocs(extraPartsCol, opts)).map((d) => docToExtraPart(d.id, d.data));
    // Newest first; toggling active doesn't move the row around.
    return out.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  },

  async findById(id: string): Promise<StoredExtraPart | null> {
    const doc = await extraPartsCol().doc(id).get();
    if (!doc.exists) return null;
    return docToExtraPart(doc.id, doc.data()!);
  },

  async create(data: Partial<StoredExtraPart>): Promise<StoredExtraPart> {
    const id = generateId();
    const now = new Date().toISOString();
    const record: StoredExtraPart = {
      id,
      jobId: data.jobId,
      jobNumber: data.jobNumber,
      company: data.company,
      dwgNumber: data.dwgNumber,
      partNumber: data.partNumber,
      poNumber: data.poNumber,
      name: data.name,
      heatNumber: data.heatNumber,
      partQty: data.partQty,
      place: data.place,
      partDate: data.partDate,
      employeeName: data.employeeName,
      partNotes: data.partNotes,
      active: data.active ?? true,
      exitDate: data.exitDate,
      createdAt: now,
      updatedAt: now,
    };
    const { id: _id, ...payload } = record;
    void _id;
    await extraPartsCol().doc(id).set(stripUndefined(payload as Record<string, unknown>));
    return record;
  },

  async update(id: string, data: Partial<StoredExtraPart>): Promise<StoredExtraPart | null> {
    const ref = extraPartsCol().doc(id);
    const before = await ref.get();
    if (!before.exists) return null;

    const patch: Record<string, unknown> = { ...data, updatedAt: new Date().toISOString() };

    // Auto-fill EXIT-DATE when the entry transitions from active -> inactive
    // (so the client doesn't have to remember to set it). If the user passed
    // their own exitDate, honor that instead.
    const wasActive = (before.data()?.active ?? true) === true;
    if (
      wasActive &&
      data.active === false &&
      !data.exitDate
    ) {
      patch.exitDate = new Date().toISOString().slice(0, 10);
    }

    await ref.update(stripUndefined(patch));
    const after = await ref.get();
    return docToExtraPart(after.id, after.data()!);
  },

  async delete(id: string): Promise<boolean> {
    const ref = extraPartsCol().doc(id);
    const doc = await ref.get();
    if (!doc.exists) return false;
    await ref.delete();
    return true;
  },
};

// ---------- fixturesDB ----------

const FIXTURE_FIELDS = [
  'jobId', 'jobNumber', 'company', 'dwgNumber', 'partNumber', 'name',
  'place', 'qty', 'dateIn', 'dateOut', 'employeeName', 'notes',
] as const;

// Gages keep the fixture fields plus who owns it and the loan dates.
const GAGE_FIELDS = [
  ...FIXTURE_FIELDS,
  'ownership', 'loanedBy', 'receivedDate', 'returnedDate',
] as const;

function docToFixture<T extends StoredFixture>(id: string, data: FirebaseFirestore.DocumentData, fields: readonly string[]): T {
  const out: Record<string, unknown> = { id };
  for (const k of fields) out[k] = data[k];
  out.active = data.active ?? true;
  out.createdAt = data.createdAt ?? new Date().toISOString();
  out.updatedAt = data.updatedAt ?? new Date().toISOString();
  return out as unknown as T;
}

// Only known fields are written, so a stray client field never lands in
// Firestore.
function pickFixtureFields(data: Record<string, unknown>, fields: readonly string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of fields) if (k in data) out[k] = data[k];
  if ('active' in data) out.active = data.active;
  return out;
}

// Fixtures and Gages are stored the same way, each in its own collection.
function makeShelfDB<T extends StoredFixture>(col: () => FirebaseFirestore.CollectionReference, fields: readonly string[]) {
  return {
    async findAll(opts?: ListOpts): Promise<T[]> {
      const out = (await allDocs(col, opts)).map((d) => docToFixture<T>(d.id, d.data, fields));
      // Newest first; toggling active doesn't move the row around.
      return out.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
    },

    async findById(id: string): Promise<T | null> {
      const doc = await col().doc(id).get();
      if (!doc.exists) return null;
      return docToFixture<T>(doc.id, doc.data()!, fields);
    },

    async create(data: Partial<T>): Promise<T> {
      const id = generateId();
      const now = new Date().toISOString();
      const payload = {
        ...pickFixtureFields(data as Record<string, unknown>, fields),
        active: data.active ?? true,
        createdAt: now,
        updatedAt: now,
      };
      await col().doc(id).set(stripUndefined(payload));
      return docToFixture<T>(id, payload, fields);
    },

    async update(id: string, data: Partial<T>): Promise<T | null> {
      const ref = col().doc(id);
      const before = await ref.get();
      if (!before.exists) return null;

      const patch: Record<string, unknown> = { ...pickFixtureFields(data as Record<string, unknown>, fields), updatedAt: new Date().toISOString() };

      // Auto-fill FIX_DATE OUT when the fixture goes active -> inactive, unless
      // the user typed their own date.
      const wasActive = (before.data()?.active ?? true) === true;
      if (wasActive && data.active === false && !data.dateOut) {
        patch.dateOut = new Date().toISOString().slice(0, 10);
      }

      await ref.update(stripUndefined(patch));
      const after = await ref.get();
      return docToFixture<T>(after.id, after.data()!, fields);
    },

    async delete(id: string): Promise<boolean> {
      const ref = col().doc(id);
      const doc = await ref.get();
      if (!doc.exists) return false;
      await ref.delete();
      return true;
    },
  };
}

export const fixturesDB = makeShelfDB<StoredFixture>(fixturesCol, FIXTURE_FIELDS);

// ---------- gagesDB ----------

export const gagesDB = makeShelfDB<StoredGage>(gagesCol, GAGE_FIELDS);

// ---------- Seed / reset ----------

/**
 * Seeds defaults if collections are empty. Safe to call on every request —
 * it bails out quickly when data already exists.
 */
// Once this server has seen departments and employees, they stay (seeding
// only matters on an empty database), so skip the check from then on.
const seeded = globalThis as unknown as { __jfSeeded?: boolean };

export async function seedDB(): Promise<void> {
  if (seeded.__jfSeeded) return;
  const [deptsSnap, empsSnap] = await Promise.all([
    deptsCol().limit(1).get(),
    empsCol().limit(1).get(),
  ]);

  const tasks: Promise<unknown>[] = [];

  if (deptsSnap.empty) {
    const batch = firestore.batch();
    for (const d of DEFAULT_DEPARTMENTS) {
      const { id, ...rest } = d;
      batch.set(deptsCol().doc(id), rest);
    }
    tasks.push(batch.commit());
  }

  if (empsSnap.empty) {
    const batch = firestore.batch();
    for (const e of DEFAULT_EMPLOYEES) {
      const { id, ...rest } = e;
      batch.set(empsCol().doc(id), rest);
    }
    tasks.push(batch.commit());
  }

  if (tasks.length) await Promise.all(tasks);
  seeded.__jfSeeded = true;
}

/**
 * Wipes departments and re-seeds them with defaults. Mirrors the previous
 * `resetDepartments` behavior used by the /api/seed route.
 */
export async function resetDepartments(): Promise<StoredDepartment[]> {
  const existing = await deptsCol().get();
  if (!existing.empty) {
    const batch = firestore.batch();
    existing.forEach((d) => batch.delete(d.ref));
    await batch.commit();
  }
  const batch = firestore.batch();
  for (const d of DEFAULT_DEPARTMENTS) {
    const { id, ...rest } = d;
    batch.set(deptsCol().doc(id), rest);
  }
  await batch.commit();
  return [...DEFAULT_DEPARTMENTS].sort((a, b) => a.order - b.order);
}
