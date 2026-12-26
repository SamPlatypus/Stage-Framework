export type BlockingPresetId = 'gallery' | 'panel' | 'director-center' | 'one-on-one';

export interface StageTileInput {
  windowId: string;
  role: 'director' | 'friendbot';
  name: string;
}

export interface TileRect {
  x: number;
  y: number;
  w: number;
  h: number;
  z: number;
}

export interface NormalizedTileRect {
  rx: number;
  ry: number;
  rw: number;
  rh: number;
}

export interface CustomBlockingPreset {
  id: string;
  name: string;
  createdAt: number;
  slots: Record<string, NormalizedTileRect>;
}

export const BLOCKING_PRESETS: Array<{
  id: BlockingPresetId;
  label: string;
  description: string;
}> = [
  { id: 'gallery', label: 'Gallery', description: 'Balanced multi-agent grid' },
  { id: 'panel', label: 'Panel', description: 'Side-by-side broadcast row' },
  { id: 'director-center', label: 'Director Center', description: 'Hero center stage with flanking wings' },
  { id: 'one-on-one', label: '1-on-1', description: 'Two-shot frame with standby dock' },
];

const clamp = (val: number, min: number, max: number) => Math.max(min, Math.min(max, val));

function pickPrimaryDirector(tiles: readonly StageTileInput[], focusWindowId?: string | null): number {
  const dirIdx = tiles.findIndex((t) => t.role === 'director');
  if (dirIdx >= 0) return dirIdx;
  if (focusWindowId) {
    const fIdx = tiles.findIndex((t) => t.windowId === focusWindowId);
    if (fIdx >= 0) return fIdx;
  }
  return 0;
}

export function computeBlockingLayout(
  preset: BlockingPresetId,
  tiles: readonly StageTileInput[],
  viewport: { width: number; height: number },
  focusWindowId?: string | null,
): Record<string, TileRect> {
  const result: Record<string, TileRect> = {};
  if (tiles.length === 0) return result;

  const vw = Math.max(480, Math.round(viewport.width));
  const vh = Math.max(320, Math.round(viewport.height));
  const pad = 16;
  const gap = 14;
  const availW = vw - pad * 2;
  const availH = vh - pad * 2;

  if (preset === 'gallery') {
    const cols = tiles.length <= 1 ? 1 : tiles.length <= 4 ? 2 : 3;
    const rows = Math.max(1, Math.ceil(tiles.length / cols));
    const w = Math.floor((availW - gap * (cols - 1)) / cols);
    const h = Math.floor((availH - gap * (rows - 1)) / rows);
    tiles.forEach((tile, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      result[tile.windowId] = {
        x: pad + col * (w + gap),
        y: pad + row * (h + gap),
        w,
        h,
        z: 10 + idx,
      };
    });
    return result;
  }

  if (preset === 'panel') {
    if (tiles.length <= 4) {
      const w = Math.floor((availW - gap * (tiles.length - 1)) / tiles.length);
      tiles.forEach((tile, idx) => {
        result[tile.windowId] = {
          x: pad + idx * (w + gap),
          y: pad,
          w,
          h: availH,
          z: 10 + idx,
        };
      });
      return result;
    }
    const cols = Math.min(4, Math.ceil(tiles.length / 2));
    const rows = Math.ceil(tiles.length / cols);
    const w = Math.floor((availW - gap * (cols - 1)) / cols);
    const h = Math.floor((availH - gap * (rows - 1)) / rows);
    tiles.forEach((tile, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      result[tile.windowId] = {
        x: pad + col * (w + gap),
        y: pad + row * (h + gap),
        w,
        h,
        z: 10 + idx,
      };
    });
    return result;
  }

  if (preset === 'director-center') {
    if (tiles.length === 1) {
      result[tiles[0].windowId] = { x: pad, y: pad, w: availW, h: availH, z: 20 };
      return result;
    }
    const heroIdx = pickPrimaryDirector(tiles, focusWindowId);
    const hero = tiles[heroIdx];
    const others = tiles.filter((_, i) => i !== heroIdx);

    const heroW = Math.round(clamp(availW * 0.44, 320, 560));
    const sideW = Math.floor((availW - heroW - gap * 2) / 2);
    const heroX = pad + sideW + gap;
    result[hero.windowId] = {
      x: heroX,
      y: pad,
      w: heroW,
      h: availH,
      z: 30,
    };

    const leftWing = others.filter((_, i) => i % 2 === 0);
    const rightWing = others.filter((_, i) => i % 2 === 1);

    const placeWing = (wing: StageTileInput[], x: number, baseZ: number) => {
      if (wing.length === 0) return;
      const h = Math.floor((availH - gap * (wing.length - 1)) / wing.length);
      wing.forEach((tile, i) => {
        result[tile.windowId] = {
          x,
          y: pad + i * (h + gap),
          w: sideW,
          h,
          z: baseZ + i,
        };
      });
    };

    placeWing(leftWing, pad, 12);
    placeWing(rightWing, heroX + heroW + gap, 15);
    return result;
  }

  // one-on-one: primary two-shot + compact standby dock for any 3rd+ agents
  const primaryAIdx = pickPrimaryDirector(tiles, focusWindowId);
  const primaryA = tiles[primaryAIdx];
  const rest = tiles.filter((_, i) => i !== primaryAIdx);
  const partnerIdx =
    focusWindowId && focusWindowId !== primaryA.windowId
      ? Math.max(0, rest.findIndex((t) => t.windowId === focusWindowId))
      : 0;
  const primaryB = rest[partnerIdx];
  const standby = rest.filter((_, i) => i !== partnerIdx);

  const hasStandby = standby.length > 0;
  const dockH = hasStandby ? Math.round(clamp(availH * 0.30, 150, 210)) : 0;
  const mainH = hasStandby ? availH - dockH - gap : availH;

  if (!primaryB) {
    result[primaryA.windowId] = { x: pad, y: pad, w: availW, h: mainH, z: 25 };
    return result;
  }

  const pairW = Math.floor((availW - gap) / 2);
  result[primaryA.windowId] = { x: pad, y: pad, w: pairW, h: mainH, z: 25 };
  result[primaryB.windowId] = { x: pad + pairW + gap, y: pad, w: pairW, h: mainH, z: 24 };

  if (hasStandby) {
    const sbW = Math.floor((availW - gap * (standby.length - 1)) / standby.length);
    const sbY = pad + mainH + gap;
    standby.forEach((tile, idx) => {
      result[tile.windowId] = {
        x: pad + idx * (sbW + gap),
        y: sbY,
        w: sbW,
        h: dockH,
        z: 12 + idx,
      };
    });
  }

  return result;
}

