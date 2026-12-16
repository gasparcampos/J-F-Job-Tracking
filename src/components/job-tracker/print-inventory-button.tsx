'use client';

import { useMemo, useState } from 'react';
import { Printer } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { inventoryByPlace, printInventory, type InventoryItem, type InventoryKind } from '@/lib/inventory-print';

interface PrintInventoryButtonProps<T> {
  kind: InventoryKind;
  records: T[];
  toItem: (record: T) => InventoryItem;
  className?: string;
}

/**
 * Prints what's in stock (extra parts, fixtures): the whole inventory, or only
 * the locations picked. The table's search box doesn't affect it.
 */
export function PrintInventoryButton<T>({ kind, records, toItem, className = '' }: PrintInventoryButtonProps<T>) {
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const groups = useMemo(() => (open ? inventoryByPlace(records.map(toItem)) : []), [open, records, toItem]);
  const chosen = groups.filter((g) => picked.has(g.key));
  const total = (list: typeof groups) => list.reduce((s, g) => s + g.items.length, 0);

  const toggle = (key: string) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (!next.delete(key)) next.add(key);
      return next;
    });

  const print = (list: typeof groups, everything: boolean) => {
    setOpen(false);
    printInventory(kind, list, everything);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) setPicked(new Set());
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" className={`gap-2 ${className}`}>
          <Printer size={14} />
          Print Inventory
        </Button>
      </DialogTrigger>
      <DialogContent className="jf-brand sm:max-w-2xl bg-card text-card-foreground">
        <DialogHeader>
          <DialogTitle>Print {kind.title} Inventory</DialogTitle>
          <DialogDescription>Only what is in stock. Print everything, or tap one or more locations.</DialogDescription>
        </DialogHeader>

        <Button onClick={() => print(groups, true)} disabled={!groups.length} className="h-11 gap-2 font-semibold">
          <Printer size={16} />
          Print All ({total(groups)})
        </Button>

        <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">
          By location
          {picked.size > 0 && (
            <button type="button" onClick={() => setPicked(new Set())} className="uppercase tracking-widest text-primary hover:underline">
              Clear
            </button>
          )}
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 max-h-[45vh] overflow-y-auto pr-1">
          {groups.map((g) => {
            const on = picked.has(g.key);
            return (
              <button
                key={g.key}
                type="button"
                aria-pressed={on}
                onClick={() => toggle(g.key)}
                className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-xs font-semibold transition-colors ${
                  on
                    ? 'bg-primary text-primary-foreground border-primary'
                    : 'bg-background border-border text-card-foreground hover:border-primary'
                }`}
              >
                <span className="min-w-0 break-words">{g.place}</span>
                <span className={on ? '' : 'text-muted-foreground'}>{g.items.length}</span>
              </button>
            );
          })}
        </div>

        <Button onClick={() => print(chosen, false)} disabled={!chosen.length} variant="outline" className="h-11 gap-2 font-semibold">
          <Printer size={16} />
          {chosen.length
            ? `Print ${chosen.length} location${chosen.length === 1 ? '' : 's'} (${total(chosen)})`
            : 'Pick a location'}
        </Button>
      </DialogContent>
    </Dialog>
  );
}
