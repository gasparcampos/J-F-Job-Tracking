import { NextResponse } from 'next/server';
import { jobsDB, departmentsDB, usersDB } from './json-db';
import { machinistSession } from './auth-guard';
import { completeTargets, visibleDepartments } from './dept-flow';
import { verifyPinAttempt } from './pin-attempt';
import { sameName } from './names';
import { assignmentForDept, ownerOf } from './dept-assignments';

const deny = (error: string, status = 403) => NextResponse.json({ error }, { status });

/**
 * Limits what a logged-in machinist can do to a job. Admins and anonymous
 * callers (while login isn't enforced) pass straight through (null).
 * A machinist may only touch jobs in their own departments, and:
 *  - kind 'toggle': Start (job assigned to them + their PIN) / Pause. In an
 *    open area (MILL) an unassigned job can be taken: Start + their PIN
 *    assigns it to them (body.claimFor);
 *  - kind 'update': either save productionNotes, or Complete the job (assigned
 *    to them + their PIN) into one of the allowed next departments.
 * Departments are read fresh from the user record, so an admin's change
 * applies right away without re-login.
 * Always removes body.pin. May set body.notes (who completed it),
 * body.startedBy (who started it, PIN-verified) and body.claimFor (who takes
 * an unassigned open-area job).
 */
export async function machinistJobGuard(
  req: Request,
  jobId: string,
  kind: 'toggle' | 'update',
  body?: Record<string, unknown>,
): Promise<NextResponse | null> {
  const pin = body?.pin;
  if (body) {
    delete body.pin;
    delete body.claimFor; // only the PIN check below may set it
  }

  const s = await machinistSession(req);
  if (!s) return null;

  const [user, job] = await Promise.all([usersDB.getAuth(s.uid), jobsDB.findById(jobId)]);
  if (!user || !user.isActive || user.role !== 'machinist') return deny('Sesión no válida');
  if (!job) return NextResponse.json({ error: 'Job not found' }, { status: 404 });
  if (!user.departmentIds.includes(job.departmentId)) return deny('Este trabajo no está en tu departamento');
  if (job.deviationStatus === 'pending' || job.shipped) return deny('Este trabajo no está disponible');

  const deptName = (await departmentsDB.findAll()).find((d) => d.id === job.departmentId)?.name;
  // A blank assignee in a fixed area (FINAL INSPECTION → Estrada) is that area's person.
  const owner = ownerOf(job.assignedTo, deptName);

  // Start and Complete: only the person the job is assigned to, confirmed with their PIN.
  const requireOwnerPin = async (): Promise<NextResponse | null> => {
    if (!sameName(owner, user.name)) {
      return deny(owner ? `This job is assigned to ${owner}` : 'Unassigned — talk to your manager');
    }
    const check = await verifyPinAttempt(user, pin);
    return check.ok ? null : deny(check.error, check.status === 429 ? 429 : 403);
  };

  if (kind === 'toggle') {
    if (job.inProgress) return null; // Pause needs no PIN
    // Open area (MILL): an unassigned job is up for grabs — whoever starts it
    // with their PIN takes it.
    if (!owner) {
      if (assignmentForDept(deptName)?.kind === 'open') {
        const check = await verifyPinAttempt(user, pin);
        if (!check.ok) return deny(check.error, check.status === 429 ? 429 : 403);
        if (body) {
          body.startedBy = user.name;
          body.claimFor = user.name;
        }
        return null;
      }
    }
    const denied = await requireOwnerPin();
    if (denied) return denied;
    if (body) body.startedBy = user.name;
    return null;
  }

  const keys = Object.keys(body ?? {});
  if (keys.length === 1 && keys[0] === 'productionNotes' && typeof body!.productionNotes === 'string') {
    return null;
  }

  const moveKeys = new Set(['targetDeptId', 'employeeId', 'employeeName', 'notes']);
  if (keys.includes('targetDeptId') && keys.every((k) => moveKeys.has(k))) {
    const depts = visibleDepartments(await departmentsDB.findAll());
    const allowed = completeTargets(job.departmentId, depts).map((d) => d.id);
    if (!allowed.includes(String(body!.targetDeptId))) return deny('Destino no permitido');
    const denied = await requireOwnerPin();
    if (denied) return denied;
    body!.notes = [body!.notes, `✔ Completed by ${user.name} (PIN)`].filter(Boolean).join(' — ');
    return null;
  }

  return deny('Acción no permitida');
}
