import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clampSplitRatio,
  computeSplitWidths,
  DEFAULT_SPLIT_RATIO,
  filterEventsByRoom,
  filterWindowsByRoom,
  getRoomCounts,
  moveWindowToRoom,
  normalizeRoomId,
} from './stageRooms';
import type { StageEvent, WindowRuntime } from './types';

function makeWin(windowId: string, roomId?: 'stage' | 'private'): WindowRuntime {
  return {
    windowId,
    characterId: windowId,
    order: 0,
    paused: false,
    muted: false,
    currentStateId: 'idle',
    lastTransitionReason: '',
    lastRagHits: [],
    lastLatencyMs: null,
    lastBackendUsed: null,
    turnCount: 0,
    error: null,
    busy: false,
    speaking: false,
    roomId,
  };
}

function makeEvt(seq: number, text: string, roomId?: 'stage' | 'private'): StageEvent {
  return {
    id: `e-${seq}`,
    seq,
    timestamp: '2026-12-27T00:00:00.000Z',
    kind: 'agent_output',
    sourceWindowId: 'w1',
    sourceName: 'Bot',
    sourceRole: 'friendbot',
    target: 'all',
    text,
    roomId,
  };
}

test('normalizeRoomId defaults legacy undefined records to stage', () => {
  assert.equal(normalizeRoomId(undefined), 'stage');
  assert.equal(normalizeRoomId(null), 'stage');
  assert.equal(normalizeRoomId('private'), 'private');
  assert.equal(normalizeRoomId('stage'), 'stage');
});

test('clampSplitRatio and computeSplitWidths enforce 65/35 default and safe bounds', () => {
  assert.equal(DEFAULT_SPLIT_RATIO, 0.65);
  assert.equal(clampSplitRatio(0.1), 0.35);
  assert.equal(clampSplitRatio(0.95), 0.8);
  assert.equal(clampSplitRatio(NaN), 0.65);

  const widths = computeSplitWidths(1008, 0.65, 8);
  assert.equal(widths.stageWidth, 650);
  assert.equal(widths.privateWidth, 350);
});

test('filterWindowsByRoom and moveWindowToRoom isolate rooms cleanly', () => {
  const initial = [makeWin('maren'), makeWin('pip', 'private'), makeWin('moss', 'stage')];
  assert.deepEqual(
    filterWindowsByRoom(initial, 'stage').map((w) => w.windowId),
    ['maren', 'moss'],
  );
  assert.deepEqual(
    filterWindowsByRoom(initial, 'private').map((w) => w.windowId),
    ['pip'],
  );
  assert.deepEqual(getRoomCounts(initial), { stage: 2, private: 1 });

  const moved = moveWindowToRoom(initial, 'moss', 'private');
  assert.deepEqual(getRoomCounts(moved), { stage: 1, private: 2 });
});

test('filterEventsByRoom prevents private chatter from leaking into stage trail', () => {
  const events = [makeEvt(1, 'Show opening'), makeEvt(2, 'Secret scratchpad', 'private'), makeEvt(3, 'Cue two', 'stage')];
  assert.deepEqual(
    filterEventsByRoom(events, 'stage').map((e) => e.text),
    ['Show opening', 'Cue two'],
  );
  assert.deepEqual(
    filterEventsByRoom(events, 'private').map((e) => e.text),
    ['Secret scratchpad'],
  );
});
