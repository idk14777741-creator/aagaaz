/**
 * Input normalisation shared by registration and invitation lookup. Rules are
 * intentionally strict so that one student cannot be registered twice through
 * whitespace or case tricks.
 */

export function normalizeName(input: string): string {
  return input
    .normalize('NFKC')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeNameKey(input: string): string {
  return normalizeName(input).toLowerCase().replace(/[^a-z0-9]/g, '');
}

export function normalizeEmail(input: string): string {
  return input.normalize('NFKC').trim().toLowerCase();
}

/**
 * Students often type their name in capitals. The invitation sets names in a
 * display face, so normalise shouty input to title case while leaving mixed
 * case names untouched. Initials stay capitalised.
 */
export function toDisplayName(input: string): string {
  const name = normalizeName(input);
  if (!name) return 'Guest';
  const lettersOnly = name.replace(/[^A-Za-z]/g, '');
  if (lettersOnly.length === 0 || lettersOnly !== lettersOnly.toUpperCase()) return name;
  return name
    .toLowerCase()
    .split(' ')
    .map((word) => (word.length <= 2 ? word.toUpperCase() : word.charAt(0).toUpperCase() + word.slice(1)))
    .join(' ');
}
