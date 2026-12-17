/**
 * SPEC and REV for a PO line, from its work order.
 *
 * SPEC comes from the job's router ("16 PHOSPHATE - ES-C-43-5 REV Y"), worded
 * the way past POs write it ("ES-C-43-5 REV Y - COAT 100%"). Without a
 * readable router: the same part's last PO, else what that supplier always
 * gets for that customer. When none of those is sure it stays blank, because a
 * wrong spec gets the parts coated wrong.
 *
 * REV is the part number's revision, except on material POs: there it's the
 * material spec's ("ES-MA-12-5 REV L: 316L SS" -> SPEC ES-MA-12-5, REV L).
 * Material is often ordered before there's a work order; then the print number
 * alone finds both.
 *
 * Pure (no reads or writes).
 */

/** One past PO line with a SPEC. */
export interface SpecUse {
  poNumber: number;
  supplierId: string;
  partKey: string;
  brand: Brand;
  spec: string;
  process: Process;
  codes: string[];
  /** The line's REV; '' for N/A. */
  rev: string;
}

export type Brand = 'BAKER' | 'HALLIBURTON' | '';
type Process = 'lp' | 'mag' | 'nde' | 'machine' | 'heat' | 'material' | 'coat' | '';

export interface SpecQuery {
  supplierId: string;
  description: string;
  partNumber?: string;
  dwgNumber?: string;
  customer?: string;
  /** Text of the job's route sheet; '' when it has none or it can't be read. */
  router: string;
}

export interface SpecSuggestion {
  spec: string;
  /** 'typed': the SPEC was written by hand, only its REV was looked up. */
  from: 'router' | 'part' | 'usual' | 'typed' | '';
  /** JOB# of the router, when the line has no WO (from = 'router'). */
  job?: string;
  /** The past PO it was copied from (from = 'part'). */
  poNumber?: number;
  /** Material only: the material spec's revision ('' = not known). */
  rev?: string;
  /** Something to look at: "Router says NO NDE". */
  warning?: string;
}

