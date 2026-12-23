'use client';

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import dynamic from 'next/dynamic';
import {
  DndContext,
  DragEndEvent,
  DragOverlay,
  DragStartEvent,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
  closestCorners,
  DragOverEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { LayoutGrid, List, Plus, Loader2, Wrench, Search, X, LayoutDashboard, ScanLine, Users, HardHat, LogOut, LogIn, AlertTriangle, Truck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { toast } from '@/hooks/use-toast';
import { assignmentForDept } from '@/lib/dept-assignments';
import type { Job, Department, Employee, CreateJobInput, UpdateJobInput, ExtraPart, CreateExtraPartInput, Fixture, CreateFixtureInput, Gage, CreateGageInput } from '@/types';
import {
  KanbanColumn,
  JobFormModal,
  JobEditModal,
  HistoryModal,
  AssignModal,
  JobsTable,
  MoveToAnyDeptModal,
  AssistantPanel,
  ExtraPartsTable,
  ExtraPartFormModal,
  PrintInventoryButton,
  FixturesTable,
  FixtureFormModal,
  GagesTable,
  GageFormModal,
  QrScannerModal,
  DashboardView,
  UsersModal,
  AccessHistoryView,
  AccessHistorySearch,
} from '@/components/job-tracker';
import { toolingForJob } from '@/lib/tooling-match';
import { EXTRA_PARTS_LIST, FIXTURES_LIST, extraPartItem, fixtureItem } from '@/lib/inventory-print';
import { PurchaseOrdersView } from '@/components/job-tracker/po/purchase-orders-view';
import { MaterialsView } from '@/components/job-tracker/materials-view';

// Dynamic import to avoid SSR issues with pdfjs-dist
const PdfViewerModal = dynamic(
  () => import('@/components/job-tracker/pdf-viewer-modal').then((mod) => mod.PdfViewerModal),
  { ssr: false }
);

import {
  visibleDepartments,
  MOVE_ONLY_DEPARTMENT_NAMES,
  NO_MOVE_DEPARTMENT_NAMES,
  COMPLETE_TARGET_OVERRIDES,
  COMPLETE_CHOICE_OVERRIDES,
} from "@/lib/dept-flow";

// The Kanban view is hidden for now; set to true to show its tab again.
const SHOW_KANBAN = false;

export default function Home() {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  // Every department, including the ones hidden from the board — used to name
  // departments in job history entries and reports.
  const [allDepartments, setAllDepartments] = useState<Department[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [viewMode, setViewMode] = useState<'kanban' | 'table' | 'dashboard'>('dashboard');
  // Sub-tab inside the Table view: live jobs vs. already-shipped jobs.
  const [tableTab, setTableTab] = useState<'active' | 'shipped' | 'deviations' | 'extra-parts' | 'fixtures' | 'gages' | 'materials' | 'access-history' | 'pos'>('active');
  // Materials in stock (the Material tab reports it once it has loaded).
  const [materialCount, setMaterialCount] = useState<number | null>(null);
  // A material to open on the Material tab (from a scanned label QR / ?material=).
  const [openMaterial, setOpenMaterial] = useState<string | null>(null);
  // Purchase Orders tab: reload key (bumped by the live sync), POs still out,
  // and a PO to open (deep link ?po=57258).
  const [poRefreshKey, setPoRefreshKey] = useState(0);
  const [activePoCount, setActivePoCount] = useState<number | null>(null);
  const [openPo, setOpenPo] = useState<string | null>(null);

  // Extra Parts inventory (leftover stocked pieces).
  const [extraParts, setExtraParts] = useState<ExtraPart[]>([]);
  // null = closed, {} = new entry, ExtraPart = editing.
  const [editingExtraPart, setEditingExtraPart] = useState<ExtraPart | Record<string, never> | null>(null);
  // The Extra Parts tab lists only what's in stock (active); this shows the
  // ones already taken out too.
  const [showOutOfStock, setShowOutOfStock] = useState(false);
  // Fixtures kept for shipped jobs (same flow as Extra Parts).
  const [fixtures, setFixtures] = useState<Fixture[]>([]);
  // null = closed, {} = new entry, Fixture = editing.
  const [editingFixture, setEditingFixture] = useState<Fixture | Record<string, never> | null>(null);
  // Gages kept for jobs (same flow and fields as Fixtures).
  const [gages, setGages] = useState<Gage[]>([]);
  // null = closed, {} = new entry, Gage = editing.
  const [editingGage, setEditingGage] = useState<Gage | Record<string, never> | null>(null);
  // In-app QR reader (inventory): scanning an Extra Part / Fixture label
  // opens that record in edit mode.
  const [isScanning, setIsScanning] = useState(false);
  // PIN login: who is signed in, and the admin Usuarios screen.
  const [me, setMe] = useState<{ authEnabled: boolean; user: { name: string; role: string } | null } | null>(null);
  const [showUsers, setShowUsers] = useState(false);
  useEffect(() => {
    fetch('/api/auth/me', { cache: 'no-store' })
      .then((r) => r.json())
      .then((m) => {
        // Session over (12h shift ended) while login is enforced: straight to
        // the PIN screen, before the board tries to load anything.
        if (m?.authEnabled && !m.user) {
          window.location.replace('/login?as=admin');
          return;
        }
        setMe(m);
      })
      .catch(() => setMe(null));
  }, []);
  const logout = async () => {
    await fetch('/api/auth/logout', { method: 'POST' });
    window.location.href = '/login?as=admin';
  };
  const [searchQuery, setSearchQuery] = useState('');
  const [refreshingSearch, setRefreshingSearch] = useState(false);
  // Search box of the Table > Historial (Access archive) tab.
  const [historyQuery, setHistoryQuery] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [isAddingJob, setIsAddingJob] = useState(false);
  const [editingJob, setEditingJob] = useState<Job | null>(null);
  const [historyJob, setHistoryJob] = useState<Job | null>(null);
  const [activeJob, setActiveJob] = useState<Job | null>(null);
  const [pdfJob, setPdfJob] = useState<Job | null>(null);

  // Assign modal state
  const [movingJob, setMovingJob] = useState<Job | null>(null);
  const [targetDepartment, setTargetDepartment] = useState<Department | null>(null);

  // Complete-with-choice state: when a column offers 2+ targets on Complete
  // (e.g. Lathe Inspection → Mill / Karina) we ask the operator which one first.
  const [choiceJob, setChoiceJob] = useState<Job | null>(null);
  const [choiceTargets, setChoiceTargets] = useState<Department[]>([]);
  const [choiceNotes, setChoiceNotes] = useState('');

  // Move to any department modal state
  const [moveToAnyJob, setMoveToAnyJob] = useState<Job | null>(null);
  const [shipJob, setShipJob] = useState<Job | null>(null);

  // Sensors for drag and drop.
  // Desktop (mouse): a tiny 3px move starts a drag — snappy.
  // Mobile (touch): require a 250ms press-and-hold before a drag starts, so a
  // quick horizontal swipe scrolls the board instead of accidentally grabbing
  // a card. Pairs with the mobile move-confirmation in handleDragEnd.
  const sensors = useSensors(
    useSensor(MouseSensor, {
      activationConstraint: {
        distance: 3,
      },
    }),
    useSensor(TouchSensor, {
      activationConstraint: {
        delay: 250,
        tolerance: 8,
      },
    })
  );

  // Search: case-insensitive substring match across every job field,
  // including the details hidden on each card (customer, line, qty, due date),
  // the notes block, and every note in the job's history (PDF annotations
  // and notes added when moving between stages).
  const filteredJobs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return jobs;
    const deptName = (id: string) =>
      departments.find((d) => d.id === id)?.name ?? '';
    return jobs.filter((j) => {
      // All history notes joined so any annotation is searchable too.
      const historyNotes = (j.history ?? [])
        .map((h) => h.notes ?? '')
        .join(' ');
      const fields = [
        j.jobNumber,
        j.name,
        j.poNumber,
        j.dwgNumber,
        j.partNumber,
        j.title,
        j.customer,
        j.line,
        j.quantity,
        j.dueDate,
        j.assignedTo,
        j.notes,
        j.outService,
        j.deviation,
        historyNotes,
        // Column/department name, so e.g. "blue pallet" finds its jobs.
        deptName(j.departmentId),
      ];
      return fields.some((f) => (f ?? '').toLowerCase().includes(q));
    });
  }, [jobs, searchQuery, departments]);

  // The "shipped" stage is the final READY TO SHIP department. Jobs sitting
  // there are considered shipped and are split out of the active table into
  // the Enviados sub-tab automatically.
  const shippedDeptId = useMemo(
    () =>
      departments.find((d) => d.name.trim().toUpperCase() === 'READY TO SHIP')?.id ?? null,
    [departments]
  );

  // A job with a pending deviation is pulled out of the active/shipped lists
  // into its own Deviations list until it's accepted or rejected.
  const isPendingDeviation = (j: Job) => j.deviationStatus === 'pending';

  // A shipped (sent) job leaves the Kanban board and lives in the Enviados
  // (Shipped) list. Karina ships it from the READY TO SHIP column.
  const isShipped = (j: Job) => j.shipped === true;

  const deviationTableJobs = useMemo(
    () => filteredJobs.filter((j) => isPendingDeviation(j) && !isShipped(j)),
    [filteredJobs]
  );

  const activeTableJobs = useMemo(
    () =>
      filteredJobs.filter(
        (j) => !isShipped(j) && !isPendingDeviation(j)
      ),
    [filteredJobs]
  );

  const shippedTableJobs = useMemo(
    () => filteredJobs.filter((j) => isShipped(j)),
    [filteredJobs]
  );

  // Extra parts filter: matches the global search across all the identifying
  // text fields so the same search box works for jobs *and* extras.
  const filteredExtraParts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const base = showOutOfStock ? extraParts : extraParts.filter((p) => p.active);
    if (!q) return base;
    return base.filter((p) =>
      [
        p.jobNumber,
        p.dwgNumber,
        p.partNumber,
        p.poNumber,
        p.company,
        p.name,
        p.place,
        p.heatNumber,
        p.employeeName,
        p.partNotes,
      ]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q))
    );
  }, [extraParts, searchQuery, showOutOfStock]);

  // Fixtures filter: same global search box (Part#, DWG#, JOB#, ...).
  const filteredFixtures = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return fixtures;
    return fixtures.filter((f) =>
      [f.jobNumber, f.dwgNumber, f.partNumber, f.company, f.name, f.place, f.employeeName, f.notes]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q))
    );
  }, [fixtures, searchQuery]);

  // Gages filter: same global search box (Part#, DWG#, JOB#, ...).
  const filteredGages = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return gages;
    return gages.filter((g) =>
      [g.jobNumber, g.dwgNumber, g.partNumber, g.company, g.name, g.place, g.employeeName, g.notes, g.loanedBy]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q))
    );
  }, [gages, searchQuery]);

  // Active table: fixtures / gages on hand for each job's part (by JOB#,
  // DWG# or Part#, ignoring REV). Computed once per data change.
  const toolingByJob = useMemo(() => {
    const map = new Map<string, { fixtures: Fixture[]; gages: Gage[] }>();
    for (const j of jobs) map.set(j.id, toolingForJob(j, fixtures, gages));
    return map;
  }, [jobs, fixtures, gages]);
  const getTooling = useCallback(
    (job: Job) => toolingByJob.get(job.id) ?? { fixtures: [], gages: [] },
    [toolingByJob]
  );

  // Open a fixture / gage record on its own tab (from the job's blinking
  // button, or from the cross-link inside the other form).
  const openFixture = useCallback((f: Fixture) => {
    setEditingGage(null);
    setTableTab('fixtures');
    setEditingFixture(f);
  }, []);
  const openGage = useCallback((g: Gage) => {
    setEditingFixture(null);
    setTableTab('gages');
    setEditingGage(g);
  }, []);

  // For Kanban: when searching, pull every column that has a match to the
  // front (far left) so the result is easy to spot without scrolling. A column
  // matches if it holds a matching job (e.g. a JOB#) or its own name matches.
  const displayDepartments = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return departments;
    const matchDeptIds = new Set(
      filteredJobs.filter((j) => j.shipped !== true).map((j) => j.departmentId)
    );
    const isMatch = (d: Department) =>
      matchDeptIds.has(d.id) || d.name.toLowerCase().includes(q);
    const matches = departments.filter(isMatch);
    if (matches.length === 0) return departments;
    const rest = departments.filter((d) => !isMatch(d));
    return [...matches, ...rest];
  }, [departments, searchQuery, filteredJobs]);

  // Fetch initial data
  // A 401/403 means the session expired (or a machinist landed here): go to the
  // login / floor screen instead of feeding the error object to the board,
  // which would crash the whole page (".filter is not a function").
  const redirectIfLoggedOut = (responses: Response[]) => {
    if (responses.some((r) => r.status === 401)) {
      window.location.replace('/login?as=admin');
      return true;
    }
    if (responses.some((r) => r.status === 403)) {
      window.location.href = '/floor';
      return true;
    }
    return false;
  };
  const arr = <T,>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
  const fetchData = useCallback(async () => {
    try {
      await fetch('/api/seed');

      const [jobsRes, deptsRes, employeesRes, extraPartsRes, fixturesRes, gagesRes] = await Promise.all([
        fetch('/api/jobs'),
        fetch('/api/departments'),
        fetch('/api/employees'),
        fetch('/api/extra-parts'),
        fetch('/api/fixtures'),
        fetch('/api/gages'),
      ]);
      if (redirectIfLoggedOut([jobsRes, deptsRes, employeesRes, extraPartsRes, fixturesRes, gagesRes])) return;

      const jobsData = await jobsRes.json();
      const deptsData = await deptsRes.json();
      const employeesData = await employeesRes.json();
      const extraPartsData = await extraPartsRes.json();
      const fixturesData = await fixturesRes.json().catch(() => []);
      const gagesData = await gagesRes.json().catch(() => []);

      setJobs(arr<Job>(jobsData));
      setAllDepartments(Array.isArray(deptsData) ? deptsData : []);
      setDepartments(visibleDepartments(arr<Department>(deptsData)));
      setEmployees(arr<Employee>(employeesData));
      setExtraParts(Array.isArray(extraPartsData) ? extraPartsData : []);
      setFixtures(Array.isArray(fixturesData) ? fixturesData : []);
      setGages(Array.isArray(gagesData) ? gagesData : []);
    } catch (error) {
      console.error('Error fetching data:', error);
      toast({
        title: 'Error',
        description: 'Could not load data',
        variant: 'destructive',
      });
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  // Background refresh — keeps every user's screen in sync.
  // Since multiple people use the board at once, we re-pull jobs, departments,
  // employees and extra parts every 15 seconds. That way a change one person
  // saves (moving a job, editing, shipping, etc.) shows up on everyone else's
  // screen within 15s without them having to reload the page.
  //
  // Unlike the initial fetchData, this one skips the /api/seed call, shows no
  // loading spinner, and stays silent on a transient error (the next tick
  // retries) so the sync is invisible and never flashes the UI.
  const refreshData = useCallback(async () => {
    try {
      const [jobsRes, deptsRes, employeesRes, extraPartsRes, fixturesRes, gagesRes] = await Promise.all([
        fetch('/api/jobs'),
        fetch('/api/departments'),
        fetch('/api/employees'),
        fetch('/api/extra-parts'),
        fetch('/api/fixtures'),
        fetch('/api/gages'),
      ]);
      if (redirectIfLoggedOut([jobsRes, deptsRes, employeesRes, extraPartsRes, fixturesRes, gagesRes])) return;

      const [jobsData, deptsData, employeesData, extraPartsData, fixturesData, gagesData] = await Promise.all([
        jobsRes.json(),
        deptsRes.json(),
        employeesRes.json(),
        extraPartsRes.json(),
        fixturesRes.json().catch(() => []),
        gagesRes.json().catch(() => []),
      ]);

      setJobs(arr<Job>(jobsData));
      setAllDepartments(Array.isArray(deptsData) ? deptsData : []);
      setDepartments(visibleDepartments(arr<Department>(deptsData)));
      setEmployees(arr<Employee>(employeesData));
      setExtraParts(Array.isArray(extraPartsData) ? extraPartsData : []);
      setFixtures(Array.isArray(fixturesData) ? fixturesData : []);
      setGages(Array.isArray(gagesData) ? gagesData : []);
      setPoRefreshKey((k) => k + 1);
    } catch (error) {
      // Silent: a dropped poll shouldn't spam toasts — the next tick retries.
      console.error('Error refreshing data:', error);
    }
  }, []);

  // Mirror the currently-dragged job into a ref so the polling loop can read it
  // without re-creating the interval on every drag.
  const activeJobRef = useRef<Job | null>(null);
  useEffect(() => {
    activeJobRef.current = activeJob;
  }, [activeJob]);

  // Real-time sync. Every LIVE_POLL_MS the board asks /api/live for a tiny
  // fingerprint of the data (kept up to date on the server by a Firestore
  // listener). When it changes — anyone moved, edited, created, shipped or
  // deleted something on any screen — the board reloads right away, so the
  // Kanban and the Dashboard stay current on every computer within a few
  // seconds. A full refresh still runs every SAFETY_REFRESH_MS as a backstop.
  useEffect(() => {
    const LIVE_POLL_MS = 3000;
    const SAFETY_REFRESH_MS = 60000;
    const FALLBACK_REFRESH_MS = 15000; // if the live endpoint is unavailable
    let lastVersion: string | null | undefined; // undefined = not read yet
    let lastFull = Date.now();
    let busy = false;
    let stopped = false;

    const fullRefresh = async () => {
      lastFull = Date.now();
      await refreshData();
    };

    const tick = async () => {
      if (busy || stopped) return;
      // Hidden tab: don't spend requests; we catch up when it's shown again.
      if (document.visibilityState === 'hidden') return;
      // Don't yank the board out from under someone mid-drag — a refresh while
      // they're moving a card would replace the job list and cancel the drag.
      // lastVersion isn't updated, so the change is picked up after the drop.
      if (activeJobRef.current) return;
      busy = true;
      try {
        let v: string | null = null;
        try {
          const res = await fetch('/api/live', { cache: 'no-store' });
          // Session expired while the board sat open (e.g. overnight).
          if (res.status === 401) {
            stopped = true;
            window.location.replace('/login?as=admin');
            return;
          }
          if (res.ok) v = (await res.json()).v ?? null;
        } catch {
          v = null;
        }
        if (stopped || activeJobRef.current) return;

        if (v === null) {
          // Live check unavailable — fall back to plain periodic refresh.
          if (Date.now() - lastFull >= FALLBACK_REFRESH_MS) await fullRefresh();
        } else if (lastVersion !== undefined && v !== lastVersion) {
          await fullRefresh();
        } else if (Date.now() - lastFull >= SAFETY_REFRESH_MS) {
          await fullRefresh();
        }
        lastVersion = v;
      } finally {
        busy = false;
      }
    };

    // Coming back to the tab/window: refresh immediately.
    const onVisible = () => {
      if (document.visibilityState === 'visible' && !activeJobRef.current) {
        void fullRefresh();
      }
    };

    void tick();
    const intervalId = setInterval(() => void tick(), LIVE_POLL_MS);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => {
      stopped = true;
      clearInterval(intervalId);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
    };
  }, [refreshData]);

  // Deep link to a Purchase Order (?po=57258): open the POs tab with it.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const po = params.get('po');
    if (!po) return;
    setViewMode('table');
    setTableTab('pos');
    setOpenPo(po);
    params.delete('po');
    const qs = params.toString();
    window.history.replaceState(null, '', `${window.location.pathname}${qs ? `?${qs}` : ''}`);
  }, []);

  // Deep link from a scanned Extra Part QR code (?extraPart=<id>): jump to the
  // Table view's Extra Parts tab and pop that record open in edit mode so it
  // can be pulled from inventory. Runs once the extra parts have loaded; the
  // URL param is then cleared so a refresh doesn't reopen it.
  useEffect(() => {
    if (isLoading || !extraParts.length) return;
    const params = new URLSearchParams(window.location.search);
    const id = params.get('extraPart');
    if (!id) return;
    const part = extraParts.find((p) => p.id === id);
    if (part) {
      setViewMode('table');
      setTableTab('extra-parts');
      setEditingExtraPart(part);
    }
    // Strip the param so it doesn't retrigger on re-render/refresh.
    params.delete('extraPart');
    const qs = params.toString();
    window.history.replaceState(null, '', `${window.location.pathname}${qs ? `?${qs}` : ''}`);
  }, [isLoading, extraParts]);

  // In-app QR scanner result. Labels encode `<origin>/?extraPart=<id>` or
  // `<origin>/?fixture=<id>`; open that record in edit mode on its tab. If it
  // isn't in the loaded list yet (just created on another device), fetch it.
  const openRecordFromQr = async (text: string) => {
    let params: URLSearchParams;
    try {
      params = new URL(text, window.location.origin).searchParams;
    } catch {
      params = new URLSearchParams();
    }
    const partId = params.get('extraPart');
    const fixtureId = params.get('fixture');
    const gageId = params.get('gage');
    // A material label: its link, or just its number ("1686", "MAT-1686").
    const bareMaterial = text.trim().match(/^MAT[-\s#]*(\d+)$/i) ?? text.trim().match(/^(\d+)$/);
    const materialId = params.get('material') ?? bareMaterial?.[1] ?? null;

    const fetchOne = async <T,>(url: string): Promise<T | null> => {
      try {
        const res = await fetch(url);
        return res.ok ? ((await res.json()) as T) : null;
      } catch {
        return null;
      }
    };

    if (materialId) {
      setViewMode('table');
      setTableTab('materials');
      setEditingExtraPart(null);
      setEditingFixture(null);
      setEditingGage(null);
      setOpenMaterial(materialId);
      return;
    }
    if (partId) {
      const part =
        extraParts.find((p) => p.id === partId) ??
        (await fetchOne<ExtraPart>(`/api/extra-parts/${encodeURIComponent(partId)}`));
      if (part) {
        setViewMode('table');
        setTableTab('extra-parts');
        setEditingFixture(null);
        setEditingGage(null);
        setEditingExtraPart(part);
        return;
      }
    } else if (fixtureId) {
      const fx =
        fixtures.find((f) => f.id === fixtureId) ??
        (await fetchOne<Fixture>(`/api/fixtures/${encodeURIComponent(fixtureId)}`));
      if (fx) {
        setViewMode('table');
        setTableTab('fixtures');
        setEditingExtraPart(null);
        setEditingGage(null);
        setEditingFixture(fx);
        return;
      }
    } else if (gageId) {
      const gg =
        gages.find((g) => g.id === gageId) ??
        (await fetchOne<Gage>(`/api/gages/${encodeURIComponent(gageId)}`));
      if (gg) {
        setViewMode('table');
        setTableTab('gages');
        setEditingExtraPart(null);
        setEditingFixture(null);
        setEditingGage(gg);
        return;
      }
    }

    toast({
      title: 'QR no reconocido',
      description:
        partId || fixtureId || gageId
          ? 'No se encontró ese registro (¿lo borraron?).'
          : `Ese QR no es de una etiqueta de Extra Part, Fixture, Gage o Material. Leyó: "${text.trim().slice(0, 120)}"`,
      variant: 'destructive',
    });
  };

  // Deep link from a scanned Fixture QR code (?fixture=<id>), same as above.
  useEffect(() => {
    if (isLoading || !fixtures.length) return;
    const params = new URLSearchParams(window.location.search);
    const id = params.get('fixture');
    if (!id) return;
    const fx = fixtures.find((f) => f.id === id);
    if (fx) {
      setViewMode('table');
      setTableTab('fixtures');
      setEditingFixture(fx);
    }
    params.delete('fixture');
    const qs = params.toString();
    window.history.replaceState(null, '', `${window.location.pathname}${qs ? `?${qs}` : ''}`);
  }, [isLoading, fixtures]);

  // Deep link from a scanned Material label (?material=<number>): open it to edit.
  useEffect(() => {
    if (isLoading) return;
    const params = new URLSearchParams(window.location.search);
    const id = params.get('material');
    if (!id) return;
    setViewMode('table');
    setTableTab('materials');
    setOpenMaterial(id);
    params.delete('material');
    const qs = params.toString();
    window.history.replaceState(null, '', `${window.location.pathname}${qs ? `?${qs}` : ''}`);
  }, [isLoading]);

  // Deep link from a scanned Gage QR code (?gage=<id>), same as above.
  useEffect(() => {
    if (isLoading || !gages.length) return;
    const params = new URLSearchParams(window.location.search);
    const id = params.get('gage');
    if (!id) return;
    const gg = gages.find((g) => g.id === id);
    if (gg) {
      setViewMode('table');
      setTableTab('gages');
      setEditingGage(gg);
    }
    params.delete('gage');
    const qs = params.toString();
    window.history.replaceState(null, '', `${window.location.pathname}${qs ? `?${qs}` : ''}`);
  }, [isLoading, gages]);

  // The dragged job's original department, captured at drag start (before
  // handleDragOver optimistically mutates state) so a cancelled move can be
  // reverted cleanly on mobile.
  const dragOriginRef = useRef<string | null>(null);

  // True on phone-sized screens (matches the `sm` breakpoint used elsewhere).
  const isMobile = () =>
    typeof window !== 'undefined' && window.matchMedia('(max-width: 640px)').matches;

  // Drag handlers
  const handleDragStart = (event: DragStartEvent) => {
    const { active } = event;
    const job = jobs.find((j) => j.id === active.id);
    if (job) {
      dragOriginRef.current = job.departmentId;
      setActiveJob(job);
    }
  };

  const handleDragOver = (event: DragOverEvent) => {
    const { active, over } = event;
    if (!over) return;

    const activeId = active.id as string;
    const overId = over.id as string;

    // Find the active job
    const activeJob = jobs.find((j) => j.id === activeId);
    if (!activeJob) return;

    // Check if we're over another job
    const overJob = jobs.find((j) => j.id === overId);
    
    if (overJob) {
      // We're hovering over another job
      if (activeJob.departmentId !== overJob.departmentId) {
        // Moving to a different department - update optimistically
        setJobs((prev) => {
          const updated = prev.map((j) =>
            j.id === activeId ? { ...j, departmentId: overJob.departmentId } : j
          );
          return updated;
        });
      }
    } else {
      // Check if we're over a department (column)
      const overDept = departments.find((d) => d.id === overId);
      if (overDept && activeJob.departmentId !== overDept.id) {
        // Moving to an empty column
        setJobs((prev) => {
          const updated = prev.map((j) =>
            j.id === activeId ? { ...j, departmentId: overDept.id } : j
          );
          return updated;
        });
      }
    }
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    setActiveJob(null);

    // The column the card actually started in (captured at drag start, before
    // handleDragOver optimistically moved it). This is the reliable source of
    // truth for whether the card really changed columns.
    const origin = dragOriginRef.current;

    // Dropped outside any column: undo the optimistic move from
    // handleDragOver so the card doesn't sit (unsaved) in the wrong column.
    if (!over) {
      revertDragPreview(active.id as string);
      return;
    }

    const activeId = active.id as string;
    const overId = over.id as string;

    // Find the active job
    const activeJob = jobs.find((j) => j.id === activeId);
    if (!activeJob) return;

    // Resolve the destination department: the column dropped on, or the
    // department of the job we dropped on top of.
    const overJob = jobs.find((j) => j.id === overId);
    const targetDept = overJob
      ? departments.find((d) => d.id === overJob.departmentId)
      : departments.find((d) => d.id === overId);
    if (!targetDept) return;

    // Cross-column move: persist it so it sticks. Previously this only updated
    // local state (or popped a modal), so the drag never reached the backend
    // and the 15s background refresh snapped the card back to its old column.
    if (origin && targetDept.id !== origin) {
      if (!confirmMobileMove(activeJob, targetDept)) return;
      // Areas where the person is picked (Night Shift -> Aldo/Francisco): open
      // the move dialog so it asks who. Mill lands unassigned (the machinist
      // takes it on the floor screen with their PIN).
      if (assignmentForDept(targetDept.name)?.kind === 'choice') {
        revertDragPreview(activeJob.id);
        setMovingJob(activeJob);
        setTargetDepartment(targetDept);
        return;
      }
      void moveJobTo(activeJob, targetDept, activeJob.assignedTo ?? '', '');
      return;
    }

    // Same column: reorder and persist so the new position is saved (was
    // local-only before, so it snapped back on the next background refresh).
    // Sort the column the same way the board shows it (priority, then order) so
    // the drop index matches what the operator sees.
    if (overJob) {
      const sorted = jobs
        .filter((j) => j.departmentId === activeJob.departmentId)
        .sort(
          (a, b) =>
            (a.priority ?? 3) - (b.priority ?? 3) ||
            (a.order ?? 0) - (b.order ?? 0)
        );
      const oldIndex = sorted.findIndex((j) => j.id === activeId);
      const newIndex = sorted.findIndex((j) => j.id === overId);
      if (oldIndex === -1 || newIndex === -1 || oldIndex === newIndex) return;

      const moved = arrayMove(sorted, oldIndex, newIndex);

      // The column sorts by priority first, so a card dropped above a
      // higher-priority card would snap back. Take on the priority of the new
      // neighbours instead (e.g. last P3 dragged to the top under P1 → P1),
      // so the card stays exactly where it was dropped.
      const above = moved[newIndex - 1];
      const below = moved[newIndex + 1];
      let newPriority = activeJob.priority ?? 3;
      if (above && newPriority < (above.priority ?? 3)) newPriority = above.priority ?? 3;
      if (below && newPriority > (below.priority ?? 3)) newPriority = below.priority ?? 3;

      const reordered = moved.map((j, idx) => ({
        ...j,
        order: idx,
        ...(j.id === activeId ? { priority: newPriority } : {}),
      }));

      // Optimistic local update, then persist to the backend.
      setJobs((prev) => prev.map((j) => reordered.find((r) => r.id === j.id) ?? j));
      void persistDeptOrder(
        activeId,
        activeJob.departmentId,
        reordered.map((j) => j.id),
        newPriority !== (activeJob.priority ?? 3) ? newPriority : undefined
      );
    }
  };

  // Put a dragged card back in the column it started from (local only).
  const revertDragPreview = (jobId: string) => {
    const origin = dragOriginRef.current;
    if (!origin) return;
    setJobs((prev) =>
      prev.map((j) => (j.id === jobId && j.departmentId !== origin ? { ...j, departmentId: origin } : j))
    );
  };

  // Drag cancelled (Esc, lost pointer...): clear the drag so the live sync
  // resumes, and undo any optimistic column change.
  const handleDragCancel = (event: { active: { id: string | number } }) => {
    setActiveJob(null);
    revertDragPreview(event.active.id as string);
  };

  // On mobile, ask before committing a cross-column move (easy to trigger by
  // accident). Returns false (and reverts the optimistic move back to the
  // job's original column) if the user declines. Desktop always returns true
  // since the AssignModal already serves as the confirmation there.
  const confirmMobileMove = (job: Job, targetDept: Department): boolean => {
    if (!isMobile()) return true;
    if (window.confirm(`¿Mover "${job.title}" a ${targetDept.name}?`)) return true;
    const origin = dragOriginRef.current;
    if (origin) {
      setJobs((prev) =>
        prev.map((j) => (j.id === job.id ? { ...j, departmentId: origin } : j))
      );
    }
    return false;
  };

  // Job actions
  // Returns true when the job was created, false otherwise (e.g. duplicate
  // JOB#). The form modal uses this to stay open on failure.
  const handleCreateJob = async (data: CreateJobInput): Promise<boolean> => {
    // Quick local check against jobs already loaded — instant feedback.
    const jobNumber = (data.jobNumber ?? '').trim();
    if (jobNumber) {
      const dup = jobs.find(
        (j) => (j.jobNumber ?? '').trim().toLowerCase() === jobNumber.toLowerCase()
      );
      if (dup) {
        // Say where it is: jobs with a pending deviation or already shipped
        // aren't on the board, so it otherwise looks like it doesn't exist.
        const where = dup.shipped
          ? 'Tabla → Shipped'
          : dup.deviationStatus === 'pending'
          ? 'Tabla → Deviations (pending deviation)'
          : departments.find((d) => d.id === dup.departmentId)?.name ?? 'the board';
        toast({
          title: 'Duplicate JOB#',
          description: `JOB# ${jobNumber} already exists — it's in ${where}. Use a different work number.`,
          variant: 'destructive',
        });
        return false;
      }
    }

    try {
      const res = await fetch('/api/jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        toast({
          title: res.status === 409 ? 'Duplicate JOB#' : 'Error',
          description: err.message || 'Could not create job',
          variant: 'destructive',
        });
        return false;
      }

      const newJob = await res.json();
      setJobs((prev) => [newJob, ...prev]);
      toast({
        title: 'Success',
        description: 'Job created successfully',
      });
      return true;
    } catch (error) {
      console.error('Error creating job:', error);
      toast({
        title: 'Error',
        description: 'Could not create job',
        variant: 'destructive',
      });
      return false;
    }
  };

  // Edit an existing job (quantities, due date, etc.). Returns true on
  // success; false (e.g. duplicate JOB#) keeps the edit modal open.
  const handleUpdateJob = async (jobId: string, data: UpdateJobInput): Promise<boolean> => {
    // Block changing JOB# to one that another job already uses.
    const jobNumber = (data.jobNumber ?? '').trim();
    if (jobNumber) {
      const dup = jobs.find(
        (j) =>
          j.id !== jobId &&
          (j.jobNumber ?? '').trim().toLowerCase() === jobNumber.toLowerCase()
      );
      if (dup) {
        toast({
          title: 'Duplicate JOB#',
          description: `JOB# ${jobNumber} already exists. Use a different work number.`,
          variant: 'destructive',
        });
        return false;
      }
    }

    try {
      const res = await fetch(`/api/jobs/${jobId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        toast({
          title: res.status === 409 ? 'Duplicate JOB#' : 'Error',
          description: err.message || 'Could not update job',
          variant: 'destructive',
        });
        return false;
      }

      const updatedJob = await res.json();
      setJobs((prev) => prev.map((j) => (j.id === updatedJob.id ? updatedJob : j)));
      toast({
        title: 'Success',
        description: 'Job updated successfully',
      });
      return true;
    } catch (error) {
      console.error('Error updating job:', error);
      toast({
        title: 'Error',
        description: 'Could not update job',
        variant: 'destructive',
      });
      return false;
    }
  };

  // Merge the legacy single attachment + the attachments array into one list.
  const mergeAttachments = (job: Job): Array<{ url: string; name: string }> => {
    const list = [...(job.attachments ?? [])];
    if (job.attachmentUrl) {
      list.unshift({ url: job.attachmentUrl, name: job.attachmentName || 'Attachment' });
    }
    return list;
  };

  // Persist a new attachments list, clearing the legacy single fields so we
  // keep a single source of truth.
  const saveAttachments = async (
    job: Job,
    attachments: Array<{ url: string; name: string }>
  ) => {
    const res = await fetch(`/api/jobs/${job.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ attachments, attachmentUrl: '', attachmentName: '' }),
    });
    const updated = await res.json();
    setJobs((prev) => prev.map((j) => (j.id === updated.id ? updated : j)));
  };

  // Upload + attach a file to an existing job (from the table). Supports
  // multiple attachments per job (e.g. revisions).
  const handleAttachToJob = async (job: Job, file: File) => {
    try {
      const fd = new FormData();
      fd.append('file', file);
      const upRes = await fetch('/api/upload', { method: 'POST', body: fd });
      const up = await upRes.json();
      if (!up.success) throw new Error('upload failed');

      await saveAttachments(job, [
        ...mergeAttachments(job),
        { url: up.fileUrl, name: up.fileName },
      ]);
      toast({ title: 'Success', description: 'Attachment added' });
    } catch (error) {
      console.error('Error attaching file:', error);
      toast({ title: 'Error', description: 'Could not attach file', variant: 'destructive' });
    }
  };

  // Remove one attachment from a job (e.g. an outdated revision).
  const handleRemoveAttachment = async (job: Job, url: string) => {
    try {
      await saveAttachments(
        job,
        mergeAttachments(job).filter((a) => a.url !== url)
      );
      toast({ title: 'Removed', description: 'Attachment removed' });
    } catch (error) {
      console.error('Error removing attachment:', error);
      toast({ title: 'Error', description: 'Could not remove attachment', variant: 'destructive' });
    }
  };

  // Core move: sends the job to `target`, assigning `employeeName` and logging
  // `notes` in the job history. Shared by the assign modal and the Complete
  // choice picker so every move is registered the same way.
  const moveJobTo = async (
    job: Job,
    target: Department,
    employeeName: string,
    notes: string
  ) => {
    try {
      const res = await fetch(`/api/jobs/${job.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetDeptId: target.id,
          employeeId: employees.find((e) => e.name === employeeName)?.id,
          notes,
        }),
      });
      const updatedJob = await res.json();

      setJobs((prev) =>
        prev.map((j) => (j.id === updatedJob.id ? updatedJob : j))
      );

      toast({
        title: 'Success',
        description: 'Job moved successfully',
      });
    } catch (error) {
      console.error('Error moving job:', error);
      toast({
        title: 'Error',
        description: 'Could not move job',
        variant: 'destructive',
      });
    }
  };

  const handleMoveJob = async (employeeName: string, notes: string) => {
    if (!movingJob || !targetDepartment) return;
    await moveJobTo(movingJob, targetDepartment, employeeName, notes);
    setMovingJob(null);
    setTargetDepartment(null);
  };

  // Persist a within-column reorder so the new position survives the periodic
  // background refresh (previously the reorder was local-only and snapped back).
  // The endpoint renumbers the column and returns the authoritative job list.
  // Sends the column's exact on-screen order (and the dragged job's new
  // priority, if it changed) so the saved order matches what was dropped.
  const persistDeptOrder = async (
    jobId: string,
    targetDeptId: string,
    orderedIds: string[],
    priority?: number
  ) => {
    try {
      const res = await fetch('/api/jobs/reorder', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jobId, targetDeptId, orderedIds, priority }),
      });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.jobs)) setJobs(data.jobs);
      }
    } catch (error) {
      console.error('Error saving job order:', error);
    }
  };

  const handleMarkDone = (job: Job) => {
    const currentDept = departments.find((d) => d.id === job.departmentId);
    const currentName = currentDept?.name.trim().toUpperCase();

    // Choice target (e.g. Lathe Inspection → Mill / Karina): ask which one.
    const choiceNames = currentName
      ? COMPLETE_CHOICE_OVERRIDES[currentName]
      : undefined;
    if (choiceNames) {
      const targets = choiceNames
        .map((n) => departments.find((d) => d.name.trim().toUpperCase() === n))
        .filter((d): d is Department => !!d && d.id !== job.departmentId);
      if (targets.length >= 2) {
        setChoiceJob(job);
        setChoiceTargets(targets);
        return;
      }
      if (targets.length === 1) {
        setMovingJob(job);
        setTargetDepartment(targets[0]);
        return;
      }
      // No targets found (e.g. columns hidden) — fall through to the default.
    }

    // Column-specific default target (e.g. Night Shift → Blue Pallet).
    const overrideName = currentName
      ? COMPLETE_TARGET_OVERRIDES[currentName]
      : undefined;
    if (overrideName) {
      const target = departments.find(
        (d) => d.name.trim().toUpperCase() === overrideName
      );
      if (target && target.id !== job.departmentId) {
        setMovingJob(job);
        setTargetDepartment(target);
        return;
      }
    }

    const currentIndex = departments.findIndex((d) => d.id === job.departmentId);
    if (currentIndex < departments.length - 1) {
      const nextDept = departments[currentIndex + 1];
      setMovingJob(job);
      setTargetDepartment(nextDept);
    } else {
      toast({
        title: 'Info',
        description: 'El trabajo ya está en la última etapa',
      });
    }
  };

  // Operator picked one of the Complete targets (e.g. Mill or Karina). Move the
  // job there right away, logging the notes typed in the picker and defaulting
  // the assignee to the target column's default employee.
  const handleChooseCompleteTarget = async (target: Department) => {
    // Picking an area where the person must be chosen (e.g. Night Shift ->
    // Aldo / Francisco): hand off to the move dialog so it asks who.
    if (choiceJob && assignmentForDept(target.name)?.kind === 'choice') {
      setMovingJob(choiceJob);
      setTargetDepartment(target);
      setChoiceJob(null);
      setChoiceTargets([]);
      setChoiceNotes('');
      return;
    }
    if (choiceJob) {
      await moveJobTo(choiceJob, target, target.defaultEmployee ?? '', choiceNotes);
    }
    setChoiceJob(null);
    setChoiceTargets([]);
    setChoiceNotes('');
  };

  const handleDeleteJob = async (jobId: string) => {
    try {
      await fetch(`/api/jobs/${jobId}`, { method: 'DELETE' });
      setJobs((prev) => prev.filter((j) => j.id !== jobId));
      toast({
        title: 'Success',
        description: 'Job deleted',
      });
    } catch (error) {
      console.error('Error deleting job:', error);
      toast({
        title: 'Error',
        description: 'Could not delete job',
        variant: 'destructive',
      });
    }
  };

  const handleSaveExtraPart = async (data: CreateExtraPartInput, existingId?: string): Promise<ExtraPart | false> => {
    try {
      const res = await fetch(existingId ? `/api/extra-parts/${existingId}` : '/api/extra-parts', {
        method: existingId ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        toast({ title: 'Error', description: err.error || 'Could not save extra part', variant: 'destructive' });
        return false;
      }
      const saved: ExtraPart = await res.json();
      setExtraParts((prev) => {
        const idx = prev.findIndex((p) => p.id === saved.id);
        if (idx >= 0) {
          const next = [...prev];
          next[idx] = saved;
          return next;
        }
        return [saved, ...prev];
      });
      toast({ title: 'Success', description: existingId ? 'Extra part updated' : 'Extra part saved' });
      return saved;
    } catch (error) {
      console.error('Error saving extra part:', error);
      toast({ title: 'Error', description: 'Could not save extra part', variant: 'destructive' });
      return false;
    }
  };

  const handleDeleteExtraPart = async (part: ExtraPart) => {
    try {
      await fetch(`/api/extra-parts/${part.id}`, { method: 'DELETE' });
      setExtraParts((prev) => prev.filter((p) => p.id !== part.id));
      toast({ title: 'Deleted', description: 'Extra part removed' });
    } catch (error) {
      console.error('Error deleting extra part:', error);
      toast({ title: 'Error', description: 'Could not delete extra part', variant: 'destructive' });
    }
  };

  const handleSaveFixture = async (data: CreateFixtureInput, existingId?: string): Promise<boolean> => {
    try {
      const res = await fetch(existingId ? `/api/fixtures/${existingId}` : '/api/fixtures', {
        method: existingId ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        toast({ title: 'Error', description: err.error || 'Could not save fixture', variant: 'destructive' });
        return false;
      }
      const saved: Fixture = await res.json();
      setFixtures((prev) => {
        const idx = prev.findIndex((f) => f.id === saved.id);
        if (idx >= 0) {
          const next = [...prev];
          next[idx] = saved;
          return next;
        }
        return [saved, ...prev];
      });
      toast({ title: 'Success', description: existingId ? 'Fixture updated' : 'Fixture saved' });
      return true;
    } catch (error) {
      console.error('Error saving fixture:', error);
      toast({ title: 'Error', description: 'Could not save fixture', variant: 'destructive' });
      return false;
    }
  };

  const handleDeleteFixture = async (fixture: Fixture) => {
    try {
      await fetch(`/api/fixtures/${fixture.id}`, { method: 'DELETE' });
      setFixtures((prev) => prev.filter((f) => f.id !== fixture.id));
      toast({ title: 'Deleted', description: 'Fixture removed' });
    } catch (error) {
      console.error('Error deleting fixture:', error);
      toast({ title: 'Error', description: 'Could not delete fixture', variant: 'destructive' });
    }
  };

  const handleSaveGage = async (data: CreateGageInput, existingId?: string): Promise<boolean> => {
    try {
      const res = await fetch(existingId ? `/api/gages/${existingId}` : '/api/gages', {
        method: existingId ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        toast({ title: 'Error', description: err.error || 'Could not save gage', variant: 'destructive' });
        return false;
      }
      const saved: Gage = await res.json();
      setGages((prev) => {
        const idx = prev.findIndex((g) => g.id === saved.id);
        if (idx >= 0) {
          const next = [...prev];
          next[idx] = saved;
          return next;
        }
        return [saved, ...prev];
      });
      toast({ title: 'Success', description: existingId ? 'Gage updated' : 'Gage saved' });
      return true;
    } catch (error) {
      console.error('Error saving gage:', error);
      toast({ title: 'Error', description: 'Could not save gage', variant: 'destructive' });
      return false;
    }
  };

  const handleDeleteGage = async (gage: Gage) => {
    try {
      await fetch(`/api/gages/${gage.id}`, { method: 'DELETE' });
      setGages((prev) => prev.filter((g) => g.id !== gage.id));
      toast({ title: 'Deleted', description: 'Gage removed' });
    } catch (error) {
      console.error('Error deleting gage:', error);
      toast({ title: 'Error', description: 'Could not delete gage', variant: 'destructive' });
    }
  };

  const handleEditDept = async (deptId: string) => {
    const dept = departments.find((d) => d.id === deptId);
    if (!dept) return;

    const newName = prompt('Nuevo nombre para la etapa:', dept.name);
    if (newName && newName !== dept.name) {
      try {
        const res = await fetch('/api/departments', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: deptId, name: newName }),
        });
        const updated = await res.json();
        setDepartments((prev) =>
          prev.map((d) => (d.id === deptId ? updated : d))
        );
      } catch (error) {
        console.error('Error updating department:', error);
      }
    }
  };

  // Table: double-click a note to edit it in place. Saves only the note, so
  // it doesn't go through Edit Job's required-field checks.
  const handleSaveNote = async (job: Job, value: string, field: 'notes' | 'outService' = 'notes'): Promise<boolean> => {
    try {
      const res = await fetch(`/api/jobs/${job.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ [field]: value }),
      });
      if (!res.ok) throw new Error(String(res.status));
      const updatedJob = await res.json();
      setJobs((prev) => prev.map((j) => (j.id === updatedJob.id ? updatedJob : j)));
      toast({ title: field === 'outService' ? 'Out Service guardado' : 'Nota guardada', description: `JOB# ${job.jobNumber || job.title}` });
      return true;
    } catch (error) {
      console.error('Error saving note:', error);
      toast({ title: 'Error', description: 'No se pudo guardar la nota', variant: 'destructive' });
      return false;
    }
  };

  const handleSaveAnnotation = async (jobId: string, annotation: string) => {
    try {
      const res = await fetch(`/api/jobs/${jobId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ annotation }),
      });
      const updatedJob = await res.json();
      setJobs((prev) =>
        prev.map((j) => (j.id === updatedJob.id ? updatedJob : j))
      );
      toast({
        title: 'Success',
        description: 'Nota guardada correctamente',
      });
    } catch (error) {
      console.error('Error saving annotation:', error);
      toast({
        title: 'Error',
        description: 'Could not save note',
        variant: 'destructive',
      });
    }
  };

  const handleToggleInProgress = async (job: Job) => {
    try {
      const res = await fetch(`/api/jobs/${job.id}/in-progress`, {
        method: 'POST',
      });
      const updatedJob = await res.json();
      setJobs((prev) =>
        prev.map((j) => (j.id === updatedJob.id ? updatedJob : j))
      );
      toast({
        title: updatedJob.inProgress ? 'En Progreso' : 'Pausado',
        description: updatedJob.inProgress
          ? '🔥 Job marked in progress'
          : '⏸️ Job paused — time worked saved',
        className: updatedJob.inProgress ? 'bg-orange-600 text-white' : undefined,
      });
    } catch (error) {
      console.error('Error toggling in-progress:', error);
      toast({
        title: 'Error',
        description: 'Could not change status',
        variant: 'destructive',
      });
    }
  };

  // Change a job's priority from the card dropdown. Lower number = higher
  // priority; the column re-sorts so the card moves up/down accordingly.
  const handleChangePriority = async (job: Job, priority: number) => {
    try {
      const res = await fetch(`/api/jobs/${job.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ priority }),
      });
      const updated = await res.json();
      setJobs((prev) => prev.map((j) => (j.id === updated.id ? updated : j)));
    } catch (error) {
      console.error('Error changing priority:', error);
      toast({ title: 'Error', description: 'Could not change priority', variant: 'destructive' });
    }
  };

  // Bring a shipped job back onto the active board: clears the shipped flag so
  // it reappears in its (READY TO SHIP) column. Logged in history.
  const handleReturnToActive = async (job: Job) => {
    try {
      const res = await fetch(`/api/jobs/${job.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ shipAction: 'return' }),
      });
      const updatedJob = await res.json();
      setJobs((prev) => prev.map((j) => (j.id === updatedJob.id ? updatedJob : j)));
      toast({
        title: 'Returned to Active',
        description: 'Job moved back from Shipped',
      });
    } catch (error) {
      console.error('Error returning job to active:', error);
      toast({
        title: 'Error',
        description: 'Could not return the job',
        variant: 'destructive',
      });
    }
  };

  // Generate and open the part's PDF time report: departments worked, hours
  // per department, total build time and the full movement history.
  const handleTimeReport = async (job: Job) => {
    try {
      const { generateTimeReportPdf } = await import('@/lib/time-report');
      const blob = await generateTimeReportPdf(job, allDepartments.length ? allDepartments : departments);
      const url = URL.createObjectURL(blob);
      const win = window.open(url, '_blank');
      if (!win) {
        // Popup blocked — download the file instead.
        const a = document.createElement('a');
        a.href = url;
        a.download = `TimeReport_${(job.jobNumber || job.id).replace(/[^\w.-]+/g, '_')}.pdf`;
        document.body.appendChild(a);
        a.click();
        a.remove();
      }
      // Give the tab time to load the blob before revoking.
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (error) {
      console.error('Error generating time report:', error);
      toast({
        title: 'Error',
        description: 'Could not generate the time report PDF',
        variant: 'destructive',
      });
    }
  };

  // Rework a rejected-deviation part: the same piece is salvageable, so it
  // goes back to its normal state (stays in its current stage) to be fixed.
  const handleReworkDeviation = async (job: Job) => {
    try {
      const res = await fetch(`/api/jobs/${job.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deviationResolution: 'rework' }),
      });
      const updated = await res.json();
      setJobs((prev) => prev.map((j) => (j.id === updated.id ? updated : j)));
      toast({ title: 'Sent to Rework', description: 'Job is back to normal to be reworked' });
    } catch (error) {
      console.error('Error reworking deviation:', error);
      toast({ title: 'Error', description: 'Could not send to rework', variant: 'destructive' });
    }
  };

  // Remake a rejected-deviation part: the piece is scrapped and started over
  // from scratch as new — progress cleared and sent back to the first stage.
  const handleRemakeDeviation = async (job: Job) => {
    const firstDeptId =
      departments.find((d) => d.id !== shippedDeptId)?.id || job.departmentId;
    try {
      const res = await fetch(`/api/jobs/${job.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deviationResolution: 'remake', targetDeptId: firstDeptId }),
      });
      const updated = await res.json();
      setJobs((prev) => prev.map((j) => (j.id === updated.id ? updated : j)));
      toast({ title: 'Remake from Scratch', description: 'Job restarted as new from the first stage' });
    } catch (error) {
      console.error('Error remaking deviation:', error);
      toast({ title: 'Error', description: 'Could not restart the job', variant: 'destructive' });
    }
  };

  // Ship confirm: sends the job to the Enviados (Shipped) list and off the
  // Kanban board, recording the processor (defaults to Karina). The target
  // area argument is ignored — shipping has a single destination.
  const handleShipConfirm = async (
    _targetDeptId: string,
    employeeName: string,
    notes: string,
    _discardTime?: boolean,
    shipInfo?: { ticket: string; via: string }
  ) => {
    if (!shipJob) return;
    try {
      const res = await fetch(`/api/jobs/${shipJob.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          shipAction: 'ship',
          employeeId: employees.find((e) => e.name === employeeName)?.id,
          employeeName,
          notes: notes || undefined,
          shipTicket: shipInfo?.ticket || undefined,
          shipVia: shipInfo?.via || undefined,
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        toast({ title: 'Error', description: data.error || 'Could not ship the job', variant: 'destructive' });
        return;
      }
      const updatedJob = await res.json();
      setJobs((prev) => prev.map((j) => (j.id === updatedJob.id ? updatedJob : j)));
      setShipJob(null);
      toast({ title: 'Shipped', description: 'Job sent to the Shipped list' });
    } catch (error) {
      console.error('Error shipping job:', error);
      toast({ title: 'Error', description: 'Could not ship the job', variant: 'destructive' });
    }
  };

  const handleMoveToAnyDept = async (targetDeptId: string, employeeName: string, notes: string, discardTime = false) => {
    if (!moveToAnyJob) return;

    try {
      const res = await fetch(`/api/jobs/${moveToAnyJob.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetDeptId,
          employeeId: employees.find((e) => e.name === employeeName)?.id,
          notes,
          discardTime,
        }),
      });
      const updatedJob = await res.json();

      setJobs((prev) =>
        prev.map((j) => (j.id === updatedJob.id ? updatedJob : j))
      );

      setMoveToAnyJob(null);
      toast({
        title: 'Success',
        description: discardTime
          ? 'Job moved back — time in the previous area was reset'
          : 'Job moved to the selected area',
      });
    } catch (error) {
      console.error('Error moving job:', error);
      toast({
        title: 'Error',
        description: 'Could not move job',
        variant: 'destructive',
      });
    }
  };

  if (isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="flex flex-col items-center gap-4">
          <div className="relative">
            <div className="w-16 h-16 rounded-2xl bg-primary/20 flex items-center justify-center">
              <Wrench className="w-8 h-8 text-primary animate-pulse" />
            </div>
          </div>
          <Loader2 className="w-6 h-6 animate-spin text-primary" />
          <p className="text-muted-foreground font-medium">Loading system...</p>
        </div>
      </div>
    );
  }

  // Tabla wears the J&F website colors (navy + orange), like the shop Job
  // Board. POs keeps its own Access sky-blue look.
  const brandTheme = viewMode === 'table' && tableTab !== 'pos';

  return (
    <div className={`h-screen overflow-hidden bg-background flex flex-col${brandTheme ? ' jf-brand' : ''}`}>
      {/* Header (hidden in the POs tab: only PO things show there; "← Jobs" brings it back). */}
      {!(viewMode === 'table' && tableTab === 'pos') && (
      <nav className="bg-card border-b border-border px-3 sm:px-6 py-3 sm:py-4 flex flex-col sm:flex-row sm:items-center gap-3 z-40 shadow-lg flex-shrink-0">
        {/* Left cluster: logo + view toggle + New Job */}
        <div className="flex items-center gap-3 sm:gap-4 flex-wrap">
          <div className="flex items-center gap-3 w-full sm:w-auto">
            {brandTheme ? (
              // J&F logo on a white tile (its navy "JF" wouldn't show on navy).
              <div className="bg-white rounded-lg px-2 py-1 shadow-lg">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src="/jf-machine-shop-logo.png" alt="J&F Machine Shop" className="h-8 w-auto" />
              </div>
            ) : (
            <div className="bg-primary p-2.5 rounded-xl shadow-lg shadow-primary/30">
              <Wrench size={22} className="text-primary-foreground" />
            </div>
            )}
            <div>
              <h1 className="font-bold text-xl tracking-tight text-card-foreground">
                Job Tracker
              </h1>
              <p className="text-[10px] text-muted-foreground uppercase tracking-widest">
                J&F MACHINE SHOP
              </p>
            </div>

            {/* Phone: QR reader sits on the logo row (the row below is full). */}
            <Button
              onClick={() => setIsScanning(true)}
              variant="outline"
              className="sm:hidden ml-auto gap-2 border-primary/60 text-primary hover:bg-primary/10"
              aria-label="Scan QR"
            >
              <ScanLine size={18} />
              Scan QR
            </Button>
          </div>

          <div className="bg-muted p-1 rounded-xl flex border border-border">
            <Button
              variant={viewMode === 'dashboard' ? 'default' : 'ghost'}
              size="sm"
              onClick={() => setViewMode('dashboard')}
              className={`rounded-lg gap-2 ${
                viewMode === 'dashboard'
                  ? 'bg-primary text-primary-foreground shadow-lg'
                  : 'text-muted-foreground hover:text-card-foreground'
              }`}
            >
              <LayoutDashboard size={14} />
              Dashboard
            </Button>
            {/* Kanban tab hidden for now (Dashboard + Tabla only). Flip SHOW_KANBAN to bring it back. */}
            {SHOW_KANBAN && <Button
              variant={viewMode === 'kanban' ? 'default' : 'ghost'}
              size="sm"
              onClick={() => setViewMode('kanban')}
              className={`rounded-lg gap-2 ${
                viewMode === 'kanban'
                  ? 'bg-primary text-primary-foreground shadow-lg'
                  : 'text-muted-foreground hover:text-card-foreground'
              }`}
            >
              <LayoutGrid size={14} />
              Kanban
            </Button>}
            <Button
              variant={viewMode === 'table' ? 'default' : 'ghost'}
              size="sm"
              onClick={() => setViewMode('table')}
              className={`rounded-lg gap-2 ${
                viewMode === 'table'
                  ? 'bg-primary text-primary-foreground shadow-lg'
                  : 'text-muted-foreground hover:text-card-foreground'
              }`}
            >
              <List size={14} />
              Tabla
            </Button>
          </div>

          <Button
            onClick={() => setIsAddingJob(true)}
            className="bg-primary hover:bg-primary/90 text-primary-foreground gap-2 shadow-lg shadow-primary/30"
          >
            <Plus size={16} />
            <span className="hidden sm:inline">New Job</span>
          </Button>

          {/* QR reader for inventory: opens the scanned Extra Part / Fixture.
              (On phones it's on the logo row instead.) */}
          <Button
            onClick={() => setIsScanning(true)}
            variant="outline"
            className="hidden sm:inline-flex gap-2 border-primary/60 text-primary hover:bg-primary/10"
            title="Scan QR (Extra Part / Fixture / Gage)"
            aria-label="Scan QR"
          >
            <ScanLine size={16} />
            Scan QR
          </Button>

          {/* Search bar — sits right next to New Job. */}
          <div className="relative w-full sm:w-[24rem]">
            <Search
              size={16}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none"
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search JOB#, PO#, DWG#, Part#, name..."
              className="w-full h-10 pl-9 pr-9 rounded-xl bg-muted border border-border text-sm text-card-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/50 focus:border-primary/50 transition-all"
            />
            {/* Always there: clears the search and reloads the data. */}
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setRefreshingSearch(true);
                void refreshData().finally(() => setRefreshingSearch(false));
              }}
              disabled={refreshingSearch}
              className="absolute right-1.5 top-1/2 -translate-y-1/2 h-7 w-7 inline-flex items-center justify-center rounded-lg bg-primary/15 text-primary hover:bg-primary hover:text-primary-foreground transition-colors"
              aria-label="Clear search and refresh"
              title="Clear search and refresh"
            >
              {refreshingSearch ? <Loader2 size={15} className="animate-spin" /> : <X size={16} strokeWidth={2.75} />}
            </button>
          </div>
        </div>

        {/* Right cluster: who's signed in, Usuarios (admins), floor screen, logout. */}
        <div className="flex items-center gap-2 sm:ml-auto flex-wrap">
          {me?.user && (
            <span className="text-xs text-muted-foreground">
              <span className="font-semibold text-card-foreground">{me.user.name}</span>
            </span>
          )}
          {(me?.user?.role === 'admin' || (me && !me.authEnabled)) && (
            <Button variant="outline" size="sm" onClick={() => setShowUsers(true)} className="gap-1.5">
              <Users size={14} /> Users
            </Button>
          )}
          <Button variant="outline" size="sm" onClick={() => (window.location.href = '/floor')} className="gap-1.5" title="Machinists floor screen">
            <HardHat size={14} /> Floor
          </Button>
          {me?.user ? (
            <Button variant="ghost" size="sm" onClick={logout} className="gap-1.5 text-muted-foreground">
              <LogOut size={14} /> Logout
            </Button>
          ) : (
            <Button variant="ghost" size="sm" onClick={() => (window.location.href = '/login?as=admin')} className="gap-1.5 text-muted-foreground">
              <LogIn size={14} /> Login
            </Button>
          )}
        </div>
      </nav>
      )}
      <UsersModal open={showUsers} departments={departments} onClose={() => setShowUsers(false)} />

      {/* Search hits the board/Active list doesn't show: jobs with a pending
          deviation (Deviations tab) or already shipped (Shipped tab). Without
          this, searching such a JOB# looked like "not found" even though it
          exists (and creating it again says Duplicate JOB#). */}
      {searchQuery.trim() &&
        (viewMode !== 'table' || tableTab === 'active') &&
        (deviationTableJobs.length > 0 || shippedTableJobs.length > 0) && (
          <div className="mx-4 mt-3 -mb-1 flex flex-wrap items-center gap-2 rounded-xl border border-amber-500/50 bg-amber-500/10 px-4 py-2.5 text-sm flex-shrink-0">
            <span className="font-semibold text-card-foreground">
              {deviationTableJobs.length + shippedTableJobs.length === 1
                ? 'This search also matches a job that is not on this screen:'
                : 'This search also matches jobs that are not on this screen:'}
            </span>
            {deviationTableJobs.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setViewMode('table');
                  setTableTab('deviations');
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-3 py-1 text-xs font-bold text-white hover:bg-red-500"
              >
                <AlertTriangle size={13} />
                {deviationTableJobs.length} in Deviations (pending)
                {deviationTableJobs.length <= 3 &&
                  ` · ${deviationTableJobs.map((j) => (j.jobNumber ? '#' + j.jobNumber : j.title)).join(', ')}`}
              </button>
            )}
            {shippedTableJobs.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setViewMode('table');
                  setTableTab('shipped');
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-green-600 px-3 py-1 text-xs font-bold text-white hover:bg-green-500"
              >
                <Truck size={13} />
                {shippedTableJobs.length} in Shipped
                {shippedTableJobs.length <= 3 &&
                  ` · ${shippedTableJobs.map((j) => (j.jobNumber ? '#' + j.jobNumber : j.title)).join(', ')}`}
              </button>
            )}
          </div>
        )}

      {/* Main Content */}
      <main className="flex-1 min-h-0 p-4 overflow-hidden">
        {viewMode === 'dashboard' ? (
          <DndContext
            sensors={sensors}
            collisionDetection={closestCorners}
            onDragStart={handleDragStart}
            onDragOver={handleDragOver}
            onDragEnd={handleDragEnd}
            onDragCancel={handleDragCancel}
          >
            <DashboardView
              departments={departments}
              // Pending deviations leave the board (they live in the Deviations
              // list) and return to their department once approved.
              jobs={filteredJobs.filter((j) => !isShipped(j) && !isPendingDeviation(j))}
              onOpenJob={setPdfJob}
              getDeptOptions={(dept) => {
                const name = dept.name.trim().toUpperCase();
                const isMoveOnly = MOVE_ONLY_DEPARTMENT_NAMES.has(name);
                return {
                  canMove: !NO_MOVE_DEPARTMENT_NAMES.has(name),
                  showProgress: !isMoveOnly,
                  showComplete: !isMoveOnly,
                  isShipping: dept.id === shippedDeptId,
                };
              }}
              onToggleInProgress={handleToggleInProgress}
              onMarkDone={handleMarkDone}
              onMoveToAnyDept={setMoveToAnyJob}
              onShip={setShipJob}
              highlightJobs={!!searchQuery.trim()}
            />
            <DragOverlay>
              {activeJob && (
                <div className="bg-card rounded-md px-2 py-1.5 shadow-2xl border-2 border-primary cursor-grabbing">
                  <p className="font-bold text-[11px] text-card-foreground">
                    {activeJob.jobNumber ? `#${activeJob.jobNumber}` : activeJob.title}
                  </p>
                  <p className="text-[9px] text-muted-foreground">Moving...</p>
                </div>
              )}
            </DragOverlay>
          </DndContext>
        ) : viewMode === 'kanban' ? (
          <DndContext
            sensors={sensors}
            collisionDetection={closestCorners}
            onDragStart={handleDragStart}
            onDragOver={handleDragOver}
            onDragEnd={handleDragEnd}
            onDragCancel={handleDragCancel}
          >
            <div className="flex gap-3 overflow-x-auto pb-4 h-full">
              {displayDepartments.map((dept) => {
                const deptJobs = filteredJobs
                  // Shipped jobs leave the board — they live in the Enviados list.
                  // Pending deviations too — they live in the Deviations list.
                  .filter((j) => j.departmentId === dept.id && !isShipped(j) && !isPendingDeviation(j))
                  // Sort by priority (P1 at top), then manual order as tiebreaker.
                  .sort(
                    (a, b) =>
                      (a.priority ?? 3) - (b.priority ?? 3) ||
                      (a.order ?? 0) - (b.order ?? 0)
                  );
                
                const deptName = dept.name.trim().toUpperCase();
                const isMoveOnly = MOVE_ONLY_DEPARTMENT_NAMES.has(deptName);
                const isNoMove = NO_MOVE_DEPARTMENT_NAMES.has(deptName);

                return (
                  <KanbanColumn
                    key={dept.id}
                    department={dept}
                    jobs={deptJobs}
                    onEditDept={handleEditDept}
                    onMarkDone={handleMarkDone}
                    onViewHistory={setHistoryJob}
                    onDeleteJob={handleDeleteJob}
                    onViewPdf={setPdfJob}
                    onToggleInProgress={handleToggleInProgress}
                    onMoveToAnyDept={setMoveToAnyJob}
                    onChangePriority={handleChangePriority}
                    canMoveToAnyDept={!isNoMove}
                    showProgress={!isMoveOnly}
                    showComplete={!isMoveOnly}
                    highlightJobs={!!searchQuery.trim()}
                    onReworkDeviation={handleReworkDeviation}
                    onRemakeDeviation={handleRemakeDeviation}
                    onShip={dept.id === shippedDeptId ? setShipJob : undefined}
                    isShippingStage={dept.id === shippedDeptId}
                  />
                );
              })}
            </div>

            <DragOverlay>
              {activeJob && (
                <div className="bg-card rounded-xl p-4 shadow-2xl border-2 border-primary opacity-95 cursor-grabbing scale-105">
                  <p className="font-semibold text-sm text-card-foreground">
                    {activeJob.title}
                  </p>
                  <p className="text-[10px] text-muted-foreground mt-1">
                    Moving...
                  </p>
                </div>
              )}
            </DragOverlay>
          </DndContext>
        ) : (
          <div className="h-full flex flex-col gap-3 min-h-0">
            {/* Sub-tabs: live (Activos) vs. shipped (Enviados) jobs. Hidden
                inside POs, which has its own tabs and a way back. */}
            {tableTab !== 'pos' && (
            <div className="flex flex-wrap items-center gap-2 flex-shrink-0">
              <button
                type="button"
                onClick={() => setTableTab('active')}
                className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold border transition-colors ${
                  tableTab === 'active'
                    ? 'bg-primary text-primary-foreground border-primary shadow-lg shadow-primary/30'
                    : 'bg-muted text-muted-foreground border-border hover:text-card-foreground'
                }`}
              >
                Active
                <span
                  className={`text-[10px] font-bold px-1.5 py-0.5 rounded-md ${
                    tableTab === 'active' ? 'bg-primary-foreground/20' : 'bg-background'
                  }`}
                >
                  {activeTableJobs.length}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setTableTab('shipped')}
                className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold border transition-colors ${
                  tableTab === 'shipped'
                    ? 'bg-green-600 text-white border-green-600 shadow-lg shadow-green-600/30'
                    : 'bg-muted text-muted-foreground border-border hover:text-card-foreground'
                }`}
              >
                Shipped
                <span
                  className={`text-[10px] font-bold px-1.5 py-0.5 rounded-md ${
                    tableTab === 'shipped' ? 'bg-white/20' : 'bg-background'
                  }`}
                >
                  {shippedTableJobs.length}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setTableTab('deviations')}
                className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold border transition-colors ${
                  tableTab === 'deviations'
                    ? 'bg-red-600 text-white border-red-600 shadow-lg shadow-red-600/30'
                    : 'bg-muted text-muted-foreground border-border hover:text-card-foreground'
                }`}
              >
                Deviations
                <span
                  className={`text-[10px] font-bold px-1.5 py-0.5 rounded-md ${
                    tableTab === 'deviations'
                      ? 'bg-white/20'
                      : deviationTableJobs.length > 0
                      ? 'bg-red-600 text-white'
                      : 'bg-background'
                  }`}
                >
                  {deviationTableJobs.length}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setTableTab('extra-parts')}
                className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold border transition-colors ${
                  tableTab === 'extra-parts'
                    ? 'bg-primary text-primary-foreground border-primary shadow-lg shadow-primary/30'
                    : 'bg-muted text-muted-foreground border-border hover:text-card-foreground'
                }`}
              >
                Extra Parts
                <span
                  className={`text-[10px] font-bold px-1.5 py-0.5 rounded-md ${
                    tableTab === 'extra-parts' ? 'bg-primary-foreground/20' : 'bg-background'
                  }`}
                >
                  {filteredExtraParts.length}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setTableTab('fixtures')}
                className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold border transition-colors ${
                  tableTab === 'fixtures'
                    ? 'bg-primary text-primary-foreground border-primary shadow-lg shadow-primary/30'
                    : 'bg-muted text-muted-foreground border-border hover:text-card-foreground'
                }`}
              >
                Fixtures
                <span
                  className={`text-[10px] font-bold px-1.5 py-0.5 rounded-md ${
                    tableTab === 'fixtures' ? 'bg-primary-foreground/20' : 'bg-background'
                  }`}
                >
                  {filteredFixtures.length}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setTableTab('gages')}
                className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold border transition-colors ${
                  tableTab === 'gages'
                    ? 'bg-primary text-primary-foreground border-primary shadow-lg shadow-primary/30'
                    : 'bg-muted text-muted-foreground border-border hover:text-card-foreground'
                }`}
              >
                Gages
                <span
                  className={`text-[10px] font-bold px-1.5 py-0.5 rounded-md ${
                    tableTab === 'gages' ? 'bg-primary-foreground/20' : 'bg-background'
                  }`}
                >
                  {filteredGages.length}
                </span>
              </button>
              {/* Raw material stock (was the Access table tblSuppliers). */}
              <button
                type="button"
                onClick={() => setTableTab('materials')}
                className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold border transition-colors ${
                  tableTab === 'materials'
                    ? 'bg-primary text-primary-foreground border-primary shadow-lg shadow-primary/30'
                    : 'bg-muted text-muted-foreground border-border hover:text-card-foreground'
                }`}
              >
                Material
                {materialCount !== null && (
                  <span
                    className={`text-[10px] font-bold px-1.5 py-0.5 rounded-md ${
                      tableTab === 'materials' ? 'bg-primary-foreground/20' : 'bg-background'
                    }`}
                  >
                    {materialCount}
                  </span>
                )}
              </button>
              {/* Purchase Orders (the Access PO system). Opening it hides this
                  row; the POs screen has its own tabs and a "Jobs" back button. */}
              <button
                type="button"
                onClick={() => setTableTab('pos')}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold border transition-colors bg-sky-600/15 text-sky-500 border-sky-600/40 hover:bg-sky-600 hover:text-white"
                title="Purchase Orders"
              >
                POs
                {activePoCount !== null && (
                  <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-background">{activePoCount}</span>
                )}
              </button>
              {/* Read-only archive of the jobs imported from Access (MASTER). */}
              <button
                type="button"
                onClick={() => setTableTab('access-history')}
                className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold border transition-colors ${
                  tableTab === 'access-history'
                    ? 'bg-primary text-primary-foreground border-primary shadow-lg shadow-primary/30'
                    : 'bg-muted text-muted-foreground border-border hover:text-card-foreground'
                }`}
              >
                Historial
              </button>
              {tableTab === 'access-history' && (
                <AccessHistorySearch value={historyQuery} onChange={setHistoryQuery} />
              )}

              {tableTab === 'extra-parts' && (
                <label className="ml-auto inline-flex items-center gap-2 text-xs font-semibold text-muted-foreground cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={showOutOfStock}
                    onChange={(e) => setShowOutOfStock(e.target.checked)}
                    className="h-4 w-4 accent-primary"
                  />
                  Mostrar sin stock
                </label>
              )}
              {tableTab === 'extra-parts' && (
                <PrintInventoryButton key="extra-parts" kind={EXTRA_PARTS_LIST} records={extraParts} toItem={extraPartItem} />
              )}
              {tableTab === 'extra-parts' && (
                <Button
                  onClick={() => setEditingExtraPart({})}
                  className="bg-primary hover:bg-primary/90 text-primary-foreground gap-2 shadow-lg shadow-primary/30"
                  size="sm"
                >
                  <Plus size={14} />
                  Add Extra Part
                </Button>
              )}
              {tableTab === 'fixtures' && (
                <PrintInventoryButton key="fixtures" kind={FIXTURES_LIST} records={fixtures} toItem={fixtureItem} className="ml-auto" />
              )}
              {tableTab === 'fixtures' && (
                <Button
                  onClick={() => setEditingFixture({})}
                  className="bg-primary hover:bg-primary/90 text-primary-foreground gap-2 shadow-lg shadow-primary/30"
                  size="sm"
                >
                  <Plus size={14} />
                  Add Fixture
                </Button>
              )}
              {tableTab === 'gages' && (
                <Button
                  onClick={() => setEditingGage({})}
                  className="ml-auto bg-primary hover:bg-primary/90 text-primary-foreground gap-2 shadow-lg shadow-primary/30"
                  size="sm"
                >
                  <Plus size={14} />
                  Add Gage
                </Button>
              )}
            </div>
            )}

            <div className="flex-1 min-h-0 overflow-auto">
              {tableTab === 'pos' ? (
                <PurchaseOrdersView
                  jobs={jobs}
                  departments={allDepartments}
                  refreshKey={poRefreshKey}
                  openPo={openPo}
                  onOpenPoHandled={() => setOpenPo(null)}
                  onCountChange={setActivePoCount}
                  onBack={() => setTableTab('active')}
                  onOpenJob={setPdfJob}
                  userName={me?.user?.name}
                />
              ) : tableTab === 'access-history' ? (
                <AccessHistoryView query={historyQuery} />
              ) : tableTab === 'extra-parts' ? (
                <ExtraPartsTable
                  parts={filteredExtraParts}
                  onEdit={(p) => setEditingExtraPart(p)}
                  onDelete={handleDeleteExtraPart}
                />
              ) : tableTab === 'fixtures' ? (
                <FixturesTable
                  fixtures={filteredFixtures}
                  onEdit={(f) => setEditingFixture(f)}
                  onDelete={handleDeleteFixture}
                />
              ) : tableTab === 'materials' ? (
                <MaterialsView
                  searchQuery={searchQuery}
                  refreshKey={poRefreshKey}
                  onCountChange={setMaterialCount}
                  openMaterial={openMaterial}
                  onOpenMaterialHandled={() => setOpenMaterial(null)}
                  userName={me?.user?.name}
                />
              ) : tableTab === 'gages' ? (
                <GagesTable
                  gages={filteredGages}
                  onEdit={(g) => setEditingGage(g)}
                  onDelete={handleDeleteGage}
                />
              ) : (
                <JobsTable
                  jobs={
                    tableTab === 'active'
                      ? activeTableJobs
                      : tableTab === 'shipped'
                      ? shippedTableJobs
                      : deviationTableJobs
                  }
                  departments={departments}
                  onViewHistory={setHistoryJob}
                  onDeleteJob={handleDeleteJob}
                  onViewPdf={setPdfJob}
                  onEditJob={setEditingJob}
                  onAttachFile={handleAttachToJob}
                  onRemoveAttachment={handleRemoveAttachment}
                  onReturnToActive={tableTab === 'shipped' ? handleReturnToActive : undefined}
                  onTimeReport={tableTab === 'shipped' ? handleTimeReport : undefined}
                  onSaveNote={handleSaveNote}
                  getTooling={tableTab === 'active' ? getTooling : undefined}
                  onOpenFixture={openFixture}
                  onOpenGage={openGage}
                />
              )}
            </div>
          </div>
        )}
      </main>

      {/* Footer (fixed at bottom) */}
      <footer className="bg-card border-t border-border px-3 sm:px-6 py-3 sm:py-4 flex-shrink-0 z-40 shadow-[0_-2px_8px_rgba(0,0,0,0.15)]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-muted-foreground">
            <Wrench size={14} className="text-primary" />
            <p className="text-xs font-medium">
              Job Tracker - J&F MACHINE SHOP
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 sm:gap-4 text-[10px] text-muted-foreground">
            <span>
              {searchQuery.trim()
                ? `${filteredJobs.length} of ${jobs.length} jobs`
                : `${jobs.length} jobs`}
            </span>
            <span>{departments.length} stages</span>
            <span>{employees.length} employees</span>
          </div>
        </div>
      </footer>

      {/* Modals */}
      <JobFormModal
        isOpen={isAddingJob}
        onClose={() => setIsAddingJob(false)}
        onSubmit={handleCreateJob}
        departments={departments}
        employees={employees}
      />

      <JobEditModal
        job={editingJob}
        employees={employees}
        departments={allDepartments}
        onSave={handleUpdateJob}
        onClose={() => setEditingJob(null)}
      />

      <HistoryModal
        job={historyJob}
        departments={allDepartments.length ? allDepartments : departments}
        onClose={() => setHistoryJob(null)}
      />

      <AssignModal
        job={movingJob}
        targetDepartment={targetDepartment}
        employees={employees}
        onAssign={handleMoveJob}
        onCancel={() => {
          setMovingJob(null);
          setTargetDepartment(null);
        }}
      />

      {/* Complete-with-choice picker (e.g. Lathe Inspection → Mill / Karina).
          Picking a target hands off to the AssignModal to confirm + assign. */}
      {choiceJob && choiceTargets.length > 0 && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-background/80 backdrop-blur-sm">
          <div className="bg-card w-full max-w-sm rounded-2xl shadow-2xl overflow-hidden border border-border animate-in zoom-in-95 duration-200">
            <div className="bg-primary px-6 py-5 flex justify-between items-center text-primary-foreground">
              <h3 className="font-bold text-sm">Where to next?</h3>
              <button
                onClick={() => {
                  setChoiceJob(null);
                  setChoiceTargets([]);
                  setChoiceNotes('');
                }}
                className="hover:bg-white/10 p-1.5 rounded-lg transition-colors text-lg leading-none"
                aria-label="Close"
              >
                &times;
              </button>
            </div>
            <div className="p-6 space-y-4">
              <div className="bg-muted/50 p-3 rounded-xl border border-border">
                <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-widest mb-1">
                  Job
                </p>
                <p className="font-semibold text-card-foreground text-sm">
                  {choiceJob.title}
                </p>
              </div>
              <div>
                <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-widest mb-2">
                  Process notes
                </p>
                <textarea
                  value={choiceNotes}
                  onChange={(e) => setChoiceNotes(e.target.value)}
                  placeholder="Add updates or instructions..."
                  className="w-full rounded-lg h-20 bg-background border border-border resize-none p-3 text-sm text-card-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/40"
                />
              </div>
              <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-widest">
                Choose destination
              </p>
              <div className="flex flex-col gap-2">
                {choiceTargets.map((t) => (
                  <button
                    key={t.id}
                    onClick={() => handleChooseCompleteTarget(t)}
                    className="w-full flex items-center gap-3 px-4 h-12 rounded-lg border border-border bg-background hover:bg-muted transition-colors"
                  >
                    <span
                      className="w-3 h-3 rounded-full flex-shrink-0"
                      style={{ backgroundColor: t.color }}
                    />
                    <span
                      className="font-bold uppercase tracking-tight"
                      style={{ color: t.color }}
                    >
                      {t.name}
                    </span>
                  </button>
                ))}
              </div>
              <button
                onClick={() => {
                  setChoiceJob(null);
                  setChoiceTargets([]);
                  setChoiceNotes('');
                }}
                className="w-full h-11 rounded-lg font-semibold uppercase tracking-wider border border-border text-muted-foreground hover:bg-muted transition-colors"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      <PdfViewerModal
        job={pdfJob}
        onClose={() => setPdfJob(null)}
        onSaveAnnotation={handleSaveAnnotation}
        departments={allDepartments.length ? allDepartments : departments}
      />

      <MoveToAnyDeptModal
        job={moveToAnyJob}
        departments={departments}
        employees={employees}
        onMove={handleMoveToAnyDept}
        onCancel={() => setMoveToAnyJob(null)}
      />

      <MoveToAnyDeptModal
        job={shipJob}
        departments={departments}
        employees={employees}
        onMove={handleShipConfirm}
        onCancel={() => setShipJob(null)}
        defaultDeptId={shippedDeptId ?? undefined}
        defaultEmployee="Karina"
        shipMode
      />

      <ExtraPartFormModal
        part={editingExtraPart}
        jobs={jobs}
        employees={employees}
        onSave={handleSaveExtraPart}
        onSavedOpen={(p) => setEditingExtraPart(p)}
        onClose={() => setEditingExtraPart(null)}
      />

      <QrScannerModal
        open={isScanning}
        onClose={() => setIsScanning(false)}
        onResult={(text) => void openRecordFromQr(text)}
      />

      <FixtureFormModal
        fixture={editingFixture}
        jobs={jobs}
        employees={employees}
        onSave={handleSaveFixture}
        onClose={() => setEditingFixture(null)}
        gages={gages}
        onOpenGage={openGage}
      />

      <GageFormModal
        gage={editingGage}
        jobs={jobs}
        employees={employees}
        onSave={handleSaveGage}
        onClose={() => setEditingGage(null)}
        fixtures={fixtures}
        onOpenFixture={openFixture}
      />

      <AssistantPanel
        onJobUpdated={(updated) =>
          setJobs((prev) => prev.map((j) => (j.id === updated.id ? updated : j)))
        }
        onDataChanged={refreshData}
      />
    </div>
  );
}
