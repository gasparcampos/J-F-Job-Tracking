'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Loader2, Paperclip, PiggyBank, Plus, Search, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { Department, Job } from '@/types';
import type { PoLookups, PoSummary, PoSupplier } from '@/types/po';
import { KIND_LABEL, daysOver, money, todayIso, usDate } from '@/lib/po-shared';
import { PoFormModal } from './po-form-modal';
import { PoSupplierModal } from './po-supplier-modal';
import { PoReports } from './po-reports';
import { PoSavingsModal } from './po-savings';
import { PoSetup } from './po-setup';
import { HoverFilePreview } from '../hover-file-preview';

type View = 'outside' | 'all' | 'suppliers' | 'reports' | 'setup';
const TH = 'px-2 py-2 text-left text-[10px] font-semibold text-muted-foreground uppercase tracking-widest whitespace-nowrap';
const TD = 'px-2 py-1.5 text-xs';
const PAGE = 200;

const EMPTY_LOOKUPS: PoLookups = {
  suppliers: [],
  employees: [],
  shippingMethods: [],
  company: { name: '', address: '', city: '', state: '', postalCode: '', country: '', phone: '', fax: '', email: '' },
};

const norm = (s: unknown) => String(s ?? '').toLowerCase();
/** Letters/digits only, so "HT 12-345" finds "ht12345" and vice versa. */
const compact = (s: unknown) => norm(s).replace(/[^a-z0-9]/g, '');

/** A search term, ready to match: lower-case and compact form. */
type Term = { s: string; c: string };
const toTerm = (q: string): Term => {
  const s = q.trim().toLowerCase();
  return { s, c: compact(s) };
};
const hit = (v: unknown, t: Term) => norm(v).includes(t.s) || (t.c.length >= 3 && compact(v).includes(t.c));

