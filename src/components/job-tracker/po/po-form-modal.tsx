'use client';

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ClipboardPaste, Copy, FileText, Loader2, Paperclip, PiggyBank, Plus, Printer, Save, Trash2, Truck, X, ArrowRight, UserPlus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/hooks/use-toast';
import type { Department, Job } from '@/types';
import type { PoEmployee, PoLine, PoLookups, PoSupplier, PurchaseOrder } from '@/types/po';
import {
  DESCRIPTION_OPTIONS,
  EMPLOYEE_RECEIVED_OPTIONS,
  kindLabelFor,
  MATERIAL_CONDITION_OPTIONS,
  STATUS_OPTIONS,
  activeForStatus,
  employeeLabel,
  lineSubtotal,
  money,
  poKind,
  poSentNote,
  poTotal,
  todayIso,
  workOrdersOf,
} from '@/lib/po-shared';
import { printPurchaseOrder } from './po-print';
import { PrintSearchInput, jobForPrint, printKey, woOf } from './print-search-input';
import type { PrintRef } from '@/lib/po-db';
import { partRev, splitRev, type SpecSuggestion } from '@/lib/po-spec';

// Same look as the form's <Input> boxes.
const INPUT_CLS =
  'placeholder:text-muted-foreground border-input flex w-full min-w-0 rounded-md border bg-transparent py-1 text-base shadow-xs outline-none focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px] md:text-sm';

/** Past-PO print for the same part / drawing as a job (newest first). */
const printForJob = (job: Job, prints: PrintRef[]) => {
  const keys = [job.partNumber, job.dwgNumber].map((v) => printKey(splitRev(v).base)).filter(Boolean);
  return prints.find((p) => [p.partNumber, p.partDwg].some((v) => keys.includes(printKey(splitRev(v).base))));
};

export const PO_LABEL = 'text-[10px] font-semibold text-muted-foreground uppercase tracking-widest mb-1 block';
export const PO_FIELD =
  'w-full h-9 rounded-md border border-input bg-background px-2 text-sm text-card-foreground focus:outline-none focus:ring-2 focus:ring-primary/40';

// Compact sizes for the PO form header (keeps the form short so the lines fit).
const SM = 'h-8 px-2 md:text-sm';
// M-T-R (mill test reports) box on the PO form: hidden at the shop's request.
const SHOW_MTR = false;
const SEL = PO_FIELD.replace('h-9', 'h-8');

function Field({ label, extra, className = '', children }: { label: string; extra?: string; className?: string; children: ReactNode }) {
  return (
    <div className={`min-w-0 ${className}`}>
      <div className="flex items-baseline gap-2 mb-0.5">
        <span className={`text-[10px] font-semibold text-muted-foreground uppercase tracking-widest whitespace-nowrap ${extra ? 'shrink-0' : 'truncate'}` } title={label}>{label}</span>
        {extra && <span className="text-[10px] text-muted-foreground truncate" title={extra}>{extra}</span>}
      </div>
      {children}
    </div>
  );
}

