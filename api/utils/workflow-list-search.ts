/** List searches are literal substrings. The global script search has a separate contract. */
export function parseWorkflowListSearch(value: unknown): string | null {
  if (value === undefined) return '';
  if (typeof value !== 'string' || value.length > 200) return null;
  return value.trim();
}
