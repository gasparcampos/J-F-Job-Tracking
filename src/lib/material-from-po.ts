import type { PoLine, PurchaseOrder } from '@/types/po';
import type { MaterialInput } from '@/types/material';

const NA = /^(N\/?A|NONE|-+|\.)$/i;
const val = (s: unknown) => {
  const t = String(s ?? '').trim();
  return t && !NA.test(t) ? t : '';
};

// A size number: 3-5/8, 1-1/2, 5/8, 6.25, .610, 12
const NUM = /\d+-\d+\/\d+|\d+\/\d+|\d*\.\d+|\d+/;

/**
 * Reads OD / ID / length out of a PO line's size, as the shop writes it:
 * "OD 7" X ID 5.25" X 14.5" LG", "6.00'' OD X 3.5'' ID X 78.25'' LONG",
 * "8-1/2 od x 6-1/4 id x 22"L", "OD 1.500" X 7FT LG", "6.50 X 2.00 X 10.00".
 * Unlabeled sizes go OD, (ID,) length. An ID means it's a tube.
 */
export function sizeFromText(text: string): Pick<MaterialInput, 'od' | 'innerD' | 'length' | 'shape'> {
  // Sheet / plate sizes (thick x wide x long) aren't round stock.
  if (/THICK|SHEET/i.test(text)) return {};
  const parts = String(text ?? '')
    .replace(/[”“″]/g, '"')
    .replace(/[’‘′]/g, "'")
    .split(/\s+x\s+|(?<=["'\d])\s*x\s*(?=\d|\.|O\.?D|I\.?D)/i)
    .map((p) => p.trim())
    .filter(Boolean);
  const found: { od?: string; innerD?: string; length?: string } = {};
  const loose: string[] = [];
  for (const p of parts) {
    const m = p.match(NUM);
    if (!m) continue;
    // Feet only when it says FT ("7FT", "5' FT"); a lone ' is usually a typo for ".
    const ft = /\dFT|\bFT\b/i.test(p) ? ' FT' : '';
    const n = m[0] + ft;
    if (/O\.?\s?D|DIA|ROUND/i.test(p)) found.od ??= n;
    else if (/I\.?\s?D\b/i.test(p)) found.innerD ??= n;
    else if (/\bLG|LONG|\bL\b|\dL|FT|'/i.test(p)) found.length ??= n;
    else loose.push(n);
  }
  // Unlabeled numbers fill what's still missing, in order.
  const order: Array<'od' | 'innerD' | 'length'> =
    loose.length + Object.keys(found).length >= 3 ? ['od', 'innerD', 'length'] : ['od', 'length'];
  for (const k of order) if (!found[k] && loose.length) found[k] = loose.shift();
  if (!found.od && !found.length) return {};
  return { ...found, shape: found.innerD ? 'TUBE' : 'SOLID' };
}

/** What a PO line says about the material it bought. */
export function materialFromPo(po: PurchaseOrder, line: PoLine): MaterialInput {
  const out: MaterialInput = {
    poNumber: String(po.poNumber),
    type: val(po.matType).toUpperCase(),
    spec: val(line.spec),
    heat: val(po.heatNumber),
    // Only JOB#s ("43835", "43912, 43913"): material ordered before there was a
    // job carries the print number in WO instead.
    jobNumber: /^\d{4,6}(\s*[,/&-]\s*\d{4,6})*$/.test(val(line.wo)) ? val(line.wo) : '',
    qty: line.units != null && Number(line.units) > 0 ? String(line.units) : '',
    ...sizeFromText(String(line.prodDescrip ?? '')),
  };
  return Object.fromEntries(Object.entries(out).filter(([, v]) => v)) as MaterialInput;
}
