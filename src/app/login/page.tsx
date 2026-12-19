'use client';

import { useEffect, useState, useCallback } from 'react';
import { Wrench, Delete, ArrowLeft, Loader2, ShieldCheck, Flame, LogIn, X } from 'lucide-react';
import { InProgressTicker } from '@/components/job-tracker/in-progress-ticker';

interface LoginUser {
  id: string;
  name: string;
  role: 'admin' | 'machinist';
}

interface BoardDept {
  id: string;
  name: string;
  color: string;
  people: { id: string; name: string }[];
}

interface BoardJob {
  id: string;
  departmentId: string;
  jobNumber: string;
  name: string;
  priority: number;
  quantity: string;
  dueDate: string;
  assignedTo: string;
  inProgress: boolean;
}

const PIN_LEN = 6;
const BOARD_REFRESH_MS = 30_000;

// J&F website colors (jfmachineshop.com): navy band + orange buttons.
const JF_NAVY = '#1d3a47';
const JF_NAVY_DARK = '#132a34';
const JF_ORANGE = '#f15a2b';

const priorityColors: Record<number, string> = {
  1: 'bg-red-500',
  2: 'bg-orange-500',
  3: 'bg-amber-500',
  4: 'bg-blue-500',
  5: 'bg-emerald-500',
};

function daysLeft(due: string): number | null {
  if (!due) return null;
  const d = new Date(due + 'T00:00:00');
  if (isNaN(d.getTime())) return null;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return Math.round((d.getTime() - today.getTime()) / 86_400_000);
}

function DueTag({ due }: { due: string }) {
  const n = daysLeft(due);
  if (n === null) return null;
  const cls = n < 0 ? 'text-red-400' : n <= 20 ? 'text-amber-400' : 'text-white/60';
  const text = n < 0 ? `${-n}d late` : n === 0 ? 'Due today' : `${n}d`;
  return <span className={`text-[11px] font-bold ${cls}`}>{text}</span>;
}