const key = (v: unknown) => String(v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

// ---------- part numbers ----------

// "REV H", "REV A.12", and glued to the number: "VP02244REV 01".
const REV_RE = /^(.*?\d(?=REV)|.*?(?=\s*\bREV))\s*REV\.?\s*([A-Z0-9](?:[A-Z0-9.-]*[A-Z0-9])?)\s*$/i;

/** "K15-533-00 REV NONE" -> { base: "K15-533-00", rev: "NONE" }. */
export function splitRev(v: string | undefined): { base: string; rev: string } {
  const s = String(v ?? '').trim();
  const m = REV_RE.exec(s);
  return m ? { base: m[1].trim(), rev: m[2].toUpperCase() } : { base: s, rev: '' };
}

/** REV of a service PO line: the revision written on the PART#, else N/A. */
export function partRev(partNumber: string | undefined): string {
  const { rev } = splitRev(partNumber);
  return rev && rev !== 'NONE' ? rev : 'N/A';
}

/** Does one of these DWG# / PART# mean the same print, whatever the revision? */
export function samePrint(print: string, ...numbers: (string | undefined)[]): boolean {
  const k = partKeyOf(print);
  return k.length >= 4 && numbers.some((n) => partKeyOf(n) === k);
}

const partKeyOf = (v: string | undefined) => key(splitRev(v).base);

/** Whose part it is: the job's customer, else the shape of the PART#. */
function brandOf(partNumber: string | undefined, customer?: string): Brand {
  const c = String(customer ?? '').trim().toUpperCase();
  if (/BAKER/.test(c)) return 'BAKER';
  if (/^HAL/.test(c)) return 'HALLIBURTON';
  if (c) return '';
  const k = partKeyOf(partNumber);
  if (/^1[0-2]\d{7}$/.test(k)) return 'HALLIBURTON';
  if (/^H[O0-9]\w{6,}$/.test(k)) return 'BAKER';
  return '';
}

// ---------- spec numbers ----------

// Spec numbers as typed or scanned: "BCS - A401", "ES- 1-72" (a 1 for the I),
// "QP-100-001", "ES-C-43-1", "MLT-C-6-1", "70.94154", "WH-422".
const CODE_SRC =
  '\\b(?:BCS[-\\s]*A?[-\\s]*\\d{3}|BMS[-\\s]*[A-Z$][-\\s]*\\d+|BHS[-\\s]*[A-Z]?\\d+|(?:ES|MLT)\\s*-\\s*(?:[A-Z]{1,2}|1)\\s*-?\\s*\\d+(?:\\s?-\\s?\\d+)*|QP\\s*-?\\s*100\\s*-\\s*\\d{3}|WH\\s?-?\\s?\\d{3}|\\d{2}\\.\\d{5})';
const codeRe = () => new RegExp(CODE_SRC, 'gi');
const codeRevRe = () => new RegExp(`(${CODE_SRC})(\\s*(?:REV(?:\\s+REV)?\\.?\\s*|RE\\s+)([A-Z]{1,2}|\\d{1,2})\\b)?`, 'gi');

/** "ES- 1 - 72" -> "ES-I-72", "BCS-401" -> "BCS-A401", "QP-100-001" -> "QP100-001". */
function canonical(code: string): string {
  const c = code.toUpperCase().replace(/\s+/g, '');
  let m = /^BCS-*A?-*(\d{3})$/.exec(c);
  if (m) return `BCS-A${m[1]}`;
  m = /^BMS-*([A-Z$])-*(\d+)$/.exec(c);
  if (m) return `BMS-${m[1] === '$' ? 'S' : m[1]}${m[2]}`;
  m = /^QP-?100-(\d{3})$/.exec(c);
  if (m) return `QP100-${m[1]}`;
  m = /^(ES|MLT)-([A-Z]{1,2}|1)-?(\d.*)$/.exec(c);
  if (m) return `${m[1]}-${m[2] === '1' ? 'I' : m[2]}-${m[3]}`;
  m = /^WH-?(\d{3})$/.exec(c);
  return m ? `WH-${m[1]}` : c;
}
const codesOf = (s: string) => [...new Set((s.match(codeRe()) ?? []).map(canonical))].sort();
const sameCodes = (a: string[], b: string[]) => a.length === b.length && a.every((c, i) => c === b[i]);

/** Same spec whatever its revision or spacing: "BCS-A401 REV J -COAT 100%". */
const shapeOf = (s: string) => key(s.replace(codeRevRe(), (_m, code: string) => canonical(code)));

// ---------- what kind of service ----------

const COAT_CODE = /^(BCS-|ES-C-|MLT-C-|WH-422|ES-MP-26$|ES-H-136|68\.00107|70\.83673)/;
const NDE_CODE = /^(ES-I-72|QP100-00[13]|70\.94154)$/;
const HEAT_CODE = /^(ES-H-149|BHS-)/;
const MATERIAL_CODE = /^(ES-MA-|BMS-)/;

const OTHER_TEST_RE = /\bUT\b|ULTRASONIC|X-?RAY|HARD?NESS|GRAIN SIZE/i;

function processOf(text: string): Process {
  const t = text.toUpperCase();
  if (/TOOLING|SUPPL(Y|I)|MAINTENANCE|CALIBRATION|THREAD PROTECTOR/.test(t)) return '';
  // "WET MAG & PHOSPHATE": two specs on one PO, not for guessing.
  if (/\bMAG\b/.test(t) && /PHOSPHAT|COAT/.test(t)) return '';
  // Other tests P&B does (UT, hardness, grain size) aren't on the router's NDE line.
  if (OTHER_TEST_RE.test(t)) return '';
  const codes = codesOf(t);
  if (/\bLPI?\b|LIQUID\s*PEN|PENETRANT/.test(t) || codes.includes('QP100-003')) return 'lp';
  if (/WET\s*MAG|MAG\s*PART|\bMPI\b/.test(t) || codes.some((c) => NDE_CODE.test(c))) return 'mag';
  if (/\bND[ET]\b|TEST/.test(t)) return 'nde';
  if (/DRILL|\bHON(E|ING)\b|TREPAN|\bEDM\b|\bBOR(E|ING)\b/.test(t) && !codes.some((c) => COAT_CODE.test(c))) return 'machine';
  if (/HEAT\s*-?\s*TREAT|CARB(?!ON)|STRESS\s*-?\s*RELIE/.test(t) || codes.some((c) => HEAT_CODE.test(c))) return 'heat';
  // "BMS S210 (13 CHROME 80K)" is a steel, not chrome plating.
  if (codes.some((c) => MATERIAL_CODE.test(c)) && !codes.some((c) => COAT_CODE.test(c))) return 'material';
  if (/COAT|PHOSPHAT|PLAT(E|ING)|QPQ|MOLY|NITRID|ZINC|CHROME|XYLAN/.test(t) || codes.some((c) => COAT_CODE.test(c))) return 'coat';
  if (/\bRAW\b|MATERIAL/.test(t) || codes.some((c) => MATERIAL_CODE.test(c))) return 'material';
  return '';
}
const isNde = (p: Process) => p === 'lp' || p === 'mag' || p === 'nde';

/** "BMS A137 (4140 110K)": a material with its grade and no revision. */
const MATERIAL_TEXT_RE = /^(?:BMS|ES)(?:(?!\bREV\b)[^()])+\([^()]+\)$/i;
/** ...and every number in it (4140, 110) is on the router's material line too. */
const sameMaterial = (spec: string, routerText: string) =>
  MATERIAL_TEXT_RE.test(spec) && (spec.slice(spec.indexOf('(')).match(/\d+/g) ?? []).every((n) => routerText.includes(n));
const JUNK_RE = /^(here|returned|return|test\s*pc|credit card|paid|scrap|shipping|n\/?a$)/i;

/** A REV as typed -> "U"; N/A, NONE and anything that isn't a revision -> ''. */
const cleanRev = (v: unknown) => /^(?:REV\.?\s*)?([A-Z]{1,2}|\d{1,2})$/.exec(String(v ?? '').trim().toUpperCase())?.[1] ?? '';

/** The revision written in a SPEC with one spec number: "BMS-A136 REV N" -> "N". */
const revInText = (spec: string) => (codesOf(spec).length === 1 ? cleanRev([...spec.matchAll(codeRevRe())][0]?.[3]) : '');

export function specUse(
  po: { poNumber: number; supplierId: string; description: string },
  line: { partNumber?: string; spec?: string; rev?: string }
): SpecUse | null {
  const spec = String(line.spec ?? '').replace(/\s+/g, ' ').trim();
  if (!spec || JUNK_RE.test(spec)) return null;
  return {
    poNumber: po.poNumber,
    supplierId: po.supplierId,
    partKey: partKeyOf(line.partNumber),
    brand: brandOf(line.partNumber),
    spec,
    process: OTHER_TEST_RE.test(spec) ? '' : processOf(spec) || processOf(po.description),
    codes: codesOf(spec),
    rev: cleanRev(line.rev) || revInText(spec),
  };
}

// ---------- the router ----------

interface RouterSpec {
  /** Spec number -> revision, in the order a PO lists them. */
  revs: Map<string, string>;
  /** What the router calls it: PHOSPHATE, QPQ, DRY HONE... */
  label: string;
  /** The router says this service isn't needed. */
  no: boolean;
  /** The operations it came from, as printed. */
  text: string;
}

/** The router's operations for one kind of service. */
function routerSpec(router: string, process: Process): RouterSpec {
  const out: RouterSpec = { revs: new Map(), label: '', no: false, text: '' };
  const wanted =
    process === 'coat' ? COAT_CODE
    : process === 'heat' ? HEAT_CODE
    : process === 'material' ? MATERIAL_CODE
    : process === 'lp' ? /^QP100-003$/
    : isNde(process) ? NDE_CODE
    : null;
  if (!wanted) return out;

  const found: { code: string; rev: string }[] = [];
  const labels: string[] = [];
  for (const row of router.split('\n')) {
    const op = /^\D{0,12}\b(\d{2})\s+(.*)$/.exec(row.trim());
    if (!op) continue;
    // "(PER ES-MP-101 REV AH)" only explains how; it isn't the spec.
    const text = op[2].toUpperCase().replace(/\(PER [^)]*\)?/g, '');
    if (isNde(process) && /\bNO\s+NDE\b/.test(text)) out.no = true;
    if (process === 'coat' && /\bNO\s+(COATING|O\.?\s?S\b|PHOSPHATE)/.test(text)) out.no = true;
    // The material is the first operation; later ones only quote its spec.
    if (process === 'material' && op[1] !== '01') continue;
    for (const m of text.matchAll(codeRevRe())) {
      const code = canonical(m[1]);
      // "REVAM": the inspector's AM stamp landed on the revision.
      if (wanted.test(code) && !out.text.includes(text)) out.text += ` ${text}`;
      if (wanted.test(code)) found.push({ code, rev: m[3] === 'AM' ? '' : (m[3] ?? '') });
    }
    if (process === 'coat') {
      for (const m of text.matchAll(/PHOSPHATE|QPQ|MOLY|DRY\s+HONE/g)) labels.push(m[0].replace(/\s+/g, ' ').replace('MOLY', 'MOLY COAT'));
    }
  }
  // The thread dry hone goes after the coating, as the POs list them.
  found.sort((a, b) => Number(a.code === 'ES-C-10-1') - Number(b.code === 'ES-C-10-1'));
  for (const f of found) if (!out.revs.get(f.code)) out.revs.set(f.code, f.rev);
  if (found.length) out.no = false;
  labels.sort((a, b) => Number(a === 'DRY HONE') - Number(b === 'DRY HONE'));
  if (isNde(process)) labels.push(out.revs.has('QP100-003') && out.revs.size === 1 ? 'LP' : 'WET MAG');
  out.label = [...new Set(labels)].join(' & ');
  return out;
}

