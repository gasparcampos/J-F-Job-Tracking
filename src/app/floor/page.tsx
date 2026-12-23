'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { Wrench, LogOut, Loader2, FileText, Play, Pause, Check, NotebookPen, X, Flame, ArrowRight, LayoutDashboard, Delete, Lock } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { toast } from '@/hooks/use-toast';
import type { Job, Department } from '@/types';
import { visibleDepartments, completeTargets } from '@/lib/dept-flow';
import { assignmentForDept, ownerOf } from '@/lib/dept-assignments';
import { sameName } from '@/lib/names';
import { DictationButton } from '@/components/job-tracker/dictation-button';
import { InProgressTicker } from '@/components/job-tracker/in-progress-ticker';
import {
  HoverPreview,
  previewPlacement,
  PREVIEW_OPEN_MS,
  PREVIEW_CLOSE_MS,
} from '@/components/job-tracker/dashboard-view';

const PdfViewerModal = dynamic(
  () => import('@/components/job-tracker/pdf-viewer-modal').then((m) => m.PdfViewerModal),
  { ssr: false },
);

interface Me {
  authEnabled: boolean;
  user: { id: string; name: string; role: 'admin' | 'machinist'; depts: string[] } | null;
}

const priorityColors: Record<number, string> = {
  1: 'bg-red-500',
  2: 'bg-orange-500',
  3: 'bg-amber-500',
  4: 'bg-blue-500',
  5: 'bg-emerald-500',
};

const REFRESH_MS = 20_000;

// Complete flow, step by step: pick the area (if several) → pick who (if the
// area asks) → confirm with optional notes.
interface CompleteState {
  job: Job;
  targets: Department[];
  target: Department | null;
  person: string;
  notes: string;
}