export default function LoginPage() {
  // 'floor' = shop board with every department (default);
  // 'admin' = office names, reached from the small "Admin login" link.
  const [mode, setMode] = useState<'floor' | 'admin'>('floor');
  const [users, setUsers] = useState<LoginUser[] | null>(null);
  const [board, setBoard] = useState<{ departments: BoardDept[]; jobs: BoardJob[] } | null>(null);
  const [choosing, setChoosing] = useState<BoardDept | null>(null); // department tapped, several people → pick one
  const [picked, setPicked] = useState<{ user: { id: string; name: string }; deptId?: string } | null>(null);
  const [pin, setPin] = useState('');
  const [remember, setRemember] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('as') === 'admin') setMode('admin');
  }, []);

  useEffect(() => {
    fetch('/api/auth/users', { cache: 'no-store' })
      .then((r) => r.json())
      .then((d) => setUsers(Array.isArray(d) ? d : []))
      .catch(() => setUsers([]));
  }, []);

  // The board refreshes itself so a screen left open on the floor stays current.
  useEffect(() => {
    let alive = true;
    const load = () =>
      fetch('/api/board', { cache: 'no-store' })
        .then((r) => r.json())
        .then((d) => alive && Array.isArray(d?.departments) && setBoard(d))
        .catch(() => alive && setBoard((b) => b ?? { departments: [], jobs: [] }));
    load();
    const t = setInterval(load, BOARD_REFRESH_MS);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, []);

  const switchMode = (m: 'floor' | 'admin') => {
    setMode(m);
    setPicked(null);
    setChoosing(null);
    setPin('');
    setError('');
    const q = new URLSearchParams(window.location.search);
    if (m === 'admin') q.set('as', 'admin');
    else q.delete('as');
    const qs = q.toString();
    window.history.replaceState(null, '', '/login' + (qs ? '?' + qs : ''));
  };

  const openDept = (d: BoardDept) => {
    setError('');
    setPin('');
    if (d.people.length === 1) setPicked({ user: d.people[0], deptId: d.id });
    else setChoosing(d);
  };

  const backToList = () => {
    setPicked(null);
    setPin('');
    setError('');
  };

  const submit = useCallback(
    async (fullPin: string) => {
      if (!picked) return;
      setBusy(true);
      setError('');
      try {
        const res = await fetch('/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ userId: picked.user.id, pin: fullPin, remember }),
        });
        const data = await res.json();
        if (!res.ok) {
          setError(data.error || 'Wrong PIN');
          setPin('');
          return;
        }
        let dest: string;
        if (data.role === 'machinist') {
          dest = picked.deptId ? `/floor?dept=${encodeURIComponent(picked.deptId)}` : '/floor';
        } else {
          const next = new URLSearchParams(window.location.search).get('next');
          dest = next && next.startsWith('/') && !next.startsWith('//') ? next : '/';
        }
        window.location.replace(dest);
      } catch {
        setError('No connection. Try again.');
        setPin('');
      } finally {
        setBusy(false);
      }
    },
    [picked, remember],
  );

  const press = useCallback(
    (d: string) => {
      if (busy || pin.length >= PIN_LEN) return;
      setError('');
      const n = pin + d;
      setPin(n);
      if (n.length === PIN_LEN) void submit(n);
    },
    [busy, pin, submit],
  );

  // Physical keyboard works too.
  useEffect(() => {
    if (!picked) return;
    const onKey = (e: KeyboardEvent) => {
      if (/^\d$/.test(e.key)) press(e.key);
      else if (e.key === 'Backspace') setPin((p) => p.slice(0, -1));
      else if (e.key === 'Escape') backToList();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [picked, press]);

  const admins = (users ?? []).filter((u) => u.role === 'admin');
  const pickedDept = picked?.deptId ? board?.departments.find((d) => d.id === picked.deptId) : undefined;

  const logo = (
    <div className="flex items-center gap-3">
      <div className="bg-primary p-2.5 rounded-xl shadow-lg shadow-primary/30">
        <Wrench size={22} className="text-primary-foreground" />
      </div>
      <div>
        <h1 className="font-bold text-xl tracking-tight text-card-foreground">Job Tracker</h1>
        <p className="text-[10px] text-muted-foreground uppercase tracking-widest">J&F Machine Shop</p>
      </div>
    </div>
  );

  // ---------- PIN pad (both modes) ----------
  if (picked) {
    return (
      <div className="min-h-screen bg-background flex flex-col items-center justify-center px-4 py-8">
        <div className="mb-8">{logo}</div>
        <div className="w-full max-w-xs flex flex-col items-center">
          <button
            type="button"
            onClick={backToList}
            className="self-start flex items-center gap-1 text-sm text-muted-foreground hover:text-card-foreground mb-4"
          >
            <ArrowLeft size={16} /> Back
          </button>
          {pickedDept && (
            <span
              className="text-[11px] font-bold uppercase tracking-wider text-white px-2.5 py-1 rounded-md mb-2"
              style={{ backgroundColor: pickedDept.color }}
            >
              {pickedDept.name}
            </span>
          )}
          <p className="text-xl font-bold text-card-foreground">{picked.user.name}</p>
          <p className="text-xs text-muted-foreground mb-5">Enter your {PIN_LEN}-digit PIN</p>

          <div className="flex gap-3 mb-3" aria-label="PIN">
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

          <div className="grid grid-cols-3 gap-3 w-full">
            {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => press(d)}
                className="h-16 rounded-xl bg-card border border-border text-2xl font-bold text-card-foreground hover:bg-muted active:scale-95 transition"
              >
                {d}
              </button>
            ))}
            <span />
            <button
              type="button"
              onClick={() => press('0')}
              className="h-16 rounded-xl bg-card border border-border text-2xl font-bold text-card-foreground hover:bg-muted active:scale-95 transition"
            >
              0
            </button>
            <button
              type="button"
              onClick={() => setPin((p) => p.slice(0, -1))}
              className="h-16 rounded-xl text-muted-foreground hover:text-card-foreground flex items-center justify-center"
              aria-label="Delete"
            >
              <Delete size={24} />
            </button>
          </div>

          <label className="flex items-center gap-2 mt-6 text-sm text-muted-foreground cursor-pointer select-none">
            <input
              type="checkbox"
              checked={remember}
              onChange={(e) => setRemember(e.target.checked)}
              className="w-4 h-4 accent-[hsl(var(--primary))]"
            />
            Remember me on this device (30 days)
          </label>
          <p className="text-[11px] text-muted-foreground/70 mt-1 text-center">
            Leave it unchecked on shop computers — the session ends by itself after 12 hours.
          </p>
        </div>
      </div>
    );
  }

  // ---------- Admin names ----------
  if (mode === 'admin') {
    return (
      <div className="min-h-screen bg-background flex flex-col items-center justify-center px-4 py-8">
        <div className="mb-8">{logo}</div>
        <div className="w-full max-w-2xl">
          {users === null ? (
            <div className="flex justify-center py-12 text-muted-foreground">
              <Loader2 className="animate-spin" />
            </div>
          ) : (
            <section>
              <h2 className="flex items-center justify-center gap-2 text-xs font-semibold uppercase tracking-widest text-muted-foreground mb-3">
                <ShieldCheck size={14} /> Admin
              </h2>
              {admins.length === 0 ? (
                <p className="text-center text-muted-foreground">No users with a PIN yet.</p>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                  {admins.map((u) => (
                    <button
                      key={u.id}
                      type="button"
                      onClick={() => {
                        setPicked({ user: u });
                        setPin('');
                        setError('');
                      }}
                      className="h-16 rounded-xl bg-card border border-border hover:border-primary hover:bg-primary/10 text-card-foreground font-bold text-lg transition-colors"
                    >
                      {u.name}
                    </button>
                  ))}
                </div>
              )}
            </section>
          )}
          <div className="mt-10 flex justify-center">
            <button
              type="button"
              onClick={() => switchMode('floor')}
              className="flex items-center gap-1.5 text-xs text-muted-foreground/70 hover:text-card-foreground"
            >
              <ArrowLeft size={13} /> Shop board
            </button>
          </div>
        </div>
      </div>
    );
  }

  // ---------- Shop board (default) ----------
  return (
    <div
      className="min-h-screen flex flex-col text-white"
      style={{ background: `linear-gradient(180deg, ${JF_NAVY} 0%, ${JF_NAVY_DARK} 100%)` }}
    >
      {/* White top with the J&F logo and an orange rule, like the website. */}
      <header
        className="bg-white flex items-center justify-between gap-3 px-4 sm:px-6 py-3 border-b-4"
        style={{ borderColor: JF_ORANGE }}
      >
        <div className="flex items-center gap-4 min-w-0">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/jf-machine-shop-logo.png" alt="J&F Machine Shop" className="h-10 sm:h-12 w-auto" />
          <span
            className="hidden sm:inline text-sm font-black uppercase tracking-[0.2em]"
            style={{ color: JF_NAVY }}
          >
            Job Board
          </span>
        </div>
        <button
          type="button"
          onClick={() => switchMode('admin')}
          className="flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-slate-900"
        >
          <ShieldCheck size={13} /> Admin login
        </button>
      </header>

      <p className="px-4 sm:px-6 pt-4 text-sm font-semibold text-white/80">
        Tap your department and enter your PIN to start working.
      </p>

      {board === null ? (
        <div className="flex justify-center py-16 text-white/70">
          <Loader2 className="animate-spin" />
        </div>
      ) : board.departments.length === 0 ? (
        <p className="text-center text-white/70 py-16">No departments with machinists yet.</p>
      ) : (
        <main className="flex-1 p-4 sm:p-6 grid gap-4 content-start sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {board.departments.map((d) => {
            const jobs = board.jobs.filter((j) => j.departmentId === d.id);
            return (
              <button
                key={d.id}
                type="button"
                onClick={() => openDept(d)}
                className="group text-left rounded-2xl overflow-hidden flex flex-col border-[5px] transition hover:-translate-y-0.5 hover:brightness-110"
                style={{
                  backgroundColor: '#24485a',
                  // Thick frame in the department's own color so each area is
                  // clearly its own box. The thin light outline keeps dark
                  // colors (e.g. Night Shift navy) visible on the navy page.
                  borderColor: d.color,
                  boxShadow: `0 0 0 1px rgba(255,255,255,0.18), 0 0 22px color-mix(in srgb, ${d.color} 40%, transparent), 0 12px 24px rgba(0,0,0,0.35)`,
                }}
              >
                {/* Header in the department's own color so each area stands out. */}
                <div className="px-4 py-3 flex items-center gap-2" style={{ backgroundColor: d.color }}>
                  <span className="font-black uppercase tracking-wide text-white truncate drop-shadow-[0_1px_1px_rgba(0,0,0,0.45)]">
                    {d.name}
                  </span>
                  <span className="ml-auto text-xs font-black bg-white rounded-full px-2.5 py-0.5" style={{ color: JF_NAVY }}>
                    {jobs.length}
                  </span>
                </div>
                <p className="px-4 pt-2 text-[11px] font-semibold truncate" style={{ color: '#ffb59c' }}>
                  {d.people.map((p) => p.name).join(' · ')}
                </p>

                <div className="flex-1 px-3 py-3 space-y-1.5 max-h-72 overflow-y-auto">
                  {jobs.length === 0 ? (
                    <p className="text-xs text-white/50 text-center py-4">No jobs</p>
                  ) : (
                    jobs.map((j) => (
                      <div
                        key={j.id}
                        className={`rounded-lg px-2.5 py-1.5 bg-white/[0.07] border ${j.inProgress ? 'progress-flash running-light border-orange-500/60' : 'border-white/5'}`}
                      >
                        <div className="flex items-center gap-2">
                          <span className={`w-1.5 h-4 rounded-full ${priorityColors[j.priority] || priorityColors[3]}`} />
                          <span className="font-bold text-sm text-white">{j.jobNumber ? `#${j.jobNumber}` : j.name}</span>
                          {j.inProgress && <Flame size={13} className="text-orange-400" />}
                          {String(j.quantity ?? '').trim() && (
                            <span className="text-[10px] font-bold uppercase tracking-wide rounded bg-sky-400/20 text-sky-200 px-1.5 py-0.5">
                              Qty {String(j.quantity).replace(/\s*pcs?\.?$/i, '')} pcs
                            </span>
                          )}
                          <span className="ml-auto">
                            <DueTag due={j.dueDate} />
                          </span>
                        </div>
                        <div className="flex items-center gap-2 text-[11px] text-white/60 pl-3.5">
                          <span className="truncate">{j.name}</span>
                          {j.assignedTo && <span className="ml-auto flex-shrink-0">👷 {j.assignedTo}</span>}
                        </div>
                        {j.inProgress && <InProgressTicker className="mt-1" />}
                      </div>
                    ))
                  )}
                </div>

                {/* Button in the department's own color, matching its header. */}
                <div
                  className="m-3 mt-0 py-2.5 rounded-md flex items-center justify-center gap-2 text-sm font-black uppercase tracking-[0.15em] text-white shadow-md transition-[filter] group-hover:brightness-110"
                  style={{ backgroundColor: d.color }}
                >
                  <LogIn size={16} />
                  <span className="drop-shadow-[0_1px_1px_rgba(0,0,0,0.45)]">Enter</span>
                </div>
              </button>
            );
          })}
        </main>
      )}

      {choosing && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4" onClick={() => setChoosing(null)}>
          <div className="bg-card w-full max-w-sm rounded-2xl border border-border p-5" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-1">
              <span
                className="text-[11px] font-bold uppercase tracking-wider text-white px-2.5 py-1 rounded-md"
                style={{ backgroundColor: choosing.color }}
              >
                {choosing.name}
              </span>
              <button type="button" onClick={() => setChoosing(null)} className="text-muted-foreground hover:text-card-foreground" aria-label="Close">
                <X size={20} />
              </button>
            </div>
            <p className="text-lg font-bold text-card-foreground mt-3 mb-3">Who are you?</p>
            <div className="grid grid-cols-2 gap-3">
              {choosing.people.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    setPicked({ user: p, deptId: choosing.id });
                    setChoosing(null);
                  }}
                  className="h-14 rounded-xl bg-muted/40 border border-border hover:border-primary hover:bg-primary/10 text-card-foreground font-bold text-lg transition-colors"
                >
                  {p.name}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