function SearchBox({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return (
    <div className="relative w-full sm:w-80">
      <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="w-full h-9 pl-8 pr-8 rounded-lg bg-muted border border-border text-sm focus:outline-none focus:ring-2 focus:ring-primary/40"
      />
      {value && (
        <button onClick={() => onChange('')} className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground" aria-label="Clear search">
          <X size={14} />
        </button>
      )}
    </div>
  );
}

interface Props {
  jobs: Job[];
  departments: Department[];
  /** Bumped by the board's live sync: reload when it changes. */
  refreshKey: number;
  /** Open this PO (e.g. from a link). */
  openPo?: string | null;
  onOpenPoHandled?: () => void;
  onCountChange?: (activeCount: number) => void;
  /** Leave POs, back to the job tabs. */
  onBack?: () => void;
  /** Open a board job (from the search results). */
  onOpenJob?: (job: Job) => void;
  /** Who is logged in: a new PO is authorized by them. */
  userName?: string;
}

// The last PO list this page downloaded (~4 MB). Kept while the page is open,
// so coming back to the POs tab shows it at once and only asks the server
// whether it changed.
let lastList: { etag: string; pos: PoSummary[]; lookups: PoLookups } | null = null;

/**
 * The Access PO system inside the tracker. OUTSIDE = the POs still out
 * (Access startup screen), OLD FILES = every PO (MAIN-VIEW), SUPPLIERS,
 * REPORTS (TONY-ONLY) and SETUP (employees, shipping methods, company).
 */
export function PurchaseOrdersView({ jobs, departments, refreshKey, openPo, onOpenPoHandled, onCountChange, onBack, onOpenJob, userName }: Props) {
  const [view, setView] = useState<View>('outside');
  const [pos, setPos] = useState<PoSummary[] | null>(lastList?.pos ?? null);
  const [lookups, setLookups] = useState<PoLookups>(lastList?.lookups ?? EMPTY_LOOKUPS);
  const [error, setError] = useState('');
  const [poId, setPoId] = useState<string | null>(null);
  const [showSavings, setShowSavings] = useState(false);
  const [supplierEdit, setSupplierEdit] = useState<{ s: PoSupplier | null; done?: (s: PoSupplier) => void } | undefined>();

  // One search: PO#, supplier, DWG/Part, WO, MAT-TYPE, HT#, description, line text.
  const [q, setQ] = useState('');
  const [activeOnly, setActiveOnly] = useState(false);
  const [limit, setLimit] = useState(PAGE);
  const [supQ, setSupQ] = useState('');

  // The PO list is big (~7,000 rows): only re-read it when it changed (ETag).
  const etagRef = useRef<string | null>(lastList?.etag ?? null);
  const load = useCallback(async () => {
    try {
      const p = await fetch('/api/pos', {
        cache: 'no-store',
        headers: etagRef.current ? { 'If-None-Match': etagRef.current } : undefined,
      });
      if (p.status === 304) return;
      const l = await fetch('/api/pos/lookups', { cache: 'no-store' });
      if (!p.ok || !l.ok) throw new Error();
      const list: PoSummary[] = await p.json();
      const lk: PoLookups = await l.json();
      etagRef.current = p.headers.get('ETag');
      if (etagRef.current) lastList = { etag: etagRef.current, pos: list, lookups: lk };
      setPos(list);
      setLookups(lk);
      setError('');
    } catch {
      setError('Could not load the purchase orders.');
    }
  }, []);

  useEffect(() => {
    load();
  }, [load, refreshKey]);

  useEffect(() => {
    if (openPo) {
      setPoId(openPo);
      onOpenPoHandled?.();
    }
  }, [openPo, onOpenPoHandled]);

  const active = useMemo(
    () => (pos ?? []).filter((p) => p.active).sort((a, b) => (a.eta || '9').localeCompare(b.eta || '9') || a.poNumber - b.poNumber),
    [pos]
  );
  useEffect(() => onCountChange?.(active.length), [active.length, onCountChange]);

  const deptOf = useMemo(() => {
    const byWo = new Map<string, string>();
    for (const j of jobs) {
      if (j.shipped) continue;
      const wo = (j.jobNumber ?? '').replace(/\D/g, '');
      if (wo) byWo.set(wo, departments.find((d) => d.id === j.departmentId)?.name ?? '');
    }
    return byWo;
  }, [jobs, departments]);

  // WO -> the board job whose file (route sheet + drawing) shows on hover:
  // the active one first, else the latest shipped one that still has a file.
  const fileOf = useMemo(() => {
    const byWo = new Map<string, Job>();
    for (const j of jobs) {
      if (!j.fileUrl) continue;
      const wo = (j.jobNumber ?? '').replace(/\D/g, '');
      if (!wo) continue;
      const cur = byWo.get(wo);
      if (!cur || (cur.shipped && !j.shipped) || (!!cur.shipped === !!j.shipped && (j.updatedAt ?? '') > (cur.updatedAt ?? ''))) byWo.set(wo, j);
    }
    return byWo;
  }, [jobs]);

  const matches = (p: PoSummary, t: Term) =>
    !t.s ||
    hit(p.poNumber, t) ||
    hit(p.supplierName, t) ||
    hit(p.partDwg, t) ||
    p.workOrders.some((w) => hit(w, t)) ||
    hit(p.matType, t) ||
    hit(p.heatNumber, t) ||
    hit(p.description, t) ||
    hit(p.lineText, t);

  // Typing in OUTSIDE searches the whole PO database (OLD FILES too), so a
  // HT#, PO# or DWG# is found whether the PO is still out or long closed.
  const searching = q.trim().length > 0;
  const allRows = useMemo(() => {
    const t = toTerm(q);
    return (pos ?? []).filter((p) => (view === 'outside' || !activeOnly || p.active) && matches(p, t));
  }, [pos, q, activeOnly, view]);

  // Board jobs (active and shipped) carrying the same HT#, PO#, material PO,
  // DWG#, part# or JOB#.
  const jobRows = useMemo(() => {
    const t = toTerm(q);
    if (t.s.length < 2) return [];
    return jobs
      .filter((j) => [j.heatNumber, j.materialPo, j.poNumber, j.dwgNumber, j.partNumber, j.jobNumber].some((v) => v && hit(v, t)))
      .sort((a, b) => Number(!!a.shipped) - Number(!!b.shipped) || (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''))
      .slice(0, 50);
  }, [jobs, q]);

  const supplierStats = useMemo(() => {
    const m = new Map<string, { count: number; last: string }>();
    for (const p of pos ?? []) {
      const s = m.get(p.supplierId) ?? { count: 0, last: '' };
      s.count++;
      if (p.orderDate > s.last) s.last = p.orderDate;
      m.set(p.supplierId, s);
    }
    return m;
  }, [pos]);

  // Daily summary: made today, received today, ETA past while still out.
  const today = todayIso();
  const madeToday = (pos ?? []).filter((p) => p.orderDate === today).length;
  const receivedToday = (pos ?? []).filter((p) => p.receivedDate === today).length;
  const overdue = active.filter((p) => (daysOver(p.eta) ?? 0) > 0).length;

  useEffect(() => setLimit(PAGE), [q, activeOnly, view]);

  const savingsTotal = (pos ?? []).reduce((s, p) => s + ((p.saving ?? 0) > 0 ? p.saving! : 0), 0);

  const tab = (v: View, label: string, count?: number) => (
    <button
      type="button"
      onClick={() => setView(v)}
      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border ${
        view === v ? 'bg-primary text-primary-foreground border-primary' : 'bg-muted text-muted-foreground border-border hover:text-card-foreground'
      }`}
    >
      {label}
      {count !== undefined && <span className={`text-[10px] px-1 rounded ${view === v ? 'bg-primary-foreground/20' : 'bg-background'}`}>{count}</span>}
    </button>
  );

  const woChips = (p: PoSummary) =>
    p.workOrders.map((w) => {
      const file = fileOf.get(w);
      const chip = (
        <span
          className={`inline-block mr-1 font-semibold ${file ? 'cursor-zoom-in' : ''}`}
          title={file ? undefined : deptOf.get(w) ? `On the board: ${deptOf.get(w)}` : 'Not on the board'}
        >
          {w}
          {deptOf.get(w) && <span className="ml-0.5 text-[9px] text-green-600">●{deptOf.get(w)}</span>}
        </span>
      );
      return file ? (
        <HoverFilePreview key={w} fileUrl={file.fileUrl} fileName={file.fileName}>
          {chip}
        </HoverFilePreview>
      ) : (
        <span key={w}>{chip}</span>
      );
    });

  const poLink = (p: PoSummary) => (
    <button type="button" onClick={() => setPoId(p.id)} className="font-bold text-primary underline underline-offset-2">
      {p.poNumber}
    </button>
  );

  const jobsTable = jobRows.length > 0 && (
    <div className="bg-background rounded-2xl border border-border shadow-xl overflow-x-auto">
      <div className="px-3 pt-2 text-[11px] font-bold uppercase tracking-widest text-muted-foreground">
        Jobs on the board ({jobRows.length}
        {jobRows.length === 50 ? '+' : ''})
      </div>
      <table className="w-full min-w-[900px]">
        <thead className="bg-muted/50">
          <tr>
            <th className={TH}>JOB#</th>
            <th className={TH}>Customer</th>
            <th className={TH}>DWG#</th>
            <th className={TH}>Part#</th>
            <th className={TH}>Customer PO</th>
            <th className={TH}>Material PO</th>
            <th className={TH}>HT#</th>
            <th className={TH}>Where</th>
          </tr>
        </thead>
        <tbody>
          {jobRows.map((j) => (
            <tr key={j.id} className="border-t border-border hover:bg-muted/30">
              <td className={TD}>
                <HoverFilePreview fileUrl={j.fileUrl} fileName={j.fileName}>
                  {onOpenJob ? (
                    <button type="button" onClick={() => onOpenJob(j)} className="font-bold text-primary underline underline-offset-2">
                      {j.jobNumber || j.title}
                    </button>
                  ) : (
                    <b>{j.jobNumber || j.title}</b>
                  )}
                </HoverFilePreview>
              </td>
              <td className={`${TD} font-medium`}>{j.customer}</td>
              <td className={TD}>{j.dwgNumber}</td>
              <td className={TD}>{j.partNumber}</td>
              <td className={TD}>{j.poNumber}</td>
              <td className={TD}>{j.materialPo}</td>
              <td className={TD}>{j.heatNumber}</td>
              <td className={TD}>
                {j.shipped ? (
                  <span className="text-muted-foreground">Shipped</span>
                ) : (
                  <span className="text-green-700 font-semibold">{departments.find((d) => d.id === j.departmentId)?.name ?? ''}</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );

  const allPoTable = (
    <div className="bg-background rounded-2xl border border-border shadow-xl overflow-x-auto">
      <table className="w-full min-w-[1100px]">
        <thead className="bg-muted/50">
          <tr>
            <th className={TH}>PO#</th>
            <th className={TH}>Supplier</th>
            <th className={TH}>Description</th>
            <th className={TH}>WO</th>
            <th className={TH}>Order Date</th>
            <th className={TH}>ETA</th>
            <th className={TH}>Received</th>
            <th className={TH}>Open//Close</th>
            <th className={TH}>HT#</th>
            <th className={TH}>DWG# & Part</th>
            <th className={TH}>MAT-TYPE</th>
            <th className={TH}>Medidas</th>
            <th className={`${TH} text-right`}>Total</th>
          </tr>
        </thead>
        <tbody>
          {allRows.slice(0, limit).map((p) => (
            <tr key={p.id} className="border-t border-border hover:bg-muted/30">
              <td className={`${TD} whitespace-nowrap`}>
                {poLink(p)}
                {p.active && <span className="ml-1 text-[9px] font-bold text-white bg-green-600 rounded px-1">OUT</span>}
                {p.hasMtr && <Paperclip size={11} className="inline ml-1 text-muted-foreground" aria-label="Has MTR" />}
              </td>
              <td className={`${TD} font-medium`}>{p.supplierName}</td>
              <td className={TD}>{p.description}</td>
              <td className={TD}>{woChips(p)}</td>
              <td className={`${TD} whitespace-nowrap`}>{usDate(p.orderDate)}</td>
              <td className={`${TD} whitespace-nowrap`}>{usDate(p.eta)}</td>
              <td className={`${TD} whitespace-nowrap`}>
                {usDate(p.receivedDate)} {p.employeeReceived && <span className="text-muted-foreground">{p.employeeReceived}</span>}
              </td>
              <td className={TD}>{p.status}</td>
              <td className={TD}>{p.heatNumber}</td>
              <td className={TD}>{p.partDwg}</td>
              <td className={TD}>{p.matType}</td>
              <td className={`${TD} whitespace-nowrap`}>
                {p.sizes?.map((s, i) => (
                  <div key={i} className="font-semibold text-card-foreground">
                    {s.qty != null && s.qty !== 1 && <span className="text-muted-foreground font-normal">{s.qty}× </span>}
                    {s.size}
                  </div>
                ))}
              </td>
              <td className={`${TD} text-right tabular-nums`}>{p.total ? money(p.total) : ''}</td>
            </tr>
          ))}
          {!allRows.length && (
            <tr>
              <td colSpan={13} className="p-6 text-center text-sm text-muted-foreground">
                No PO matches.
              </td>
            </tr>
          )}
        </tbody>
      </table>
      {allRows.length > limit && (
        <div className="p-3 text-center">
          <Button variant="outline" size="sm" onClick={() => setLimit((l) => l + PAGE)}>
            Show more ({(allRows.length - limit).toLocaleString()} left)
          </Button>
        </div>
      )}
    </div>
  );

  return (
    <div className="po-access bg-card min-h-full rounded-2xl p-3 space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {onBack && (
          <Button variant="outline" size="sm" className="gap-1.5" onClick={onBack} title="Back to the job tabs">
            <ArrowLeft size={14} /> Jobs
          </Button>
        )}
        <span className="text-sm font-bold text-[#002b5c] px-1">Purchase Orders</span>
        {tab('outside', 'OUTSIDE', active.length)}
        {tab('all', 'OLD FILES', pos?.length)}
        {tab('suppliers', 'SUPPLIERS', lookups.suppliers.length)}
        {tab('reports', 'REPORTS')}
        {tab('setup', 'SETUP')}
        <Button
          size="sm"
          className="ml-auto gap-1.5 bg-green-600 text-white hover:bg-green-700 shadow-lg shadow-green-600/30"
          onClick={() => setShowSavings(true)}
          disabled={!pos}
          title="PO Savings: every PO with a SAVING $, added up"
        >
          <PiggyBank size={14} /> SAVINGS {savingsTotal > 0 && <span className="text-[11px] font-bold bg-white/20 rounded px-1">{money(savingsTotal)}</span>}
        </Button>
        <Button size="sm" className="gap-1.5 shadow-lg shadow-primary/30" onClick={() => setPoId('new')}>
          <Plus size={14} /> NEW PO
        </Button>
      </div>

      {error && <p className="text-sm text-destructive">{error}</p>}
      {!pos && !error && (
        <div className="py-10 flex justify-center text-muted-foreground">
          <Loader2 className="animate-spin" />
        </div>
      )}

      {pos && view === 'outside' && (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <SearchBox value={q} onChange={setQ} placeholder="Search everything: HT#, PO#, DWG#, WO, supplier..." />
            <div className="flex flex-wrap gap-2 text-xs">
              <span className="rounded-lg bg-muted px-2 py-1">Today: <b>{madeToday}</b> POs made</span>
              <span className="rounded-lg bg-muted px-2 py-1"><b>{receivedToday}</b> received</span>
              <span className={`rounded-lg px-2 py-1 ${overdue ? 'bg-red-600 text-white' : 'bg-muted'}`}><b>{overdue}</b> past ETA</span>
            </div>
          </div>
          {searching && (
            <p className="text-xs text-muted-foreground">
              Searching <b>all {pos.length.toLocaleString()} POs</b> (OUTSIDE + OLD FILES) and the jobs: {allRows.length.toLocaleString()} PO
              {allRows.length === 1 ? '' : 's'}, {jobRows.length} job{jobRows.length === 1 ? '' : 's'}.
            </p>
          )}
          {searching && jobsTable}
          {searching && allPoTable}
          {!searching && (
          <div className="bg-background rounded-2xl border border-border shadow-xl overflow-x-auto">
            <table className="w-full min-w-[900px]">
              <thead className="bg-muted/50">
                <tr>
                  <th className={TH}>Purchase Order ID</th>
                  <th className={TH}>Supplier Name</th>
                  <th className={TH}>Description</th>
                  <th className={TH}>WO (board)</th>
                  <th className={TH}>Shipping Method</th>
                  <th className={TH}>Order Date</th>
                  <th className={TH}>Date Required</th>
                  <th className={TH}>Employee</th>
                  <th className={`${TH} text-right`}>Days Over</th>
                </tr>
              </thead>
              <tbody>
                {active.map((p) => {
                  const d = daysOver(p.eta);
                  return (
                    <tr key={p.id} className="border-t border-border hover:bg-muted/30">
                      <td className={TD}>{poLink(p)}</td>
                      <td className={`${TD} font-medium`}>{p.supplierName}</td>
                      <td className={TD}>{p.description}</td>
                      <td className={TD}>{woChips(p)}</td>
                      <td className={TD}>{p.shippingMethod}</td>
                      <td className={TD}>{usDate(p.orderDate)}</td>
                      <td className={TD}>{usDate(p.eta)}</td>
                      <td className={TD}>{p.employeeName.split(',').reverse().join(' ').trim()}</td>
                      <td className={`${TD} text-right font-bold ${d !== null && d > 0 ? 'text-white bg-red-600' : ''}`}>{d ?? ''}</td>
                    </tr>
                  );
                })}
                {!active.length && (
                  <tr>
                    <td colSpan={9} className="p-6 text-center text-sm text-muted-foreground">
                      No POs out right now.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          )}
        </>
      )}

      {pos && view === 'all' && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <SearchBox value={q} onChange={setQ} placeholder="Search everything: HT#, PO#, DWG#, WO, supplier..." />
            <label className="inline-flex items-center gap-1.5 text-xs font-semibold cursor-pointer">
              <input type="checkbox" checked={activeOnly} onChange={(e) => setActiveOnly(e.target.checked)} className="accent-green-600" /> active only
            </label>
            <span className="text-xs text-muted-foreground ml-auto">{allRows.length.toLocaleString()} POs</span>
          </div>
          {jobsTable}
          {allPoTable}
        </>
      )}

      {pos && view === 'suppliers' && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <SearchBox value={supQ} onChange={setSupQ} placeholder="Search supplier, contact, city..." />
            <Button size="sm" variant="outline" className="ml-auto gap-1.5" onClick={() => setSupplierEdit({ s: null })}>
              <Plus size={14} /> Add Supplier
            </Button>
          </div>
          <div className="bg-background rounded-2xl border border-border shadow-xl overflow-x-auto">
            <table className="w-full min-w-[900px]">
              <thead className="bg-muted/50">
                <tr>
                  <th className={TH}>ID</th>
                  <th className={TH}>Supplier Name</th>
                  <th className={TH}>Contact</th>
                  <th className={TH}>Phone</th>
                  <th className={TH}>City</th>
                  <th className={TH}>Email</th>
                  <th className={TH}>Job on the board</th>
                  <th className={`${TH} text-right`}>POs</th>
                  <th className={TH}>Last PO</th>
                </tr>
              </thead>
              <tbody>
                {lookups.suppliers
                  .filter((s) => {
                    const t = supQ.trim().toLowerCase();
                    return !t || [s.name, s.contactName, s.city, s.phone, s.email].some((v) => norm(v).includes(t));
                  })
                  .map((s) => {
                    const st = supplierStats.get(s.id);
                    return (
                      <tr key={s.id} className="border-t border-border hover:bg-muted/30">
                        <td className={TD}>{s.id}</td>
                        <td className={TD}>
                          <button type="button" className="font-semibold text-primary underline underline-offset-2 text-left" onClick={() => setSupplierEdit({ s })}>
                            {s.name}
                          </button>
                        </td>
                        <td className={TD}>{s.contactName}</td>
                        <td className={`${TD} whitespace-nowrap`}>{s.phone}</td>
                        <td className={TD}>{[s.city, s.state].filter(Boolean).join(', ')}</td>
                        <td className={TD}>{s.email}</td>
                        <td className={`${TD} text-[10px]`}>{s.kind === 'none' ? '—' : KIND_LABEL[s.kind].split(',')[0]}</td>
                        <td className={`${TD} text-right`}>{st?.count ?? 0}</td>
                        <td className={`${TD} whitespace-nowrap`}>{usDate(st?.last)}</td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>
        </>
      )}

      {view === 'reports' && <PoReports lookups={lookups} />}
      {view === 'setup' && <PoSetup lookups={lookups} onChanged={load} />}

      <PoSavingsModal open={showSavings && !!pos} pos={pos ?? []} onOpen={setPoId} onClose={() => setShowSavings(false)} />
      <PoFormModal
        poId={poId}
        lookups={lookups}
        jobs={jobs}
        departments={departments}
        onClose={() => setPoId(null)}
        onSaved={load}
        userName={userName}
        onEditSupplier={(s, done) => setSupplierEdit({ s, done })}
      />
      <PoSupplierModal
        supplier={supplierEdit?.s}
        poCount={supplierEdit?.s ? supplierStats.get(supplierEdit.s.id)?.count ?? 0 : 0}
        onClose={() => setSupplierEdit(undefined)}
        onSaved={(s) => {
          supplierEdit?.done?.(s);
          load();
        }}
        onDeleted={load}
      />
    </div>
  );
}
