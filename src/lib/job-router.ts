/**
 * Reads a job's router (the "Route Sheet" scan attached to the job) so the
 * assistants can answer from it. Routers are scans from the copier with no
 * text in them, so they go through OCR.
 */
import { bucket, firestore } from './firebase-admin';
import { jobsDB, departmentsDB, type StoredDepartment, type StoredJob } from './json-db';
import { readRouterWithGemini } from './gemini-router';
import { ocrRows } from './ocr';

type Lang = 'es' | 'en';

interface JobFile {
  url: string;
  name: string;
}

// The pages of a file that are a route sheet, as text.
interface FileRead {
  routePages: string[];
  otherText: string;
}

const norm = (s?: string) => (s ?? '').trim().toLowerCase();
const ROUTE_PAGE = /route\s*sheet|oper\s*#|operation\s+description/i;
// Less than this on every page = OCR couldn't really read it.
const MIN_TEXT = 60;
const MAX_CHARS = 8000;

/** Every file on the job, the ones named like a router first. */
function jobFiles(job: StoredJob): JobFile[] {
  const all: JobFile[] = [
    { url: job.fileUrl ?? '', name: job.fileName ?? '' },
    { url: job.attachmentUrl ?? '', name: job.attachmentName ?? '' },
    ...(job.attachments ?? []),
  ];
  const seen = new Set<string>();
  return all
    .filter((f) => f.url && !seen.has(f.url) && seen.add(f.url))
    .sort((a, b) => Number(/rout/i.test(b.name)) - Number(/rout/i.test(a.name)));
}

const storagePath = (url: string) => {
  const m = url.match(/\/o\/([^?]+)/);
  return m ? decodeURIComponent(m[1]) : null;
};

// Uploaded files never change (each upload gets its own path), so one read
// per file is enough for the life of the server.
const cache = new Map<string, FileRead>();
const CACHE_MAX = 100;

async function readFile(path: string): Promise<FileRead> {
  const hit = cache.get(path);
  if (hit) return hit;

  const file = bucket.file(path);
  const [[metadata], [buffer]] = await Promise.all([file.getMetadata(), file.download()]);
  const mime = metadata.contentType || (/\.pdf$/i.test(path) ? 'application/pdf' : 'image/jpeg');

  let pages: string[] = [];
  try {
    pages = await ocrRows(buffer, mime === 'application/pdf');
  } catch (error) {
    console.error('Router OCR error:', error);
  }
  // Blank, too faint or handwritten for OCR: let Gemini look at it.
  if (pages.every((p) => p.trim().length < MIN_TEXT)) {
    const text = await readRouterWithGemini(buffer, mime);
    if (text) pages = [text];
  }

  const read: FileRead = {
    routePages: pages.filter((p) => ROUTE_PAGE.test(p)),
    otherText: pages.filter((p) => !ROUTE_PAGE.test(p)).join('\n').trim(),
  };
  // A failed read is not kept, so asking again tries again.
  if (read.routePages.length || read.otherText) {
    if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!);
    cache.set(path, read);
  }
  return read;
}

/** Where the job is on the board and its last moves: the scan is made before
 *  the work starts, so this is what tells which operation it is on. */
function boardStatus(job: StoredJob, departments: StoredDepartment[], lang: Lang): string {
  const t = (es: string, en: string) => (lang === 'es' ? es : en);
  const dept = (id?: string, name?: string) => name || departments.find((d) => d.id === id)?.name || '?';
  const now = job.shipped
    ? t('ya fue enviado', 'already shipped')
    : `${t('está en', 'is in')} ${dept(job.departmentId)}${job.inProgress ? t(' (en progreso)', ' (in progress)') : ''}`;
  const moves = (job.history ?? [])
    .filter((h) => h.fromDeptId && h.toDeptId && h.fromDeptId !== h.toDeptId)
    .slice(-6)
    .map((h) => `${dept(h.fromDeptId, h.fromDeptName)} → ${dept(h.toDeptId, h.toDeptName)} (${h.timestamp.slice(0, 10)})`);
  return [
    `${t('En el tablero', 'On the board')}: ${now}.`,
    moves.length ? `${t('Últimos movimientos', 'Last moves')}: ${moves.join('; ')}.` : '',
    job.notes?.trim() ? `${t('Nota', 'Note')}: ${job.notes.trim()}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

/** Just the job's route sheet text, or '' when it has none or can't be read. */
export async function routeSheetText(job: StoredJob): Promise<string> {
  for (const file of jobFiles(job)) {
    const path = storagePath(file.url);
    if (!path) continue;
    try {
      const { routePages } = await readFile(path);
      if (routePages.length) return routePages.join('\n');
    } catch (error) {
      console.error('Router file error:', path, error);
    }
  }
  return '';
}

/**
 * The router of a job as plain text plus where the job is on the board, or
 * the reason it can't be read.
 */
export async function readJobRouter(jobNumber: string, lang: Lang): Promise<{ text?: string; error?: string }> {
  const t = (es: string, en: string) => (lang === 'es' ? es : en);
  const wanted = norm(jobNumber).replace(/^job\s*#?\s*/, '');
  const [jobs, departments] = await Promise.all([jobsDB.findAll(), departmentsDB.findAll()]);
  const job = (jobs as StoredJob[]).find((j) => norm(j.jobNumber || j.title) === wanted);

  if (!job) {
    const archived = wanted
      ? await firestore.collection('jobHistory').where('jobNumber', '==', wanted.toUpperCase()).limit(1).get()
      : null;
    return {
      error: archived && !archived.empty
        ? t(
            `El JOB# ${wanted} está en el Historial de Access; su router no está guardado en la app.`,
            `JOB# ${wanted} is in the Access history; its router isn't stored in the app.`
          )
        : t(`No encontré el JOB# ${jobNumber || '?'}.`, `Couldn't find JOB# ${jobNumber || '?'}.`),
    };
  }

  const label = `JOB# ${job.jobNumber || job.title}`;
  const board = boardStatus(job, departments, lang);
  const files = jobFiles(job);
  if (!files.length) {
    return { error: `${t(`${label} no tiene ningún PDF adjunto.`, `${label} has no PDF attached.`)}\n${board}` };
  }

  let other: { name: string; text: string } | null = null;
  for (const file of files) {
    const path = storagePath(file.url);
    if (!path) continue;
    let read: FileRead;
    try {
      read = await readFile(path);
    } catch (error) {
      console.error('Router file error:', path, error);
      continue;
    }
    if (read.routePages.length) {
      const body = read.routePages.join('\n\n').slice(0, MAX_CHARS);
      return { text: `📄 ${t('Router de', 'Router for')} ${label} (${file.name.trim() || 'PDF'}):\n${body}\n\n${board}` };
    }
    if (read.otherText && !other) other = { name: file.name.trim() || 'PDF', text: read.otherText };
  }

  if (other) {
    return {
      text:
        `⚠️ ${t(
          `No encontré una hoja de ruta en los archivos de ${label}. Esto es lo que dice ${other.name}:`,
          `No route sheet found in the files of ${label}. This is what ${other.name} says:`
        )}\n${other.text.slice(0, 3000)}\n\n${board}`,
    };
  }
  return {
    error: `${t(
      `El PDF de ${label} es un escaneo que no se puede leer. Ábrelo desde la tarjeta del trabajo.`,
      `The PDF of ${label} is a scan that can't be read. Open it from the job card.`
    )}\n${board}`,
  };
}