// ---------- the suggestion ----------

// How many recent lines decide the usual spec / wording, how many of them must
// agree, and the fewest it takes.
const RECENT = 40;
const AGREE = 0.8;
const MIN_LINES = 5;

/** The spec most of these lines share (a line of it), if enough of them do. */
function agreed(uses: SpecUse[], min: number): SpecUse | null {
  const recent = uses.slice(0, RECENT);
  const groups = new Map<string, SpecUse[]>();
  for (const u of recent) groups.set(shapeOf(u.spec), [...(groups.get(shapeOf(u.spec)) ?? []), u]);
  const top = [...groups.values()].sort((a, b) => b.length - a.length)[0];
  return top && recent.length >= min && top.length >= AGREE * recent.length ? top[0] : null;
}

/** The text past POs use the most. */
function commonest(uses: SpecUse[]): SpecUse | null {
  const count = new Map<string, number>();
  for (const u of uses.slice(0, RECENT)) count.set(u.spec, (count.get(u.spec) ?? 0) + 1);
  const top = [...count].sort((a, b) => b[1] - a[1])[0]?.[0];
  return uses.find((u) => u.spec === top) ?? null;
}

/** Today's text of a past spec: its newest revision, written the usual way. */
function currentText(uses: SpecUse[], spec: string): string {
  const shape = shapeOf(spec);
  const same = uses.filter((u) => shapeOf(u.spec) === shape);
  const newest = key(same[0]?.spec ?? spec);
  const count = new Map<string, number>();
  for (const u of same) if (key(u.spec) === newest) count.set(u.spec, (count.get(u.spec) ?? 0) + 1);
  return [...count].sort((a, b) => b[1] - a[1])[0]?.[0] ?? spec;
}

