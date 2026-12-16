// Also the ways it was typed by hand: "UPDATE @ 12/14/2026", "Update: 12/14/26".
const UPDATED_RE = /\bupdated?\s*[:@]?\s*\d{1,2}[/-]\d{1,2}[/-]\d{2,4}/i;

/** M/D/YYYY in the shop's local time (not UTC, which is tomorrow by evening). */
function localDate(d: Date): string {
  return `${d.getMonth() + 1}/${d.getDate()}/${d.getFullYear()}`;
}

/**
 * Puts "Updated M/D/YYYY" in a note. A date already there is replaced, so
 * printing again doesn't pile up lines; any other text is kept.
 */
export function stampUpdatedNote(notes: string, date: Date = new Date()): string {
  const stamp = `Updated ${localDate(date)}`;
  if (UPDATED_RE.test(notes)) return notes.replace(UPDATED_RE, stamp);
  const rest = notes.trimEnd();
  return rest ? `${rest}\n${stamp}` : stamp;
}
