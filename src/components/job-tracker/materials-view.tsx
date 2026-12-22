'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Boxes, Loader2, Save, Trash2, X } from 'lucide-react';
import { printHtml, escHtml } from '@/lib/print-html';
import QRCode from 'react-qr-code';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { materialFromPo } from '@/lib/material-from-po';
import { stampUpdate } from '@/lib/update-stamp';
import type { PoLine, PurchaseOrder } from '@/types/po';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useToast } from '@/hooks/use-toast';
import { MATERIAL_SHAPES, type Material, type MaterialInput } from '@/types/material';

const LABEL = 'text-[10px] font-semibold text-muted-foreground uppercase tracking-widest mb-1 block';
const PAGE = 200;

// Colors of the Access frmSearch form.
const AX = {
  bg: '#bfbfbf', // rows / page
  bar: '#b3b3b3', // search bar
  out: '#a6a6a6', // rows no longer in stock
  head: '#2e3192', // MATERIAL, column titles
  text: '#2f3a9e', // cell text
  link: '#1e3fc4', // material number
  green: '#22b14c', // QTY in stock
};
const AXH = 'px-2 py-2 text-[15px] font-normal whitespace-nowrap';
const AXC = 'px-2 py-1.5 border-r border-[#e6e6e6] text-xs';

/** QTY as a number, for sorting ("0000" -> 0, "12\"" -> 12). */
const qtyNum = (m: Material) => parseFloat(String(m.qty ?? '').replace(/[^\d.]/g, '')) || 0;

/** YYYY-MM-DD -> MM/DD/YYYY */
const fmtDate = (d?: string) => (d && /^\d{4}-\d{2}-\d{2}/.test(d) ? `${d.slice(5, 7)}/${d.slice(8, 10)}/${d.slice(0, 4)}` : d ?? '');

/** Everything a search can match on. */
const searchText = (m: Material) =>
  [m.number, m.oldCode, m.qty, m.heat, m.od, m.innerD, m.length, m.poNumber, m.jobNumber, m.place, m.type, m.spec, m.shape, m.employee, m.notes]
    .filter(Boolean)
    .join(' ')
    .toUpperCase();

interface Props {
  /** The board's search box. */
  searchQuery: string;
  /** Bumped by the board's live sync: reload when it changes. */
  refreshKey: number;
  onCountChange?: (activeCount: number) => void;
  /** Open this material to edit (from a scanned label QR). */
  openMaterial?: string | null;
  onOpenMaterialHandled?: () => void;
  /** Who is logged in: goes in EMP when it's empty. */
  userName?: string;
}

/**
 * Material stock (was the Access table tblSuppliers). Each material has a
 * number, its ID, given automatically to new ones.
 */
