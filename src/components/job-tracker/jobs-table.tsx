'use client';

import { useState } from 'react';
import { FileText, Clock, Trash2, Eye, Pencil, Paperclip, Loader2, X, Undo2, AlertTriangle, FileClock, Wrench, Ruler } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import type { Job, Department, Fixture, Gage } from '@/types';
import { LongNote } from './long-note';
import { DictationButton } from './dictation-button';
import { CopyNumber } from './copy-number';
import { HoverFilePreview } from './hover-file-preview';

interface JobsTableProps {
  jobs: Job[];
  departments: Department[];
  onViewHistory: (job: Job) => void;
  onDeleteJob: (jobId: string) => void;
  onViewPdf?: (job: Job) => void;
  onEditJob?: (job: Job) => void;
  onAttachFile?: (job: Job, file: File) => Promise<void> | void;
  onRemoveAttachment?: (job: Job, url: string) => Promise<void> | void;
  // When provided (Shipped tab), shows a button to move the job back to the
  // active list in case it was shipped by mistake.
  onReturnToActive?: (job: Job) => Promise<void> | void;
  // When provided (Shipped tab), shows a button that opens the part's full
  // time report as a PDF (departments worked + hours + movement history).
  onTimeReport?: (job: Job) => Promise<void> | void;
  // When provided, double-clicking a job's note (or its Out Service) opens a
  // small box to edit it in place (same fields as in Edit Job).
  onSaveNote?: (job: Job, value: string, field: NoteField) => Promise<boolean> | boolean | void;
  // When provided (Active tab), the fixtures / gages on hand for each job's
  // part show as blinking green buttons in Actions; clicking opens the record.
  getTooling?: (job: Job) => { fixtures: Fixture[]; gages: Gage[] };
  onOpenFixture?: (fixture: Fixture) => void;
  onOpenGage?: (gage: Gage) => void;
}

export type NoteField = 'notes' | 'outService';