/** The SPEC was written by hand on a material PO: just its REV. */
export function typedSpecRev(history: SpecUse[], spec: string, routerText: string): SpecSuggestion {
  const own = revInText(spec);
  return { spec, from: 'typed', ...(own ? { rev: own } : materialRev(history, spec, routerSpec(routerText, 'material'))) };
}

/**
 * REV of a material line: the router's revision of that material spec, else the
 * one on the last PO that bought it. A past PO that says otherwise is worth a
 * look: it's one scanned letter.
 */
function materialRev(history: SpecUse[], spec: string, router: RouterSpec): Pick<SpecSuggestion, 'rev' | 'warning'> {
  const codes = codesOf(spec);
  if (!spec) return { rev: '' };
  // Copied from a past PO with no spec number ("1/8\" Virgin PEEK (Sheet)"): its REV too.
  if (!codes.length) return { rev: history.find((u) => u.spec === spec)?.rev || 'N/A' };
  if (codes.length > 1) return { rev: '' };
  const last = history.find((u) => u.process === 'material' && u.rev && sameCodes(u.codes, codes));
  const rev = cleanRev(router.revs.get(codes[0]));
  if (!rev) return last ? { rev: last.rev, warning: `REV from PO ${last.poNumber}, please check` } : { rev: '', warning: `No REV found for ${codes[0]}` };
  return last && last.rev !== rev ? { rev, warning: `PO ${last.poNumber} had REV ${last.rev}` } : { rev };
}

