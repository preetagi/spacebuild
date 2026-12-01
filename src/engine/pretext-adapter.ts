import * as pretext from '@chenglou/pretext';
import './font-metrics.js';

export interface TextMeasurement {
  width: number;
  height: number;
  lineCount: number;
  lines: string[];
}

export class PretextAdapter {
  private cache = new Map<string, pretext.PreparedTextWithSegments>();
  private readonly maxCacheEntries = 2048;

  /** Prepare text once; pass this handle into LayoutSans and reuse it for line layout. */
  public prepareText(text: string, fontSpec: string): pretext.PreparedTextWithSegments {
    return this.prepare(text, fontSpec);
  }

  /** Intrinsic single-line width without constructing wrapped line strings. */
  public measureNaturalWidth(text: string, fontSpec: string): number {
    return pretext.measureNaturalWidth(this.prepare(text, fontSpec));
  }

  /**
   * Measure text boundary and produce wrapped lines given width constraint and font spec.
   * Fully supports character-level break-word for long unbroken strings.
   */
  public measureText(
    text: string,
    fontSpec: string,
    maxWidth: number,
    lineHeight: number
  ): TextMeasurement {
    const safeMaxWidth = Math.max(20, maxWidth);
    const prepared = this.prepare(text, fontSpec);
    const layout = pretext.layoutWithLines(prepared, safeMaxWidth, lineHeight);
    const lineCount = Math.max(1, layout.lineCount);

    return {
      width: Math.min(
        safeMaxWidth,
        Math.ceil(layout.lines.reduce((max, line) => Math.max(max, line.width), 0))
      ),
      height: Math.ceil(lineCount * lineHeight),
      lineCount,
      lines: layout.lines.length ? layout.lines.map((line) => line.text) : ['']
    };
  }

  /**
   * Lay out text through Pretext so wrapping follows its Unicode-aware line
   * breaking rules and uses the same measured glyph widths as the renderer.
   */
  public breakTextIntoLines(text: string, fontSpec: string, maxWidth: number): string[] {
    if (!text) return [''];
    const prepared = this.prepare(text, fontSpec);
    return pretext.layoutWithLines(prepared, Math.max(20, maxWidth), 1).lines.map((line) => line.text);
  }

  private prepare(text: string, fontSpec: string): pretext.PreparedTextWithSegments {
    const key = `${fontSpec}\u0000${text}`;
    let prepared = this.cache.get(key);
    if (!prepared) {
      prepared = pretext.prepareWithSegments(text, fontSpec);
      this.cache.set(key, prepared);
      if (this.cache.size > this.maxCacheEntries) this.cache.delete(this.cache.keys().next().value as string);
    } else {
      this.cache.delete(key);
      this.cache.set(key, prepared);
    }
    return prepared;
  }

  public clearCache(): void {
    this.cache.clear();
    try {
      pretext.clearCache();
    } catch {}
  }
}
