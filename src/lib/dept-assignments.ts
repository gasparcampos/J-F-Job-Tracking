/**
 * Who a job is assigned to when it lands in each area (by department name,
 * uppercased). Used by the server (enforced on every move) and by the move
 * dialogs (what they show / ask).
 *
 *  - fixed:  always this person.
 *  - none:   nobody (the job sits unassigned there).
 *  - choice: one of these people; the move dialog asks which one.
 *  - machinists: optional, but only someone with the machinist role (admins
 *    don't machine); the dialog lists just them.
 *  - open:   lands with nobody assigned; a machinist of that area takes it on
 *    the floor screen by pressing Start and typing their PIN, which assigns it
 *    to them.
 *
 * Areas not listed keep whoever the mover picked.
 */
export type DeptAssignment =
  | { kind: 'fixed'; name: string }
  | { kind: 'none' }
  | { kind: 'choice'; names: string[] }
  | { kind: 'machinists' }
  | { kind: 'open' };

export const DEPT_ASSIGNMENTS: Record<string, DeptAssignment> = {
  'NEW MATERIAL': { kind: 'fixed', name: 'Gaspar' },
  'WOOD PALLET': { kind: 'machinists' },
  'NIGHT SHIFT': { kind: 'choice', names: ['Aldo', 'Francisco'] },
  'BLUE PALLET': { kind: 'machinists' },
  'CNC LATHE 1': { kind: 'fixed', name: 'German' },
  // Víctor is "Romulo" in the employee list.
  'MANUAL LATHE': { kind: 'fixed', name: 'Romulo' },
  // José Sena (was "Meno").
  'LATHE DEBURR': { kind: 'fixed', name: 'José Sena' },
  'MILL DEBURR': { kind: 'fixed', name: 'José Sena' },
  // José Estrada.
  'LATHE INSPECTION': { kind: 'fixed', name: 'Estrada' },
  'FINAL INSPECTION': { kind: 'fixed', name: 'Estrada' },
  // Nobody is picked when a job is dropped here: the mill machinist (JR,
  // Ángel, Fedex) takes an available job on the floor screen with their PIN.
  MILL: { kind: 'open' },
  // Karina handles everything from here to shipping.
  KARINA: { kind: 'fixed', name: 'Karina' },
  STAMP: { kind: 'fixed', name: 'Karina' },
  NDE: { kind: 'fixed', name: 'Karina' },
  'O.S': { kind: 'fixed', name: 'Karina' },
  'READY TO SHIP': { kind: 'fixed', name: 'Karina' },
};

export function assignmentForDept(deptName?: string | null): DeptAssignment | undefined {
  return deptName ? DEPT_ASSIGNMENTS[deptName.trim().toUpperCase()] : undefined;
}

/**
 * Who a job belongs to: its assignee, or — when it was left blank in an area
 * that always has the same person (FINAL INSPECTION → Estrada) — that person.
 * Keeps such a job from vanishing off its owner's floor screen.
 */
export function ownerOf(assignedTo: string | undefined | null, deptName?: string | null): string {
  const set = assignedTo?.trim();
  if (set) return set;
  const rule = assignmentForDept(deptName);
  return rule?.kind === 'fixed' ? rule.name : '';
}

// Names compare without case/accents ("Angel" = "Ángel").
const fold = (s: string) =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();

/**
 * Assignee a job must have after moving into `deptName`, given who the mover
 * picked (`requested`). Returns undefined when the area has no rule.
 * For a `choice` area, a pick outside the list becomes '' (unassigned).
 * For a `machinists` area, `machinistNames` is the allowed list (anyone else
 * becomes ''); without it the area isn't enforced.
 */
export function resolveAssignee(
  deptName: string | undefined,
  requested: string | undefined,
  machinistNames?: string[],
): string | undefined {
  const rule = assignmentForDept(deptName);
  if (!rule) return undefined;
  if (rule.kind === 'fixed') return rule.name;
  if (rule.kind === 'none' || rule.kind === 'open') return '';
  if (rule.kind === 'machinists') {
    if (!machinistNames) return undefined;
    return machinistNames.find((n) => fold(n) === fold(requested ?? '')) ?? '';
  }
  const pick = rule.names.find((n) => fold(n) === fold(requested ?? ''));
  return pick ?? '';
}
