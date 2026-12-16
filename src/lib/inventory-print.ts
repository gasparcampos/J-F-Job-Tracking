import type { ExtraPart, Fixture } from '@/types';
import { fmtAccessDate, qtyInStock } from './job-lookup';
import { todayIso } from './po-shared';
import { printHtml, escHtml } from './print-html';

/** One record on a printed inventory list (an extra part or a fixture). */
export interface InventoryItem {
  active: boolean;
  jobNumber?: string;
  company?: string;
  dwgNumber?: string;
  partNumber?: string;
  name?: string;
  place?: string;
  qty?: string;
  date?: string;
  /** Last column: HT# for extra parts, notes for fixtures. */
  last?: string;
}

/** What each list is called and how its last two columns are headed. */
export interface InventoryKind {
  title: string;
  dateHeader: string;
  lastHeader: string;
}

export const EXTRA_PARTS_LIST: InventoryKind = { title: 'Extra Parts', dateHeader: 'DATE', lastHeader: 'HT#' };
export const FIXTURES_LIST: InventoryKind = { title: 'Fixtures', dateHeader: 'DATE IN', lastHeader: 'NOTES' };

export const extraPartItem = (p: ExtraPart): InventoryItem => ({
  ...p,
  qty: p.partQty,
  date: p.partDate,
  last: p.heatNumber,
});

export const fixtureItem = (f: Fixture): InventoryItem => ({ ...f, date: f.dateIn, last: f.notes });

/** Records kept in one location. */
export interface PlaceGroup {
  key: string;
  place: string;
  items: InventoryItem[];
}

// Access spelled some places several ways (FILE 2 / FILE-2 / FILE -2,
// RACK-D_6 / RACK-D-6). Ignoring spaces, dashes and underscores keeps each
// shelf on one list.
const placeKey = (place?: string) => (place ?? '').toUpperCase().replace(/[\s_-]/g, '');

const natural = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true });

const inStock = (p: InventoryItem) => p.active && qtyInStock(p.qty);

/** Pieces in a QTY box; notes after the number ("7 SEPMETS") are ignored. */
const pieces = (p: InventoryItem) => parseInt(p.qty ?? '', 10) || 0;

/** Everything in stock, by location, each location sorted by JOB#. */
export function inventoryByPlace(items: InventoryItem[]): PlaceGroup[] {
  const groups = new Map<string, InventoryItem[]>();
  for (const p of items) {
    if (!inStock(p)) continue;
    const key = placeKey(p.place);
    const list = groups.get(key);
    if (list) list.push(p);
    else groups.set(key, [p]);
  }
  return [...groups.entries()]
    .map(([key, list]) => {
      // Show the spelling used the most.
      const names = new Map<string, number>();
      for (const p of list) {
        const n = (p.place ?? '').trim();
        names.set(n, (names.get(n) ?? 0) + 1);
      }
      const place = [...names.entries()].sort((a, b) => b[1] - a[1])[0][0] || 'NO LOCATION';
      return { key, place, items: list.sort((a, b) => natural(a.jobNumber ?? '', b.jobNumber ?? '')) };
    })
    .sort((a, b) => Number(!a.key) - Number(!b.key) || natural(a.key, b.key));
}

const columns = (kind: InventoryKind): [header: string, cls: string, value: (p: InventoryItem) => string][] => [
  ['JOB#', 'job', (p) => p.jobNumber || ''],
  ['COMPANY', 'company', (p) => p.company || ''],
  ['DWG#', 'num', (p) => p.dwgNumber || ''],
  ['PART#', 'num', (p) => p.partNumber || ''],
  ['NAME', 'name', (p) => p.name || ''],
  ['QTY', 'qty', (p) => (p.qty || '').trim()],
  [kind.dateHeader, 'date', (p) => fmtAccessDate(p.date)],
  [kind.lastHeader, 'last', (p) => p.last || ''],
];

const count = (items: InventoryItem[]) =>
  `${items.length} record${items.length === 1 ? '' : 's'} · ${items.reduce((s, p) => s + pieces(p), 0)} pcs`;

/** Prints the given locations, one table each. */
export function printInventory(kind: InventoryKind, groups: PlaceGroup[], everything: boolean) {
  const all = groups.flatMap((g) => g.items);
  const title = `${kind.title} Inventory${everything ? '' : ' by Location'}`;
  const COLUMNS = columns(kind);
  // The first row spans every column, so the widths go in a colgroup.
  const cols = COLUMNS.map(([, c]) => `<col class="w-${c}">`).join('');
  const head = COLUMNS.map(([h, c]) => `<th class="${c}">${escHtml(h)}</th>`).join('');
  // The location is in the table head, so it repeats when a list runs onto
  // another page.
  const tables = groups
    .map(
      (g) => `<table><colgroup>${cols}</colgroup><thead>
        <tr><th class="place" colspan="${COLUMNS.length}">${escHtml(g.place)}<span>${count(g.items)}</span></th></tr>
        <tr>${head}</tr></thead><tbody>${g.items
          .map((p) => `<tr>${COLUMNS.map(([, c, f]) => `<td class="${c}">${escHtml(f(p))}</td>`).join('')}</tr>`)
          .join('')}</tbody></table>`
    )
    .join('');

  printHtml(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>${escHtml(title)}</title>
    <style>
      @page { size: letter landscape; margin: 10mm; }
      .print-page { font-family: Arial, Helvetica, sans-serif; color: #000; background: #fff; }
      h1 { font-size: 16px; margin: 0 0 2px; }
      .sub { font-size: 11px; margin-bottom: 8px; color: #333; }
      table { width: 100%; border-collapse: collapse; table-layout: fixed; font-size: 10px; margin-bottom: 12px; }
      thead { display: table-header-group; }
      tr { break-inside: avoid; }
      th { text-align: left; background: #eee; border: 1px solid #999; padding: 3px 4px; }
      td { border: 1px solid #bbb; padding: 3px 4px; vertical-align: top; overflow-wrap: anywhere; }
      th.place { background: #fff; border: 0; border-bottom: 2px solid #000; font-size: 15px; padding: 4px 0 2px; }
      th.place span { font-size: 10px; font-weight: 400; margin-left: 10px; }
      .job { font-weight: 700; }
      .qty { text-align: center; font-weight: 700; }
      .w-job { width: 6%; }
      .w-company { width: 14%; }
      .w-num { width: 16%; }
      .w-qty { width: 7%; }
      .w-date { width: 8%; }
      .w-last { width: 13%; }
    </style></head><body>
    <h1>J&amp;F Machine Shop — ${escHtml(title)}</h1>
    <div class="sub">${fmtAccessDate(todayIso())} · ${groups.length} location${groups.length === 1 ? '' : 's'} · ${count(all)}</div>
    ${tables}
  </body></html>`);
}