export function MaterialsView({ searchQuery, refreshKey, onCountChange, openMaterial, onOpenMaterialHandled, userName }: Props) {
  const { toast } = useToast();
  const [materials, setMaterials] = useState<Material[] | null>(null);
  // The MATERIAL search box (Access frmSearch).
  const [find, setFind] = useState('');
  const [limit, setLimit] = useState(PAGE);
  // null = closed, {} = new, Material = editing.
  const [editing, setEditing] = useState<Material | Record<string, never> | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/materials', { cache: 'no-store' });
      if (res.ok) setMaterials(await res.json());
    } catch {
      /* the next live refresh retries */
    }
  }, []);
  useEffect(() => {
    load();
  }, [load, refreshKey]);

  // A scanned label: open that material to edit (read it if the list isn't here yet).
  useEffect(() => {
    if (!openMaterial) return;
    let alive = true;
    const found = materials?.find((m) => m.id === openMaterial);
    (found ? Promise.resolve(found) : fetch(`/api/materials/${encodeURIComponent(openMaterial)}`).then((r) => (r.ok ? r.json() : null)))
      .catch(() => null)
      .then((m: Material | null) => {
        if (!alive) return;
        if (m) setEditing(m);
        else toast({ title: `Material ${openMaterial} not found`, variant: 'destructive' });
        onOpenMaterialHandled?.();
      });
    return () => {
      alive = false;
    };
    // Only when a new one is asked for.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openMaterial]);

  const activeCount = useMemo(() => (materials ?? []).filter((m) => m.active).length, [materials]);
  useEffect(() => onCountChange?.(activeCount), [activeCount, onCountChange]);

  // In stock on top (most pieces first, like Access), then everything that
  // already left, newest number first. The MATERIAL box and the board's
  // search box both filter.
  const shown = useMemo(() => {
    const words = `${searchQuery} ${find}`.trim().toUpperCase().split(/\s+/).filter(Boolean);
    return (materials ?? [])
      .filter((m) => words.every((w) => searchText(m).includes(w)))
      .sort((a, b) => Number(b.active) - Number(a.active) || (a.active ? qtyNum(b) - qtyNum(a) : 0) || b.number - a.number);
  }, [materials, searchQuery, find]);
  useEffect(() => setLimit(PAGE), [searchQuery, find]);

  // What's been used before, to pick from in the form.
  const options = useMemo(() => {
    const uniq = (f: (m: Material) => string | undefined) =>
      [...new Set((materials ?? []).map(f).filter((v): v is string => !!v))].sort();
    return { types: uniq((m) => m.type), specs: uniq((m) => m.spec), places: uniq((m) => m.place), employees: uniq((m) => m.employee) };
  }, [materials]);

  const save = async (data: MaterialInput, id?: string): Promise<Material | null> => {
    const res: Response | null = await fetch(id ? `/api/materials/${id}` : '/api/materials', {
      method: id ? 'PUT' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    }).catch(() => null);
    if (!res) {
      toast({ title: 'Could not save the material', description: 'No connection to the server. Check the signal and save again.', variant: 'destructive' });
      return null;
    }
    if (!res.ok) {
      const why =
        res.status === 401
          ? 'You are not logged in on this device. Log in and save again.'
          : res.status === 403
            ? 'This login is not allowed to change materials.'
            : `The server answered ${res.status}. Try again.`;
      toast({ title: 'Could not save the material', description: why, variant: 'destructive' });
      return null;
    }
    const saved: Material = await res.json();
    setMaterials((list) => [saved, ...(list ?? []).filter((m) => m.id !== saved.id)]);
    toast({ title: id ? `Material #${saved.number} updated` : `Material #${saved.number} added`, description: id ? undefined : 'Write this number on the material.' });
    return saved;
  };

  const remove = async (m: Material): Promise<boolean> => {
    if (!window.confirm(`Delete material #${m.number}? This cannot be undone.`)) return false;
    const res = await fetch(`/api/materials/${m.id}`, { method: 'DELETE' });
    if (!res.ok) return false;
    setMaterials((list) => (list ?? []).filter((x) => x.id !== m.id));
    toast({ title: `Material #${m.number} deleted` });
    return true;
  };

  return (
    <div className="access-look rounded-lg overflow-hidden border border-[#8c8c8c] shadow-xl" style={{ background: AX.bg }}>
      {/* Access search bar: MATERIAL [x][ search ][ADD_NEW] */}
      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3 px-4 py-4" style={{ background: AX.bar }}>
        <span />
        <div className="flex items-center">
        <span className="mr-6 text-sm font-bold italic" style={{ color: AX.head }}>
          MATERIAL
        </span>
        <button
          type="button"
          onClick={() => setFind('')}
          className="h-8 w-6 text-xs font-semibold text-red-600 underline"
          style={{ background: '#d9c3dc' }}
          title="Clear"
        >
          x
        </button>
        <input
          value={find}
          onChange={(e) => setFind(e.target.value)}
          className="h-8 w-[18rem] max-w-[60vw] px-2 text-sm text-black outline-none focus:ring-2 focus:ring-green-700/40"
          style={{ background: '#c6e0b4' }}
          aria-label="Search materials"
        />
        <button
          type="button"
          onClick={() => setEditing({})}
          className="h-8 px-2 text-[11px] font-semibold text-black hover:brightness-95"
          style={{ background: '#00ff66' }}
          title="New material (gets the next number)"
        >
          ADD_NEW
        </button>
        </div>
        <span className="justify-self-end text-[11px] font-semibold" style={{ color: AX.head }}>
          {materials ? `${activeCount} in stock · ${materials.length - activeCount} out` : ''}
        </span>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-center">
          <thead>
            <tr style={{ color: AX.head }}>
              <th className="px-2 py-2 text-xs font-bold w-16">{materials ? shown.length : ''}</th>
              <th className={AXH}>TYPE</th>
              <th className={AXH}>GRADE</th>
              <th className={AXH}>SPEC</th>
              <th className={AXH}>OD</th>
              <th className={AXH}>ID</th>
              <th className={AXH}>LONG</th>
              <th className={AXH}>QTY</th>
              <th className={AXH}>PLACE</th>
              <th className={AXH}>HT#</th>
            </tr>
          </thead>
          <tbody>
            {shown.slice(0, limit).map((m) => (
              <tr
                key={m.id}
                className="border-t border-[#e6e6e6] hover:brightness-95"
                style={{ background: m.active ? AX.bg : AX.out, color: AX.text }}
              >
                <td className="px-2 py-1.5 border-r border-[#e6e6e6]">
                  <button
                    type="button"
                    onClick={() => setEditing(m)}
                    title={m.oldCode ? `Old Access CODE: ${m.oldCode}` : 'Open'}
                    className="text-[13px] underline underline-offset-2"
                    style={{ color: AX.link }}
                  >
                    {m.number}
                  </button>
                </td>
                <td className={AXC}>{m.shape}</td>
                <td className={`${AXC} min-w-[9rem]`}>{m.type}</td>
                <td className={`${AXC} min-w-[10rem] max-w-[15rem] text-[11px]`}>{m.spec}</td>
                <td className={`${AXC} whitespace-nowrap`}>{m.od}</td>
                <td className={`${AXC} whitespace-nowrap`}>{m.innerD}</td>
                <td className={`${AXC} whitespace-nowrap`}>{m.length}</td>
                <td
                  className="px-2 py-1.5 border-r border-[#e6e6e6] text-[13px] font-bold w-16"
                  style={m.active ? { background: AX.green, color: '#000' } : undefined}
                  title={m.active ? 'In stock' : `Out${m.dateOut ? ` ${fmtDate(m.dateOut)}` : ''}`}
                >
                  {m.qty}
                </td>
                <td className={`${AXC} whitespace-nowrap`}>{m.place}</td>
                <td className={`${AXC} text-[11px]`}>{m.heat}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!materials ? (
        <div className="p-16 flex justify-center" style={{ color: AX.head }}>
          <Loader2 className="animate-spin" />
        </div>
      ) : shown.length === 0 ? (
        <div className="p-16 text-center" style={{ color: AX.head }}>
          <Boxes size={44} className="mx-auto mb-3 opacity-40" />
          <p className="font-semibold uppercase text-[11px] tracking-widest">No materials</p>
        </div>
      ) : shown.length > limit ? (
        <div className="p-3 text-center">
          <Button variant="outline" size="sm" onClick={() => setLimit((l) => l + PAGE)}>
            Show more ({shown.length - limit} left)
          </Button>
        </div>
      ) : null}

      {editing && (
        <MaterialForm
          key={'id' in editing ? editing.id : 'new'}
          material={editing}
          materials={materials ?? []}
          onGoTo={setEditing}
          userName={userName}
          options={options}
          onSave={save}
          onDelete={remove}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}

// Colors of the Access ADD_NEW MAT form.
const FORM = {
  body: '#f4b183', // peach
  top: '#00b0f0', // blue title bar
  title: '#ffff66', // yellow title box
  green: '#2ecc71', // Add Record
};
const FLABEL = 'text-[13px] font-semibold italic text-black whitespace-nowrap';
const FINPUT =
  'h-7 w-full rounded-sm border border-[#a6a6a6] bg-white px-2 text-[13px] font-bold italic text-black outline-none focus:ring-2 focus:ring-[#00b0f0]/60';

/** One label / field row of the Access form. */
function Row({ label, labelClass = '', children }: { label: string; labelClass?: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[4.5rem_minmax(0,1fr)] items-center gap-2">
      <span className={`${FLABEL} ${labelClass}`}>{label}</span>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

/**
 * What a material label's QR holds: just "MAT-<number>" (the in-app Scan QR
 * opens it to edit). Short text makes a 21x21 QR instead of the 37x37 a full
 * link needs, so each square is almost twice as big and still reads when the
 * label is wrapped around round bar. Level Q rebuilds ~25% that's unreadable.
 */
const materialQrCode = (m: Pick<Material, 'number'>) => `MAT-${m.number}`;

/** The QR code as SVG markup, for the printed label. */
function qrSvg(value: string, level: 'L' | 'M' | 'Q' | 'H' = 'M'): string {
  const div = document.createElement('div');
  const root = createRoot(div);
  flushSync(() => root.render(<QRCode value={value} size={160} level={level} />));
  const svg = div.innerHTML;
  root.unmount();
  return svg;
}

/** 5.25 / 5.25" -> 5.25" */
const inch = (v?: string) => (v ? `${v.replace(/["”'\s]+$/, '')}${/FT$/i.test(v) ? '' : '"'}` : '');

/** "OD 3-5/8" X ID 2" X 12" LG" (ID left out when there's none). */
export function sizeLine(m: Pick<Material, 'od' | 'innerD' | 'length'>): string {
  const id = m.innerD && !/^0+(\.0*)?$/.test(m.innerD.trim()) ? m.innerD : '';
  return [m.od && `OD ${inch(m.od)}`, id && `ID ${inch(id)}`, m.length && `${inch(m.length)} LG`].filter(Boolean).join(' X ');
}

/**
 * Material label, like the shop's sample: the QR (opens this material in the
 * app, to edit it during inventory) with the number under it; on the right
 * the grade, spec, size, quantity and location in big letters.
 */
/** Width (px) of the label's text column, where each big line has to fit. */
const LABEL_TEXT_PX = 280;

/**
 * Biggest font size (px, up to `max`) that keeps `text` on one line within
 * the label's text column, so long specs shrink instead of wrapping.
 */
function fitPx(text: string, max: number, weight = 900, min = 11, width = LABEL_TEXT_PX): number {
  if (!text) return max;
  const ctx = document.createElement('canvas').getContext('2d');
  if (!ctx) return max;
  // Weight matters: on Windows 900 is Arial Black, much wider than bold.
  ctx.font = `${weight} ${max}px Arial, Helvetica, sans-serif`;
  const w = ctx.measureText(text).width * 1.04; // a little room for print rounding
  return Math.max(min, Math.min(max, Math.floor((max * width) / w)));
}

function printLabel(m: Material) {
  const t = new Date();
  const printed = `${String(t.getMonth() + 1).padStart(2, '0')}/${String(t.getDate()).padStart(2, '0')}/${t.getFullYear()}`;
  const small = [m.shape, m.heat && `HT# ${m.heat}`, m.poNumber && `PO ${m.poNumber}`, m.jobNumber && `JOB# ${m.jobNumber}`]
    .filter(Boolean)
    .map((v) => escHtml(v))
    .join(' &nbsp;·&nbsp; ');
  const grade = m.type || m.spec || '';
  const spec = m.spec && m.spec !== m.type ? m.spec : '';
  const size = sizeLine(m);
  // A spec too long for one line even at the smallest size wraps instead of being cut.
  const specPx = fitPx(spec, 15, 700, 0);
  const specStyle = specPx >= 9 ? `font-size:${specPx}px` : 'font-size:10px;white-space:normal';
  // QTY + LOC share one line; the small captions count as ~half their letters.
  const qtyLoc = [m.qty && `QT ${m.qty} pcs`, m.place && `LO ${m.place}`].filter(Boolean).join('    ');
  printHtml(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>MAT-${m.number}</title>
    <style>
      @page { size: letter; margin: 12mm; }
      * { box-sizing: border-box; }
      .print-page { font-family: Arial, Helvetica, sans-serif; color: #000; background: #fff; }
      /* About 3/4 of the first size, a little right of center, to fit a folder. */
      .label { width: 4.7in; margin: 2.2in 0.9in 0 auto; border: 2px solid #000; border-radius: 11px; padding: 10px 12px;
               display: grid; grid-template-columns: 1.3in 1fr; gap: 12px; align-items: center; }
      .left { text-align: center; }
      .qr { border: 2px solid #000; border-radius: 8px; padding: 0.12in; display: inline-block; line-height: 0; }
      .qr svg { width: 1in; height: 1in; }
      .num { margin-top: 6px; font: 900 20px/1 Arial, Helvetica, sans-serif; letter-spacing: 0; white-space: nowrap; }
      .num small { display: block; font-size: 8px; letter-spacing: 2px; margin-bottom: 2px; font-weight: 700; }
      .text { min-width: 0; }
      .grade, .spec, .size, .row { white-space: nowrap; overflow: hidden; }
      .grade { font-weight: 900; line-height: 1.1; }
      .spec { font-weight: 700; margin-top: 4px; line-height: 1.15; }
      .size { font-weight: 900; margin-top: 7px; line-height: 1.1; }
      .row { display: flex; gap: 16px; margin-top: 7px; align-items: baseline; }
      .qty, .loc { font-weight: 900; }
      .qty b, .loc b { font-size: 10px; font-weight: 700; letter-spacing: 1px; margin-right: 4px; }
      .small { font-size: 9px; margin-top: 5px; }
      .foot { font-size: 8px; font-style: italic; margin-top: 5px; color: #333; }
      .out { font-size: 11px; font-weight: 900; color: #c00; margin-top: 4px; }
    </style></head><body>
    <div class="label">
      <div class="left">
        <div class="qr">${qrSvg(materialQrCode(m), 'Q')}</div>
        <div class="num"><small>MATERIAL</small>MAT-${m.number}</div>
      </div>
      <div class="text">
        <div class="grade" style="font-size:${fitPx(grade, 23)}px">${escHtml(grade)}</div>
        ${spec ? `<div class="spec" style="${specStyle}">${escHtml(spec)}</div>` : ''}
        ${size ? `<div class="size" style="font-size:${fitPx(size, 20)}px">${escHtml(size)}</div>` : ''}
        <div class="row" style="font-size:${fitPx(qtyLoc, 20)}px">
          ${m.qty ? `<div class="qty"><b>QTY</b>${escHtml(m.qty)} pcs</div>` : ''}
          ${m.place ? `<div class="loc"><b>LOC</b>${escHtml(m.place)}</div>` : ''}
        </div>
        ${small ? `<div class="small">${small}</div>` : ''}
        ${m.active ? '' : `<div class="out">OUT${m.dateOut ? ` ${escHtml(fmtDate(m.dateOut))}` : ''}</div>`}
        <div class="foot">Printed: ${printed} · scan to open / edit</div>
      </div>
    </div>
  </body></html>`);
}

/**
 * Avery 8163 / 18163 / 5163 sheet: letter, 2 columns x 5 rows of 4" x 2"
 * labels, 1/2" top margin, 5/32" side margins, 3/16" between columns.
 * Spots are numbered across, then down: 1 2 / 3 4 / ... / 9 10.
 */
const AVERY = { top: 0.5, left: 0.15625, w: 4, h: 2, colGap: 0.1875 };
const AVERY_SPOTS = 10;
/** Width (px) of the Avery label's text column. */
const AVERY_TEXT_PX = 218;

function printAveryLabel(m: Material, spot: number) {
  const i = Math.min(AVERY_SPOTS, Math.max(1, spot)) - 1;
  const left = AVERY.left + (i % 2) * (AVERY.w + AVERY.colGap);
  const top = AVERY.top + Math.floor(i / 2) * AVERY.h;
  const t = new Date();
  const printed = `${String(t.getMonth() + 1).padStart(2, '0')}/${String(t.getDate()).padStart(2, '0')}/${t.getFullYear()}`;
  const small = [m.shape, m.heat && `HT# ${m.heat}`, m.poNumber && `PO ${m.poNumber}`, m.jobNumber && `JOB# ${m.jobNumber}`]
    .filter(Boolean)
    .map((v) => escHtml(v))
    .join(' · ');
  const grade = m.type || m.spec || '';
  const spec = m.spec && m.spec !== m.type ? m.spec : '';
  const size = sizeLine(m);
  const specPx = fitPx(spec, 12, 700, 0, AVERY_TEXT_PX);
  const specStyle = specPx >= 8 ? `font-size:${specPx}px` : 'font-size:8px;white-space:normal';
  const qtyLoc = [m.qty && `QT ${m.qty} pcs`, m.place && `LO ${m.place}`].filter(Boolean).join('    ');
  const fit = (text: string, max: number) => fitPx(text, max, 900, 9, AVERY_TEXT_PX);
  printHtml(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>MAT-${m.number}</title>
    <style>
      @page { size: letter; margin: 0; }
      * { box-sizing: border-box; }
      .print-page { position: relative; width: 8.5in; height: 10.9in; overflow: hidden; font-family: Arial, Helvetica, sans-serif; color: #000; background: #fff; }
      .label { position: absolute; left: ${left}in; top: ${top}in; width: ${AVERY.w}in; height: ${AVERY.h}in; padding: 0.13in 0.14in;
               display: grid; grid-template-columns: 1.3in 1fr; gap: 0.1in; align-items: center; overflow: hidden; }
      .left { text-align: center; }
      .qr { line-height: 0; padding: 0.1in; }
      .qr svg { width: 1.1in; height: 1.1in; }
      .num { margin-top: 4px; font: 900 17px/1 Arial, Helvetica, sans-serif; white-space: nowrap; }
      .num small { display: block; font-size: 7px; letter-spacing: 2px; margin-bottom: 1px; font-weight: 700; }
      .text { min-width: 0; }
      .grade, .spec, .size, .row { white-space: nowrap; overflow: hidden; }
      .grade { font-weight: 900; line-height: 1.1; }
      .spec { font-weight: 700; margin-top: 3px; line-height: 1.15; }
      .size { font-weight: 900; margin-top: 5px; line-height: 1.1; }
      .row { display: flex; gap: 12px; margin-top: 5px; align-items: baseline; }
      .qty, .loc { font-weight: 900; }
      .qty b, .loc b { font-size: 8px; font-weight: 700; letter-spacing: 1px; margin-right: 3px; }
      .small { font-size: 8px; margin-top: 4px; line-height: 1.2; }
      .foot { font-size: 7px; font-style: italic; margin-top: 3px; color: #333; }
      .out { font-size: 10px; font-weight: 900; color: #c00; margin-top: 2px; }
    </style></head><body>
    <div class="label">
      <div class="left">
        <div class="qr">${qrSvg(materialQrCode(m), 'Q')}</div>
        <div class="num"><small>MATERIAL</small>MAT-${m.number}</div>
      </div>
      <div class="text">
        <div class="grade" style="font-size:${fit(grade, 22)}px">${escHtml(grade)}</div>
        ${spec ? `<div class="spec" style="${specStyle}">${escHtml(spec)}</div>` : ''}
        ${size ? `<div class="size" style="font-size:${fit(size, 18)}px">${escHtml(size)}</div>` : ''}
        <div class="row" style="font-size:${fit(qtyLoc, 17)}px">
          ${m.qty ? `<div class="qty"><b>QTY</b>${escHtml(m.qty)} pcs</div>` : ''}
          ${m.place ? `<div class="loc"><b>LOC</b>${escHtml(m.place)}</div>` : ''}
        </div>
        ${small ? `<div class="small">${small}</div>` : ''}
        ${m.active ? '' : `<div class="out">OUT${m.dateOut ? ` ${escHtml(fmtDate(m.dateOut))}` : ''}</div>`}
        <div class="foot">Printed: ${printed} · scan to open / edit</div>
      </div>
    </div>
  </body></html>`);
}

/** The Avery spot the next label goes to (the one after the last used). */
const AVERY_SPOT_KEY = 'jf-avery-next-spot';
function nextAverySpot(): number {
  const n = Number(typeof window !== 'undefined' ? window.localStorage.getItem(AVERY_SPOT_KEY) : 1);
  return n >= 1 && n <= AVERY_SPOTS ? n : 1;
}

/**
 * Add / open a material, laid out like the Access ADD_NEW MAT form: the
 * fields down the left in the same order, the material number big on the right.
 */
function MaterialForm({
  material,
  materials,
  onGoTo,
  userName,
  options,
  onSave,
  onDelete,
  onClose,
}: {
  material: Material | Record<string, never>;
  /** Every material, for the FIND # box. */
  materials: Material[];
  /** Shows another material in this form. */
  onGoTo: (m: Material) => void;
  /** Who is logged in: saved as EMP when EMP is empty. */
  userName?: string;
  options: { types: string[]; specs: string[]; places: string[]; employees: string[] };
  onSave: (data: MaterialInput, id?: string) => Promise<Material | null>;
  onDelete: (m: Material) => Promise<boolean>;
  onClose: () => void;
}) {
  const [existing, setExisting] = useState<Material | null>('id' in material ? (material as Material) : null);
  const [d, setD] = useState<MaterialInput>(() =>
    existing ? { ...existing } : { active: true, dateIn: new Date().toLocaleDateString('en-CA'), qty: '1', shape: 'SOLID' }
  );
  const [saving, setSaving] = useState(false);
  // Fields typed by hand: filling from the PO leaves them alone.
  const [touched, setTouched] = useState<Set<string>>(() => new Set());
  // Filling from the PO: its lines to pick from (when it has several), and what happened.
  const [poPick, setPoPick] = useState<PurchaseOrder | null>(null);
  const [poMsg, setPoMsg] = useState('');
  const [poBusy, setPoBusy] = useState(false);
  const lastPo = useRef('');

  /** Puts what the PO line says into the fields that are still free. */
  const fillFromPo = (po: PurchaseOrder, line: PoLine) => {
    const found = materialFromPo(po, line);
    const filled: string[] = [];
    setD((x) => {
      const next = { ...x };
      for (const [k, v] of Object.entries(found) as Array<[keyof MaterialInput, string]>) {
        const blank = !String(x[k] ?? '').trim();
        // A new material's untouched fields take it; otherwise only empty ones.
        if (blank || (!existing && !touched.has(k))) {
          (next as Record<string, unknown>)[k] = v;
          if (k !== 'poNumber') filled.push(k);
        }
      }
      return next;
    });
    setPoPick(null);
    setPoMsg(`Filled from PO ${po.poNumber}${line.wo ? ` · JOB# ${line.wo}` : ''}. Check the sizes: it's what was ordered.`);
  };

  /** Reads the typed PO and fills the form from it. */
  const lookupPo = async (force = false) => {
    const n = String(d.poNumber ?? '').replace(/\D/g, '');
    if (!n || (!force && n === lastPo.current)) return;
    lastPo.current = n;
    setPoBusy(true);
    setPoMsg('');
    try {
      const res = await fetch(`/api/pos/${n}`, { cache: 'no-store' });
      const po: PurchaseOrder | null = res.ok ? await res.json() : null;
      if (!po) return setPoMsg(`PO ${n} not found.`);
      const lines = po.lines.filter((l) => l.prodDescrip || l.spec || l.wo);
      if (lines.length === 0) setPoMsg(`PO ${n} has no lines to read.`);
      else if (lines.length === 1) fillFromPo(po, lines[0]);
      else setPoPick({ ...po, lines });
    } catch {
      setPoMsg('Could not read the PO.');
    } finally {
      setPoBusy(false);
    }
  };
  // FIND #: a material number or a job number (REF_JF), Enter opens it here.
  const [goTo, setGoTo] = useState('');
  const [goPick, setGoPick] = useState<Material[] | null>(null);
  const [goMsg, setGoMsg] = useState('');
  const dirty = existing
    ? (Object.keys(d) as Array<keyof MaterialInput>).some((k) => String(d[k] ?? '') !== String(existing[k as keyof Material] ?? ''))
    : touched.size > 0;
  const openOther = (m: Material) => {
    if (m.id === existing?.id) return setGoPick(null);
    if (dirty && !window.confirm(`Material #${existing?.number ?? 'NEW'} has changes that aren't saved. Open #${m.number} anyway?`)) return;
    onGoTo(m);
  };
  const close = () => {
    if (dirty && !window.confirm(`Material #${existing?.number ?? 'NEW'} has changes that aren't saved. Close without saving?`)) return;
    onClose();
  };

  const findNumber = () => {
    const q = goTo.trim().toUpperCase();
    setGoPick(null);
    setGoMsg('');
    if (!q) return;
    const byNumber = materials.filter((m) => String(m.number) === q.replace(/^#/, ''));
    // REF_JF can hold several jobs ("12345, 12346").
    const byJob = materials.filter(
      (m) => !byNumber.includes(m) && String(m.jobNumber ?? '').toUpperCase().split(/[\s,/&]+/).includes(q)
    );
    const hits = [...byNumber, ...byJob];
    if (hits.length === 0) setGoMsg(`Nothing with number or JOB# ${q}.`);
    else if (hits.length === 1) openOther(hits[0]);
    else setGoPick(hits);
  };

  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  const text = (k: keyof MaterialInput, opts: { list?: string; className?: string; upper?: boolean } = {}) => (
    <input
      className={`${FINPUT} ${opts.className ?? ''}`}
      list={opts.list}
      value={String(d[k] ?? '')}
      onChange={(e) => {
        setTouched((t) => (t.has(k) ? t : new Set(t).add(k)));
        setD((x) => ({ ...x, [k]: opts.upper === false ? e.target.value : e.target.value.toUpperCase() }));
      }}
    />
  );

  // QTY 0 (00, 000...) means it all left: ACTIVE goes off and the exit date
  // is today. A number above 0 puts it back in stock. Blank (mid-edit) leaves it.
  const setQty = (qty: string) => {
    setTouched((t) => (t.has('qty') ? t : new Set(t).add('qty')));
    const n = Number(qty.trim().replace(/["”\s]|PCS?$/gi, ''));
    setD((x) => {
      const next = { ...x, qty };
      if (!qty.trim() || !Number.isFinite(n)) return next;
      if (n <= 0 && x.active !== false) return { ...next, active: false, dateOut: new Date().toLocaleDateString('en-CA') };
      if (n > 0 && x.active === false) return { ...next, active: true, dateOut: '' };
      return next;
    });
  };

  /** Saves; a new material stays open with its new number. */
  const submit = async (data: MaterialInput = d): Promise<Material | null> => {
    setSaving(true);
    // EMP isn't on the form: whoever is logged in, unless it already has one.
    if (!String(data.employee ?? '').trim() && userName) data = { ...data, employee: userName.toUpperCase() };
    const saved = await onSave(data, existing?.id);
    setSaving(false);
    if (saved) {
      setExisting(saved);
      setD({ ...saved });
    }
    return saved;
  };

  // Printing stamps NOTAS with "UPDATE @ <today>" (as in Access) and saves,
  // so a new material also gets its number before the label prints.
  // Print asks which label: the folder one, or a spot on an Avery 8163 sheet.
  const [printMenu, setPrintMenu] = useState(false);
  const [spot, setSpot] = useState(nextAverySpot);
  const print = async (kind: 'folder' | 'avery', at = spot) => {
    setPrintMenu(false);
    const m = await submit({ ...d, notes: stampUpdate(d.notes) });
    if (!m) return;
    if (kind === 'folder') return printLabel(m);
    printAveryLabel(m, at);
    const next = at >= AVERY_SPOTS ? 1 : at + 1;
    window.localStorage.setItem(AVERY_SPOT_KEY, String(next));
    setSpot(next);
  };

  const big = existing ? String(existing.number) : 'NEW';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 bg-black/40 backdrop-blur-[2px]">
      <div className="w-full max-w-[44rem] max-h-[96vh] overflow-y-auto rounded-md border border-[#7f7f7f] shadow-2xl" style={{ background: FORM.body }}>
        {/* Title bar */}
        <div className="flex items-center justify-between bg-white px-3 py-1.5 border-b border-[#bfbfbf]">
          <span className="text-[13px] text-black">{existing ? `MATERIAL #${existing.number}` : 'ADD_NEW MAT'}</span>
          <button onClick={close} className="p-1 text-black/70 hover:text-black" aria-label="Close">
            <X size={18} />
          </button>
        </div>
        <div className="flex items-center justify-between gap-3 px-3 py-2" style={{ background: FORM.top }}>
          <span className="px-3 py-1 text-xl italic font-semibold text-red-600" style={{ background: FORM.title }}>
            {existing ? 'MATERIAL RECORD' : 'ADD NEW MATERIAL'}
          </span>
          <div className="text-right text-[13px] text-[#1f3864] leading-tight">
            <div>{now.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}</div>
            <div>{now.toLocaleTimeString('en-US')}</div>
          </div>
        </div>

        {/* Find another material, or fill this one from a PO */}
        <div className="mx-3 mt-3 rounded-sm border border-[#7f7f7f] bg-[#fff2cc] p-1.5">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5">
              <div className="flex items-center gap-2">
                <span className={`${FLABEL} !text-[#1f3864]`}>FIND #</span>
                <input
                  className={`${FINPUT} max-w-[13rem] not-italic`}
                  placeholder="Material # or JOB#, then Enter"
                  value={goTo}
                  onChange={(e) => setGoTo(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      findNumber();
                    }
                  }}
                  title="Type a material number or a job number (REF_JF) and press Enter to open it here"
                  enterKeyHint="search"
                />
                <button
                  type="button"
                  onClick={findNumber}
                  className="h-7 shrink-0 rounded-sm px-3 text-[12px] font-bold italic text-white shadow hover:brightness-110"
                  style={{ background: '#1f3864' }}
                >
                  ENTER
                </button>
              </div>
              <div className="flex items-center gap-1.5">
                <span className={`${FLABEL} !text-[#1f3864]`}>PO</span>
                <input
                  className={`${FINPUT} max-w-[13rem]`}
                  value={String(d.poNumber ?? '')}
                  placeholder="PO# fills the rest"
                  onChange={(e) => {
                    setPoMsg('');
                    setD((x) => ({ ...x, poNumber: e.target.value.toUpperCase() }));
                  }}
                  onBlur={() => lookupPo()}
                  onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), lookupPo(true))}
                />
                <button
                  type="button"
                  onClick={() => lookupPo(true)}
                  disabled={poBusy || !String(d.poNumber ?? '').trim()}
                  className="h-7 shrink-0 rounded-sm px-2 text-[11px] font-bold text-black shadow hover:brightness-95 disabled:opacity-50"
                  style={{ background: FORM.top }}
                  title="Fill TYPEE, SPECT, sizes, CLASE, HEAT, REF_JF and QTY from this PO"
                >
                  {poBusy ? <Loader2 size={12} className="animate-spin" /> : 'FROM PO'}
                </button>
              </div>
          </div>
              {goMsg && <p className="mt-1 text-[12px] font-semibold text-red-700">{goMsg}</p>}
              {goPick && (
                <div className="mt-1.5 space-y-1">
                  <p className="text-[12px] font-semibold text-black">{goPick.length} found, pick one:</p>
                  {goPick.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => openOther(m)}
                      className={`block w-full rounded-sm border border-[#a6a6a6] px-2 py-1 text-left text-[12px] font-semibold hover:bg-[#ddebf7] ${m.active ? 'bg-white text-black' : 'bg-[#e7e6e6] text-black/60'}`}
                    >
                      <span className="font-black">#{m.number}</span> · {[m.shape, m.type, sizeLine(m)].filter(Boolean).join(' · ')}
                      {m.jobNumber ? ` · JOB# ${m.jobNumber}` : ''}
                      {m.place ? ` · ${m.place}` : ''}
                      {m.active ? ` · QTY ${m.qty ?? ''}` : ' · (out)'}
                    </button>
                  ))}
                </div>
              )}
              {poPick && (
                <div className="mt-1 rounded-sm border border-[#a6a6a6] bg-white p-1.5 text-[11px] text-black">
                  <p className="mb-1 font-semibold">PO {poPick.poNumber} has {poPick.lines.length} lines. Which one is this material?</p>
                  {poPick.lines.map((l, i) => (
                    <button
                      key={i}
                      type="button"
                      onClick={() => fillFromPo(poPick, l)}
                      className="block w-full rounded-sm px-1.5 py-1 text-left hover:bg-[#ddebf7]"
                    >
                      <b>{l.wo || '—'}</b> · {l.units ?? ''} · {l.prodDescrip} · <i>{l.spec}</i>
                    </button>
                  ))}
                </div>
              )}
              {poMsg && <p className="mt-0.5 text-[11px] font-semibold text-[#1f3864]">{poMsg}</p>}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_15rem] gap-4 p-3">
          {/* Fields, in the Access order */}
          <div className="space-y-1.5 sm:col-start-1 sm:row-span-2 sm:row-start-1">
            <Row label="CLASE">{text('shape', { list: 'mat-shapes', className: 'max-w-[10rem]' })}</Row>
            <Row label="TYPEE">{text('type', { list: 'mat-types' })}</Row>
            <Row label="SPECT">{text('spec', { list: 'mat-specs' })}</Row>
            <Row label="QTY">
              <input
                className={`${FINPUT} max-w-[8rem]`}
                value={String(d.qty ?? '')}
                onChange={(e) => setQty(e.target.value.toUpperCase())}
                title="0 = all used: turns ACTIVE off with today's date"
              />
            </Row>
            <Row label="OD">{text('od', { className: 'max-w-[8rem]' })}</Row>
            <Row label="ID">{text('innerD', { className: 'max-w-[8rem]' })}</Row>
            <Row label="LONG">{text('length', { className: 'max-w-[8rem]' })}</Row>
            <Row label="HEAT">{text('heat', { className: 'max-w-[13rem] !text-red-600' })}</Row>
            <Row label="REF_JF">{text('jobNumber', { className: 'max-w-[13rem]' })}</Row>
            <Row label="PLACE">{text('place', { list: 'mat-places', className: 'max-w-[13rem]' })}</Row>
            <Row label="IN">
              <input type="date" className={`${FINPUT} max-w-[13rem] not-italic`} value={d.dateIn ?? ''} onChange={(e) => setD((x) => ({ ...x, dateIn: e.target.value }))} />
            </Row>
            <Row label="ACTIVE">
              <div className="flex items-center gap-3">
                <input
                  type="checkbox"
                  className="h-5 w-5 cursor-pointer accent-[#1f3864]"
                  checked={d.active !== false}
                  onChange={(e) =>
                    setD((x) => ({
                      ...x,
                      active: e.target.checked,
                      dateOut: e.target.checked ? '' : x.dateOut || new Date().toLocaleDateString('en-CA'),
                    }))
                  }
                  aria-label="Active"
                />
                {d.active === false && <span className="text-[12px] font-bold text-red-600">OUT {fmtDate(d.dateOut) || '(today when saved)'}</span>}
              </div>
            </Row>
            <Row label="NOTAS">
              <textarea
                rows={3}
                className="w-full rounded-sm border border-[#a6a6a6] bg-white px-2 py-1 text-[13px] font-bold italic text-black outline-none focus:ring-2 focus:ring-[#00b0f0]/60"
                value={d.notes ?? ''}
                onChange={(e) => setD((x) => ({ ...x, notes: e.target.value }))}
              />
            </Row>
          </div>

          {/* The number: on top on a phone, top right on a computer */}
          <div className="order-first flex flex-col gap-1 sm:order-none sm:col-start-2 sm:row-start-1">
            <div className="flex h-16 items-center justify-center rounded-sm border border-[#a6a6a6] bg-white sm:h-24">
              <span className={`font-black italic text-[#3a3a3a] ${existing ? 'text-5xl sm:text-6xl' : 'text-3xl'}`}>{big}</span>
            </div>
            {existing?.oldCode && <p className="text-center text-[11px] text-black/70">Old Access CODE: {existing.oldCode}</p>}
          </div>

          {/* Buttons, centered (clear of the assistant button in the corner) */}
          <div className="flex flex-col gap-3 sm:col-start-2 sm:row-start-2 sm:self-end">
            <div className="flex justify-center gap-2">
              <button
                type="button"
                onClick={() => submit()}
                disabled={saving}
                className={`flex h-16 w-16 flex-col items-center justify-center gap-0.5 rounded-sm text-[13px] font-bold italic leading-tight text-black shadow hover:brightness-95 disabled:opacity-60 ${dirty ? 'ring-2 ring-red-600 ring-offset-1' : ''}`}
                style={{ background: FORM.green }}
                title={dirty ? 'There are changes that are not saved yet' : undefined}
              >
                {saving ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />}
                {existing ? 'Save Record' : 'Add Record'}
              </button>
              <button
                type="button"
                onClick={() => setPrintMenu((o) => !o)}
                disabled={saving}
                className="h-16 w-16 rounded-sm bg-[#e8202a] text-[13px] font-bold italic text-black shadow hover:brightness-95 disabled:opacity-60"
                title="Writes UPDATE @ today in NOTAS, saves, then prints the label"
                aria-expanded={printMenu}
              >
                Print
              </button>
              <button
                type="button"
                onClick={close}
                className="h-16 w-16 rounded-sm bg-[#ffff00] text-[13px] font-bold italic leading-tight text-red-600 shadow hover:brightness-95"
              >
                Close Form
              </button>
            </div>
            {printMenu && (
              <div className="rounded-sm border border-[#7f7f7f] bg-white p-2 text-black shadow-lg">
                <button
                  type="button"
                  onClick={() => print('folder')}
                  className="w-full rounded-sm border border-[#a6a6a6] bg-[#fff2cc] px-2 py-1.5 text-[12px] font-bold hover:brightness-95"
                >
                  Folder label (big)
                </button>
                <p className="mt-2 text-[12px] font-bold">Avery 8163 · 2&quot; x 4&quot; · tap the spot:</p>
                <div className="mt-1 grid grid-cols-2 gap-1 rounded-sm border border-[#bfbfbf] bg-[#f2f2f2] p-1">
                  {Array.from({ length: AVERY_SPOTS }, (_, k) => k + 1).map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => print('avery', n)}
                      className={`h-7 rounded-sm border text-[12px] font-black ${n === spot ? 'border-[#1f3864] bg-[#1f3864] text-white' : 'border-[#a6a6a6] bg-white hover:bg-[#ddebf7]'}`}
                      title={n === spot ? 'Next free spot' : undefined}
                    >
                      {n}
                    </button>
                  ))}
                </div>
                <p className="mt-1.5 text-[11px] leading-snug text-black/70">
                  In the print window set <b>Scale 100%</b> / <b>Actual size</b> (not &quot;Fit to page&quot;) and <b>Margins: None</b> so it lands on the label.
                </p>
              </div>
            )}
            {existing && (
              <button
                type="button"
                className="self-center inline-flex items-center gap-1 text-[12px] font-semibold text-red-800 hover:underline"
                onClick={async () => (await onDelete(existing)) && onClose()}
              >
                <Trash2 size={13} /> Delete material
              </button>
            )}
          </div>
        </div>

        <datalist id="mat-types">{options.types.map((o) => <option key={o} value={o} />)}</datalist>
        <datalist id="mat-specs">{options.specs.map((o) => <option key={o} value={o} />)}</datalist>
        <datalist id="mat-places">{options.places.map((o) => <option key={o} value={o} />)}</datalist>
        <datalist id="mat-shapes">{MATERIAL_SHAPES.map((o) => <option key={o} value={o} />)}</datalist>
      </div>
    </div>
  );
}
