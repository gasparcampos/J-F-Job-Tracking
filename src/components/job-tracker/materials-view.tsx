'use client';

import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Boxes, Loader2, Save, Trash2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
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
}

/**
 * Material stock (was the Access table tblSuppliers). Each material has a
 * number, its ID, given automatically to new ones.
 */
export function MaterialsView({ searchQuery, refreshKey, onCountChange }: Props) {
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

  const save = async (data: MaterialInput, id?: string): Promise<boolean> => {
    const res = await fetch(id ? `/api/materials/${id}` : '/api/materials', {
      method: id ? 'PUT' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
    if (!res.ok) {
      toast({ title: 'Could not save the material', variant: 'destructive' });
      return false;
    }
    const saved: Material = await res.json();
    setMaterials((list) => [saved, ...(list ?? []).filter((m) => m.id !== saved.id)]);
    toast({ title: id ? `Material #${saved.number} updated` : `Material #${saved.number} added`, description: id ? undefined : 'Write this number on the material.' });
    return true;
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
      <div className="flex flex-wrap items-center gap-0 px-4 py-4" style={{ background: AX.bar }}>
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
        <span className="ml-auto text-[11px] font-semibold" style={{ color: AX.head }}>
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
          material={editing}
          options={options}
          onSave={save}
          onDelete={remove}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}

function Field({ label, className = '', children }: { label: string; className?: string; children: ReactNode }) {
  return (
    <div className={`min-w-0 ${className}`}>
      <span className={LABEL}>{label}</span>
      {children}
    </div>
  );
}

function MaterialForm({
  material,
  options,
  onSave,
  onDelete,
  onClose,
}: {
  material: Material | Record<string, never>;
  options: { types: string[]; specs: string[]; places: string[]; employees: string[] };
  onSave: (data: MaterialInput, id?: string) => Promise<boolean>;
  onDelete: (m: Material) => Promise<boolean>;
  onClose: () => void;
}) {
  const existing = 'id' in material ? (material as Material) : null;
  const [d, setD] = useState<MaterialInput>(() =>
    existing ? { ...existing } : { active: true, dateIn: new Date().toLocaleDateString('en-CA'), qty: '1' }
  );
  const [saving, setSaving] = useState(false);
  const set = (k: keyof MaterialInput) => (e: { target: { value: string } }) => setD((x) => ({ ...x, [k]: e.target.value }));
  const text = (k: keyof MaterialInput, list?: string, upper = true) => (
    <Input
      className="h-9"
      list={list}
      value={String(d[k] ?? '')}
      onChange={(e) => setD((x) => ({ ...x, [k]: upper ? e.target.value.toUpperCase() : e.target.value }))}
    />
  );

  const submit = async () => {
    setSaving(true);
    const ok = await onSave(d, existing?.id);
    setSaving(false);
    if (ok) onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 bg-background/80 backdrop-blur-sm">
      <div className="bg-card w-full max-w-3xl rounded-2xl shadow-2xl border border-border max-h-[94vh] overflow-y-auto">
        <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-3 sticky top-0 bg-card z-10">
          <div className="flex items-center gap-3">
            <div className="bg-primary p-2 rounded-lg">
              <Boxes size={18} className="text-primary-foreground" />
            </div>
            <div>
              <h2 className="font-bold text-lg leading-tight">{existing ? `Material #${existing.number}` : 'New Material'}</h2>
              <p className="text-[11px] text-muted-foreground">
                {existing
                  ? existing.oldCode
                    ? `Old Access CODE: ${existing.oldCode}`
                    : 'Material stock'
                  : 'It gets the next material number when you save.'}
              </p>
            </div>
          </div>
          <button onClick={onClose} className="hover:bg-muted p-2 rounded-lg text-muted-foreground" aria-label="Close">
            <X size={20} />
          </button>
        </div>

        <div className="p-5 grid grid-cols-2 sm:grid-cols-4 gap-3">
          <Field label="Mat #">
            <Input className="h-9 font-bold" readOnly value={existing ? String(existing.number) : '(next)'} />
          </Field>
          <Field label="Qty">{text('qty')}</Field>
          <Field label="Type" className="col-span-2">{text('type', 'mat-types')}</Field>
          <Field label="Spec" className="col-span-2 sm:col-span-3">{text('spec', 'mat-specs')}</Field>
          <Field label="Shape">{text('shape', 'mat-shapes')}</Field>
          <Field label="OD">{text('od')}</Field>
          <Field label="ID">{text('innerD')}</Field>
          <Field label="Length">{text('length')}</Field>
          <Field label="Heat#">{text('heat')}</Field>
          <Field label="PO#">{text('poNumber')}</Field>
          <Field label="JOB# (REF J&F)">{text('jobNumber')}</Field>
          <Field label="Place">{text('place', 'mat-places')}</Field>
          <Field label="Employee">{text('employee', 'mat-employees')}</Field>
          <Field label="Date In">
            <Input type="date" className="h-9" value={d.dateIn ?? ''} onChange={set('dateIn')} />
          </Field>
          <Field label="In stock">
            <label className="flex h-9 items-center gap-2 text-sm font-semibold cursor-pointer">
              <input type="checkbox" className="h-4 w-4 accent-green-600" checked={d.active !== false} onChange={(e) => setD((x) => ({ ...x, active: e.target.checked, ...(e.target.checked ? { dateOut: '' } : {}) }))} />
              {d.active !== false ? 'ACTIVE' : 'OUT'}
            </label>
          </Field>
          <Field label="Date Out">
            <Input type="date" className="h-9" value={d.dateOut ?? ''} onChange={set('dateOut')} title="Filled in by itself when it's marked OUT" />
          </Field>
          <Field label="Notes" className="col-span-2 sm:col-span-4">
            <Textarea rows={3} value={d.notes ?? ''} onChange={set('notes')} />
          </Field>
        </div>

        <datalist id="mat-types">{options.types.map((o) => <option key={o} value={o} />)}</datalist>
        <datalist id="mat-specs">{options.specs.map((o) => <option key={o} value={o} />)}</datalist>
        <datalist id="mat-places">{options.places.map((o) => <option key={o} value={o} />)}</datalist>
        <datalist id="mat-employees">{options.employees.map((o) => <option key={o} value={o} />)}</datalist>
        <datalist id="mat-shapes">{MATERIAL_SHAPES.map((o) => <option key={o} value={o} />)}</datalist>

        <div className="flex items-center justify-end gap-2 border-t border-border px-5 py-3">
          {existing && (
            <Button
              variant="ghost"
              className="mr-auto gap-1.5 text-red-700 font-semibold"
              onClick={async () => (await onDelete(existing)) && onClose()}
            >
              <Trash2 size={15} /> Delete
            </Button>
          )}
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={saving} className="gap-1.5">
            {saving ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />} Save
          </Button>
        </div>
      </div>
    </div>
  );
}
