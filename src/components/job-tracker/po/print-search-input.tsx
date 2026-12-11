'use client';

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { FileText, Loader2, Wrench } from 'lucide-react';
import type { Job } from '@/types';
import type { PrintRef } from '@/lib/po-db';

/** Upper-case, letters and digits only: "640-778-00 REV 2" -> "64077800REV2". */
export const printKey = (v: unknown) => String(v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/** "K15-533-00 REV NONE" -> { base: "K15-533-00", rev: "NONE" }. */
export function splitRev(v: string | undefined): { base: string; rev: string } {
  const s = String(v ?? '').trim();
  const m = /^(.*?)\s*\bREV\.?\s*([A-Z0-9-]+)\s*$/i.exec(s);
  return m ? { base: m[1].trim(), rev: m[2].toUpperCase() } : { base: s, rev: '' };
}

export const woOf = (j: Job) => String(j.jobNumber ?? '').replace(/\D/g, '');

/** Jobs on the board whose DWG#, PART# or JOB# matches q — active first. */
export function matchJobs(jobs: Job[], q: string, limit = 6): Job[] {
  const k = printKey(q);
  if (k.length < 2) return [];
  return jobs
    .filter((j) => printKey(j.dwgNumber).includes(k) || printKey(j.partNumber).includes(k) || woOf(j).startsWith(k))
    .sort((a, b) => Number(!!a.shipped) - Number(!!b.shipped) || woOf(b).localeCompare(woOf(a)))
    .slice(0, limit);
}

/** The active job that matches a past-PO print (same PART# or DWG#), if any. */
export function jobForPrint(jobs: Job[], p: Pick<PrintRef, 'partNumber' | 'partDwg'>): Job | undefined {
  const keys = [p.partNumber, p.partDwg].map((v) => printKey(splitRev(v).base)).filter((k) => k.length >= 4);
  if (!keys.length) return undefined;
  return jobs.find((j) => {
    if (j.shipped) return false;
    const jk = [j.partNumber, j.dwgNumber].map((v) => printKey(splitRev(v).base));
    return jk.some((x) => x && keys.includes(x));
  });
}

interface Props {
  value: string;
  onChange: (v: string) => void;
  /** dwg = PO header (one row per drawing); part = a PO line (part + rev). */
  mode: 'dwg' | 'part';
  jobs: Job[];
  deptName: (id: string) => string;
  onPickJob: (job: Job, prints: PrintRef[]) => void;
  onPickPrint: (p: PrintRef) => void;
  className?: string;
  placeholder?: string;
  onFocus?: () => void;
  onBlur?: () => void;
}

type Item = { kind: 'job'; job: Job } | { kind: 'print'; print: PrintRef };

/**
 * Text box for a DWG# / PART#: as you type it suggests the jobs on the board
 * (with their JOB# / WO) and the prints already bought on past POs.
 */
export function PrintSearchInput({ value, onChange, mode, jobs, deptName, onPickJob, onPickPrint, className = '', placeholder, onFocus, onBlur }: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState(''); // what was typed (not what a pick filled in)
  const [prints, setPrints] = useState<PrintRef[]>([]);
  const [loading, setLoading] = useState(false);
  const [active, setActive] = useState(0);
  const [rect, setRect] = useState<DOMRect | null>(null);

  // Past-PO prints, fetched a moment after typing stops.
  useEffect(() => {
    if (printKey(query).length < 2) {
      setPrints([]);
      return;
    }
    let alive = true;
    setLoading(true);
    const t = setTimeout(() => {
      fetch(`/api/pos/prints?mode=${mode}&q=${encodeURIComponent(query)}`)
        .then((r) => (r.ok ? r.json() : []))
        .then((list: PrintRef[]) => alive && setPrints(Array.isArray(list) ? list : []))
        .catch(() => alive && setPrints([]))
        .finally(() => alive && setLoading(false));
    }, 200);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [query, mode]);

  const jobHits = useMemo(() => matchJobs(jobs, query), [jobs, query]);
  const items: Item[] = useMemo(
    () => [...jobHits.map((job) => ({ kind: 'job' as const, job })), ...prints.map((print) => ({ kind: 'print' as const, print }))],
    [jobHits, prints]
  );
  const show = open && printKey(query).length >= 2 && (items.length > 0 || loading);

  // Keep the list under the box (it's drawn on top of the form, so the
  // lines table's scroll area doesn't cut it off).
  useLayoutEffect(() => {
    if (!show) return;
    const place = () => inputRef.current && setRect(inputRef.current.getBoundingClientRect());
    place();
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
  }, [show]);

  useEffect(() => setActive(0), [query]);

  const pick = (it: Item) => {
    if (it.kind === 'job') onPickJob(it.job, prints);
    else onPickPrint(it.print);
    setOpen(false);
    setQuery('');
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!show || !items.length) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((a) => (a + 1) % items.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => (a - 1 + items.length) % items.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      pick(items[active]);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setOpen(false);
    }
  };

  const width = rect ? Math.max(rect.width, 420) : 420;
  const left = rect ? Math.min(rect.left, window.innerWidth - width - 8) : 0;

  return (
    <>
      <input
        ref={inputRef}
        className={className}
        value={value}
        placeholder={placeholder}
        autoComplete="off"
        onChange={(e) => {
          onChange(e.target.value);
          setQuery(e.target.value);
          setOpen(true);
        }}
        onFocus={() => onFocus?.()}
        onBlur={() => {
          setOpen(false);
          onBlur?.();
        }}
        onKeyDown={onKeyDown}
      />
      {show &&
        rect &&
        createPortal(
          <div
            className="fixed z-[200] max-h-80 overflow-y-auto rounded-lg border border-sky-700/40 bg-white text-slate-900 shadow-2xl text-xs"
            style={{ top: rect.bottom + 4, left, width }}
            // Keep focus in the box while clicking a suggestion.
            onMouseDown={(e) => e.preventDefault()}
          >
            {jobHits.length > 0 && (
              <div className="px-2.5 pt-2 pb-1 text-[10px] font-bold uppercase tracking-wider text-sky-700">Jobs on the board</div>
            )}
            {items.map((it, i) => {
              const header =
                it.kind === 'print' && i === jobHits.length ? (
                  <div key={`h${i}`} className="px-2.5 pt-2 pb-1 text-[10px] font-bold uppercase tracking-wider text-orange-600 border-t border-slate-200">
                    Past POs
                  </div>
                ) : null;
              const cls = `w-full text-left px-2.5 py-1.5 flex gap-2 items-start ${i === active ? 'bg-sky-100' : 'hover:bg-slate-100'}`;
              if (it.kind === 'job') {
                const j = it.job;
                return (
                  <button key={`j${j.id}`} type="button" className={cls} onMouseEnter={() => setActive(i)} onClick={() => pick(it)}>
                    <Wrench size={13} className="mt-0.5 shrink-0 text-sky-700" />
                    <span className="min-w-0">
                      <span className="font-bold">JOB# {woOf(j)}</span>
                      <span className="text-slate-600"> · DWG {j.dwgNumber || '—'} · Part {j.partNumber || '—'}</span>
                      <span className="block text-[11px] text-slate-500 truncate">
                        {[j.name, j.customer, j.shipped ? 'Shipped' : deptName(j.departmentId)].filter(Boolean).join(' · ')}
                      </span>
                    </span>
                  </button>
                );
              }
              const p = it.print;
              return (
                <div key={`p${i}`}>
                  {header}
                  <button type="button" className={cls} onMouseEnter={() => setActive(i)} onClick={() => pick(it)}>
                    <FileText size={13} className="mt-0.5 shrink-0 text-orange-600" />
                    <span className="min-w-0">
                      <span className="font-bold">{mode === 'dwg' ? p.partDwg || p.partNumber : p.partNumber || p.partDwg}</span>
                      {p.rev && <span className="text-slate-600"> · REV {p.rev}</span>}
                      {mode === 'part' && p.partDwg && p.partDwg !== p.partNumber && <span className="text-slate-600"> · DWG {p.partDwg}</span>}
                      <span className="block text-[11px] text-slate-500 truncate">
                        {[p.prodDescrip, mode === 'dwg' ? p.matType : p.spec, `PO ${p.poNumber}`, p.wo && `WO ${p.wo}`].filter(Boolean).join(' · ')}
                      </span>
                    </span>
                  </button>
                </div>
              );
            })}
            {loading && (
              <div className="px-2.5 py-1.5 flex items-center gap-1.5 text-slate-500">
                <Loader2 size={12} className="animate-spin" /> Searching past POs…
              </div>
            )}
          </div>,
          document.body
        )}
    </>
  );
}
