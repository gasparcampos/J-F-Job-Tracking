'use client';

import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Boxes, Loader2, Pencil, Plus, Save, Trash2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/hooks/use-toast';
import { MATERIAL_SHAPES, type Material, type MaterialInput } from '@/types/material';

const HEAD = 'px-2.5 py-3 text-left text-[10px] font-semibold text-muted-foreground uppercase tracking-widest whitespace-nowrap';
const CELL = 'px-2.5 py-2 text-xs';
const LABEL = 'text-[10px] font-semibold text-muted-foreground uppercase tracking-widest mb-1 block';
const PAGE = 200;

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
  const [activeOnly, setActiveOnly] = useState(true);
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

  const shown = useMemo(() => {
    const words = searchQuery.trim().toUpperCase().split(/\s+/).filter(Boolean);
    return (materials ?? []).filter((m) => (!activeOnly || m.active) && words.every((w) => searchText(m).includes(w)));
  }, [materials, activeOnly, searchQuery]);
  useEffect(() => setLimit(PAGE), [searchQuery, activeOnly]);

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
    setMaterials((list) => {
      const rest = (list ?? []).filter((m) => m.id !== saved.id);
      return [saved, ...rest].sort((a, b) => b.number - a.number);
    });
    toast({ title: id ? `Material #${saved.number} updated` : `Material #${saved.number} added`, description: id ? undefined : 'Write this number on the material.' });
    return true;
  };

  const remove = async (m: Material) => {
    if (!window.confirm(`Delete material #${m.number}? This cannot be undone.`)) return;
    const res = await fetch(`/api/materials/${m.id}`, { method: 'DELETE' });
    if (res.ok) {
      setMaterials((list) => (list ?? []).filter((x) => x.id !== m.id));
      toast({ title: `Material #${m.number} deleted` });
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground cursor-pointer select-none">
          <input type="checkbox" className="h-3.5 w-3.5 accent-primary" checked={activeOnly} onChange={(e) => setActiveOnly(e.target.checked)} />
          In stock only
        </label>
        <span className="text-xs text-muted-foreground">
          {materials ? `${shown.length} of ${materials.length} materials` : ''}
        </span>
        <Button onClick={() => setEditing({})} size="sm" className="ml-auto gap-2 shadow-lg shadow-primary/30">
          <Plus size={14} /> New Material
        </Button>
      </div>

      <div className="w-full bg-card rounded-2xl border border-border shadow-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className="bg-muted/50 border-b border-border">
              <tr>
                <th className={HEAD}>Mat #</th>
                <th className={`${HEAD} text-center`}>Qty</th>
                <th className={HEAD}>Type</th>
                <th className={HEAD}>Spec</th>
                <th className={HEAD}>Shape</th>
                <th className={HEAD}>OD</th>
                <th className={HEAD}>ID</th>
                <th className={HEAD}>Length</th>
                <th className={HEAD}>Heat#</th>
                <th className={HEAD}>PO#</th>
                <th className={HEAD}>JOB#</th>
                <th className={HEAD}>Place</th>
                <th className={HEAD}>Date In</th>
                <th className={HEAD}>Date Out</th>
                <th className={`${HEAD} text-right`}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {shown.slice(0, limit).map((m) => (
                <tr key={m.id} className={`border-b border-border hover:bg-muted/30 ${m.active ? '' : 'opacity-60'}`}>
                  <td className="px-2.5 py-2">
                    <button
                      type="button"
                      onDoubleClick={() => setEditing(m)}
                      title={m.oldCode ? `Old Access CODE: ${m.oldCode} · double-click to open` : 'Double-click to open'}
                      className="font-bold text-sm text-primary underline underline-offset-2 select-none"
                    >
                      {m.number}
                    </button>
                  </td>
                  <td className={`${CELL} text-center font-bold ${m.active ? 'bg-green-600 text-white' : ''}`}>{m.qty}</td>
                  <td className={`${CELL} font-medium min-w-[8rem] max-w-[13rem]`}>{m.type}</td>
                  <td className={`${CELL} min-w-[10rem] max-w-[16rem]`}>{m.spec}</td>
                  <td className={CELL}>{m.shape}</td>
                  <td className={`${CELL} whitespace-nowrap`}>{m.od}</td>
                  <td className={`${CELL} whitespace-nowrap`}>{m.innerD}</td>
                  <td className={`${CELL} whitespace-nowrap`}>{m.length}</td>
                  <td className={CELL}>{m.heat}</td>
                  <td className={CELL}>{m.poNumber}</td>
                  <td className={CELL}>{m.jobNumber}</td>
                  <td className={`${CELL} font-medium text-primary whitespace-nowrap`}>{m.place}</td>
                  <td className={`${CELL} whitespace-nowrap`}>{fmtDate(m.dateIn)}</td>
                  <td className={`${CELL} whitespace-nowrap`}>{fmtDate(m.dateOut)}</td>
                  <td className="px-2.5 py-2">
                    <div className="flex justify-end gap-1">
                      <Button variant="ghost" size="icon" className="h-8 w-8 text-muted-foreground hover:text-primary" title="Edit" onClick={() => setEditing(m)}>
                        <Pencil size={15} />
                      </Button>
                      <Button variant="ghost" size="icon" className="h-8 w-8 text-muted-foreground hover:text-destructive" title="Delete" onClick={() => remove(m)}>
                        <Trash2 size={15} />
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!materials ? (
          <div className="p-16 flex justify-center text-muted-foreground">
            <Loader2 className="animate-spin" />
          </div>
        ) : shown.length === 0 ? (
          <div className="p-16 text-center">
            <Boxes size={44} className="mx-auto mb-3 text-muted-foreground opacity-30" />
            <p className="font-semibold uppercase text-[11px] tracking-widest text-muted-foreground">No materials</p>
          </div>
        ) : shown.length > limit ? (
          <div className="p-3 text-center">
            <Button variant="outline" size="sm" onClick={() => setLimit((l) => l + PAGE)}>
              Show more ({shown.length - limit} left)
            </Button>
          </div>
        ) : null}
      </div>

      {editing && <MaterialForm material={editing} options={options} onSave={save} onClose={() => setEditing(null)} />}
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
  onClose,
}: {
  material: Material | Record<string, never>;
  options: { types: string[]; specs: string[]; places: string[]; employees: string[] };
  onSave: (data: MaterialInput, id?: string) => Promise<boolean>;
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

        <div className="flex justify-end gap-2 border-t border-border px-5 py-3">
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
