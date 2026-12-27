import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeIdleRigTransform,
  getWindowPhaseOffsetMs,
  hexToRgba,
} from './stageIdleAnim.ts';

test('breathing peaks at half cycle matching CSS keyframes', () => {
  const start = computeIdleRigTransform({ idleAnimation: 'breathing', timeMs: 0 });
  const mid = computeIdleRigTransform({ idleAnimation: 'breathing', timeMs: 2100 });
  assert.equal(start.bodyScale, 1);
  assert.equal(start.bodyTranslateY, 0);
  assert.ok(Math.abs(mid.bodyScale - 1.022) < 1e-6);
  assert.ok(Math.abs(mid.bodyTranslateY - -2) < 1e-6);
  assert.equal(mid.bodyRotateDeg, 0);
});

test('head-tilt rotates smoothly without scaling', () => {
  const tilt = computeIdleRigTransform({ idleAnimation: 'head-tilt', timeMs: 5600 * 0.35 });
  assert.equal(tilt.bodyScale, 1);
  assert.ok(Math.abs(tilt.bodyRotateDeg - -1.6) < 1e-6);
  assert.ok(Math.abs(tilt.bodyTranslateY - -1) < 1e-6);
});

test('ear-twitch only animates when earStyle is present', () => {
  const t = 3800 * 0.78;
  const noEars = computeIdleRigTransform({ idleAnimation: 'ear-twitch', earStyle: 'none', timeMs: t });
  const antenna = computeIdleRigTransform({ idleAnimation: 'ear-twitch', earStyle: 'antenna', timeMs: t });
  assert.equal(noEars.earRotateDeg, 0);
  assert.ok(Math.abs(antenna.earRotateDeg - -8) < 1e-6);
});

test('tail-flick only animates when tailStyle is present', () => {
  const t = 4400 * 0.68;
  const noTail = computeIdleRigTransform({ idleAnimation: 'tail-flick', tailStyle: 'none', timeMs: t });
  const cable = computeIdleRigTransform({ idleAnimation: 'tail-flick', tailStyle: 'cable', timeMs: t });
  assert.equal(noTail.tailRotateDeg, 0);
  assert.equal(noTail.tailTranslateX, 0);
  assert.ok(Math.abs(cable.tailRotateDeg - 12) < 1e-6);
  assert.ok(Math.abs(cable.tailTranslateX - 2) < 1e-6);
});

test('getWindowPhaseOffsetMs is deterministic and bounded', () => {
  const a = getWindowPhaseOffsetMs('win-maren');
  const b = getWindowPhaseOffsetMs('win-maren');
  const c = getWindowPhaseOffsetMs('win-pip');
  assert.equal(a, b);
  assert.ok(a >= 0 && a < 3200);
  assert.ok(c >= 0 && c < 3200);
});

test('hexToRgba parses 3-digit and 6-digit hex cleanly', () => {
  assert.equal(hexToRgba('#f0a', 0.5), 'rgba(255, 0, 170, 0.5)');
  assert.equal(hexToRgba('#38bdf8', 0.25), 'rgba(56, 189, 248, 0.25)');
  assert.equal(hexToRgba('invalid', 1), 'rgba(96, 165, 250, 1)');
});
