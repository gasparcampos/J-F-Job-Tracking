'use client';

import { useMemo, useState } from 'react';
import { PiggyBank, Printer, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { PoSummary } from '@/types/po';
import { money, usDate } from '@/lib/po-shared';
import { printHtml, escHtml as esc } from '@/lib/print-html';
import { PO_LABEL } from './po-form-modal';

const TH = 'px-2 py-2 text-left text-[10px] font-semibold text-muted-foreground uppercase tracking-widest whitespace-nowrap';
const TD = 'px-2 py-1.5 text-xs';

/**
 * SAVINGS: every PO with a SAVING $ on it (entered on the PO form), with the
 * PO#, supplier, description, date and DWG#, adding up to a total.
 */
export function PoSavings({ pos, onOpen }: { pos: PoSummary[]; onOpen: (id: string) => void }) {
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');

  const rows = useMemo(
    () =>
      pos
        .filter((p) => (p.saving ?? 0) > 0)
        .filter((p) => (!from || p.orderDate >= from) && (!to || p.orderDate <= to))
        .sort((a, b) => b.orderDate.localeCompare(a.orderDate) || b.poNumber - a.poNumber),
    [pos, from, to]
  );
  const total = rows.reduce((s, p) => s + (p.saving ?? 0), 0);
  const range = from || to ? `${from ? usDate(from) : '…'} – ${to ? usDate(to) : '…'}` : 'All dates';

  const print = () => {
    const body = rows
      .map(
        (p) => `<tr><td class="b">${p.poNumber}</td><td>${esc(usDate(p.orderDate))}</td><td>${esc(p.supplierName)}</td>
          <td>${esc(p.description)}</td><td>${esc(p.partDwg)}</td><td class="r">${money(p.saving)}</td></tr>`
      )
      .join('');
    printHtml(`<!doctype html><html><head><title>PO Savings</title><style>
      @page { size: letter; margin: 0; }
      .print-page { font-family: Arial, Helvetica, sans-serif; color: #000; font-size: 11px; padding: 0.45in; }
      h1 { margin: 0; font-size: 20px; } .sub { color: #444; margin: 2px 0 10px; }
      table { width: 100%; border-collapse: collapse; }
      th { background: #e5e5e5; border: 1px solid #000; padding: 4px; font-size: 10px; text-transform: uppercase; text-align: left; }
      td { border: 1px solid #000; padding: 4px; }
      .r { text-align: right; white-space: nowrap; } .b { font-weight: 700; }
      .total td { font-weight: 800; font-size: 13px; }
    </style></head><body>
      <h1>PO Savings</h1><div class="sub">${esc(range)} · ${rows.length} PO${rows.length === 1 ? '' : 's'}</div>
      <table><thead><tr><th>PO#</th><th>Date</th><th>Supplier</th><th>Description</th><th>DWG# & Part</th><th class="r">Saving</th></tr></thead>
      <tbody>${body}</tbody>
      <tfoot><tr class="total"><td colspan="5" class="r">Total Saved</td><td class="r">${money(total)}</td></tr></tfoot></table>
    </body></html>`);
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex items-center gap-2 rounded-xl border-2 border-green-600 bg-green-600/10 px-3 py-1.5">
          <PiggyBank size={20} className="text-green-700" />
          <div>
            <div className="text-[10px] font-bold uppercase tracking-widest text-green-800">Total Saved</div>
            <div className="text-lg font-extrabold text-green-700 tabular-nums leading-tight">{money(total)}</div>
          </div>
        </div>
        <div>
          <label className={PO_LABEL}>From</label>
          <Input type="date" className="h-9 w-40" value={from} onChange={(e) => setFrom(e.target.value)} />
        </div>
        <div>
          <label className={PO_LABEL}>To</label>
          <Input type="date" className="h-9 w-40" value={to} onChange={(e) => setTo(e.target.value)} />
        </div>
        {(from || to) && (
          <Button variant="ghost" size="sm" onClick={() => (setFrom(''), setTo(''))}>
            All dates
          </Button>
        )}
        <Button variant="outline" className="ml-auto gap-1.5" onClick={print} disabled={!rows.length}>
          <Printer size={14} /> Print
        </Button>
      </div>

      <div className="bg-background rounded-2xl border border-border shadow-xl overflow-x-auto">
        <table className="w-full min-w-[800px]">
          <thead className="bg-muted/50">
            <tr>
              <th className={TH}>PO#</th>
              <th className={TH}>Date</th>
              <th className={TH}>Supplier</th>
              <th className={TH}>Description</th>
              <th className={TH}>DWG# & Part</th>
              <th className={`${TH} text-right`}>Saving</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((p) => (
              <tr key={p.id} className="border-t border-border hover:bg-muted/30">
                <td className={TD}>
                  <button type="button" onClick={() => onOpen(p.id)} className="font-bold text-primary underline underline-offset-2">
                    {p.poNumber}
                  </button>
                </td>
                <td className={`${TD} whitespace-nowrap`}>{usDate(p.orderDate)}</td>
                <td className={`${TD} font-medium`}>{p.supplierName}</td>
                <td className={TD}>{p.description}</td>
                <td className={TD}>{p.partDwg}</td>
                <td className={`${TD} text-right tabular-nums font-semibold text-green-700`}>{money(p.saving)}</td>
              </tr>
            ))}
            {!rows.length && (
              <tr>
                <td colSpan={6} className="px-2 py-6 text-center text-sm text-muted-foreground">
                  No savings yet. Type the amount in “SAVING $” at the bottom of a PO and save it.
                </td>
              </tr>
            )}
          </tbody>
          {rows.length > 0 && (
            <tfoot>
              <tr className="border-t-2 border-border">
                <td colSpan={5} className={`${TD} text-right font-bold`}>
                  Total Saved ({rows.length} PO{rows.length === 1 ? '' : 's'})
                </td>
                <td className={`${TD} text-right tabular-nums font-extrabold text-green-700`}>{money(total)}</td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </div>
  );
}

/**
 * The SAVINGS form in its own window, opened from the SAVINGS button on the
 * PO dashboard. It sits under the PO form, so opening a PO# from it and
 * closing that PO comes back here.
 */
export function PoSavingsModal({ open, pos, onOpen, onClose }: { open: boolean; pos: PoSummary[]; onOpen: (id: string) => void; onClose: () => void }) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center p-2 sm:p-4 bg-background/80 backdrop-blur-sm" onClick={onClose}>
      <div
        className="bg-card w-full max-w-5xl rounded-2xl shadow-2xl border border-border max-h-[92vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="border-b border-border px-5 py-3 flex justify-between items-center">
          <div className="flex items-center gap-3">
            <div className="bg-green-600 p-2 rounded-lg">
              <PiggyBank size={18} className="text-white" />
            </div>
            <div>
              <h2 className="font-bold text-lg leading-tight">PO Savings</h2>
              <p className="text-xs text-muted-foreground">Every PO with a “SAVING $”, added up</p>
            </div>
          </div>
          <Button variant="ghost" size="icon" onClick={onClose} aria-label="Close savings">
            <X size={18} />
          </Button>
        </div>
        <div className="p-4 overflow-y-auto">
          <PoSavings pos={pos} onOpen={onOpen} />
        </div>
      </div>
    </div>
  );
}
