export type VisemeCode = 'REST' | 'MBP' | 'FV' | 'EE' | 'AA' | 'OH' | 'OO' | 'SZ';

export interface VisemeShape {
  open: number; // 0..1 vertical aperture
  width: number; // 0.5..1.25 horizontal stretch
}

export interface VisemeFrame {
  code: VisemeCode;
  open: number;
  width: number;
  startMs: number;
  endMs: number;
}

export const DEFAULT_VISEME_MAP: Record<VisemeCode, VisemeShape> = {
  REST: { open: 0.08, width: 0.85 },
  MBP: { open: 0.05, width: 0.92 },
  FV: { open: 0.24, width: 1.05 },
  EE: { open: 0.42, width: 1.2 },
  AA: { open: 0.92, width: 1.02 },
  OH: { open: 0.78, width: 0.68 },
  OO: { open: 0.52, width: 0.54 },
  SZ: { open: 0.28, width: 1.12 },
};

export function charToViseme(token: string): VisemeCode {
  const ch = token.toLowerCase();
  if ('mbp'.includes(ch)) return 'MBP';
  if ('fv'.includes(ch)) return 'FV';
  if ('ei'.includes(ch)) return 'EE';
  if ('a'.includes(ch)) return 'AA';
  if ('o'.includes(ch)) return 'OH';
  if ('uw'.includes(ch)) return 'OO';
  if ('szctd'.includes(ch)) return 'SZ';
  return 'REST';
}

export function textToVisemeTimeline(
  text: string,
  speed = 1.0,
  customMap?: Partial<Record<VisemeCode, VisemeShape>>,
): VisemeFrame[] {
  const cleaned = text.trim();
  if (!cleaned) {
    return [{ code: 'REST', ...DEFAULT_VISEME_MAP.REST, startMs: 0, endMs: 120 }];
  }

  const safeSpeed = Math.min(1.6, Math.max(0.6, speed || 1.0));
  const map = { ...DEFAULT_VISEME_MAP, ...(customMap ?? {}) };
  const frames: VisemeFrame[] = [];
  let cursor = 0;

  for (let i = 0; i < cleaned.length; i += 1) {
    const ch = cleaned[i];
    if (/\s/.test(ch) || /[.,;:!?—-]/.test(ch)) {
      const pauseMs = /[.,!?;:]/.test(ch) ? Math.round(130 / safeSpeed) : Math.round(55 / safeSpeed);
      frames.push({
        code: 'REST',
        ...map.REST,
        startMs: cursor,
        endMs: cursor + pauseMs,
      });
      cursor += pauseMs;
      continue;
    }

    const code = charToViseme(ch);
    const dur = Math.round((code === 'REST' ? 50 : 72) / safeSpeed);
    frames.push({
      code,
      ...map[code],
      startMs: cursor,
      endMs: cursor + dur,
    });
    cursor += dur;
  }

  frames.push({
    code: 'REST',
    ...map.REST,
    startMs: cursor,
    endMs: cursor + 160,
  });

  return frames;
}

export function getActiveVisemeAt(timeline: VisemeFrame[], elapsedMs: number): VisemeFrame {
  if (timeline.length === 0) {
    return { code: 'REST', ...DEFAULT_VISEME_MAP.REST, startMs: 0, endMs: 120 };
  }
  const found = timeline.find((frame) => elapsedMs >= frame.startMs && elapsedMs < frame.endMs);
  return found ?? timeline[timeline.length - 1];
}

export function getTimelineDurationMs(timeline: VisemeFrame[]): number {
  if (timeline.length === 0) return 0;
  return timeline[timeline.length - 1].endMs;
}