// One Access-style row: label on the left, field on the right.
function Row({ label, labelClass = '', children }: { label: string; labelClass?: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[8.5rem_minmax(0,1fr)] items-center gap-2">
      <span className={`text-[11px] font-semibold text-muted-foreground uppercase tracking-wide leading-tight ${labelClass}`}>{label}</span>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

/** A line on the form. Only PoLine is saved; the rest is how it was filled. */
type FormLine = PoLine & {
  /** The board job its WO matched, while this form is open. */
  jobId?: string;
  /** PART# was typed or picked here: on material POs it finds the SPEC without a WO. */
  byPrint?: boolean;
  /** WO was typed here (it may be a print number, see isPrintNo). */
  woTyped?: boolean;
  /** What the form filled in by itself: still replaceable until it's edited. */
  auto?: Partial<PoLine>;
  /** SPEC / REV was edited by hand: leave it alone. */
  specTyped?: boolean;
  revTyped?: boolean;
};

type Draft = Omit<PurchaseOrder, 'id' | 'poNumber' | 'createdAt' | 'updatedAt' | 'source' | 'workOrders' | 'total' | 'lines'> & {
  id?: string;
  poNumber?: number;
  lines: FormLine[];
};

const blank = (v: unknown) => !String(v ?? '').trim();
/** Empty, or still what the form put there. */
const isFree = (l: FormLine, k: 'partNumber' | 'rev' | 'prodDescrip' | 'spec') => blank(l[k]) || l[k] === l.auto?.[k];

/**
 * Fills a line from its job: PART#, REV (that number's revision, or N/A) and
 * the part name. Material is bought by the drawing, so those POs get the DWG#
 * and no name (PROD_DESCRIP is the size bought), and their REV is the material
 * spec's, which comes with the SPEC. Outside services and NDE get the part number.
 */
function fillFromJob(l: FormLine, job: Job, material: boolean): FormLine {
  const [first, second] = material ? [job.dwgNumber, job.partNumber] : [job.partNumber, job.dwgNumber];
  const number = splitRev(first).base ? first : second;
  const auto: Partial<PoLine> = {
    partNumber: splitRev(number).base,
    rev: material ? '' : partRev(number),
    prodDescrip: material ? '' : (job.name ?? '').trim(),
    spec: l.jobId === job.id ? l.auto?.spec : undefined,
  };
  const next: FormLine = { ...l, jobId: job.id, auto };
  if (l.jobId !== job.id && isFree(l, 'spec')) Object.assign(next, { spec: '', specTyped: false });
  if (isFree(l, 'partNumber')) next.partNumber = auto.partNumber;
  if (l.jobId !== job.id && isFree(l, 'rev')) next.revTyped = false;
  if (isFree(l, 'rev')) next.rev = auto.rev;
  if (isFree(l, 'prodDescrip')) next.prodDescrip = auto.prodDescrip;
  return next;
}

/** The WO no longer matches a job: take back what the form filled in. */
function clearFromJob(l: FormLine): FormLine {
  if (!l.jobId) return l;
  const next: FormLine = { ...l, jobId: undefined, auto: undefined, specTyped: false, revTyped: false };
  for (const k of ['partNumber', 'rev', 'prodDescrip', 'spec'] as const) if (isFree(l, k)) next[k] = '';
  return next;
}

/** "K15-617-00", "D01276407": a print number in the WO column, not JOB#s ("43912, 43913"). */
const isPrintNo = (wo: string | undefined) => {
  const s = String(wo ?? '').trim();
  return /\d/.test(s) && printKey(s).length >= 4 && /[A-Z.-]|\d{7}/i.test(s) && !/^\d{4,6}(\D+\d{4,6})*$/.test(s);
};

/** Material ordered before there's a WO: its print number goes in WO, and is the PART# too. */
function fillFromPrint(l: FormLine, material: boolean): FormLine {
  const print = material && isPrintNo(l.wo) ? String(l.wo).trim() : '';
  if (!isFree(l, 'partNumber') || (!print && !l.auto?.partNumber)) return l;
  return { ...l, partNumber: print, byPrint: true, auto: { ...l.auto, partNumber: print } };
}

/**
 * SPEC of the lines whose WO was just typed, read from the job's router for
 * this supplier / description (see po-spec.ts). Returns each line's result;
 * null while it's being read, undefined when there's nothing to look up.
 * On material POs the REV comes with it, and since material is often ordered
 * before there's a WO, the print number (or a SPEC typed by hand) is enough.
 */
function useRouterSpecs(draft: Draft | null, material: boolean, apply: (found: (l: FormLine) => SpecSuggestion | null | undefined) => void) {
  const [specs, setSpecs] = useState<Record<string, SpecSuggestion | null>>({});
  const supplierId = draft?.supplierId ?? '';
  const description = draft?.description.trim() ?? '';
  /** The question for a line, as the API's parameters; '' when there's none. */
  const keyOf = (l: FormLine) => {
    const typed = material && !isFree(l, 'spec') ? (l.spec ?? '').trim() : '';
    const print = !l.jobId && material && l.byPrint ? (l.partNumber ?? '').trim() : '';
    if (l.jobId ? !supplierId && !material : !print && !(typed && l.specTyped)) return '';
    return String(
      new URLSearchParams({
        ...(l.jobId ? { jobId: l.jobId } : { print }),
        ...(typed ? { spec: typed } : { supplierId, description }),
      })
    );
  };
  const waiting = (l: FormLine) => (!l.specTyped && isFree(l, 'spec')) || (material && !l.revTyped && isFree(l, 'rev'));
  const wanted = [...new Set((draft?.lines ?? []).filter(waiting).map(keyOf))]
    .filter((k) => k && !(k in specs))
    .join('\n');

  useEffect(() => {
    if (!wanted) return;
    // A moment after typing stops (the Description is part of the question).
    const t = setTimeout(() => {
      const keys = wanted.split('\n');
      setSpecs((s) => ({ ...s, ...Object.fromEntries(keys.map((k) => [k, null])) }));
      for (const k of keys) {
        fetch(`/api/pos/spec?${k}`)
          .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
          .catch((): SpecSuggestion => ({ spec: '', from: '', warning: 'Could not read the router' }))
          .then((found: SpecSuggestion) => setSpecs((s) => ({ ...s, [k]: found })));
      }
    }, 350);
    return () => clearTimeout(t);
    // supplierId / description are part of `wanted`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted]);

  const specFor = (l: FormLine) => {
    const k = keyOf(l);
    return k ? specs[k] : undefined;
  };
  useEffect(() => {
    apply(specFor);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [specs, supplierId, description, draft?.lines]);
  return specFor;
}

const emptyLine = (date: string): PoLine => ({ date, units: 1, prodDescrip: '', spec: '', rev: '', partNumber: '', unitPrice: null, wo: '' });

/** A line copied from a PO, kept in the browser so it can be pasted into another (new) PO. */
type CopiedLine = Pick<PoLine, 'wo' | 'units' | 'prodDescrip' | 'spec' | 'rev' | 'partNumber' | 'unitPrice'> & { fromPo?: number };
const COPY_KEY = 'po-copied-line';

function readCopiedLine(): CopiedLine | null {
  try {
    const raw = localStorage.getItem(COPY_KEY);
    return raw ? (JSON.parse(raw) as CopiedLine) : null;
  } catch {
    return null;
  }
}

const lineIsEmpty = (l: PoLine) =>
  [l.wo, l.prodDescrip, l.spec, l.rev, l.partNumber].every(blank) && l.unitPrice == null;

// Units / Unit Price box. It keeps what's typed as text, so "19." stays on screen
// while typing 19.55 (a number-only value would drop the dot and end as 1955).
function NumberInput({ value, onChange, className }: { value?: number | null; onChange: (v: number | null) => void; className: string }) {
  const [text, setText] = useState(value == null ? '' : String(value));
  useEffect(() => {
    // Follow outside changes (another PO loaded, line filled by lookup) unless
    // the text already means the same number.
    setText((t) => (Number(t.replace(/[$,]/g, '')) === value && t !== '' ? t : value == null ? '' : String(value)));
  }, [value]);
  return (
    <input
      inputMode="decimal"
      className={className}
      value={text}
      onChange={(e) => {
        const t = e.target.value;
        setText(t);
        const n = Number(t.replace(/[$,\s]/g, ''));
        if (t.trim() === '') onChange(null);
        else if (Number.isFinite(n)) onChange(n);
      }}
    />
  );
}

function blankDraft(): Draft {
  const today = todayIso();
  return {
    supplierId: '',
    supplierName: '',
    description: '',
    employeeId: '',
    employeeName: '',
    orderDate: today,
    eta: '',
    timeOrder: '',
    shippingMethodId: '',
    shippingMethod: '',
    materialCondition: 'N/A',
    heatNumber: '',
    partDwg: '',
    matType: '',
    hotRush: '',
    active: true,
    notes: '',
    employeeReceived: '',
    receivedDate: '',
    status: '',
    saving: null,
    lines: [emptyLine(today)],
    mtr: [],
  };
}

// Access field reminders (they were message boxes there).
const HINTS: Record<string, string> = {
  partDwg: 'PLEASE put ALL the DWG# or Part# in this field. Thanks!',
  partDwgExit: 'Please attach the (MTR)!',
  matType: 'PLEASE PUT MATERIAL TYPE. THANK YOU!',
  active: 'PLEASE, make sure to put your NOTES in this PO!',
  contact: 'Please choose 1 Description!',
};

interface Props {
  /** null = closed, 'new' = new PO, a PO number = open that PO. */
  poId: string | null;
  lookups: PoLookups;
  jobs: Job[];
  departments: Department[];
  onClose: () => void;
  onSaved: () => void;
  onEditSupplier: (supplier: PoSupplier | null, onDone?: (s: PoSupplier) => void) => void;
  /** Who is logged in: a new PO is authorized by them. */
  userName?: string;
}

// "Gaspar" (login) = GASPAR CAMPOS (Access employee): first name, or full name, without case/accents.
const foldName = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
function employeeForUser(employees: PoEmployee[], userName?: string): PoEmployee | null {
  const u = foldName(userName ?? '');
  if (!u) return null;
  return (
    employees.find((e) => foldName(`${e.firstName} ${e.lastName}`) === u) ??
    employees.find((e) => foldName(e.firstName) === u) ??
    null
  );
}

/**
 * The Access "Purchase Orders" form: header, lines (subform), receive box,
 * NOTES, M-T-R files, Print. Saving moves the WO jobs on the board.
 */
const NEW_DRAFT_KEY = 'jf-po-new-draft';
function readNewDraft(): Draft | null {
  try {
    const d = JSON.parse(localStorage.getItem(NEW_DRAFT_KEY) ?? 'null');
    return d && Array.isArray(d.lines) && !d.id ? (d as Draft) : null;
  } catch {
    return null;
  }
}
function writeNewDraft(d: Draft) {
  try {
    localStorage.setItem(NEW_DRAFT_KEY, JSON.stringify(d));
  } catch {}
}
function clearNewDraft() {
  try {
    localStorage.removeItem(NEW_DRAFT_KEY);
  } catch {}
}

export function PoFormModal({ poId, lookups, jobs, departments, onClose, onSaved, onEditSupplier, userName }: Props) {
  const { toast } = useToast();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [hint, setHint] = useState('');
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  const [uploading, setUploading] = useState(false);
  const [boardMessages, setBoardMessages] = useState<string[]>([]);
  const [copied, setCopied] = useState<CopiedLine | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  // A new PO stops being "new" once it's saved (it then has an id / PO number).
  const isNew = poId === 'new' && !draft?.id;
  // What the form held when it was opened / last saved: anything else is unsaved.
  const baseline = useRef('');
  const dirty = !!draft && (JSON.stringify(draft) !== baseline.current || pendingFiles.length > 0);
  const startFrom = (d: Draft | null) => {
    baseline.current = d ? JSON.stringify(d) : '';
    setDraft(d);
  };

  useEffect(() => {
    setBoardMessages([]);
    setPendingFiles([]);
    setHint('');
    setCopied(readCopiedLine());
    if (!poId) return startFrom(null);
    if (poId === 'new') {
      const blank = blankDraft();
      baseline.current = JSON.stringify(blank);
      // A new PO that never got saved (closed by mistake, page reloaded, session
      // ran out): offer it back instead of losing what was typed.
      const kept = readNewDraft();
      if (kept && window.confirm(`There is an unsaved new PO${kept.supplierName ? ` for ${kept.supplierName}` : ''}. Restore it?`)) {
        setDraft(kept);
      } else {
        clearNewDraft();
        setDraft(blank);
      }
      return;
    }
    let alive = true;
    setLoading(true);
    fetch(`/api/pos/${poId}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((po: PurchaseOrder | null) => {
        if (!alive) return;
        if (!po) {
          toast({ title: `PO ${poId} not found`, variant: 'destructive' });
          onClose();
          return;
        }
        startFrom({ ...po, lines: po.lines.length ? po.lines : [emptyLine(po.orderDate)] });
      })
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [poId]);

  // Authorized By is whoever is logged in, so the field stays hidden. It only
  // shows when the login has no Access employee (or there's no login).
  const myEmployee = useMemo(() => employeeForUser(lookups.employees, userName), [lookups.employees, userName]);
  useEffect(() => {
    if (!isNew || !draft || draft.employeeId || !myEmployee) return;
    const next = { ...draft, employeeId: myEmployee.id };
    // Filling it in for them isn't an unsaved change.
    if (JSON.stringify(draft) === baseline.current) baseline.current = JSON.stringify(next);
    setDraft(next);
  }, [isNew, draft, myEmployee]);

  // Keep the unsaved new PO in this browser while it's being filled in.
  useEffect(() => {
    if (isNew && draft && dirty) writeNewDraft(draft);
  }, [isNew, draft, dirty]);

  // Close Form / X: ask first when something would be lost.
  const requestClose = () => {
    if (dirty && !window.confirm('This PO has changes that are NOT saved. Close without saving?')) return;
    if (isNew) clearNewDraft();
    onClose();
  };

  const supplier = useMemo(() => lookups.suppliers.find((s) => s.id === draft?.supplierId) ?? null, [lookups.suppliers, draft?.supplierId]);
  const kind = draft ? poKind(draft, supplier) : 'none';
  // Material / tooling PO (until a supplier or Description says, it's a service).
  const material = kind === 'none' && !!(draft?.supplierId || draft?.description.trim());
  const wos = useMemo(() => (draft ? workOrdersOf(draft.lines) : []), [draft]);
  const deptName = (id: string) => departments.find((d) => d.id === id)?.name ?? '';
  const jobFor = (wo: string) => jobs.find((j) => !j.shipped && (j.jobNumber ?? '').replace(/\D/g, '') === wo);

  // The supplier or Description turned it into a material PO, or back: the
  // lines already filled from their job switch between DWG# and PART#.
  useEffect(() => {
    setDraft((d) => {
      if (!d?.lines.some((l) => l.jobId || l.woTyped)) return d;
      const lines = d.lines.map((l) => {
        const job = l.jobId ? jobs.find((j) => j.id === l.jobId) : undefined;
        return job ? fillFromJob(l, job, material) : l.woTyped && !l.jobId ? fillFromPrint(l, material) : l;
      });
      return { ...d, lines };
    });
    // Only when the kind of PO changes, not each time the board refreshes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [material]);

  // Puts the router's SPEC (and the material's REV) on the lines that are
  // waiting for it. Until it's read they stay blank, so the last supplier's
  // spec can't be saved by mistake.
  const specFor = useRouterSpecs(draft, material, (found) =>
    setDraft((d) => {
      if (!d) return d;
      let changed = false;
      const lines = d.lines.map((l) => {
        if (!l.jobId && !l.byPrint && !l.specTyped) return l;
        const s = found(l);
        const fill: Partial<PoLine> = {};
        if (!l.specTyped && isFree(l, 'spec')) fill.spec = s?.spec ?? '';
        // (Without a job, a REV left from when this was a material PO goes away.)
        if ((material || !l.jobId) && !l.revTyped && isFree(l, 'rev')) fill.rev = (material && s?.rev) || '';
        if ((['spec', 'rev'] as const).every((k) => fill[k] === undefined || fill[k] === (l[k] ?? ''))) return l;
        changed = true;
        return { ...l, ...fill, auto: { ...l.auto, ...fill } };
      });
      return changed ? { ...d, lines } : d;
    })
  );

  if (!poId) return null;

  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setDraft((d) => (d ? { ...d, [k]: v } : d));
  const setLine = (i: number, patch: Partial<FormLine>) =>
    setDraft((d) => (d ? { ...d, lines: d.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)) } : d));

  // Copy a line to paste it into another PO (kept until another line is copied).
  const copyLine = (l: FormLine) => {
    const line: CopiedLine = {
      wo: l.wo ?? '',
      units: l.units,
      prodDescrip: l.prodDescrip ?? '',
      spec: l.spec ?? '',
      rev: l.rev ?? '',
      partNumber: l.partNumber ?? '',
      unitPrice: l.unitPrice ?? null,
      fromPo: draft?.poNumber,
    };
    try {
      localStorage.setItem(COPY_KEY, JSON.stringify(line));
    } catch {
      /* private mode: it still works while this form is open */
    }
    setCopied(line);
    // Also as text (tab-separated), for pasting in Excel / an email.
    navigator.clipboard
      ?.writeText([line.wo, line.units, line.prodDescrip, line.spec, line.rev, line.partNumber, line.unitPrice ?? ''].join('\t'))
      .catch(() => {});
    toast({ title: 'Line copied', description: 'Open a new PO and click "Paste copied line".' });
  };

  // Paste goes into the first empty line, or is added at the end.
  const pasteLine = () => {
    if (!copied) return;
    setDraft((d) => {
      if (!d) return d;
      const { fromPo: _from, ...fields } = copied;
      const line: FormLine = { ...emptyLine(d.orderDate), ...fields, specTyped: true, revTyped: true };
      const empty = d.lines.findIndex(lineIsEmpty);
      const lines = empty >= 0 ? d.lines.map((l, j) => (j === empty ? line : l)) : [...d.lines, line];
      return { ...d, lines };
    });
  };

  // Picking who received it stamps today (ACTIVE is left to OPEN // CLOSE).
  const pickReceiver = (name: string) =>
    setDraft((d) => {
      if (!d) return d;
      const next = { ...d, employeeReceived: name };
      if (name && name !== d.employeeReceived) next.receivedDate = todayIso();
      return next;
    });

  // ACTIVE can't be clicked: CLOSED / PENDING / VOID / CANCELLED turn it off (OUTSIDE -> OLD FILES), OPEN turns it on.
  const pickStatus = (status: Draft['status']) =>
    setDraft((d) => {
      if (!d) return d;
      const active = activeForStatus(status);
      return { ...d, status, ...(active === null ? {} : { active }) };
    });

  const uploadFiles = async (id: string, files: File[]) => {
    if (!files.length) return;
    setUploading(true);
    try {
      let latest: PurchaseOrder | null = null;
      for (const f of files) {
        const fd = new FormData();
        fd.append('file', f);
        const res = await fetch(`/api/pos/${id}/mtr`, { method: 'POST', body: fd });
        if (res.ok) latest = await res.json();
        else toast({ title: `Could not attach ${f.name}`, variant: 'destructive' });
      }
      if (latest) setDraft((d) => (d ? { ...d, mtr: latest!.mtr } : d));
    } finally {
      setUploading(false);
    }
  };

  const removeFile = async (path: string) => {
    if (!draft?.id || !confirm('Remove this file from the PO?')) return;
    const res = await fetch(`/api/pos/${draft.id}/mtr?path=${encodeURIComponent(path)}`, { method: 'DELETE' });
    if (res.ok) {
      const po: PurchaseOrder = await res.json();
      setDraft((d) => (d ? { ...d, mtr: po.mtr } : d));
    }
  };

  /** Saves the PO; returns it as saved, or null when it could not be saved. */
  const save = async (andClose: boolean): Promise<PurchaseOrder | null> => {
    if (!draft) return null;
    setSaving(true);
    try {
      // Contact Name lives on the supplier (Access edits the supplier record).
      if (supplier && (draft as Draft & { contactName?: string }).contactName !== undefined) {
        const contactName = (draft as Draft & { contactName?: string }).contactName ?? '';
        if (contactName !== supplier.contactName) {
          await fetch(`/api/pos/lookups/suppliers/${supplier.id}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ contactName }),
          });
        }
      }
      const res = await fetch(isNew ? '/api/pos' : `/api/pos/${draft.id}`, {
        method: isNew ? 'POST' : 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(draft),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast({
          title: 'Could not save the PO',
          description: data.missing ? `Required: ${data.missing.join(', ')}` : data.error,
          variant: 'destructive',
        });
        return null;
      }
      const po: PurchaseOrder = data.po;
      if (isNew) clearNewDraft();
      if (pendingFiles.length) await uploadFiles(po.id, pendingFiles);
      setPendingFiles([]);
      const messages: string[] = data.board?.messages ?? [];
      setBoardMessages(messages);
      toast({
        title: `PO# ${po.poNumber} saved`,
        description: messages.length ? messages.join('\n') : undefined,
      });
      onSaved();
      if (andClose && !messages.length) onClose();
      else startFrom({ ...po, lines: po.lines.length ? po.lines : [emptyLine(po.orderDate)] });
      return po;
    } finally {
      setSaving(false);
    }
  };

  // A new PO has no number yet: Print Order saves it first, then prints it.
  const printOrder = async () => {
    if (!draft) return;
    if (!isNew) return printPurchaseOrder(draft as PurchaseOrder, lookups, supplier);
    const po = await save(false);
    if (po) printPurchaseOrder(po, lookups, supplier);
  };

  const remove = async () => {
    if (!draft?.id || !confirm(`Delete PO# ${draft.poNumber}? This can't be undone.`)) return;
    const res = await fetch(`/api/pos/${draft.id}`, { method: 'DELETE' });
    if (res.ok) {
      toast({ title: `PO# ${draft.poNumber} deleted` });
      onSaved();
      onClose();
    }
  };

  const contactName = draft
    ? ((draft as Draft & { contactName?: string }).contactName ?? supplier?.contactName ?? '')
    : '';

  const header = (
    <div className="bg-card border-b border-border px-5 py-3 flex flex-wrap justify-between items-center gap-2 sticky top-0 z-10">
      <div className="flex items-center gap-3 min-w-0">
        <div className="bg-primary p-2 rounded-lg shrink-0">
          <FileText size={18} className="text-primary-foreground" />
        </div>
        <div className="min-w-0">
          <h2 className="font-bold text-lg text-card-foreground leading-tight">
            {isNew ? 'New Purchase Order' : `Purchase Order Number: ${draft?.poNumber ?? poId}`}
          </h2>
          {draft && !loading ? (
            <BoardPreview kind={kind} wos={wos} draft={draft} jobFor={jobFor} deptName={deptName} />
          ) : (
            <p className="text-[10px] text-muted-foreground uppercase tracking-widest">J&F MACHINE SHOP · Purchase Orders</p>
          )}
        </div>
      </div>
      <div className="flex items-center gap-2">
        {draft && !loading && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="gap-1.5"
            disabled={saving}
            onClick={printOrder}
            title={isNew ? 'Saves the new PO (to get its PO number), then PDF Preview / Print Order' : 'PDF Preview / Print Order'}
          >
            {saving ? <Loader2 size={15} className="animate-spin" /> : <Printer size={15} />} Print Order
          </Button>
        )}
        <button onClick={requestClose} className="hover:bg-muted p-2 rounded-lg text-muted-foreground hover:text-card-foreground" aria-label="Close form">
          <X size={20} />
        </button>
      </div>
    </div>
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-background/80 backdrop-blur-sm">
      <div className="po-access bg-card w-full max-w-6xl rounded-2xl shadow-2xl border border-border max-h-[94vh] overflow-y-auto">
        {header}
        {loading || !draft ? (
          <div className="p-10 flex justify-center text-muted-foreground">
            <Loader2 className="animate-spin" />
          </div>
        ) : (
          <div className="p-4 sm:p-5 space-y-4">
            {/* Header in the Access order: PO / supplier on the left, dates / material on the right. */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-1.5">
              <div className="space-y-1.5">
                <Row label="PO Number">
                  <Input value={isNew ? '(next)' : String(draft.poNumber ?? '')} readOnly className={`${SM} font-bold max-w-[10rem]`} />
                </Row>
                <Row label="Supplier *">
                  <div
                    className="flex gap-1"
                    title={
                      supplier
                        ? [supplier.address, [supplier.city, supplier.state, supplier.postalCode].filter(Boolean).join(' '), supplier.phone]
                            .filter(Boolean)
                            .join(' · ')
                        : undefined
                    }
                  >
                    <select
                      className={SEL}
                      value={draft.supplierId}
                      onChange={(e) => {
                        const s = lookups.suppliers.find((x) => x.id === e.target.value);
                        setDraft((d) => (d ? { ...d, supplierId: e.target.value, supplierName: s?.name ?? '', contactName: undefined } as Draft : d));
                      }}
                    >
                      <option value="">— choose —</option>
                      {lookups.suppliers.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      className="h-8 w-8 shrink-0"
                      title={supplier ? 'Open supplier' : 'Add supplier'}
                      onClick={() =>
                        onEditSupplier(supplier, (s) =>
                          setDraft((d) => (d ? ({ ...d, supplierId: s.id, supplierName: s.name, contactName: undefined } as Draft) : d))
                        )
                      }
                    >
                      <UserPlus size={14} />
                    </Button>
                  </div>
                </Row>
                <Row label="Contact Name">
                  <Input
                    className={SM}
                    value={contactName}
                    disabled={!supplier}
                    onChange={(e) => setDraft((d) => (d ? ({ ...d, contactName: e.target.value } as Draft) : d))}
                    onBlur={() => !draft.description && setHint(HINTS.contact)}
                  />
                </Row>
                <Row label="Description *">
                  <Input list="po-descriptions" className={SM} value={draft.description} onChange={(e) => set('description', e.target.value.toUpperCase())} />
                  <datalist id="po-descriptions">
                    {DESCRIPTION_OPTIONS.map((o) => (
                      <option key={o} value={o} />
                    ))}
                  </datalist>
                </Row>
                <Row label="Order Date *">
                  <Input type="date" className={`${SM} max-w-[11rem] font-semibold`} value={draft.orderDate} onChange={(e) => set('orderDate', e.target.value)} />
                </Row>
                <Row label="ETA *" labelClass="text-red-600">
                  <Input type="date" className={`${SM} max-w-[11rem] font-semibold text-red-600`} value={draft.eta} onChange={(e) => set('eta', e.target.value)} />
                </Row>
                {!myEmployee && (
                <Row label="Authorized By *">
                  <select className={SEL} value={draft.employeeId} onChange={(e) => set('employeeId', e.target.value)}>
                    <option value="">— choose —</option>
                    {[...lookups.employees]
                      .sort((a, b) => employeeLabel(a).localeCompare(employeeLabel(b)))
                      .map((e) => (
                        <option key={e.id} value={e.id}>
                          {employeeLabel(e)}
                        </option>
                      ))}
                  </select>
                </Row>
                )}
                {/* Time Order is stamped on save and shown only on the printed PO. */}
              </div>

              <div className="space-y-1.5">
                <Row label="Shipping Method *">
                  <select className={SEL} value={draft.shippingMethodId} onChange={(e) => set('shippingMethodId', e.target.value)}>
                    <option value="">— choose —</option>
                    {lookups.shippingMethods.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                </Row>
                <Row label="Material In Condition?">
                  <Input list="po-matcond" className={SM} value={draft.materialCondition} onChange={(e) => set('materialCondition', e.target.value)} />
                  <datalist id="po-matcond">
                    {MATERIAL_CONDITION_OPTIONS.map((o) => (
                      <option key={o} value={o} />
                    ))}
                  </datalist>
                </Row>
                <Row label="HT#">
                  <Input className={SM} value={draft.heatNumber} onChange={(e) => set('heatNumber', e.target.value)} />
                </Row>
                <Row label="DWG# & Part *">
                  <PrintSearchInput
                    mode="dwg"
                    className={`${INPUT_CLS} ${SM}`}
                    placeholder="Type DWG# or Part# to search…"
                    value={draft.partDwg}
                    onChange={(v) => set('partDwg', v)}
                    onFocus={() => setHint(HINTS.partDwg)}
                    onBlur={() => setHint(HINTS.partDwgExit)}
                    jobs={jobs}
                    deptName={deptName}
                    onPickJob={(job, prints) => {
                      const past = printForJob(job, prints);
                      setDraft((d) =>
                        d && {
                          ...d,
                          partDwg: splitRev(job.dwgNumber).base || splitRev(job.partNumber).base,
                          matType: d.matType || past?.matType || '',
                        }
                      );
                    }}
                    onPickPrint={(p) =>
                      setDraft((d) => d && { ...d, partDwg: p.partDwg || p.partNumber, matType: d.matType || p.matType })
                    }
                  />
                </Row>
                <Row label="MAT-TYPE *">
                  <Input className={SM} value={draft.matType} onChange={(e) => set('matType', e.target.value)} onFocus={() => setHint(HINTS.matType)} />
                </Row>
              </div>
            </div>

            {boardMessages.length > 0 && (
              <ul className="rounded-xl border border-sky-500/50 bg-sky-500/10 px-3 py-2 text-xs font-semibold text-sky-700 dark:text-sky-300">
                {boardMessages.map((m, i) => (
                  <li key={i} className="flex items-center gap-1">
                    <ArrowRight size={11} /> {m}
                  </li>
                ))}
              </ul>
            )}

            {hint && (
              <p className="text-xs font-semibold text-amber-700 dark:text-amber-400 bg-amber-500/10 border border-amber-500/40 rounded-lg px-3 py-1.5">
                ⚠ {hint}
              </p>
            )}

            {/* Lines (Purchase Orders Subform) */}
            <LinesTable
              lines={draft.lines}
              setLine={setLine}
              onAdd={() => setDraft((d) => (d ? { ...d, lines: [...d.lines, emptyLine(d.orderDate)] } : d))}
              onRemove={(i) => setDraft((d) => (d ? { ...d, lines: d.lines.filter((_, j) => j !== i) } : d))}
              onCopy={copyLine}
              onPaste={pasteLine}
              copied={copied}
              jobFor={jobFor}
              deptName={deptName}
              jobs={jobs}
              material={material}
              specFor={specFor}
            />

            {/* Board moves this PO made */}
            {!!draft.jobMoves?.length && (
              <div className="rounded-xl border border-border p-3">
                <span className={PO_LABEL}>Board moves by this PO</span>
                <ul className="text-xs space-y-0.5">
                  {draft.jobMoves.map((m, i) => (
                    <li key={i}>
                      {new Date(m.at).toLocaleString()} · JOB# {m.wo} ·{' '}
                      {m.action === 'note' ? `note updated (${m.toDept})` : `${m.fromDept ? `${m.fromDept} → ` : '→ '}${m.toDept}`}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Receive box (OPEN // CLOSE drives ACTIVE) + notes, at the foot of the form. */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
              <div className="rounded-lg border-2 border-amber-500 bg-amber-50 px-2.5 py-2 space-y-1">
                <div className="flex items-center gap-2">
                  <p className="text-[10px] font-bold text-amber-700 uppercase tracking-wide leading-tight">
                    Make sure you fill up this box when the PO arrived
                  </p>
                  <span
                    className={`ml-auto shrink-0 inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-bold ${
                      draft.active ? 'border-green-600 bg-green-600/10 text-green-600' : 'border-border text-muted-foreground'
                    }`}
                    title="Changes by itself with OPEN // CLOSE: CLOSED, PENDING, VOID or CANCELLED = INACTIVE (moves to OLD FILES); OPEN = ACTIVE (OUTSIDE)."
                    onMouseEnter={() => setHint(HINTS.active)}
                  >
                    <input type="checkbox" className="h-3 w-3 accent-green-600 pointer-events-none" checked={draft.active} readOnly tabIndex={-1} />
                    {draft.active ? 'ACTIVE' : 'INACTIVE'}
                  </span>
                </div>
                <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)_minmax(0,1fr)] gap-1.5">
                  <Field label="Received By">
                    <Input list="po-receivers" className={SM} value={draft.employeeReceived} onChange={(e) => pickReceiver(e.target.value.toUpperCase())} />
                    <datalist id="po-receivers">
                      {EMPLOYEE_RECEIVED_OPTIONS.map((o) => (
                        <option key={o} value={o} />
                      ))}
                    </datalist>
                  </Field>
                  <Field label="Order Received">
                    <Input type="date" className={`${SM} px-1 text-xs`} value={draft.receivedDate} onChange={(e) => set('receivedDate', e.target.value)} />
                  </Field>
                  <Field label="Open // Close">
                    <select className={SEL} value={draft.status} onChange={(e) => pickStatus(e.target.value as Draft['status'])}>
                      <option value=""></option>
                      {STATUS_OPTIONS.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                  </Field>
                </div>
              </div>

              <Field label="Notes" className="flex flex-col">
                <Textarea rows={3} className="min-h-0 flex-1 text-sm py-1.5" value={draft.notes} onChange={(e) => set('notes', e.target.value)} />
              </Field>
            </div>

            {/* M-T-R: hidden for now (files from Access stay saved on the PO). */}
            {SHOW_MTR && (
            <div className="rounded-xl border border-border p-3">
              <div className="flex items-center justify-between mb-2">
                <span className={PO_LABEL + ' mb-0'}>M-T-R (mill test reports)</span>
                <Button type="button" variant="outline" size="sm" className="gap-1.5" onClick={() => fileRef.current?.click()} disabled={uploading}>
                  {uploading ? <Loader2 size={14} className="animate-spin" /> : <Paperclip size={14} />} Attach
                </Button>
                <input
                  ref={fileRef}
                  type="file"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    const files = [...(e.target.files ?? [])];
                    e.target.value = '';
                    if (isNew || !draft.id) setPendingFiles((p) => [...p, ...files]);
                    else uploadFiles(draft.id, files);
                  }}
                />
              </div>
              <div className="flex flex-wrap gap-2">
                {draft.mtr.map((f) => (
                  <span key={f.path} className="inline-flex items-center gap-1 rounded-lg bg-muted px-2 py-1 text-xs">
                    <a href={`/api/file?path=${encodeURIComponent(f.path)}`} target="_blank" rel="noreferrer" className="text-primary underline">
                      {f.name}
                    </a>
                    <button type="button" onClick={() => removeFile(f.path)} className="text-muted-foreground hover:text-destructive" aria-label={`Remove ${f.name}`}>
                      <X size={12} />
                    </button>
                  </span>
                ))}
                {pendingFiles.map((f, i) => (
                  <span key={i} className="inline-flex items-center gap-1 rounded-lg bg-amber-500/10 px-2 py-1 text-xs">
                    {f.name} <em className="text-muted-foreground">(uploads on save)</em>
                  </span>
                ))}
                {!draft.mtr.length && !pendingFiles.length && <span className="text-xs text-muted-foreground">No files.</span>}
              </div>
            </div>
            )}

            <div className="flex flex-wrap items-center gap-2 pt-1">
              {!isNew && (
                <Button type="button" variant="ghost" className="text-red-700 font-semibold gap-1.5" onClick={remove}>
                  <Trash2 size={15} /> Delete PO
                </Button>
              )}
              {/* SAVING: what was saved on this PO; it adds up in the SAVINGS form. */}
              <label
                className={`flex items-center gap-1.5 rounded-lg border-2 px-2 py-1 ${
                  draft.saving ? 'border-green-600 bg-green-50' : 'border-border bg-white/70'
                }`}
                title="Money saved on this PO. It is added to the SAVINGS form (PO#, supplier, description, date, DWG#)."
              >
                <PiggyBank size={16} className="text-green-700 shrink-0" />
                <span className="text-[10px] font-bold uppercase tracking-widest text-green-800">Saving $</span>
                <Input
                  type="number"
                  inputMode="decimal"
                  min={0}
                  step="0.01"
                  placeholder="0.00"
                  className="h-7 w-24 px-1.5 text-right font-semibold bg-background"
                  value={draft.saving ?? ''}
                  onChange={(e) => {
                    const n = e.target.value === '' ? null : Number(e.target.value);
                    set('saving', n === null || Number.isFinite(n) ? n : null);
                  }}
                />
              </label>
              <div className="ml-auto flex gap-2">
                {/* Kept apart from Save so it isn't pressed by mistake. */}
                <Button type="button" variant="ghost" onClick={requestClose} className="mr-6 text-muted-foreground">
                  Close Form
                </Button>
                <Button type="button" variant="outline" disabled={saving} onClick={() => save(false)} className="gap-1.5">
                  <Save size={15} /> Save
                </Button>
                <Button type="button" disabled={saving} onClick={() => save(true)} className="gap-1.5">
                  {saving ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />} Save & Close
                </Button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function BoardPreview({
  kind,
  wos,
  draft,
  jobFor,
  deptName,
}: {
  kind: ReturnType<typeof poKind>;
  wos: string[];
  draft: Draft;
  jobFor: (wo: string) => Job | undefined;
  deptName: (id: string) => string;
}) {
  const note = poSentNote({ supplierName: draft.supplierName, orderDate: draft.orderDate, poNumber: draft.poNumber ?? 0, eta: draft.eta });
  const detail =
    kind !== 'none' && wos.length > 0
      ? wos
          .map((wo) => {
            const j = jobFor(wo);
            const where = j ? deptName(j.departmentId) : 'not on board';
            return `JOB# ${wo} (${where}${draft.sentWos?.includes(wo) ? ', already sent' : ''})`;
          })
          .join(', ') + (!draft.receivedDate && draft.active ? ` · note “${note.replace('PO# 0', 'PO# (new)')}”` : '')
      : '';
  return (
    <p
      className={`flex items-center gap-1.5 text-[11px] mt-0.5 min-w-0 ${kind === 'none' ? 'text-muted-foreground' : 'text-[#002b5c]'}`}
      title={detail || kindLabelFor(kind, draft.description, draft.supplierName)}
    >
      <Truck size={12} className="shrink-0" />
      <span className="font-semibold whitespace-nowrap">{kindLabelFor(kind, draft.description, draft.supplierName)}</span>
      {detail && <span className="truncate text-muted-foreground">· {detail}</span>}
    </p>
  );
}

/** A one-line text box that wraps and grows taller to show all of its text. */
function GrowText({ value, onChange, className, placeholder }: { value: string; onChange: (v: string) => void; className: string; placeholder?: string }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight + 2}px`;
  });
  return (
    <textarea
      ref={ref}
      rows={1}
      className={className}
      placeholder={placeholder}
      value={value}
      onChange={(e) => onChange(e.target.value.replace(/\s*\n\s*/g, ' '))}
      onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()}
    />
  );
}

/** Where the SPEC the form filled in came from. */
function SpecSource({ found }: { found: SpecSuggestion | null | undefined }) {
  if (found === undefined) return null;
  if (found === null) {
    return (
      <span className="flex items-center gap-1 text-[9px] mt-0.5 text-muted-foreground">
        <Loader2 size={9} className="animate-spin" /> Reading router…
      </span>
    );
  }
  const source = {
    router: found.job ? `from router of JOB# ${found.job}` : 'from router',
    part: `same part, PO ${found.poNumber}`,
    usual: 'usual for this customer, please check',
    typed: '',
    '': '',
  }[found.from];
  const check = found.warning || (found.from ? '' : 'No spec found on the router');
  return (
    <span className="block text-[9px] mt-0.5">
      {source && <span className={found.from === 'usual' ? 'font-semibold text-amber-900' : 'text-green-600'}>● {source}</span>}
      {check && <span className="font-semibold text-amber-900">{source ? ' · ' : ''}⚠ {check}</span>}
    </span>
  );
}

function LinesTable({
  lines,
  setLine,
  onAdd,
  onRemove,
  jobFor,
  deptName,
  jobs,
  material,
  specFor,
  onCopy,
  onPaste,
  copied,
}: {
  lines: FormLine[];
  setLine: (i: number, patch: Partial<FormLine>) => void;
  onAdd: () => void;
  onRemove: (i: number) => void;
  onCopy: (l: FormLine) => void;
  onPaste: () => void;
  copied: CopiedLine | null;
  jobFor: (wo: string) => Job | undefined;
  deptName: (id: string) => string;
  jobs: Job[];
  /** Material PO: lines carry the DWG# instead of the PART#. */
  material: boolean;
  specFor: (l: FormLine) => SpecSuggestion | null | undefined;
}) {
  // Typing the WO (JOB#) of a job on the board fills the rest of its line; on
  // material POs a print number does too.
  const typeWo = (i: number, l: FormLine, wo: string) => {
    const job = jobFor(wo.replace(/\D/g, ''));
    setLine(i, job ? { ...fillFromJob(l, job, material), wo } : fillFromPrint({ ...clearFromJob(l), wo, woTyped: true }, material));
  };
  // Picking the job from the PART# search does the same, and links its WO;
  // what was bought before for that part names it.
  const pickJob = (i: number, l: FormLine, job: Job, prints: PrintRef[]) => {
    const past = printForJob(job, prints);
    const filled = fillFromJob({ ...l, partNumber: '' }, job, material);
    setLine(i, { ...filled, wo: woOf(job), prodDescrip: l.prodDescrip || past?.prodDescrip || filled.prodDescrip || job.name || '' });
  };
  // Picking a past-PO print fills the line and links it to the job on the
  // board with that part / drawing, when there is one.
  const pickPrint = (i: number, l: FormLine, p: PrintRef) => {
    const job = jobForPrint(jobs, p);
    // Material: the job gives the DWG#, and its router the SPEC and REV (the
    // past PO may be a coating one).
    if (material && job && (!l.wo || l.wo.replace(/\D/g, '') === woOf(job))) {
      const filled = fillFromJob({ ...l, partNumber: '' }, job, material);
      return setLine(i, { ...filled, wo: woOf(job), prodDescrip: l.prodDescrip || p.prodDescrip });
    }
    if (material) {
      return setLine(i, { partNumber: p.partNumber || p.partDwg, prodDescrip: l.prodDescrip || p.prodDescrip, byPrint: true });
    }
    setLine(i, {
      partNumber: p.partNumber || p.partDwg,
      rev: p.rev || l.rev || splitRev(job?.partNumber).rev || splitRev(job?.dwgNumber).rev || '',
      prodDescrip: l.prodDescrip || p.prodDescrip,
      spec: l.spec || p.spec,
      wo: l.wo || (job ? woOf(job) : ''),
    });
  };
  const cell = 'h-8 w-full rounded border border-input bg-background px-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-primary/50';
  // PROD_DESCRIP / SPEC wrap and grow taller when the text is long.
  const grow = 'block w-full min-h-8 resize-none overflow-hidden rounded border border-input bg-background px-1.5 py-[7px] text-xs leading-[16px] focus:outline-none focus:ring-1 focus:ring-primary/50';
  const th = 'px-1.5 py-1.5 text-left text-[10px] font-semibold text-muted-foreground uppercase tracking-wider whitespace-nowrap';
  return (
    <div className="rounded-xl border border-border overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[980px]">
          <thead className="bg-muted/50">
            <tr>
              <th className={th} style={{ width: 92 }}>Line</th>
              <th className={th} style={{ width: 110 }}>WO</th>
              <th className={th} style={{ width: 64 }}>Units</th>
              <th className={th}>PROD_DESCRIP</th>
              <th className={th}>SPEC</th>
              <th className={th} style={{ width: 70 }}>REV *</th>
              <th className={th} style={{ width: 150 }}>PART#</th>
              <th className={th} style={{ width: 96 }}>Unit Price</th>
              <th className={`${th} text-right`} style={{ width: 90 }}>Subtotal</th>
              <th style={{ width: 52 }} />
            </tr>
          </thead>
          <tbody>
            {lines.map((l, i) => {
              const wo = String(l.wo ?? '').replace(/\D/g, '');
              const job = wo ? jobFor(wo) : undefined;
              return (
                <tr key={i} className="border-t border-border align-top">
                  <td className="p-1 pt-2 text-xs font-semibold text-muted-foreground whitespace-nowrap">Line Item {i + 1}</td>
                  <td className="p-1">
                    <input
                      className={`${cell} font-semibold`}
                      placeholder="JOB#"
                      value={l.wo ?? ''}
                      onChange={(e) => typeWo(i, l, e.target.value)}
                    />
                    {wo && (
                      <span className={`block text-[9px] mt-0.5 ${job ? 'text-green-600' : 'text-muted-foreground'}`}>
                        {job ? `● ${deptName(job.departmentId)}` : material && isPrintNo(l.wo) ? 'print#, no WO yet' : 'not on board'}
                      </span>
                    )}
                  </td>
                  <td className="p-1"><NumberInput className={cell} value={l.units} onChange={(units) => setLine(i, { units })} /></td>
                  <td className="p-1"><GrowText className={grow} value={l.prodDescrip ?? ''} onChange={(v) => setLine(i, { prodDescrip: v })} /></td>
                  <td className="p-1">
                    <GrowText
                      className={`${grow} ${!l.spec && (l.prodDescrip || l.wo) ? 'border-amber-500' : ''}`}
                      placeholder={l.prodDescrip || l.wo ? 'PLEASE ADD SPEC' : ''}
                      value={l.spec ?? ''}
                      onChange={(v) => setLine(i, { spec: v, specTyped: true })}
                    />
                    {(!l.specTyped || (material && !l.revTyped)) && <SpecSource found={specFor(l)} />}
                  </td>
                  <td className="p-1">
                    <input
                      className={`${cell} ${!String(l.rev ?? '').trim() && (l.prodDescrip || l.spec || l.partNumber || l.wo || l.unitPrice != null) ? 'border-red-500! bg-red-100! placeholder:text-red-500' : ''}`}
                      placeholder="REV"
                      value={l.rev ?? ''}
                      onChange={(e) => setLine(i, { rev: e.target.value, revTyped: true })}
                    />
                  </td>
                  <td className="p-1">
                    <PrintSearchInput
                      mode="part"
                      className={cell}
                      placeholder="Part# / DWG#"
                      value={l.partNumber ?? ''}
                      onChange={(v) => setLine(i, { partNumber: v, byPrint: true })}
                      jobs={jobs}
                      deptName={deptName}
                      onPickJob={(job, prints) => pickJob(i, l, job, prints)}
                      onPickPrint={(p) => pickPrint(i, l, p)}
                    />
                  </td>
                  <td className="p-1"><NumberInput className={cell} value={l.unitPrice} onChange={(unitPrice) => setLine(i, { unitPrice })} /></td>
                  <td className="p-1 text-right text-xs tabular-nums pt-2.5">{money(lineSubtotal(l))}</td>
                  <td className="p-1 text-center whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => onCopy(l)}
                      disabled={lineIsEmpty(l)}
                      className="p-1 text-muted-foreground hover:text-primary disabled:opacity-30"
                      title="Copy this line (to paste it into a new PO)"
                      aria-label="Copy line"
                    >
                      <Copy size={13} />
                    </button>
                    <button type="button" onClick={() => onRemove(i)} className="p-1 text-muted-foreground hover:text-destructive" aria-label="Remove line">
                      <Trash2 size={13} />
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr className="border-t border-border bg-muted/30">
              <td colSpan={8} className="p-1.5">
                <Button type="button" variant="ghost" size="sm" className="gap-1 h-7" onClick={onAdd}>
                  <Plus size={14} /> Add line
                </Button>
                {copied && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="gap-1 h-7 text-primary"
                    onClick={onPaste}
                    title={[copied.wo, copied.prodDescrip, copied.spec, copied.partNumber].filter(Boolean).join(' · ')}
                  >
                    <ClipboardPaste size={14} /> Paste copied line
                    <span className="text-[10px] text-muted-foreground font-normal truncate max-w-[16rem]">
                      ({copied.fromPo ? `PO ${copied.fromPo} · ` : ''}
                      {copied.partNumber || copied.prodDescrip || copied.wo})
                    </span>
                  </Button>
                )}
              </td>
              <td className="p-1.5 text-right text-sm font-bold tabular-nums">{money(poTotal(lines))}</td>
              <td />
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}
