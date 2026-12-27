import assert from 'node:assert/strict';
import test from 'node:test';
import {
  appendSceneEvent,
  computeSceneSnapshotAt,
  createSceneDraft,
  finalizeSceneRecording,
  formatSceneTime,
  getEventsInWindow,
  parseSceneJson,
  serializeSceneRecording,
} from './stageScene';

test('formatSceneTime formats milliseconds as MM:SS', () => {
  assert.equal(formatSceneTime(0), '00:00');
  assert.equal(formatSceneTime(4500), '00:04');
  assert.equal(formatSceneTime(65900), '01:05');
});

test('appendSceneEvent enforces monotonic offsets and finalizeSceneRecording computes duration', () => {
  const draft = createSceneDraft({
    title: 'Harbor Run',
    initialStageBg: 'dim-studio',
    initialBlocking: 'gallery',
    now: '2026-12-27T10:00:00.000Z',
  });
  let events = appendSceneEvent([], { type: 'blocking_change', preset: 'director-center' }, 1000, 1500);
  events = appendSceneEvent(events, { type: 'broadcast', text: 'Roll cameras' }, 1000, 1200);
  events = appendSceneEvent(
    events,
    { type: 'speech', windowId: 'win-maren', speakerName: 'Maren', role: 'director', text: 'Action!' },
    1000,
    2400,
  );
  assert.equal(events[0].tMs, 500);
  assert.equal(events[1].tMs, 500);
  assert.equal(events[2].tMs, 1400);

  const scene = finalizeSceneRecording(draft, events, 2000);
  assert.equal(scene.title, 'Harbor Run');
  assert.equal(scene.durationMs, 2000);
  assert.equal(scene.events.length, 3);
});

test('computeSceneSnapshotAt reconstructs stage state accurately for scrubbing', () => {
  const draft = createSceneDraft({
    title: 'Scrub Test',
    initialStageBg: 'dim-studio',
    initialBlocking: 'gallery',
    now: '2026-12-27T10:00:00.000Z',
  });
  const events = [
    { type: 'stage_bg' as const, tMs: 200, preset: 'neon-void' },
    { type: 'blocking_change' as const, tMs: 600, preset: 'panel' },
    { type: 'spotlight_change' as const, tMs: 900, spotlightWindowId: 'win-maren' },
    { type: 'broadcast' as const, tMs: 1200, text: 'Hold steady' },
    { type: 'speech' as const, tMs: 1500, windowId: 'win-maren', speakerName: 'Maren', role: 'director' as const, text: 'Cue received.' },
  ];
  const scene = finalizeSceneRecording(draft, events, 3000);

  const s0 = computeSceneSnapshotAt(scene, 100);
  assert.equal(s0.stageBg, 'dim-studio');
  assert.equal(s0.blocking, 'gallery');
  assert.equal(s0.spotlightWindowId, null);

  const sMid = computeSceneSnapshotAt(scene, 1000);
  assert.equal(sMid.stageBg, 'neon-void');
  assert.equal(sMid.blocking, 'panel');
  assert.equal(sMid.spotlightWindowId, 'win-maren');
  assert.equal(sMid.broadcast, '');

  const sEnd = computeSceneSnapshotAt(scene, 2000);
  assert.equal(sEnd.broadcast, 'Hold steady');
  assert.equal(sEnd.caption?.speakerName, 'Maren');
  assert.equal(sEnd.caption?.text, 'Cue received.');
});

test('getEventsInWindow selects exact slice for replay tick', () => {
  const draft = createSceneDraft({
    initialStageBg: 'dim-studio',
    initialBlocking: 'gallery',
    now: '2026-12-27T10:00:00.000Z',
  });
  const scene = finalizeSceneRecording(
    draft,
    [
      { type: 'broadcast', tMs: 100, text: 'A' },
      { type: 'broadcast', tMs: 500, text: 'B' },
      { type: 'broadcast', tMs: 900, text: 'C' },
    ],
    1500,
  );
  const slice = getEventsInWindow(scene, 400, 900);
  assert.deepEqual(
    slice.map((e) => (e.type === 'broadcast' ? e.text : '')),
    ['B', 'C'],
  );
});

test('parseSceneJson round-trips serialized .scene.json and rejects invalid payloads', () => {
  const draft = createSceneDraft({
    title: 'Export Test',
    initialStageBg: 'pure-black',
    initialBlocking: 'one-on-one',
    now: '2026-12-27T10:00:00.000Z',
  });
  const scene = finalizeSceneRecording(
    draft,
    [{ type: 'blocking_change', tMs: 250, preset: 'panel' }],
    1200,
  );
  const parsed = parseSceneJson(serializeSceneRecording(scene));
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].title, 'Export Test');
  assert.equal(parsed[0].initialStageBg, 'pure-black');
  assert.equal(parsed[0].events.length, 1);
  assert.throws(() => parseSceneJson('{"version":99}'));
});