/** `history`: past lines with a SPEC, newest PO first. */
export function suggestSpec(history: SpecUse[], q: SpecQuery): SpecSuggestion {
  const atSupplier = history.filter((u) => u.supplierId === q.supplierId);
  let process = processOf(q.description);
  // No Description yet: what this supplier usually does.
  if (!process && !q.description.trim()) {
    const count = new Map<Process, number>();
    for (const u of atSupplier.slice(0, RECENT)) count.set(u.process, (count.get(u.process) ?? 0) + 1);
    process = [...count].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';
  }
  // Tooling and supplies have no revision.
  if (!process) return { spec: '', from: '', ...(/TOOL|SUPPL(Y|I)/i.test(q.description) ? { rev: 'N/A' } : {}) };

  const sameProcess = (u: SpecUse) => u.process === process || (process === 'nde' && isNde(u.process));
  // Material specs belong to the part, whoever sells it; services to the supplier.
  const uses = (process === 'material' ? history : atSupplier).filter(sameProcess);
  const keys = [partKeyOf(q.partNumber), partKeyOf(q.dwgNumber)].filter((k) => k.length >= 4);
  let samePart = uses.filter((u) => u.partKey && keys.includes(u.partKey));
  if (process === 'material') {
    // Some material lines have the size in SPEC ("1.750 X 70\" L"), not a material.
    const named = samePart.filter((u) => u.codes.length);
    samePart = named.length ? named : samePart.filter((u) => /[A-Z]{3}|\b\d{4}\b/i.test(u.spec));
  }

  const router = routerSpec(q.router, process);
  const withRev = (s: SpecSuggestion): SpecSuggestion => {
    if (process !== 'material') return s;
    const { rev, warning } = materialRev(history, s.spec, router);
    // One print, several materials (a bar and a ring of the same assembly).
    const other = s.from === 'part' ? samePart.find((u) => !sameCodes(u.codes, samePart[0].codes)) : undefined;
    const also = other && `PO ${other.poNumber} was ${other.codes.join(' & ') || other.spec}`;
    return { ...s, rev, warning: [s.warning, also, warning].filter(Boolean).join(' · ') || undefined };
  };
  if (router.no) {
    return { spec: '', from: '', warning: isNde(process) ? 'Router says NO NDE' : 'Router says NO COATING / NO O.S' };
  }

  if (router.revs.size) {
    const codes = [...router.revs.keys()].sort();
    const known = new Set(history.flatMap((u) => u.codes));
    const misread = codes.filter((c) => !known.has(c));
    // A number no PO ever had is most likely a bad scan ("ES-C-8" for
    // "ES-C-82"): the same part's last PO is safer when there is one.
    if (misread.length && samePart.length) {
      return withRev({ spec: currentText(uses, samePart[0].spec), from: 'part', poNumber: samePart[0].poNumber, warning: `Check the router: ${misread.join(', ')}` });
    }
    // How much of the part gets coated changes ("COAT 100%", "PER PRINT"), so
    // that wording is only reused from the same part or when POs agree on it.
    // NDE is always written the same: "ES-I-72 REV R - WET MAG".
    const alike = uses.filter((u) => sameCodes(u.codes, codes));
    const worded = isNde(process)
      ? null
      : process === 'coat'
        ? (samePart.find((u) => sameCodes(u.codes, codes)) ?? agreed(alike, 2))
        : commonest(alike.filter((u) => process !== 'material' || sameMaterial(u.spec, router.text)));
    const base = worded
      ? currentText(uses, worded.spec)
      : codesText(router.revs) + (router.label ? ` - ${router.label}` : '');
    // Material POs carry the revision in REV, not in the SPEC (unless there are
    // two specs on the line); the rest carry the router's.
    const spec =
      process === 'material' && (worded || codes.length === 1)
        ? (worded?.spec ?? codes[0])
        : base.replace(codeRevRe(), (_m, code: string, _r: string | undefined, rev: string | undefined) => {
            const c = canonical(code);
            const r = router.revs.get(c) || rev;
            return r ? `${c} REV ${r.toUpperCase()}` : c;
          });
    return withRev({ spec, from: 'router', ...(misread.length ? { warning: `Check the router: ${misread.join(', ')}` } : {}) });
  }

  if (samePart.length) {
    return withRev({ spec: currentText(uses, samePart[0].spec), from: 'part', poNumber: samePart[0].poNumber });
  }
  // The router was read and doesn't have this service: don't guess. Drilling
  // sizes and materials change with every part, so there's no "usual" one.
  if (q.router || process === 'machine' || process === 'material') return { spec: '', from: '' };
  const brand = brandOf(q.partNumber, q.customer);
  const usual = brand ? agreed(uses.filter((u) => u.brand === brand && u.codes.length), MIN_LINES) : null;
  return usual ? { spec: currentText(uses, usual.spec), from: 'usual' } : { spec: '', from: '' };
}

const codesText = (revs: Map<string, string>) => [...revs].map(([c, r]) => (r ? `${c} REV ${r}` : c)).join(' & ');
