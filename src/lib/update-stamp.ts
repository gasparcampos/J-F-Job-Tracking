/** Today as MM/DD/YYYY, for "Printed:" lines on labels. */
export function printedToday(): string {
  const t = new Date();
  return `${String(t.getMonth() + 1).padStart(2, '0')}/${String(t.getDate()).padStart(2, '0')}/${t.getFullYear()}`;
}

/**
 * Notes with today's "UPDATE @ MM/DD/YY" (as in Access): replaces an UPDATE
 * stamp already there, otherwise goes after what's written.
 */
export function stampUpdate(notes = ''): string {
  const t = new Date();
  const stamp = `UPDATE @ ${String(t.getMonth() + 1).padStart(2, '0')}/${String(t.getDate()).padStart(2, '0')}/${String(t.getFullYear()).slice(2)}`;
  const re = /UPDATE\s*@\s*\d{1,2}\/\d{1,2}\/\d{2,4}/i;
  if (re.test(notes)) return notes.replace(re, stamp);
  return notes.trim() ? `${notes.trim()} ${stamp}` : stamp;
}
