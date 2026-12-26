import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeBlockingLayout,
  denormalizeCustomPreset,
  getTileCameraState,
  normalizeTileBounds,
  resolveSpotlightWindowId,
  type StageTileInput,
} from './stageBlocking';

const CAST: StageTileInput[] = [
  { windowId: 'maren', role: 'director', name: 'Maren' },
  { windowId: 'moss', role: 'friendbot', name: 'Moss' },
  { windowId: 'tessa', role: 'friendbot', name: 'Tessa' },
  { windowId: 'pip', role: 'friendbot', name: 'Pip' },
];

const VP = { width: 1044, height: 690 };

test('director-center places Director centered and Friendbots flanking left and right', () => {
  const layout = computeBlockingLayout('director-center', CAST, VP);
  const marenCenter = layout.maren.x + layout.maren.w / 2;
  assert.ok(Math.abs(marenCenter - VP.width / 2) <= 2);
  assert.ok(layout.moss.x < layout.maren.x);
  assert.ok(layout.tessa.x > layout.maren.x);
  assert.ok(layout.maren.z > layout.moss.z);
  assert.ok(layout.maren.w > layout.moss.w);
});

test('panel preset arranges four agents into equal side-by-side columns', () => {
  const layout = computeBlockingLayout('panel', CAST, VP);
  assert.equal(layout.maren.y, layout.pip.y);
  assert.equal(layout.maren.w, layout.moss.w);
  assert.ok(layout.maren.x < layout.moss.x && layout.moss.x < layout.tessa.x && layout.tessa.x < layout.pip.x);
  assert.ok(layout.pip.x + layout.pip.w <= VP.width);
});

test('one-on-one frames two main speakers on top and docks remaining agents below', () => {
  const layout = computeBlockingLayout('one-on-one', CAST, VP, 'tessa');
  assert.equal(layout.maren.y, layout.tessa.y);
  assert.ok(layout.maren.h > layout.moss.h);
  assert.ok(layout.moss.y >= layout.maren.y + layout.maren.h);
  assert.equal(layout.moss.y, layout.pip.y);
});

test('custom preset round-trips across resized viewports cleanly', () => {
  const orig = computeBlockingLayout('director-center', CAST, VP);
  const slots = normalizeTileBounds(orig, VP, CAST.map((c) => c.windowId));
  const scaled = denormalizeCustomPreset(
    { id: 'c1', name: 'Test', createdAt: 1, slots },
    CAST,
    { width: 1280, height: 760 },
  );
  const origRatio = orig.maren.x / VP.width;
  const scaledRatio = scaled.maren.x / 1280;
  assert.ok(Math.abs(origRatio - scaledRatio) < 0.02);
  assert.ok(scaled.pip.x + scaled.pip.w <= 1280);
});

test('spotlight camera prioritizes pinned speaker, then Director, else first active speaker', () => {
  assert.equal(
    resolveSpotlightWindowId({
      enabled: true,
      pinnedWindowId: 'pip',
      speakingWindowIds: ['maren', 'moss'],
      directorWindowId: 'maren',
    }),
    'pip',
  );
  assert.equal(
    resolveSpotlightWindowId({
      enabled: true,
      pinnedWindowId: null,
      speakingWindowIds: ['moss', 'maren'],
      directorWindowId: 'maren',
    }),
    'maren',
  );
  assert.equal(
    resolveSpotlightWindowId({
      enabled: true,
      pinnedWindowId: null,
      speakingWindowIds: [],
      directorWindowId: 'maren',
    }),
    null,
  );
  assert.equal(getTileCameraState('maren', 'maren'), 'spotlight');
  assert.equal(getTileCameraState('moss', 'maren'), 'dimmed');
  assert.equal(getTileCameraState('moss', null), 'normal');
});
