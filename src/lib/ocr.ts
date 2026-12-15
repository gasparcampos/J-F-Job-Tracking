interface Vertex {
  x?: number | null;
  y?: number | null;
}
interface PageAnnotation {
  text?: string | null;
  pages?: {
    width?: number | null;
    height?: number | null;
    blocks?: {
      paragraphs?: {
        words?: {
          symbols?: { text?: string | null }[] | null;
          boundingBox?: { vertices?: Vertex[] | null; normalizedVertices?: Vertex[] | null } | null;
        }[] | null;
      }[] | null;
    }[] | null;
  }[] | null;
}

/**
 * Google Cloud Vision OCR for photos and scanned PDFs (prints, route
 * sheets). Same credentials as Firebase Admin.
 */
async function annotatePages(buffer: Buffer, isPdf: boolean): Promise<PageAnnotation[]> {
  const visionMod = await import('@google-cloud/vision');
  const Client = visionMod.default.ImageAnnotatorClient;
  const client = new Client({
    projectId: process.env.FIREBASE_PROJECT_ID,
    credentials:
      process.env.FIREBASE_CLIENT_EMAIL && process.env.FIREBASE_PRIVATE_KEY
        ? {
            client_email: process.env.FIREBASE_CLIENT_EMAIL,
            private_key: process.env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, '\n'),
          }
        : undefined,
  });

  if (isPdf) {
    // No `pages` set = Vision reads the first 5 pages (route sheet + drawing).
    const [result] = await client.batchAnnotateFiles({
      requests: [
        {
          inputConfig: { mimeType: 'application/pdf', content: buffer },
          features: [{ type: 'DOCUMENT_TEXT_DETECTION' }],
        },
      ],
    });
    return (result.responses?.[0]?.responses ?? []).map((r) => (r.fullTextAnnotation ?? {}) as PageAnnotation);
  }

  const [result] = await client.documentTextDetection({ image: { content: buffer } });
  return [(result.fullTextAnnotation ?? {}) as PageAnnotation];
}

export async function ocrBuffer(buffer: Buffer, isPdf: boolean): Promise<string> {
  return (await annotatePages(buffer, isPdf)).map((p) => p.text ?? '').join('\n');
}

/**
 * Same OCR, one string per page, with the text put back in printed rows.
 * Vision's own text goes column by column on tables, which separates a route
 * sheet's operation numbers from their descriptions.
 */
export async function ocrRows(buffer: Buffer, isPdf: boolean): Promise<string[]> {
  return (await annotatePages(buffer, isPdf)).map((p) => rowsFromWords(p) || (p.text ?? ''));
}

function rowsFromWords(annotation: PageAnnotation): string {
  const page = annotation.pages?.[0];
  if (!page) return '';
  // PDFs give 0-1 coordinates, images give pixels.
  const w = page.width || 1;
  const h = page.height || 1;
  const words = (page.blocks ?? [])
    .flatMap((b) => b.paragraphs ?? [])
    .flatMap((p) => p.words ?? [])
    .map((word) => {
      const box = word.boundingBox;
      const pts = box?.normalizedVertices?.length
        ? box.normalizedVertices.map((v) => ({ x: (v.x ?? 0) * w, y: (v.y ?? 0) * h }))
        : (box?.vertices ?? []).map((v) => ({ x: v.x ?? 0, y: v.y ?? 0 }));
      return { text: (word.symbols ?? []).map((s) => s.text ?? '').join(''), pts };
    })
    .filter((word) => word.text && word.pts.length === 4);
  if (!words.length) return '';

  // Direction the text runs in (crooked or sideways scans), from the longest
  // words: the first two corners are the top edge of a word.
  const angles = [...words]
    .sort((a, b) => b.text.length - a.text.length)
    .slice(0, 40)
    .map(({ pts }) => Math.atan2(pts[1].y - pts[0].y, pts[1].x - pts[0].x))
    .sort((a, b) => a - b);
  const angle = angles[Math.floor(angles.length / 2)];
  const cos = Math.cos(-angle);
  const sin = Math.sin(-angle);

  const placed = words
    .map(({ text, pts }) => {
      const r = pts.map(({ x, y }) => ({ x: x * cos - y * sin, y: x * sin + y * cos }));
      const ys = r.map((v) => v.y);
      const xs = r.map((v) => v.x);
      const top = Math.min(...ys);
      const bottom = Math.max(...ys);
      return { text, left: Math.min(...xs), right: Math.max(...xs), mid: (top + bottom) / 2, height: bottom - top };
    })
    .sort((a, b) => a.mid - b.mid);

  const heights = placed.map((p) => p.height).sort((a, b) => a - b);
  const typical = heights[Math.floor(heights.length / 2)] || 1;

  const rows: (typeof placed)[] = [];
  let rowMid = -Infinity;
  for (const word of placed) {
    if (word.mid - rowMid > typical * 0.6) {
      rows.push([word]);
      rowMid = word.mid;
    } else {
      const row = rows[rows.length - 1];
      row.push(word);
      rowMid = row.reduce((sum, p) => sum + p.mid, 0) / row.length;
    }
  }

  return rows
    .map((row) => {
      row.sort((a, b) => a.left - b.left);
      return row.reduce((line, word, i) => {
        if (!i) return word.text;
        // Vision splits "12.100/12.090" into several words: only leave a
        // space where the paper has one.
        const gap = word.left - row[i - 1].right;
        return line + (gap > typical * 1.5 ? '  ' : gap > typical * 0.25 ? ' ' : '') + word.text;
      }, '');
    })
    .join('\n');
}
