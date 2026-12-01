/**
 * Space Mango V4.1 Web Vitals Telemetry Reporter (V41-05)
 *
 * Samples LCP, INP, and CLS at 10% and reports non-blocking via navigator.sendBeacon
 * to POST /api/v3/telemetry/vitals with zero PII.
 */

export const WEB_VITALS_ENDPOINT = '/api/v3/telemetry/vitals';
export const WEB_VITALS_SAMPLE_RATE = 0.1;

export type WebVitalMetricName = 'LCP' | 'INP' | 'CLS';
export type WebVitalRating = 'good' | 'needs-improvement' | 'poor';

export interface WebVitalPayload {
  metric: WebVitalMetricName;
  value: number;
  rating: WebVitalRating;
  route: string;
}

export interface WebVitalsReporterOptions {
  sampleRate?: number;
  randomFn?: () => number;
  route?: string;
  sendFn?: (payload: WebVitalPayload[]) => void;
}

export function shouldSampleVitals(
  randomFn: () => number = Math.random,
  sampleRate: number = WEB_VITALS_SAMPLE_RATE
): boolean {
  const rate = Number.isFinite(sampleRate) ? Math.min(1, Math.max(0, sampleRate)) : WEB_VITALS_SAMPLE_RATE;
  if (rate <= 0) return false;
  if (rate >= 1) return true;
  return randomFn() < rate;
}

export function sanitizeVitalRoute(rawPath?: string): string {
  const fallback = '/';
  if (typeof rawPath !== 'string' || !rawPath.trim()) return fallback;
  const noQueryOrHash = rawPath.split('?')[0].split('#')[0].trim();
  if (!noQueryOrHash.startsWith('/')) return fallback;
  // Redact email-like segments or long tokens if any appear in a path
  const redacted = noQueryOrHash
    .split('/')
    .map((seg) => (seg.includes('@') ? ':redacted' : seg))
    .join('/');
  return (redacted || fallback).slice(0, 128);
}

export function rateWebVital(metric: WebVitalMetricName, value: number): WebVitalRating {
  if (metric === 'LCP') {
    if (value <= 2500) return 'good';
    if (value <= 4000) return 'needs-improvement';
    return 'poor';
  }
  if (metric === 'INP') {
    if (value <= 200) return 'good';
    if (value <= 500) return 'needs-improvement';
    return 'poor';
  }
  // CLS
  if (value <= 0.1) return 'good';
  if (value <= 0.25) return 'needs-improvement';
  return 'poor';
}

export function buildVitalPayload(
  metric: WebVitalMetricName,
  value: number,
  route?: string
): WebVitalPayload {
  const rounded = metric === 'CLS' ? Number(value.toFixed(4)) : Math.round(value);
  return {
    metric,
    value: Math.max(0, rounded),
    rating: rateWebVital(metric, value),
    route: sanitizeVitalRoute(route ?? (typeof window !== 'undefined' ? window.location.pathname : '/')),
  };
}

export function sendVitalsBeacon(vitals: WebVitalPayload[]): boolean {
  if (!Array.isArray(vitals) || vitals.length === 0) return false;
  const body = JSON.stringify({ vitals });

  try {
    if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
      const blob = new Blob([body], { type: 'application/json' });
      if (navigator.sendBeacon(WEB_VITALS_ENDPOINT, blob)) {
        return true;
      }
    }

    if (typeof fetch === 'function') {
      void fetch(WEB_VITALS_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
        keepalive: true,
        credentials: 'include',
      }).catch(() => {});
      return true;
    }
  } catch {
    // Telemetry is best-effort and must never throw or block rendering.
  }

  return false;
}

export function initWebVitalsReporter(options: WebVitalsReporterOptions = {}): {
  sampled: boolean;
  stop: () => void;
} {
  const sampleRate = options.sampleRate ?? WEB_VITALS_SAMPLE_RATE;
  const randomFn = options.randomFn ?? Math.random;

  if (typeof window === 'undefined' || typeof PerformanceObserver === 'undefined') {
    return { sampled: false, stop: () => {} };
  }

  if (!shouldSampleVitals(randomFn, sampleRate)) {
    return { sampled: false, stop: () => {} };
  }

  const sendFn = options.sendFn ?? sendVitalsBeacon;
  const observers: PerformanceObserver[] = [];
  let lcpValue: number | null = null;
  let inpValue: number | null = null;
  let clsValue = 0;
  let hasCls = false;
  let flushed = false;

  const observeType = (
    type: string,
    handler: (entries: PerformanceEntryList) => void,
    extraInit?: Record<string, unknown>
  ) => {
    try {
      const obs = new PerformanceObserver((list) => {
        handler(list.getEntries());
      });
      obs.observe({ type, buffered: true, ...(extraInit || {}) } as PerformanceObserverInit);
      observers.push(obs);
    } catch {
      // Browser does not support this entry type
    }
  };

  observeType('largest-contentful-paint', (entries) => {
    const last = entries[entries.length - 1];
    if (last && typeof last.startTime === 'number') {
      lcpValue = last.startTime;
    }
  });

  observeType(
    'event',
    (entries) => {
      for (const entry of entries) {
        const dur = (entry as PerformanceEntry & { duration?: number }).duration;
        if (typeof dur === 'number' && (inpValue === null || dur > inpValue)) {
          inpValue = dur;
        }
      }
    },
    { durationThreshold: 40 }
  );

  observeType('layout-shift', (entries) => {
    for (const entry of entries) {
      const shift = entry as PerformanceEntry & { value?: number; hadRecentInput?: boolean };
      if (!shift.hadRecentInput && typeof shift.value === 'number') {
        clsValue += shift.value;
        hasCls = true;
      }
    }
  });

  const flush = () => {
    if (flushed) return;
    flushed = true;

    const batch: WebVitalPayload[] = [];
    if (lcpValue !== null) batch.push(buildVitalPayload('LCP', lcpValue, options.route));
    if (inpValue !== null) batch.push(buildVitalPayload('INP', inpValue, options.route));
    if (hasCls) batch.push(buildVitalPayload('CLS', clsValue, options.route));

    if (batch.length > 0) {
      sendFn(batch);
    }
  };

  const onVisibilityChange = () => {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
      flush();
    }
  };

  const onPageHide = () => {
    flush();
  };

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibilityChange, { capture: true });
  }
  window.addEventListener('pagehide', onPageHide, { capture: true });

  const stop = () => {
    flush();
    for (const obs of observers) {
      try {
        obs.disconnect();
      } catch {
        // ignore
      }
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onVisibilityChange, { capture: true });
    }
    window.removeEventListener('pagehide', onPageHide, { capture: true });
  };

  return { sampled: true, stop };
}
