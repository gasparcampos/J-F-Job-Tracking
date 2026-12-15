'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Loader2 } from 'lucide-react';
import { toProxyUrl } from '@/lib/file-url';

const OPEN_DELAY = 250; // ms — avoids popping open while the mouse just passes by
const MAX_W = 1100; // two pages side by side
const MAX_H = 800;
const GAP = 12;
const LETTER = (2 * 8.5) / 11; // two letter pages (w/h), used until the real size is known
// Router packets: page 1 is the route sheet, page 2 is the drawing — show both.
const PREVIEW_PAGES = 2;
const PAGE_GAP = 16; // canvas px between pages

type Page = { url: string; aspect: number };

// The first pages of each PDF rendered once, then reused on every later hover.
const pageCache = new Map<string, Promise<Page>>();

function renderFirstPages(src: string): Promise<Page> {
  let p = pageCache.get(src);
  if (!p) {
    p = (async () => {
      const pdfjsLib = await import('pdfjs-dist');
      pdfjsLib.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';
      // wasmUrl: decoders for scanned (CCITT/JBIG2) pages, same as the viewer.
      const doc = await pdfjsLib.getDocument({ url: src, wasmUrl: '/pdfjs-wasm/' }).promise;
      try {
        const n = Math.min(PREVIEW_PAGES, doc.numPages);
        const pages = await Promise.all(Array.from({ length: n }, (_, i) => doc.getPage(i + 1)));
        // Every page scaled to the same height and laid side by side; ~2x the
        // box height so lines and small text stay crisp.
        const targetH = 1600;
        const views = pages.map((pg) => pg.getViewport({ scale: targetH / pg.getViewport({ scale: 1 }).height }));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(views.reduce((w, v) => w + v.width, 0) + PAGE_GAP * (n - 1));
        canvas.height = targetH;
        const ctx = canvas.getContext('2d')!;
        ctx.fillStyle = '#9ca3af'; // gap between pages
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        let x = 0;
        for (let i = 0; i < n; i++) {
          const pc = document.createElement('canvas');
          pc.width = Math.round(views[i].width);
          pc.height = Math.round(views[i].height);
          const pctx = pc.getContext('2d')!;
          pctx.fillStyle = '#ffffff';
          pctx.fillRect(0, 0, pc.width, pc.height);
          await pages[i].render({ canvas: pc, canvasContext: pctx, viewport: views[i], background: '#ffffff' }).promise;
          ctx.drawImage(pc, x, 0);
          x += pc.width + PAGE_GAP;
        }
        return { url: canvas.toDataURL('image/jpeg', 0.88), aspect: canvas.width / canvas.height };
      } finally {
        doc.destroy();
      }
    })();
    pageCache.set(src, p);
    p.catch(() => pageCache.delete(src));
  }
  return p;
}

type Box = { left: number; top: number; width: number; height: number };

/** Size the preview to the page's shape and place it beside the trigger, inside the viewport. */
function placeBox(r: DOMRect, aspect: number): Box {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const maxW = Math.min(MAX_W, vw - GAP * 2);
  const maxH = Math.min(MAX_H, vh - GAP * 2);
  let width = maxW;
  let height = width / aspect;
  if (height > maxH) {
    height = maxH;
    width = height * aspect;
  }
  // Prefer the right side of the trigger; flip left if there's no room.
  let left = r.right + GAP;
  if (left + width > vw - GAP) left = Math.max(GAP, r.left - GAP - width);
  // Center vertically on the trigger, clamped to the viewport.
  const top = Math.min(Math.max(GAP, r.top + r.height / 2 - height / 2), vh - GAP - height);
  return { left, top, width, height };
}

/**
 * Wraps a trigger (e.g. the View PDF eye) and shows a floating preview of the
 * job's file (route sheet + drawing pages of the PDF, or the image) while the mouse rests on it.
 * Rendered in a portal so the table can't clip it. Display-only: clicks still
 * go to the trigger.
 */
export function HoverFilePreview({
  fileUrl,
  fileName,
  children,
}: {
  fileUrl?: string | null;
  fileName?: string | null;
  children: ReactNode;
}) {
  const anchorRef = useRef<HTMLSpanElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [box, setBox] = useState<Box | null>(null);
  const [img, setImg] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  const typeSource = (fileName || fileUrl?.split('?')[0] || '').toLowerCase();
  const isImage = /\.(jpg|jpeg|png|gif|webp)$/i.test(typeSource);
  const src = fileUrl ? toProxyUrl(fileUrl) : '';

  const clear = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };

  const close = () => {
    clear();
    setBox(null);
  };

  const open = () => {
    if (!src) return;
    clear();
    timer.current = setTimeout(() => {
      const r = anchorRef.current?.getBoundingClientRect();
      if (!r) return;
      setImg(null);
      setFailed(false);
      setBox(placeBox(r, LETTER));
    }, OPEN_DELAY);
  };

  // Load the page (or image) once the preview opens, then fit the box to it.
  const showing = !!box;
  useEffect(() => {
    if (!showing || !src) return;
    let cancelled = false;
    const show = (url: string, aspect: number) => {
      if (cancelled) return;
      setImg(url);
      const r = anchorRef.current?.getBoundingClientRect();
      if (r && aspect > 0 && Number.isFinite(aspect)) setBox(placeBox(r, aspect));
    };
    if (isImage) {
      const el = new Image();
      el.onload = () => show(src, el.naturalWidth / el.naturalHeight);
      el.onerror = () => !cancelled && setFailed(true);
      el.src = src;
    } else {
      renderFirstPages(src).then(
        (p) => show(p.url, p.aspect),
        () => !cancelled && setFailed(true),
      );
    }
    return () => {
      cancelled = true;
    };
  }, [showing, isImage, src]);

  // Scrolling moves the trigger away from the preview — just hide it.
  useEffect(() => {
    if (!showing) return;
    window.addEventListener('scroll', close, true);
    return () => window.removeEventListener('scroll', close, true);
  }, [showing]);

  useEffect(() => clear, []);

  return (
    <span
      ref={anchorRef}
      className="inline-flex flex-shrink-0"
      onMouseEnter={open}
      onMouseLeave={close}
      onMouseDown={close}
    >
      {children}
      {box &&
        createPortal(
          <div
            className="fixed z-[100] overflow-hidden rounded-xl border border-border bg-white shadow-2xl pointer-events-none"
            style={box}
          >
            {img ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={img} alt={fileName || 'preview'} className="h-full w-full object-contain" />
            ) : failed && !isImage ? (
              // PDF.js couldn't draw it: fall back to the browser's own PDF engine.
              <iframe
                src={`${src}#toolbar=0&navpanes=0&statusbar=0&messages=0&view=Fit`}
                title={fileName || 'PDF'}
                tabIndex={-1}
                className="h-full w-full bg-white"
                style={{ border: 'none' }}
              />
            ) : failed ? (
              <div className="flex h-full items-center justify-center text-xs text-muted-foreground">
                No se pudo cargar el archivo
              </div>
            ) : (
              <div className="flex h-full items-center justify-center bg-muted text-muted-foreground">
                <Loader2 size={22} className="animate-spin" />
              </div>
            )}
          </div>,
          document.body,
        )}
    </span>
  );
}
