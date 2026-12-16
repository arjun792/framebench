const EIGHTHS = ['', '⅛', '¼', '⅜', '½', '⅝', '¾', '⅞'];

/** Nearest eighth of an inch, as a shop label such as 1½″. */
export function formatInches(value: number): string {
  if (!Number.isFinite(value)) return '—';
  const negative = value < 0;
  let eighths = Math.round(Math.abs(value) * 8);
  const whole = Math.floor(eighths / 8);
  eighths -= whole * 8;
  const frac = EIGHTHS[eighths] ?? '';
  const num = whole === 0 ? frac || '0' : `${whole}${frac}`;
  return `${negative ? '-' : ''}${num}″`;
}

export function formatPair(width: number, height: number): string {
  const left = formatInches(width).replace(/″$/, '');
  const right = formatInches(height).replace(/″$/, '');
  return `${left} × ${right}`;
}

export function formatCm(inches: number): string {
  if (!Number.isFinite(inches)) return '—';
  return (inches * 2.54).toFixed(1);
}

export function downloadName(jobName: string): string {
  const base = jobName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return `${base || 'frame-desk'}-preview.png`;
}
