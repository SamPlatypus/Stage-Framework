export interface SpatialBounds {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface SpatialViewport {
  width: number;
  height: number;
}

export interface SpatialMix {
  pan: number; // -0.85 (left) .. 0 (center) .. +0.85 (right)
  gain: number; // 0.58 .. 1.0 scaled by relative tile area
  distanceFactor: number; // 0 (near/large) .. 1 (far/small)
}

export interface ActiveSpeakerDescriptor {
  agentKey: string;
  role: 'director' | 'friendbot';
  roomId?: 'stage' | 'private';
}

export const DEFAULT_MAX_PAN = 0.85;
export const DEFAULT_MIN_GAIN = 0.58;
export const DEFAULT_DUCK_GAIN = 0.28;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Maps a tile's horizontal center and relative area inside the stage viewport
 * to stereo pan and subtle distance gain.
 */
export function computeSpatialMix(
  bounds: SpatialBounds,
  viewport: SpatialViewport,
): SpatialMix {
  const safeW = Math.max(1, viewport.width);
  const safeH = Math.max(1, viewport.height);

  const centerX = bounds.x + bounds.w / 2;
  const normalizedX = clamp((centerX / safeW) * 2 - 1, -1, 1);
  const pan = Number((normalizedX * DEFAULT_MAX_PAN).toFixed(3));

  const tileArea = Math.max(1, bounds.w * bounds.h);
  const viewportArea = safeW * safeH;
  const areaRatio = clamp(tileArea / viewportArea, 0.04, 0.65);
  // Map small corner tiles (~0.04) -> 0.58 gain, large hero tiles (~0.45+) -> 1.0 gain
  const closeness = clamp((areaRatio - 0.04) / 0.41, 0, 1);
  const gain = Number((DEFAULT_MIN_GAIN + closeness * (1 - DEFAULT_MIN_GAIN)).toFixed(3));
  const distanceFactor = Number((1 - closeness).toFixed(3));

  return { pan, gain, distanceFactor };
}

/**
 * Formats a stereo pan value (-1..1) as a compact human-readable label.
 */
export function formatSpatialPanLabel(pan: number): string {
  const pct = Math.round(Math.abs(clamp(pan, -1, 1)) * 100);
  if (pct < 8) return 'C';
  return pan < 0 ? `L ${pct}` : `R ${pct}`;
}

/**
 * Computes per-agent ducking multipliers.
 * When ducking is enabled and at least one Director is actively speaking,
 * all non-Director agents smoothly dip to duckGain.
 */
export function computeDuckingMultipliers(
  activeSpeakers: ActiveSpeakerDescriptor[],
  options: { enabled: boolean; duckGain?: number },
): Record<string, number> {
  const duckGain = clamp(options.duckGain ?? DEFAULT_DUCK_GAIN, 0.05, 1);
  const directorByRoom = new Set<'stage' | 'private'>();
  if (options.enabled) {
    for (const speaker of activeSpeakers) {
      if (speaker.role === 'director') {
        directorByRoom.add(speaker.roomId === 'private' ? 'private' : 'stage');
      }
    }
  }

  const result: Record<string, number> = {};
  for (const speaker of activeSpeakers) {
    const room = speaker.roomId === 'private' ? 'private' : 'stage';
    result[speaker.agentKey] =
      directorByRoom.has(room) && speaker.role !== 'director' ? duckGain : 1;
  }
  return result;
}

/**
 * Converts Web Audio byte time-domain waveform samples (0..255, silent = 128)
 * into a perceptual normalized amplitude (0..1) for mouth/glow reactivity.
 */
export function computeByteRmsAmplitude(bytes: ArrayLike<number>): number {
  const len = bytes.length;
  if (!len) return 0;

  let sumSq = 0;
  for (let i = 0; i < len; i += 1) {
    const centered = (bytes[i] - 128) / 128;
    sumSq += centered * centered;
  }
  const rms = Math.sqrt(sumSq / len);
  // Speech RMS typically hovers around 0.05–0.32; boost gently and clamp to 0..1
  return Number(clamp(rms * 3.1, 0, 1).toFixed(3));
}

/**
 * Blends a character's viseme mouth aperture with live audio amplitude.
 * Falls back smoothly to pure viseme shape when live amplitude is 0 (e.g., browser TTS).
 */
export function blendVisemeOpenWithAmplitude(
  visemeOpen: number,
  liveAmplitude: number,
  speaking: boolean,
): number {
  if (!speaking) return clamp(visemeOpen, 0, 1);
  const safeViseme = clamp(visemeOpen, 0, 1);
  const safeAmp = clamp(liveAmplitude, 0, 1);
  if (safeAmp <= 0.01) return safeViseme;
  return Number(clamp(safeViseme * 0.45 + safeAmp * 0.65, 0.06, 1).toFixed(3));
}
