export type IdleAnimationKind = 'breathing' | 'head-tilt' | 'ear-twitch' | 'tail-flick' | string;

export interface IdleRigTransform {
  bodyScale: number;
  bodyTranslateY: number;
  bodyRotateDeg: number;
  earRotateDeg: number;
  tailRotateDeg: number;
  tailTranslateX: number;
}

interface KeyframeStop {
  t: number;
  v: number;
}

function easeInOut(u: number): number {
  const c = Math.max(0, Math.min(1, u));
  return c < 0.5 ? 2 * c * c : 1 - Math.pow(-2 * c + 2, 2) / 2;
}

function sampleKeyframes(phase: number, stops: readonly KeyframeStop[]): number {
  const p = ((phase % 1) + 1) % 1;
  for (let i = 0; i < stops.length - 1; i += 1) {
    const a = stops[i];
    const b = stops[i + 1];
    if (p >= a.t && p <= b.t) {
      const span = b.t - a.t;
      if (span <= 0) return a.v;
      const u = easeInOut((p - a.t) / span);
      return a.v + (b.v - a.v) * u;
    }
  }
  return stops[stops.length - 1]?.v ?? 0;
}

const BREATH_SCALE: readonly KeyframeStop[] = [
  { t: 0, v: 1 },
  { t: 0.5, v: 1.022 },
  { t: 1, v: 1 },
];

const BREATH_Y: readonly KeyframeStop[] = [
  { t: 0, v: 0 },
  { t: 0.5, v: -2 },
  { t: 1, v: 0 },
];

const HEAD_TILT_ROT: readonly KeyframeStop[] = [
  { t: 0, v: 0 },
  { t: 0.35, v: -1.6 },
  { t: 0.7, v: 1.4 },
  { t: 1, v: 0 },
];

const HEAD_TILT_Y: readonly KeyframeStop[] = [
  { t: 0, v: 0 },
  { t: 0.35, v: -1 },
  { t: 0.7, v: -2 },
  { t: 1, v: 0 },
];

const EAR_TWITCH_ROT: readonly KeyframeStop[] = [
  { t: 0, v: 0 },
  { t: 0.72, v: 0 },
  { t: 0.78, v: -8 },
  { t: 0.84, v: 5 },
  { t: 0.9, v: -2 },
  { t: 1, v: 0 },
];

const TAIL_FLICK_ROT: readonly KeyframeStop[] = [
  { t: 0, v: 0 },
  { t: 0.6, v: 0 },
  { t: 0.68, v: 12 },
  { t: 0.78, v: -9 },
  { t: 0.88, v: 4 },
  { t: 1, v: 0 },
];

const TAIL_FLICK_X: readonly KeyframeStop[] = [
  { t: 0, v: 0 },
  { t: 0.6, v: 0 },
  { t: 0.68, v: 2 },
  { t: 0.78, v: -2 },
  { t: 0.88, v: 0 },
  { t: 1, v: 0 },
];

/**
 * Pure animation-math helper that keeps the WebM Canvas compositor in sync
 * with CSS keyframes (`idle-breathing`, `idle-head-tilt`, `idle-ear-twitch`, `idle-tail-flick`).
 */
export function computeIdleRigTransform(params: {
  idleAnimation?: IdleAnimationKind;
  earStyle?: string;
  tailStyle?: string;
  timeMs: number;
  phaseOffsetMs?: number;
}): IdleRigTransform {
  const idle = params.idleAnimation || 'breathing';
  const t = Math.max(0, params.timeMs + (params.phaseOffsetMs ?? 0));

  const useHeadTilt = idle === 'head-tilt';
  const bodyPhase = useHeadTilt ? (t % 5600) / 5600 : (t % 4200) / 4200;

  const bodyScale = useHeadTilt ? 1 : sampleKeyframes(bodyPhase, BREATH_SCALE);
  const bodyTranslateY = useHeadTilt
    ? sampleKeyframes(bodyPhase, HEAD_TILT_Y)
    : sampleKeyframes(bodyPhase, BREATH_Y);
  const bodyRotateDeg = useHeadTilt ? sampleKeyframes(bodyPhase, HEAD_TILT_ROT) : 0;

  const hasEars = Boolean(params.earStyle && params.earStyle !== 'none');
  const earPhase = (t % 3800) / 3800;
  const earRotateDeg =
    hasEars && idle === 'ear-twitch' ? sampleKeyframes(earPhase, EAR_TWITCH_ROT) : 0;

  const hasTail = Boolean(params.tailStyle && params.tailStyle !== 'none');
  const tailPhase = (t % 4400) / 4400;
  const tailRotateDeg =
    hasTail && idle === 'tail-flick' ? sampleKeyframes(tailPhase, TAIL_FLICK_ROT) : 0;
  const tailTranslateX =
    hasTail && idle === 'tail-flick' ? sampleKeyframes(tailPhase, TAIL_FLICK_X) : 0;

  return {
    bodyScale,
    bodyTranslateY,
    bodyRotateDeg,
    earRotateDeg,
    tailRotateDeg,
    tailTranslateX,
  };
}

/**
 * Deterministic phase offset per window ID so idle animations feel alive
 * instead of pulsing in unison across every avatar tile.
 */
export function getWindowPhaseOffsetMs(windowId: string): number {
  let hash = 0;
  for (let i = 0; i < windowId.length; i += 1) {
    hash = (hash * 31 + windowId.charCodeAt(i)) | 0;
  }
  return Math.abs(hash) % 3200;
}

/**
 * Parse a hex color (#rgb or #rrggbb) into an rgba() string for canvas habitat gradients.
 */
export function hexToRgba(hex: string, alpha: number): string {
  const clean = (hex || '#60a5fa').trim().replace(/^#/, '');
  const a = Math.max(0, Math.min(1, alpha));
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16);
    const g = parseInt(clean[1] + clean[1], 16);
    const b = parseInt(clean[2] + clean[2], 16);
    return Number.isNaN(r) ? `rgba(96, 165, 250, ${a})` : `rgba(${r}, ${g}, ${b}, ${a})`;
  }
  if (clean.length >= 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    return Number.isNaN(r) ? `rgba(96, 165, 250, ${a})` : `rgba(${r}, ${g}, ${b}, ${a})`;
  }
  return `rgba(96, 165, 250, ${a})`;
}