export default function FloorPage() {
  const [me, setMe] = useState<Me | null>(null);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [tab, setTab] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [pdfJob, setPdfJob] = useState<Job | null>(null);
  const [notesJob, setNotesJob] = useState<Job | null>(null);
  const [notesText, setNotesText] = useState('');
  const [complete, setComplete] = useState<CompleteState | null>(null);
  // Start and Complete ask the machinist for their PIN; run() returns an error to show, or null when done.
  // Shown briefly before logging the machinist out after a PIN-confirmed Start or Complete.
  const [doneMsg, setDoneMsg] = useState<{ kind: 'started' | 'completed'; text: string } | null>(null);
  const finishAndLogout = (msg: { kind: 'started' | 'completed'; text: string }) => {
    setDoneMsg(msg);
    setTimeout(() => void logout(), 1800);
  };
  const [pinAsk, setPinAsk] = useState<{ title: string; run: (pin: string) => Promise<string | null> } | null>(null);

  // Hovering the Router button floats the PDF (same window as the dashboard);
  // clicking it still opens the full viewer.
  const [hover, setHover] = useState<{ job: Job; top: number; left: number; w: number; h: number } | null>(null);
  const openTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearHoverTimers = () => {
    if (openTimer.current) clearTimeout(openTimer.current);
    if (closeTimer.current) clearTimeout(closeTimer.current);
    openTimer.current = closeTimer.current = null;
  };
  const hoverRouter = (job: Job, el: HTMLElement) => {
    if (window.matchMedia('(hover: none)').matches || !job.fileUrl) return; // touch: tap opens it
    clearHoverTimers();
    openTimer.current = setTimeout(() => setHover({ job, ...previewPlacement(el) }), hover ? 60 : PREVIEW_OPEN_MS);
  };
  const leaveRouter = () => {
    if (openTimer.current) clearTimeout(openTimer.current);
    openTimer.current = null;
    if (closeTimer.current) clearTimeout(closeTimer.current);
    closeTimer.current = setTimeout(() => setHover(null), PREVIEW_CLOSE_MS);
  };
  const keepHover = () => {
    if (closeTimer.current) clearTimeout(closeTimer.current);
    closeTimer.current = null;
  };
  useEffect(() => clearHoverTimers, []);

  const [deptPeople, setDeptPeople] = useState<Record<string, number>>({});
  const loadData = useCallback(async () => {
    const [jr, dr] = await Promise.all([
      fetch('/api/jobs', { cache: 'no-store' }),
      fetch('/api/departments', { cache: 'no-store' }),
    ]);
    if (jr.status === 401 || dr.status === 401) {
      window.location.replace('/login');
      return;
    }
    const [j, d] = await Promise.all([jr.json(), dr.json()]);
    if (Array.isArray(j)) setJobs(j);
    if (Array.isArray(d)) setDepartments(visibleDepartments(d));
    // How many machinists work each department (same list the shop board shows).
    const b = await fetch('/api/board', { cache: 'no-store' }).then((r) => r.json()).catch(() => null);
    if (b && Array.isArray(b.departments)) {
      setDeptPeople(
        Object.fromEntries(b.departments.map((x: { id: string; people?: unknown[] }) => [x.id, x.people?.length ?? 0])),
      );
    }
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const m: Me = await fetch('/api/auth/me', { cache: 'no-store' }).then((r) => r.json());
        if (!m.user) {
          window.location.replace('/login?next=/floor');
          return;
        }
        setMe(m);
        await loadData();
      } finally {
        setLoading(false);
      }
    })();
  }, [loadData]);

  // Keep the list fresh while the screen is visible.
  useEffect(() => {
    const t = setInterval(() => {
      if (document.visibilityState === 'visible') void loadData().catch(() => {});
    }, REFRESH_MS);
    return () => clearInterval(t);
  }, [loadData]);

  // Machinists see their own areas; admins can look at any of them.
  const myDepts = useMemo(() => {
    if (!me?.user) return [];
    if (me.user.role === 'admin') return departments;
    return departments.filter((d) => me.user!.depts.includes(d.id));
  }, [me, departments]);

  useEffect(() => {
    if (!myDepts.length || myDepts.some((d) => d.id === tab)) return;
    // Coming from the shop board (/floor?dept=…): open the department they tapped.
    const wanted = new URLSearchParams(window.location.search).get('dept');
    setTab(myDepts.some((d) => d.id === wanted) ? wanted! : myDepts[0].id);
  }, [myDepts, tab]);

  // Open areas (MILL): jobs land there unassigned and the machinist takes one
  // by pressing Start with their PIN.
  const openDeptIds = useMemo(
    () => new Set(departments.filter((d) => assignmentForDept(d.name)?.kind === 'open').map((d) => d.id)),
    [departments],
  );
  // Who each job belongs to (a blank assignee in a fixed area = that area's person).
  const deptNames = useMemo(() => new Map(departments.map((d) => [d.id, d.name])), [departments]);
  const ownerFor = useCallback((j: Job) => ownerOf(j.assignedTo, deptNames.get(j.departmentId)), [deptNames]);

  // Unassigned job in an open area: anyone working that area can take it.
  const isAvailable = useCallback(
    (j: Job) => openDeptIds.has(j.departmentId) && !ownerFor(j) && !j.inProgress,
    [openDeptIds, ownerFor],
  );

  // Jobs a person sees in a department: a machinist only sees the jobs
  // assigned to them (not a co-worker's) plus the available ones in an open
  // area; admins see every job.
  const visibleIn = useCallback(
    (deptId: string) =>
      jobs.filter(
        (j) =>
          j.departmentId === deptId &&
          !j.shipped &&
          j.deviationStatus !== 'pending' &&
          (me?.user?.role !== 'machinist' || sameName(ownerFor(j), me.user.name) || isAvailable(j)),
      ),
    [jobs, me, isAvailable, ownerFor],
  );

  const tabJobs = useMemo(
    () =>
      visibleIn(tab).sort(
        (a, b) => (a.priority ?? 3) - (b.priority ?? 3) || (a.order ?? 0) - (b.order ?? 0),
      ),
    [visibleIn, tab],
  );

  // The machinist's own jobs in this tab, in work order (tabJobs is already
  // sorted by priority). The first one is the one to do now — unless one of
  // theirs is already running, in which case nothing else flashes.
  const myQueue = useMemo(
    () =>
      me?.user?.role === 'machinist'
        ? tabJobs.filter((j) => sameName(ownerFor(j), me.user!.name)).map((j) => j.id)
        : [],
    [tabJobs, me, ownerFor],
  );
  const focusId = useMemo(() => {
    const mine = tabJobs.filter((j) => myQueue.includes(j.id));
    return mine.some((j) => j.inProgress) ? null : mine[0]?.id ?? null;
  }, [tabJobs, myQueue]);

  // A machinist with nothing assigned to them (in any of their areas) gets a big
  // flashing notice so they go see their manager instead of grabbing someone else's job
  // — unless an open area (MILL) has jobs waiting for them to take.
  const hasNoAssignedJob = useMemo(() => {
    if (!me?.user || me.user.role !== 'machinist') return false;
    const depts = new Set(me.user.depts);
    return !jobs.some(
      (j) =>
        depts.has(j.departmentId) &&
        !j.shipped &&
        j.deviationStatus !== 'pending' &&
        (sameName(ownerFor(j), me.user!.name) || isAvailable(j)),
    );
  }, [me, jobs, isAvailable, ownerFor]);
  // How many jobs are waiting to be taken in this tab (machinists only).
  const availableHere = useMemo(
    () => (me?.user?.role === 'machinist' ? tabJobs.filter(isAvailable).length : 0),
    [me, tabJobs, isAvailable],
  );

  const countFor = (deptId: string) => visibleIn(deptId).length;

  const replaceJob = (updated: Job) => setJobs((prev) => prev.map((j) => (j.id === updated.id ? updated : j)));

  const apiError = async (res: Response) => {
    const data = await res.json().catch(() => ({}));
    toast({ title: 'Error', description: data.error || 'No se pudo completar', variant: 'destructive' });
  };

  const isMachinist = me?.user?.role === 'machinist';
  // Machinists can only Start/Complete the jobs assigned to them (or take an
  // available one in an open area with Start).
  const isMine = (job: Job) => !isMachinist || sameName(ownerFor(job), me?.user?.name);
  const canStart = (job: Job) => isMine(job) || (isMachinist && isAvailable(job));

  const errorText = async (res: Response) => {
    const data = await res.json().catch(() => ({}));
    return (data.error as string) || 'No se pudo completar';
  };

  const doToggle = async (job: Job, pin?: string): Promise<string | null> => {
    setBusyId(job.id);
    try {
      const res = await fetch(`/api/jobs/${job.id}/in-progress`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(pin ? { pin } : {}),
      });
      if (!res.ok) {
        // Someone else took it first: refresh so it disappears from the list.
        if (res.status === 409) void loadData().catch(() => {});
        return errorText(res);
      }
      const updated: Job = await res.json();
      replaceJob(updated);
      toast({ title: updated.inProgress ? '🔥 En progreso' : '⏸️ Pausado' });
      // Started with their PIN: they're off to work, so back to the login board.
      if (pin && updated.inProgress) {
        finishAndLogout({ kind: 'started', text: job.jobNumber ? `#${job.jobNumber}` : job.title });
      }
      return null;
    } finally {
      setBusyId(null);
    }
  };

  const toggleProgress = async (job: Job) => {
    if (!job.inProgress && isMachinist) {
      const label = job.jobNumber ? '#' + job.jobNumber : job.title;
      setPinAsk({ title: isAvailable(job) ? `Take ${label}` : `Start ${label}`, run: (pin) => doToggle(job, pin) });
      return;
    }
    const err = await doToggle(job);
    if (err) toast({ title: 'Error', description: err, variant: 'destructive' });
  };

  const startComplete = (job: Job) => {
    const targets = completeTargets(job.departmentId, departments);
    if (!targets.length) {
      toast({ title: 'Este trabajo ya está en la última etapa' });
      return;
    }
    setComplete({ job, targets, target: targets.length === 1 ? targets[0] : null, person: '', notes: '' });
  };

  const personChoices = (target: Department | null) => {
    const rule = assignmentForDept(target?.name);
    return rule?.kind === 'choice' ? rule.names : null;
  };

  const doComplete = async (state: CompleteState, pin?: string): Promise<string | null> => {
    const { job, target, person, notes } = state;
    if (!target) return 'Escoge a dónde va';
    setBusyId(job.id);
    try {
      const res = await fetch(`/api/jobs/${job.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetDeptId: target.id,
          employeeName: person || target.defaultEmployee || '',
          notes: notes.trim(),
          ...(pin ? { pin } : {}),
        }),
      });
      if (!res.ok) return errorText(res);
      replaceJob(await res.json());
      toast({ title: '✔ Completado', description: `Enviado a ${target.name}` });
      setComplete(null);
      // A machinist is done once they complete their job: back to the login board.
      if (pin) finishAndLogout({ kind: 'completed', text: `Sent to ${target.name}` });
      return null;
    } finally {
      setBusyId(null);
    }
  };

  const confirmComplete = async () => {
    if (!complete?.target) return;
    const state = complete;
    if (isMachinist) {
      setPinAsk({
        title: `Complete ${state.job.jobNumber ? '#' + state.job.jobNumber : state.job.title}`,
        run: (pin) => doComplete(state, pin),
      });
      return;
    }
    const err = await doComplete(state);
    if (err) toast({ title: 'Error', description: err, variant: 'destructive' });
  };

  const saveNotes = async () => {
    if (!notesJob) return;
    setBusyId(notesJob.id);
    try {
      const res = await fetch(`/api/jobs/${notesJob.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ productionNotes: notesText.trim() }),
      });
      if (!res.ok) return apiError(res);
      replaceJob(await res.json());
      toast({ title: 'Notes saved' });
      setNotesJob(null);
    } finally {
      setBusyId(null);
    }
  };

  const loggingOut = useRef(false);
  const logout = useCallback(async () => {
    if (loggingOut.current) return;
    loggingOut.current = true;
    await fetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    window.location.replace('/login');
  }, []);

  // Shop computers get left open: for a machinist, pressing the browser's Back
  // button logs out, and so does 1 minute without touching the screen
  // (5 minutes while the Router PDF is open, since reading it doesn't move the page).
  const [idleLeft, setIdleLeft] = useState<number | null>(null);
  const lastActivity = useRef(Date.now());
  const idleLimitMs = pdfJob ? IDLE_PDF_MS : IDLE_MS;
  useEffect(() => {
    if (!isMachinist) return;
    window.history.pushState({ floor: true }, '');
    const onBack = () => void logout();
    window.addEventListener('popstate', onBack);
    return () => window.removeEventListener('popstate', onBack);
  }, [isMachinist, logout]);
  useEffect(() => {
    if (!isMachinist) return;
    lastActivity.current = Date.now();
    const bump = () => {
      lastActivity.current = Date.now();
      setIdleLeft(null);
    };
    const events = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart', 'scroll'] as const;
    events.forEach((e) => window.addEventListener(e, bump, { passive: true }));
    const t = setInterval(() => {
      const left = idleLimitMs - (Date.now() - lastActivity.current);
      if (left <= 0) void logout();
      else setIdleLeft(left <= IDLE_WARN_MS ? Math.ceil(left / 1000) : null);
    }, 500);
    return () => {
      events.forEach((e) => window.removeEventListener(e, bump));
      clearInterval(t);
    };
  }, [isMachinist, idleLimitMs, logout]);

  if (loading) {
    return (
      <div className="h-screen flex items-center justify-center bg-background text-muted-foreground">
        <Loader2 className="animate-spin" />
      </div>
    );
  }

  const choices = personChoices(complete?.target ?? null);

  return (
    <div className="min-h-screen bg-background flex flex-col">
      <nav className="bg-card border-b border-border px-4 py-3 flex items-center gap-3 sticky top-0 z-30 shadow-lg">
        <div className="bg-primary p-2 rounded-xl">
          <Wrench size={20} className="text-primary-foreground" />
        </div>
        <div className="min-w-0">
          <h1 className="font-bold text-lg leading-tight text-card-foreground truncate">{me?.user?.name}</h1>
          <p className="text-[10px] text-muted-foreground uppercase tracking-widest">J&F Machine Shop · Piso</p>
        </div>
        <div className="ml-auto flex items-center gap-2">
          {me?.user?.role === 'admin' && (
            <Button variant="outline" size="sm" onClick={() => (window.location.href = '/')} className="gap-1.5">
              <LayoutDashboard size={14} /> Dashboard
            </Button>
          )}
          <Button size="sm" onClick={logout} className="gap-1.5 bg-red-600 hover:bg-red-500 text-white font-bold">
            <LogOut size={14} /> Logout
          </Button>
        </div>
      </nav>

      {myDepts.length === 0 ? (
        <p className="text-center text-muted-foreground p-10">
          No tienes departamentos asignados. Pídele a un administrador que te los asigne en Users.
        </p>
      ) : (
        <>
          <div className="flex gap-2 overflow-x-auto px-4 py-3 border-b border-border">
            {myDepts.map((d) => (
              <button
                key={d.id}
                type="button"
                onClick={() => setTab(d.id)}
                className={`flex-shrink-0 flex items-center gap-2 px-4 py-2.5 rounded-xl border text-sm font-bold uppercase tracking-wide transition-colors ${
                  tab === d.id ? 'bg-card text-card-foreground' : 'border-border text-muted-foreground hover:text-card-foreground'
                }`}
                style={tab === d.id ? { borderColor: d.color, boxShadow: `inset 0 -3px 0 ${d.color}` } : undefined}
              >
                <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: d.color }} />
                {d.name}
                <span className="text-xs bg-muted rounded-full px-2 py-0.5">{countFor(d.id)}</span>
              </button>
            ))}
          </div>

          {availableHere > 0 && (
            <div className="mx-4 mt-4 rounded-2xl border-2 border-sky-500 bg-sky-600/90 px-6 py-4 text-center text-white shadow-xl shadow-sky-600/30">
              <p className="text-xl sm:text-2xl font-black uppercase tracking-wide">
                {availableHere} job{availableHere > 1 ? 's' : ''} available
              </p>
              <p className="mt-1 text-sm sm:text-base font-semibold">
                Press Take &amp; Start on the one you will run and type your PIN. It becomes yours.
              </p>
            </div>
          )}

          {hasNoAssignedJob && (
            <div className="mx-4 mt-4 rounded-2xl border-4 border-red-500 bg-red-600/90 px-6 py-8 text-center text-white shadow-2xl shadow-red-600/40 animate-pulse">
              <p className="text-3xl sm:text-5xl font-black uppercase tracking-wide">⚠ No job assigned yet</p>
              <p className="mt-3 text-lg sm:text-2xl font-bold">Talk to your manager.</p>
            </div>
          )}

          <main className="flex-1 p-4 grid gap-3 content-start sm:grid-cols-2 xl:grid-cols-3">
            {tabJobs.length === 0 && (
              <p className="col-span-full text-center text-muted-foreground py-12">
                {isMachinist ? 'No tienes trabajos en este departamento.' : 'No hay trabajos en este departamento.'}
              </p>
            )}
            {tabJobs.map((job) => {
              const busy = busyId === job.id;
              // In a shared department, the machinist's own job is marked "Your job" and
              // flashes green until they press Start. In a one-person department every
              // job is theirs, so no highlight.
              const sharedDept = (deptPeople[job.departmentId] ?? 0) > 1;
              const markMine = isMachinist && isMine(job) && sharedDept;
              // Several jobs of theirs: they go in priority order (P1 first). Only the
              // first one flashes, and only while none of theirs is already running.
              const rank = myQueue.indexOf(job.id) + 1;
              const mineToStart = markMine && job.id === focusId;
              const available = isMachinist && isAvailable(job);
              return (
                <div
                  key={job.id}
                  className={`rounded-2xl border bg-card p-4 flex flex-col gap-3 ${
                    job.inProgress ? 'progress-flash running-light border-orange-500/40' : mineToStart ? 'flash-mine border-emerald-500' : available ? 'border-sky-500 border-dashed border-2' : 'border-border'
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <span className={`w-2 self-stretch rounded-full ${priorityColors[job.priority] || priorityColors[3]}`} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-2xl font-black text-card-foreground">
                          {job.jobNumber ? `#${job.jobNumber}` : job.title}
                        </span>
                        <span className={`text-[11px] font-bold text-white px-2 py-0.5 rounded-full ${priorityColors[job.priority] || priorityColors[3]}`}>
                          P{job.priority}
                        </span>
                        {markMine && (
                          <span
                            className={`text-[11px] font-black uppercase tracking-wide text-white px-2 py-0.5 rounded-full ${
                              rank === 1 ? 'bg-emerald-600' : 'bg-zinc-600'
                            }`}
                          >
                            {myQueue.length > 1
                              ? rank === 1
                                ? 'Your job #1 · Do this first'
                                : `Your job #${rank} · Next`
                              : 'Your job'}
                          </span>
                        )}
                        {available && (
                          <span className="text-[11px] font-black uppercase tracking-wide text-white px-2 py-0.5 rounded-full bg-sky-600">
                            Available
                          </span>
                        )}
                        {job.inProgress && (
                          <span className="flex items-center gap-1 text-[11px] font-bold text-orange-500 uppercase">
                            <Flame size={13} /> En progreso
                          </span>
                        )}
                      </div>
                      <p className="text-sm font-semibold text-card-foreground truncate">{job.name || job.title}</p>
                      <p className="text-xs text-muted-foreground">
                        {[job.customer, job.quantity && `QTY ${job.quantity}`, job.dueDate && `Due ${String(job.dueDate).slice(0, 10)}`]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                      {job.assignedTo && <p className="text-xs text-muted-foreground">👷 {job.assignedTo}</p>}
                    </div>
                  </div>
                  {job.inProgress && <InProgressTicker size={12} />}

                  {job.productionNotes && (
                    <p className="text-xs bg-muted/50 rounded-lg px-3 py-2 text-card-foreground whitespace-pre-wrap line-clamp-4">
                      {job.productionNotes}
                    </p>
                  )}

                  <div className="grid grid-cols-2 gap-2 mt-auto">
                    <Button
                      type="button"
                      variant="outline"
                      disabled={!job.fileUrl}
                      onMouseEnter={(e) => hoverRouter(job, e.currentTarget)}
                      onMouseLeave={leaveRouter}
                      onClick={() => {
                        clearHoverTimers();
                        setHover(null);
                        setPdfJob(job);
                      }}
                      className="h-12 gap-2 font-semibold"
                    >
                      <FileText size={18} /> Router
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => {
                        setNotesJob(job);
                        setNotesText(job.productionNotes ?? '');
                      }}
                      className="h-12 gap-2 font-semibold"
                    >
                      <NotebookPen size={18} /> Notes
                    </Button>
                    <Button
                      type="button"
                      disabled={busy || (!job.inProgress && !canStart(job))}
                      onClick={() => toggleProgress(job)}
                      className={`h-12 gap-2 font-bold text-white disabled:bg-muted disabled:text-muted-foreground ${job.inProgress ? 'bg-sky-600 hover:bg-sky-500' : 'bg-orange-600 hover:bg-orange-500'}`}
                    >
                      {busy ? <Loader2 size={18} className="animate-spin" /> : job.inProgress ? <Pause size={18} /> : <Play size={18} />}
                      {job.inProgress ? 'Pausar' : available ? 'Take & Start' : 'Start'}
                    </Button>
                    <Button
                      type="button"
                      disabled={busy || !job.inProgress || !isMine(job)}
                      onClick={() => startComplete(job)}
                      title={job.inProgress ? 'Completar' : 'Primero dale Start'}
                      className="h-12 gap-2 font-bold text-white bg-emerald-600 hover:bg-emerald-500 disabled:bg-muted disabled:text-muted-foreground"
                    >
                      <Check size={18} /> Complete
                    </Button>
                  </div>
                  {available ? (
                    <p className="text-center text-xs text-sky-500 font-semibold -mt-1">
                      Unassigned. Press Take &amp; Start and type your PIN to take it.
                    </p>
                  ) : (
                    !isMine(job) && (
                      <p className="flex items-center justify-center gap-1.5 text-xs text-muted-foreground -mt-1">
                        <Lock size={12} /> {job.assignedTo ? `Assigned to ${job.assignedTo}` : 'Unassigned — talk to your manager'}
                      </p>
                    )
                  )}
                </div>
              );
            })}
          </main>
        </>
      )}

      {hover && (
        <HoverPreview
          job={hover.job}
          department={departments.find((d) => d.id === hover.job.departmentId)}
          style={{ top: hover.top, left: hover.left, width: hover.w, height: hover.h }}
          onMouseEnter={keepHover}
          onMouseLeave={leaveRouter}
          hint="Click Router to open the full viewer"
        />
      )}

      {doneMsg && (
        <div className="fixed inset-0 z-[95] bg-black/85 flex items-center justify-center p-4">
          <div
            className={`rounded-3xl text-white text-center px-10 py-8 shadow-2xl ${
              doneMsg.kind === 'started' ? 'bg-orange-600 shadow-orange-600/40' : 'bg-emerald-600 shadow-emerald-600/40'
            }`}
          >
            {doneMsg.kind === 'started' ? <Flame size={56} className="mx-auto mb-2" /> : <Check size={56} className="mx-auto mb-2" />}
            <p className="text-3xl font-black uppercase">{doneMsg.kind === 'started' ? 'Job started' : 'Job completed'}</p>
            <p className="mt-1 text-lg font-semibold">{doneMsg.text}</p>
            <p className="mt-4 text-sm opacity-90 flex items-center justify-center gap-2">
              <Loader2 size={14} className="animate-spin" /> Logging out…
            </p>
          </div>
        </div>
      )}

      {idleLeft !== null && (
        <div className="fixed inset-x-0 bottom-6 z-[90] flex justify-center px-4 pointer-events-none">
          <div className="rounded-2xl bg-red-600 text-white font-bold px-6 py-4 shadow-2xl shadow-red-600/40 text-center animate-pulse">
            <p className="text-lg">Logging out in {idleLeft}s</p>
            <p className="text-xs font-semibold opacity-90">Touch the screen to stay</p>
          </div>
        </div>
      )}

      {pinAsk && <PinSheet title={pinAsk.title} run={pinAsk.run} onClose={() => setPinAsk(null)} />}

      {pdfJob && <PdfViewerModal job={pdfJob} onClose={() => setPdfJob(null)} departments={departments} />}

      {notesJob && (
        <Sheet title={`Production notes · ${notesJob.jobNumber ? `#${notesJob.jobNumber}` : notesJob.title}`} onClose={() => setNotesJob(null)}>
          <div className="flex justify-end mb-2">
            <DictationButton value={notesText} onChange={setNotesText} />
          </div>
          <Textarea
            value={notesText}
            onChange={(e) => setNotesText(e.target.value)}
            rows={6}
            placeholder="Setup, tooling, proceso..."
            className="text-sm"
          />
          <Button type="button" onClick={saveNotes} disabled={busyId === notesJob.id} className="w-full h-12 mt-3 font-bold">
            Save notes
          </Button>
        </Sheet>
      )}

      {complete && (
        <Sheet title={`Completar ${complete.job.jobNumber ? `#${complete.job.jobNumber}` : complete.job.title}`} onClose={() => setComplete(null)}>
          {complete.targets.length > 1 && (
            <>
              <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground mb-2">¿A dónde va?</p>
              <div className="grid gap-2 mb-4">
                {complete.targets.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setComplete({ ...complete, target: t, person: '' })}
                    className={`h-12 rounded-xl border font-bold uppercase ${
                      complete.target?.id === t.id ? 'text-white border-transparent' : 'border-border text-card-foreground'
                    }`}
                    style={complete.target?.id === t.id ? { backgroundColor: t.color } : undefined}
                  >
                    {t.name}
                  </button>
                ))}
              </div>
            </>
          )}

          {complete.target && complete.targets.length === 1 && (
            <p className="flex items-center gap-2 text-sm text-card-foreground mb-4">
              Se envía a <ArrowRight size={14} />
              <span className="font-bold uppercase px-2 py-1 rounded-lg text-white" style={{ backgroundColor: complete.target.color }}>
                {complete.target.name}
              </span>
            </p>
          )}

          {choices && (
            <>
              <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground mb-2">¿Para quién?</p>
              <div className="grid grid-cols-3 gap-2 mb-4">
                {choices.map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => setComplete({ ...complete, person: n })}
                    className={`h-11 rounded-xl border font-semibold ${
                      complete.person === n ? 'bg-primary text-primary-foreground border-transparent' : 'border-border text-card-foreground'
                    }`}
                  >
                    {n}
                  </button>
                ))}
              </div>
            </>
          )}

          {complete.target && (
            <>
              <Textarea
                value={complete.notes}
                onChange={(e) => setComplete({ ...complete, notes: e.target.value })}
                rows={2}
                placeholder="Notes (optional)"
                className="text-sm"
              />
              <Button
                type="button"
                onClick={confirmComplete}
                disabled={busyId === complete.job.id || (!!choices && !complete.person)}
                className="w-full h-12 mt-3 font-bold bg-emerald-600 hover:bg-emerald-500 text-white"
              >
                <Check size={18} className="mr-2" /> Confirmar
              </Button>
            </>
          )}
        </Sheet>
      )}
    </div>
  );
}