export function normalizeTileBounds(
  boundsMap: Record<string, { x: number; y: number; w: number; h: number }>,
  viewport: { width: number; height: number },
  windowIds: readonly string[],
): Record<string, NormalizedTileRect> {
  const vw = Math.max(1, viewport.width);
  const vh = Math.max(1, viewport.height);
  const slots: Record<string, NormalizedTileRect> = {};
  windowIds.forEach((id) => {
    const b = boundsMap[id];
    if (!b) return;
    slots[id] = {
      rx: Number(clamp(b.x / vw, 0, 0.92).toFixed(4)),
      ry: Number(clamp(b.y / vh, 0, 0.92).toFixed(4)),
      rw: Number(clamp(b.w / vw, 0.14, 1).toFixed(4)),
      rh: Number(clamp(b.h / vh, 0.18, 1).toFixed(4)),
    };
  });
  return slots;
}

export function denormalizeCustomPreset(
  preset: CustomBlockingPreset,
  tiles: readonly StageTileInput[],
  viewport: { width: number; height: number },
): Record<string, TileRect> {
  const vw = Math.max(480, viewport.width);
  const vh = Math.max(320, viewport.height);
  const fallback = computeBlockingLayout('gallery', tiles, viewport);
  const result: Record<string, TileRect> = {};

  tiles.forEach((tile, idx) => {
    const norm = preset.slots[tile.windowId];
    if (!norm) {
      result[tile.windowId] = fallback[tile.windowId];
      return;
    }
    const w = Math.max(200, Math.round(norm.rw * vw));
    const h = Math.max(150, Math.round(norm.rh * vh));
    const x = Math.round(clamp(norm.rx * vw, 0, Math.max(0, vw - w)));
    const y = Math.round(clamp(norm.ry * vh, 0, Math.max(0, vh - h)));
    result[tile.windowId] = { x, y, w, h, z: 10 + idx };
  });

  return result;
}

export type TileCameraState = 'spotlight' | 'dimmed' | 'normal';

export function resolveSpotlightWindowId(params: {
  enabled: boolean;
  pinnedWindowId: string | null;
  speakingWindowIds: readonly string[];
  directorWindowId: string | null;
}): string | null {
  if (!params.enabled) {
    return params.pinnedWindowId;
  }
  if (params.pinnedWindowId) return params.pinnedWindowId;
  if (params.speakingWindowIds.length === 0) return null;
  if (params.directorWindowId && params.speakingWindowIds.includes(params.directorWindowId)) {
    return params.directorWindowId;
  }
  return params.speakingWindowIds[0];
}

export function getTileCameraState(
  windowId: string,
  spotlightWindowId: string | null,
): TileCameraState {
  if (!spotlightWindowId) return 'normal';
  return windowId === spotlightWindowId ? 'spotlight' : 'dimmed';
}
