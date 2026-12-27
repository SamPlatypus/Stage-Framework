import type { StageEvent, StageRoomId, WindowRuntime } from './types';

export type RoomLayoutMode = 'stage' | 'split' | 'private';

export const DEFAULT_SPLIT_RATIO = 0.65;
export const MIN_SPLIT_RATIO = 0.35;
export const MAX_SPLIT_RATIO = 0.8;

export function normalizeRoomId(roomId?: string | null): StageRoomId {
  return roomId === 'private' ? 'private' : 'stage';
}

export function getOtherRoom(roomId: StageRoomId): StageRoomId {
  return roomId === 'stage' ? 'private' : 'stage';
}

export function getRoomLabel(roomId: StageRoomId): string {
  return roomId === 'stage' ? 'Main Stage' : 'Private Crew';
}

export function clampSplitRatio(ratio: number): number {
  if (!Number.isFinite(ratio)) return DEFAULT_SPLIT_RATIO;
  return Number(Math.min(MAX_SPLIT_RATIO, Math.max(MIN_SPLIT_RATIO, ratio)).toFixed(3));
}

export function computeSplitWidths(
  totalWidth: number,
  ratio: number,
  dividerWidth = 8,
): { stageWidth: number; privateWidth: number } {
  const safeTotal = Math.max(320, Math.floor(totalWidth));
  const usable = Math.max(240, safeTotal - dividerWidth);
  const clamped = clampSplitRatio(ratio);
  const stageWidth = Math.round(usable * clamped);
  return {
    stageWidth,
    privateWidth: Math.max(120, usable - stageWidth),
  };
}

export function filterWindowsByRoom(
  windows: readonly WindowRuntime[],
  roomId: StageRoomId,
): WindowRuntime[] {
  return windows.filter((w) => normalizeRoomId(w.roomId) === roomId);
}

export function filterEventsByRoom(
  events: readonly StageEvent[],
  roomId: StageRoomId,
): StageEvent[] {
  return events.filter((e) => normalizeRoomId(e.roomId) === roomId);
}

export function moveWindowToRoom(
  windows: readonly WindowRuntime[],
  windowId: string,
  targetRoom: StageRoomId,
): WindowRuntime[] {
  return windows.map((w) =>
    w.windowId === windowId ? { ...w, roomId: targetRoom } : w,
  );
}

export function getRoomCounts(windows: readonly WindowRuntime[]): {
  stage: number;
  private: number;
} {
  let stage = 0;
  let priv = 0;
  for (const w of windows) {
    if (normalizeRoomId(w.roomId) === 'private') priv += 1;
    else stage += 1;
  }
  return { stage, private: priv };
}
