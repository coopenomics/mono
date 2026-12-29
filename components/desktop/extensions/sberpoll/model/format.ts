export function formatSberpollDate(val?: unknown): string {
  if (typeof val !== 'string' && !(val instanceof Date)) return '—';
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return '—';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  return `${dd}.${mm}.${d.getFullYear()}`;
}

export function formatSberpollDateTime(val?: unknown): string {
  if (typeof val !== 'string' && !(val instanceof Date)) return '—';
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return '—';
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${formatSberpollDate(d)} ${hh}:${min}`;
}