function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-[60] bg-black/70 flex items-end sm:items-center justify-center p-0 sm:p-4" onClick={onClose}>
      <div
        className="bg-card w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl border border-border p-5 max-h-[90vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-4">
          <h2 className="font-bold text-card-foreground">{title}</h2>
          <button type="button" onClick={onClose} className="text-muted-foreground hover:text-card-foreground" aria-label="Cerrar">
            <X size={20} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

const PIN_LEN = 6;
const IDLE_MS = 60_000;
const IDLE_PDF_MS = 5 * 60_000;
const IDLE_WARN_MS = 10_000;

/** PIN pad shown before Start / Complete: confirms the assigned person is the one doing it. */
function PinSheet({
  title,
  run,
  onClose,
}: {
  title: string;
  run: (pin: string) => Promise<string | null>;
  onClose: () => void;
}) {
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const press = useCallback(
    async (d: string) => {
      if (busy || pin.length >= PIN_LEN) return;
      setError('');
      const next = pin + d;
      setPin(next);
      if (next.length < PIN_LEN) return;
      setBusy(true);
      const err = await run(next).catch(() => 'Sin conexión. Intenta de nuevo.');
      setBusy(false);
      if (err) {
        setError(err);
        setPin('');
      } else {
        onClose();
      }
    },
    [busy, pin, run, onClose],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (/^\d$/.test(e.key)) void press(e.key);
      else if (e.key === 'Backspace') setPin((p) => p.slice(0, -1));
      else if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [press, onClose]);

  const key = 'h-14 rounded-xl bg-muted/40 border border-border text-2xl font-bold text-card-foreground hover:bg-muted active:scale-95 transition';

  return (
    <div className="fixed inset-0 z-[70] bg-black/80 flex items-center justify-center p-4" onClick={onClose}>
      <div className="bg-card w-full max-w-xs rounded-2xl border border-border p-5 flex flex-col items-center" onClick={(e) => e.stopPropagation()}>
        <div className="self-stretch flex items-center justify-between mb-1">
          <h2 className="font-bold text-card-foreground">{title}</h2>
          <button type="button" onClick={onClose} className="text-muted-foreground hover:text-card-foreground" aria-label="Cerrar">
            <X size={20} />
          </button>
        </div>
        <p className="self-start text-xs text-muted-foreground mb-4">Escribe tu PIN para confirmar</p>
        <div className="flex gap-3 mb-2" aria-label="PIN">
          {Array.from({ length: PIN_LEN }).map((_, i) => (
            <span
              key={i}
              className={`w-4 h-4 rounded-full border-2 ${i < pin.length ? 'bg-primary border-primary' : 'border-muted-foreground/50'}`}
            />
          ))}
        </div>
        <p className="min-h-5 text-sm text-red-500 font-semibold mb-3 text-center">
          {busy ? <Loader2 size={16} className="animate-spin inline text-muted-foreground" /> : error}
        </p>
        <div className="grid grid-cols-3 gap-2.5 w-full">
          {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
            <button key={d} type="button" onClick={() => press(d)} className={key}>
              {d}
            </button>
          ))}
          <span />
          <button type="button" onClick={() => press('0')} className={key}>
            0
          </button>
          <button
            type="button"
            onClick={() => setPin((p) => p.slice(0, -1))}
            className="h-14 rounded-xl text-muted-foreground hover:text-card-foreground flex items-center justify-center"
            aria-label="Borrar"
          >
            <Delete size={22} />
          </button>
        </div>
      </div>
    </div>
  );
}