export function JobsTable({
  jobs,
  departments,
  onViewHistory,
  onDeleteJob,
  onViewPdf,
  onEditJob,
  onAttachFile,
  onRemoveAttachment,
  onReturnToActive,
  onTimeReport,
  onSaveNote,
  getTooling,
  onOpenFixture,
  onOpenGage,
}: JobsTableProps) {
  // Inline note editor: which row is open and its draft text.
  const [noteJobId, setNoteJobId] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState('');
  const [noteField, setNoteField] = useState<NoteField>('notes');
  const [savingNote, setSavingNote] = useState(false);

  const openNote = (job: Job, field: NoteField = 'notes') => {
    if (!onSaveNote) return;
    setNoteJobId(job.id);
    setNoteField(field);
    setNoteDraft((field === 'outService' ? job.outService : job.notes) ?? '');
  };
  const closeNote = () => {
    setNoteJobId(null);
    setNoteDraft('');
  };
  const saveNote = async (job: Job) => {
    if (!onSaveNote) return;
    // Out Service is required on every job: don't allow clearing it.
    if (noteField === 'outService' && !noteDraft.trim()) return;
    setSavingNote(true);
    try {
      const ok = await onSaveNote(job, noteDraft.trim(), noteField);
      if (ok !== false) closeNote();
    } finally {
      setSavingNote(false);
    }
  };

  // Row currently generating its PDF time report (shows a spinner).
  const [reportingId, setReportingId] = useState<string | null>(null);

  const handleTimeReport = async (job: Job) => {
    if (!onTimeReport) return;
    setReportingId(job.id);
    try {
      await onTimeReport(job);
    } finally {
      setReportingId(null);
    }
  };
  // Which row is currently uploading an attachment (shows a spinner).
  const [uploadingId, setUploadingId] = useState<string | null>(null);

  const handleAttachChange = async (job: Job, file: File | undefined) => {
    if (!file || !onAttachFile) return;
    setUploadingId(job.id);
    try {
      await onAttachFile(job, file);
    } finally {
      setUploadingId(null);
    }
  };

  // Merge the legacy single attachment + the attachments array into one list.
  const getAttachments = (job: Job): Array<{ url: string; name: string }> => {
    const list = [...(job.attachments ?? [])];
    if (job.attachmentUrl) {
      list.unshift({ url: job.attachmentUrl, name: job.attachmentName || 'Attachment' });
    }
    return list;
  };

  const handleRemove = (job: Job, url: string, name: string) => {
    if (!onRemoveAttachment) return;
    if (window.confirm(`Remove attachment "${name}"?`)) {
      onRemoveAttachment(job, url);
    }
  };

  // Days until the due date (negative = overdue). No date -> +Infinity so
  // those rows sort to the bottom.
  const daysUntil = (dueDate?: string): number => {
    if (!dueDate) return Infinity;
    const m = String(dueDate).match(/(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return Infinity;
    const due = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return Math.round((due.getTime() - today.getTime()) / 86400000);
  };

  // Sort by urgency: overdue (red) first, then due-soon (yellow), then
  // far-out (green), then jobs without a due date.
  const sortedJobs = [...jobs].sort(
    (a, b) => daysUntil(a.dueDate) - daysUntil(b.dueDate)
  );

  // Due-date urgency color:
  //   red    = overdue (1+ days past due)
  //   yellow = due within 1-20 days (incl. today)
  //   green  = more than 20 days out
  const getDueInfo = (dueDate?: string) => {
    if (!dueDate) return null;
    const days = daysUntil(dueDate);
    const m = String(dueDate).match(/(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return null;
    let className: string;
    if (days < 0) className = 'bg-red-500 text-white';
    else if (days <= 20) className = 'bg-yellow-400 text-black';
    else className = 'bg-green-500 text-white';
    const label =
      days < 0
        ? `${Math.abs(days)}d overdue`
        : days === 0
        ? 'Due today'
        : `${days}d left`;
    return { className, label, dateStr: `${m[2]}/${m[3]}/${m[1]}` };
  };

  return (
    <div className="jobs-table w-full bg-card rounded-2xl border border-border shadow-xl overflow-hidden">
      <div className="overflow-x-auto">
      <Table>
        <TableHeader>
          <TableRow className="bg-muted/50 hover:bg-muted/50 border-b border-border">
            <TableHead className="px-6 py-4 text-[10px] font-semibold text-muted-foreground uppercase tracking-widest w-[32%]">
              Job
            </TableHead>
            <TableHead className="px-3 py-4 text-[10px] font-semibold text-muted-foreground uppercase tracking-widest w-[12%]">
              Status
            </TableHead>
            <TableHead className="px-6 py-4 text-[10px] font-semibold text-muted-foreground uppercase tracking-widest w-[38%]">
              Notes
            </TableHead>
            <TableHead className="px-3 py-4 text-[10px] font-semibold text-muted-foreground uppercase tracking-widest text-right w-[8%]">
              File
            </TableHead>
            <TableHead className="px-3 py-4 text-[10px] font-semibold text-muted-foreground uppercase tracking-widest text-right w-[7%]">
              Actions
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {sortedJobs.map((job) => (
            <TableRow key={job.id} className="hover:bg-muted/30 border-b border-border transition-colors">
              <TableCell className="px-6 py-3">
                <div className="flex items-center gap-3">
                  <HoverFilePreview fileUrl={job.fileUrl} fileName={job.fileName}>
                    <button
                      type="button"
                      onClick={() => onViewPdf?.(job)}
                      disabled={!job.fileUrl}
                      aria-label={job.fileUrl ? 'View PDF' : 'No PDF attached'}
                      title={job.fileUrl ? undefined : 'No PDF attached'}
                      className="bg-primary/10 p-2.5 rounded-lg flex-shrink-0 hover:bg-primary/20 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                    >
                      <Eye size={16} className="text-primary" />
                    </button>
                  </HoverFilePreview>
                  <div className="flex-1 min-w-0 max-w-[460px]">
                    {(job.customer || job.dwgNumber || job.partNumber) && (
                      <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[10px] text-muted-foreground mb-0.5">
                        {job.customer && (
                          <span><span className="font-semibold text-card-foreground/70">Company:</span> {job.customer}</span>
                        )}
                        {job.dwgNumber && (
                          <span><span className="font-semibold text-card-foreground/70">DWG#:</span> <CopyNumber value={job.dwgNumber} /></span>
                        )}
                        {job.partNumber && (
                          <span><span className="font-semibold text-card-foreground/70">Part#:</span> <CopyNumber value={job.partNumber} /></span>
                        )}
                      </div>
                    )}
                    {/* Title + due badge on the same line so the row stays
                        thin (important with 40-50 records). */}
                    <div className="flex items-center gap-3 min-w-0">
                      <p className="font-semibold text-sm text-card-foreground">{job.title}</p>
                      {(() => {
                        const di = getDueInfo(job.dueDate);
                        if (!di) return null;
                        return (
                          <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md ml-auto flex-shrink-0 ${di.className}`}>
                            Due {di.dateStr} · {di.label}
                          </span>
                        );
                      })()}
                    </div>
                    {job.description && (
                      <p className="text-[10px] text-muted-foreground line-clamp-2 max-w-[440px]">
                        {job.description}
                      </p>
                    )}
                  </div>
                </div>
              </TableCell>
              <TableCell className="px-3 py-4">
                <Badge
                  className="text-white text-[9px] font-bold uppercase tracking-wider px-2.5 py-1.5 rounded-lg whitespace-normal text-left leading-tight"
                  style={{
                    backgroundColor: departments.find((d) => d.id === job.departmentId)?.color,
                  }}
                >
                  {departments.find((d) => d.id === job.departmentId)?.name}
                </Badge>
              </TableCell>
              <TableCell className="px-6 py-3">
                {/* Capped width: a long deviation note must not push the
                    File / Actions columns off screen; long ones open on hover. */}
                {noteJobId === job.id ? (
                  // Inline editor (opened by double-clicking the note).
                  <div className="min-w-[380px] max-w-[560px] space-y-1.5" onDoubleClick={(e) => e.stopPropagation()}>
                    <div className="flex items-center justify-between">
                      <span className={`text-[10px] font-semibold uppercase tracking-widest ${noteField === 'outService' ? 'text-amber-600 dark:text-amber-400' : 'text-muted-foreground'}`}>
                        {noteField === 'outService' ? 'Out Service *' : 'Notes'}
                      </span>
                      <DictationButton value={noteDraft} onChange={setNoteDraft} />
                    </div>
                    <textarea
                      autoFocus
                      value={noteDraft}
                      onChange={(e) => setNoteDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') closeNote();
                        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void saveNote(job);
                      }}
                      rows={3}
                      placeholder={noteField === 'outService' ? 'Required, in English. e.g. NO NDE > PHOSPHATE' : 'Write the note...'}
                      className="w-full rounded-lg bg-background border border-primary/60 p-2 text-xs resize-y focus:outline-none focus:ring-1 focus:ring-primary"
                    />
                    <div className="flex items-center gap-2">
                      <Button
                        size="sm"
                        onClick={() => void saveNote(job)}
                        disabled={savingNote || (noteField === 'outService' && !noteDraft.trim())}
                        className="h-7 px-3 text-[11px] bg-primary hover:bg-primary/90 text-primary-foreground"
                      >
                        {savingNote ? <Loader2 size={12} className="mr-1 animate-spin" /> : null}
                        Save
                      </Button>
                      <Button size="sm" variant="outline" onClick={closeNote} disabled={savingNote} className="h-7 px-3 text-[11px]">
                        Cancel
                      </Button>
                      <span className="text-[10px] text-muted-foreground">Ctrl+Enter to save · Esc to cancel</span>
                    </div>
                  </div>
                ) : (
                <div className="min-w-[380px] max-w-[560px] flex items-center gap-2">
                  {/* Out Service first, then the note to its right. */}
                  {job.outService && (
                    <span
                      onDoubleClick={() => openNote(job, 'outService')}
                      onClick={() => {
                        if (window.matchMedia('(hover: none)').matches) openNote(job, 'outService');
                      }}
                      title={onSaveNote ? 'Double-click to edit Out Service (on phone: one tap)' : undefined}
                      className={`inline-flex items-center gap-1 flex-shrink-0 ${onSaveNote ? 'cursor-text rounded px-1 -mx-1 hover:bg-muted/60' : ''}`}
                    >
                      <span className="text-[9px] font-bold uppercase tracking-wider text-amber-600 dark:text-amber-400 bg-amber-400/15 border border-amber-400/30 rounded-md px-1.5 py-0.5">
                        Out Service
                      </span>
                      <span className="text-[11px] text-amber-700 dark:text-amber-300 whitespace-nowrap">
                        {job.outService}
                      </span>
                    </span>
                  )}
                  {/* Double-click the note to edit it in place. */}
                  <span
                    onDoubleClick={() => openNote(job)}
                    // Phones/tablets: double-tap zooms (iPhone doesn't send a
                    // double-click), so a single tap opens the editor there.
                    onClick={() => {
                      if (window.matchMedia('(hover: none)').matches) openNote(job);
                    }}
                    title={onSaveNote ? 'Doble clic para editar la nota (en teléfono: un toque)' : undefined}
                    className={`min-w-0 ${onSaveNote ? 'cursor-text rounded px-1 -mx-1 hover:bg-muted/60' : ''}`}
                  >
                    {job.notes && job.notes.length > 60 ? (
                      <LongNote text={job.notes} label="Notes" className="text-muted-foreground" />
                    ) : (
                      <span className="text-xs text-muted-foreground truncate block">
                        {job.notes || '—'}
                      </span>
                    )}
                  </span>
                  {/* Deviation reason text, colored to match the unified DEV
                      icon in the actions column (red = pending, green =
                      approved, gray = rejected). */}
                  {job.deviationStatus && job.deviation && (
                    <LongNote
                      text={job.deviation}
                      label={`Deviation · ${job.deviationStatus === 'accepted' ? 'approved' : job.deviationStatus === 'pending' ? 'pending' : 'rejected'}`}
                      className={
                        job.deviationStatus === 'pending'
                          ? 'text-red-600 dark:text-red-400'
                          : job.deviationStatus === 'accepted'
                          ? 'text-green-600 dark:text-green-400'
                          : 'text-zinc-500 dark:text-zinc-400'
                      }
                    />
                  )}
                </div>
                )}
              </TableCell>
              <TableCell className="px-3 py-4 align-middle">
                <div className="flex flex-row flex-nowrap items-center justify-end gap-x-1.5">
                  {job.fileUrl && (
                    <button
                      type="button"
                      onClick={() => onViewPdf?.(job)}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-primary hover:bg-primary/10 rounded-md px-2 py-1 transition-colors"
                    >
                      <Eye size={13} />
                      View
                    </button>
                  )}
                  {/* Each extra attachment: open it, or remove it (revisions). */}
                  {getAttachments(job).map((att) => (
                    <div key={att.url} className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => window.open(att.url, '_blank', 'noopener')}
                        title={att.name}
                        className="inline-flex items-center gap-1.5 text-[11px] font-medium text-primary hover:bg-primary/10 rounded-md px-2 py-1 max-w-[120px] transition-colors"
                      >
                        <Paperclip size={13} className="flex-shrink-0" />
                        <span className="truncate">{att.name}</span>
                      </button>
                      {onRemoveAttachment && (
                        <button
                          type="button"
                          onClick={() => handleRemove(job, att.url, att.name)}
                          title="Remove attachment"
                          className="text-muted-foreground hover:text-destructive hover:bg-destructive/10 rounded-md p-1 transition-colors"
                        >
                          <X size={13} />
                        </button>
                      )}
                    </div>
                  ))}
                  {!job.fileUrl && getAttachments(job).length === 0 && (
                    <span className="text-muted-foreground">—</span>
                  )}
                  {onAttachFile && (
                    <label className="cursor-pointer">
                      <input
                        type="file"
                        className="hidden"
                        disabled={uploadingId === job.id}
                        onChange={(e) => {
                          handleAttachChange(job, e.target.files?.[0]);
                          e.target.value = '';
                        }}
                      />
                      <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground hover:text-primary hover:bg-primary/10 rounded-md px-2 py-1 transition-colors">
                        {uploadingId === job.id ? (
                          <Loader2 size={14} className="animate-spin" />
                        ) : (
                          <Paperclip size={14} />
                        )}
                        {uploadingId === job.id ? 'Uploading…' : 'Attach'}
                      </span>
                    </label>
                  )}
                </div>
              </TableCell>
              <TableCell className="px-3 py-4">
                <div className="flex items-center justify-end gap-1">
                  {/* Return to Active: only on the Shipped tab, undoes a job
                      that was shipped by mistake. */}
                  {onReturnToActive && (
                    <button
                      type="button"
                      onClick={() => onReturnToActive(job)}
                      title="Return to Active"
                      className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-primary hover:text-primary-foreground hover:bg-primary border border-primary/40 rounded-md px-2 py-1 mr-1 transition-colors"
                    >
                      <Undo2 size={12} />
                      Return
                    </button>
                  )}
                  {/* Fixtures / gages kept for this part: blinking green.
                      One record opens straight away; several show a list. */}
                  {getTooling && (() => {
                    const t = getTooling(job);
                    return (
                      <>
                        <ToolingButton
                          kind="fixture"
                          items={t.fixtures}
                          onOpen={(f) => onOpenFixture?.(f as Fixture)}
                        />
                        <ToolingButton
                          kind="gage"
                          items={t.gages}
                          onOpen={(g) => onOpenGage?.(g as Gage)}
                        />
                      </>
                    );
                  })()}
                  {/* Unified DEV badge: one icon, three colors for the three
                      deviation states. Red = pending (not approved yet),
                      green = approved, gray = rejected. Click opens the job. */}
                  {(job.deviationStatus === 'pending' || job.deviationStatus === 'accepted' || job.deviationStatus === 'rejected') && (
                    <button
                      type="button"
                      onClick={() => onEditJob?.(job)}
                      title={`Deviation ${
                        job.deviationStatus === 'accepted'
                          ? 'approved'
                          : job.deviationStatus === 'pending'
                          ? 'pending approval'
                          : 'rejected'
                      }${job.deviation ? `: ${job.deviation}` : ''}`}
                      className={`inline-flex items-center gap-1 text-[9px] font-bold uppercase tracking-wider text-white rounded-md px-1.5 py-1 mr-1 transition-colors ${
                        job.deviationStatus === 'accepted'
                          ? 'bg-green-600 hover:bg-green-700'
                          : job.deviationStatus === 'pending'
                          ? 'bg-red-600 hover:bg-red-700'
                          : 'bg-zinc-600 hover:bg-zinc-700'
                      }`}
                    >
                      <AlertTriangle size={11} />
                      DEV
                    </button>
                  )}
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => onEditJob?.(job)}
                    className="h-8 w-8 text-muted-foreground hover:text-primary hover:bg-primary/10 rounded-lg"
                    title="Edit job"
                  >
                    <Pencil size={16} />
                  </Button>
                  {/* PDF time report: all departments worked + hours + total.
                      Shown on the Shipped tab so the final build time of a
                      sent part is one click away. */}
                  {onTimeReport && (
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => handleTimeReport(job)}
                      disabled={reportingId === job.id}
                      className="h-8 w-8 text-amber-600 dark:text-amber-400 hover:text-white hover:bg-amber-500 rounded-lg"
                      title="Part time report (PDF) — departments worked & total hours"
                    >
                      {reportingId === job.id ? (
                        <Loader2 size={16} className="animate-spin" />
                      ) : (
                        <FileClock size={16} />
                      )}
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => onViewHistory(job)}
                    className="h-8 w-8 text-muted-foreground hover:text-primary hover:bg-primary/10 rounded-lg"
                    title="History"
                  >
                    <Clock size={16} />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => {
                      if (window.confirm(`Delete job "${job.title}"? This cannot be undone.`)) {
                        onDeleteJob(job.id);
                      }
                    }}
                    className="h-8 w-8 text-muted-foreground hover:text-destructive hover:bg-destructive/10 rounded-lg"
                    title="Delete job"
                  >
                    <Trash2 size={16} />
                  </Button>
                </div>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      </div>

      {jobs.length === 0 && (
        <div className="p-20 text-center">
          <FileText size={48} className="mx-auto mb-4 text-muted-foreground opacity-30" />
          <p className="font-semibold uppercase text-[11px] tracking-widest text-muted-foreground">
            No jobs
          </p>
        </div>
      )}
    </div>
  );
}

// Blinking green FIX / GAGE button for the Actions column.
function ToolingButton({
  kind,
  items,
  onOpen,
}: {
  kind: 'fixture' | 'gage';
  items: Array<Fixture | Gage>;
  onOpen: (item: Fixture | Gage) => void;
}) {
  if (items.length === 0) return null;
  const Icon = kind === 'fixture' ? Wrench : Ruler;
  const label = kind === 'fixture' ? 'FIX' : 'GAGE';
  const noun = kind === 'fixture' ? 'Fixture' : 'Gage';
  const describe = (it: Fixture | Gage) =>
    [it.name, it.place && `@ ${it.place}`, it.jobNumber && `JOB# ${it.jobNumber}`]
      .filter(Boolean)
      .join(' · ') || noun;
  const cls =
    'tooling-blink inline-flex items-center gap-1 text-[9px] font-bold uppercase tracking-wider text-white bg-green-600 hover:bg-green-700 rounded-md px-1.5 py-1 mr-1 whitespace-nowrap';
  const content = (
    <>
      <Icon size={11} />
      {label}
      {items.length > 1 && <span className="bg-white/25 rounded px-1">{items.length}</span>}
    </>
  );

  if (items.length === 1) {
    return (
      <button
        type="button"
        onClick={() => onOpen(items[0])}
        title={`${noun} for this part: ${describe(items[0])} — click to open`}
        className={cls}
      >
        {content}
      </button>
    );
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" title={`${items.length} ${noun.toLowerCase()}s for this part`} className={cls}>
          {content}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel className="text-[10px] uppercase tracking-widest">
          {noun}s for this part
        </DropdownMenuLabel>
        {items.map((it) => (
          <DropdownMenuItem key={it.id} onSelect={() => onOpen(it)} className="text-xs gap-2">
            <Icon size={13} className="text-green-600" />
            {describe(it)}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
