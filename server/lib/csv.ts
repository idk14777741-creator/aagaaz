/**
 * CSV helpers.
 *
 * Export is spreadsheet-facing, so every string cell is guarded against
 * formula injection: a value beginning with =, +, -, @, tab or carriage return
 * is prefixed with an apostrophe and therefore imported as text. Numbers stay
 * numbers.
 */

const FORMULA_LEAD = /^[=+\-@\t\r]/;

function escapeCell(value: string | number | null | undefined): string {
  let raw = value === null || value === undefined ? '' : String(value);
  if (typeof value === 'string' && FORMULA_LEAD.test(raw)) {
    raw = `'${raw}`;
  }
  return /[",\n\r]/.test(raw) ? `"${raw.replace(/"/g, '""')}"` : raw;
}

export function toCsv(rows: (string | number | null | undefined)[][]): string {
  return rows.map((row) => row.map(escapeCell).join(',')).join('\r\n');
}

