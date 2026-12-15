'use client';

import { useState } from 'react';
import { Check } from 'lucide-react';

/** The number alone: "698.41455 REV H" -> "698.41455", "2460708 REV B.2" -> "2460708". */
export const withoutRev = (v: string) => v.replace(/\s*\bREV\b.*$/i, '').trim();

async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    // Fallback for browsers that block the clipboard API.
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
  }
}

/** Shows a DWG# / Part# as it is; one click copies the number without the REV. */
export function CopyNumber({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  const number = withoutRev(value);
  return (
    <button
      type="button"
      onClick={async (e) => {
        e.stopPropagation();
        await copyText(number);
        setCopied(true);
        setTimeout(() => setCopied(false), 1200);
      }}
      title={`Clic para copiar: ${number}`}
      className="relative cursor-copy rounded px-0.5 hover:bg-primary/15 hover:text-card-foreground transition-colors"
    >
      {value}
      {copied && (
        <span className="absolute left-0 -top-5 z-10 inline-flex items-center gap-0.5 whitespace-nowrap rounded bg-green-600 px-1.5 py-0.5 font-bold text-white shadow">
          <Check size={10} /> Copiado {number}
        </span>
      )}
    </button>
  );
}
