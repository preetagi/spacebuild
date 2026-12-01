/**
 * Font Metrics & Typography Arithmetic Provider.
 * Provides measurement context for `@chenglou/pretext` across Node, Worker, and Browser environments.
 */

export interface FontMetrics {
  fontSize: number;
  fontFamily: string;
  charWidthMultiplier: number;
}

export function ensureTextMeasurementContext(): void {
  if (typeof globalThis.OffscreenCanvas === 'undefined' && typeof document === 'undefined') {
    // Zero-DOM headless fallback for measurement
    class HeadlessMeasurementCanvas {
      width = 1000;
      height = 1000;
      getContext(type: string) {
        if (type === '2d') {
          const context = {
            font: '16px sans-serif',
            measureText: (str: string) => {
              const fontSizeMatch = /(\d+(?:\.\d+)?)px/.exec(context.font || '16px');
              const fontSize = fontSizeMatch ? parseFloat(fontSizeMatch[1]) : 16;
              // Estimate average glyph width when no native canvas exists.
              const width = Math.ceil(str.length * (fontSize * 0.55));
              return {
                width,
                actualBoundingBoxAscent: fontSize * 0.8,
                actualBoundingBoxDescent: fontSize * 0.2
              };
            }
          };
          return context;
        }
        return null;
      }
    }

    (globalThis as any).OffscreenCanvas = HeadlessMeasurementCanvas;
  }
}

// Auto-initialize text measurement context
ensureTextMeasurementContext();
