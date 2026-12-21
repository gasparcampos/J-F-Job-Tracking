// A piece of raw material in the shop's stock (Access table tblSuppliers).
// `number` is the material's ID (Access CONTADOR): it is written on the
// material and given automatically to each new one.
export interface Material {
  id: string; // = String(number)
  number: number;
  /** Access CODE, kept only where it differs from the number. */
  oldCode?: string;
  qty?: string;
  heat?: string;
  od?: string;
  /** Inside diameter (Access ID). */
  innerD?: string;
  length?: string;
  poNumber?: string;
  /** J&F job# it was bought for (Access REF_JF). */
  jobNumber?: string;
  /** Date it came in, YYYY-MM-DD (Access IN). */
  dateIn?: string;
  place?: string;
  /** Material type, e.g. 4140 110K (Access TYPEE). */
  type?: string;
  /** Material spec (Access SPECT). */
  spec?: string;
  /** SOLID / TUBE / RING / BAR / PLATE (Access CLASE). */
  shape?: string;
  employee?: string;
  notes?: string;
  /** True while it's in stock. Turning it off stamps dateOut. */
  active: boolean;
  /** Date it left, YYYY-MM-DD (Access MATERIAL EXIT). */
  dateOut?: string;
  createdAt: string;
  updatedAt: string;
}

export type MaterialInput = Partial<Omit<Material, 'id' | 'number' | 'createdAt' | 'updatedAt'>>;

export const MATERIAL_TEXT_FIELDS = [
  'oldCode',
  'qty',
  'heat',
  'od',
  'innerD',
  'length',
  'poNumber',
  'jobNumber',
  'dateIn',
  'place',
  'type',
  'spec',
  'shape',
  'employee',
  'notes',
  'dateOut',
] as const;

export const MATERIAL_SHAPES = ['SOLID', 'TUBE', 'RING', 'BAR', 'PLATE'];
