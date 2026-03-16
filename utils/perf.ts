/**
 * Lightweight performance timing utility for bottleneck analysis.
 * All output goes to console.log with a [PERF] prefix for easy filtering.
 * Enable with: EXPO_PUBLIC_PERF_LOGS=true in your .env
 */

const ENABLED = __DEV__ && process.env.EXPO_PUBLIC_PERF_LOGS === 'true';

const fmt = (ms: number): string => `${ms.toFixed(0)}ms`;

export function perfLog(stage: string, detail?: string | Record<string, number | string>) {
  if (!ENABLED) return;
  const now = Date.now();
  const suffix = detail
    ? typeof detail === 'string'
      ? ` | ${detail}`
      : ' | ' + Object.entries(detail).map(([k, v]) => `${k}=${v}`).join(' ')
    : '';
  console.log(`[PERF] ${stage}${suffix} @${now}`);
}

/**
 * Measure elapsed time from a start timestamp.
 * Usage:
 *   const t0 = perfStart('capture');
 *   ... await something ...
 *   perfEnd('capture', t0, { bytes: 1234 });
 */
export function perfStart(label: string): number {
  if (!ENABLED) return 0;
  console.log(`[PERF] ▶ ${label}`);
  return Date.now();
}

export function perfEnd(label: string, startMs: number, extra?: Record<string, number | string>) {
  if (!ENABLED) return;
  const elapsed = Date.now() - startMs;
  const extraStr = extra
    ? ' | ' + Object.entries(extra).map(([k, v]) => `${k}=${v}`).join(' ')
    : '';
  const flag = elapsed > 500 ? ' ⚠️ SLOW' : elapsed > 200 ? ' 🐢' : '';
  console.log(`[PERF] ■ ${label} took ${fmt(elapsed)}${extraStr}${flag}`);
}

export const isPerfEnabled = ENABLED;
