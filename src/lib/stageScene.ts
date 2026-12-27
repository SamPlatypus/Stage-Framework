export type SceneEvent =
  | { type: 'stage_bg'; tMs: number; preset: string }
  | { type: 'blocking_change'; tMs: number; preset: string }
  | { type: 'spotlight_change'; tMs: number; spotlightWindowId: string | null }
  | { type: 'broadcast'; tMs: number; text: string }
  | { type: 'caption'; tMs: number; speakerName: string; accentHex: string; text: string }
  | {
      type: 'speech';
      tMs: number;
      windowId: string;
      speakerName: string;
      role: 'director' | 'friendbot';
      text: string;
    };

export interface SceneRecording {
  version: 1;
  id: string;
  title: string;
  createdAt: string;
  durationMs: number;
  initialStageBg: string;
  initialBlocking: string;
  roomId?: 'stage' | 'private';
  events: SceneEvent[];
}

export interface SceneSnapshot {
  stageBg: string;
  blocking: string;
  spotlightWindowId: string | null;
  broadcast: string;
  caption: { speakerName: string; accentHex: string; text: string } | null;
}

export type ScenePlaybackSpeed = 1 | 2;

export function formatSceneTime(ms: number): string {
  const safe = Math.max(0, Math.floor(ms / 1000));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function createSceneDraft(params: {
  title?: string;
  initialStageBg: string;
  initialBlocking: string;
  roomId?: 'stage' | 'private';
  now?: string;
}): Omit<SceneRecording, 'durationMs' | 'events'> {
  const createdAt = params.now ?? new Date().toISOString();
  const shortTime = createdAt.slice(11, 16);
  return {
    version: 1,
    id: `scene-${Date.parse(createdAt) || Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    title: params.title?.trim() || `Stage Take ${shortTime || createdAt.slice(0, 10)}`,
    createdAt,
    initialStageBg: params.initialStageBg || 'dim-studio',
    initialBlocking: params.initialBlocking || 'gallery',
    roomId: params.roomId === 'private' ? 'private' : 'stage',
  };
}

export function appendSceneEvent(
  existing: readonly SceneEvent[],
  event:
    | Omit<Extract<SceneEvent, { type: 'stage_bg' }>, 'tMs'>
    | Omit<Extract<SceneEvent, { type: 'blocking_change' }>, 'tMs'>
    | Omit<Extract<SceneEvent, { type: 'spotlight_change' }>, 'tMs'>
    | Omit<Extract<SceneEvent, { type: 'broadcast' }>, 'tMs'>
    | Omit<Extract<SceneEvent, { type: 'caption' }>, 'tMs'>
    | Omit<Extract<SceneEvent, { type: 'speech' }>, 'tMs'>,
  startedAtMs: number,
  nowMs: number,
): SceneEvent[] {
  const rawOffset = Math.max(0, Math.round(nowMs - startedAtMs));
  const prevMax = existing.length > 0 ? existing[existing.length - 1].tMs : 0;
  const tMs = Math.max(prevMax, rawOffset);
  return [...existing, { ...event, tMs } as SceneEvent];
}

export function finalizeSceneRecording(
  draft: Omit<SceneRecording, 'durationMs' | 'events'>,
  events: readonly SceneEvent[],
  elapsedMs: number,
): SceneRecording {
  const lastEventMs = events.length > 0 ? events[events.length - 1].tMs : 0;
  const durationMs = Math.max(1000, Math.round(elapsedMs), lastEventMs + 600);
  return {
    ...draft,
    durationMs,
    events: [...events].sort((a, b) => a.tMs - b.tMs),
  };
}

export function getEventsInWindow(
  scene: SceneRecording,
  fromMs: number,
  toMs: number,
): SceneEvent[] {
  return scene.events.filter((e) => e.tMs >= fromMs && e.tMs <= toMs);
}

export function computeSceneSnapshotAt(
  scene: SceneRecording,
  atMs: number,
): SceneSnapshot {
  const snap: SceneSnapshot = {
    stageBg: scene.initialStageBg,
    blocking: scene.initialBlocking,
    spotlightWindowId: null,
    broadcast: '',
    caption: null,
  };
  for (const ev of scene.events) {
    if (ev.tMs > atMs) break;
    if (ev.type === 'stage_bg') snap.stageBg = ev.preset;
    else if (ev.type === 'blocking_change') snap.blocking = ev.preset;
    else if (ev.type === 'spotlight_change') snap.spotlightWindowId = ev.spotlightWindowId;
    else if (ev.type === 'broadcast') snap.broadcast = ev.text;
    else if (ev.type === 'caption') {
      snap.caption = { speakerName: ev.speakerName, accentHex: ev.accentHex, text: ev.text };
    } else if (ev.type === 'speech') {
      snap.caption = {
        speakerName: ev.speakerName,
        accentHex: ev.role === 'director' ? '#60a5fa' : '#34d399',
        text: ev.text,
      };
    }
  }
  return snap;
}

function isValidSceneEvent(ev: unknown): ev is SceneEvent {
  if (!ev || typeof ev !== 'object') return false;
  const e = ev as Record<string, unknown>;
  return typeof e.type === 'string' && typeof e.tMs === 'number' && Number.isFinite(e.tMs);
}

function isValidScene(value: unknown): value is SceneRecording {
  if (!value || typeof value !== 'object') return false;
  const s = value as Record<string, unknown>;
  return (
    s.version === 1 &&
    typeof s.id === 'string' &&
    typeof s.title === 'string' &&
    typeof s.createdAt === 'string' &&
    typeof s.durationMs === 'number' &&
    Array.isArray(s.events)
  );
}

export function parseSceneJson(raw: string): SceneRecording[] {
  const parsed: unknown = JSON.parse(raw);
  const list = Array.isArray(parsed) ? parsed : [parsed];
  const valid = list
    .filter(isValidScene)
    .map((s) => ({
      ...s,
      initialStageBg: typeof s.initialStageBg === 'string' ? s.initialStageBg : 'dim-studio',
      initialBlocking: typeof s.initialBlocking === 'string' ? s.initialBlocking : 'gallery',
      events: s.events.filter(isValidSceneEvent).sort((a, b) => a.tMs - b.tMs),
    }));
  if (valid.length === 0) {
    throw new Error('No valid .scene.json recordings found.');
  }
  return valid;
}

export function serializeSceneRecording(scene: SceneRecording): string {
  return JSON.stringify(scene, null, 2);
}
