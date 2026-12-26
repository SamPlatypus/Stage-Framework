import test from 'node:test';
import assert from 'node:assert/strict';
import {
  blendVisemeOpenWithAmplitude,
  computeByteRmsAmplitude,
  computeDuckingMultipliers,
  computeSpatialMix,
  formatSpatialPanLabel,
} from './spatialAudio';

test('computeSpatialMix maps horizontal position to stereo pan and tile size to gain', () => {
  const viewport = { width: 1000, height: 600 };
  const leftSmall = computeSpatialMix({ x: 20, y: 20, w: 200, h: 180 }, viewport);
  const centerHero = computeSpatialMix({ x: 250, y: 40, w: 500, h: 480 }, viewport);
  const rightSmall = computeSpatialMix({ x: 780, y: 20, w: 200, h: 180 }, viewport);

  assert.ok(leftSmall.pan < -0.5, `Expected left pan, got ${leftSmall.pan}`);
  assert.ok(rightSmall.pan > 0.5, `Expected right pan, got ${rightSmall.pan}`);
  assert.equal(centerHero.pan, 0);
  assert.ok(centerHero.gain > leftSmall.gain, 'Larger hero tile should have higher gain than small corner tile');
  assert.equal(formatSpatialPanLabel(centerHero.pan), 'C');
  assert.match(formatSpatialPanLabel(leftSmall.pan), /^L \d+$/);
  assert.match(formatSpatialPanLabel(rightSmall.pan), /^R \d+$/);
});

test('computeDuckingMultipliers ducks Friendbots only when ducking is enabled and Director speaks', () => {
  const speakers = [
    { agentKey: 'win-maren', role: 'director' as const },
    { agentKey: 'win-pip', role: 'friendbot' as const },
  ];

  const ducked = computeDuckingMultipliers(speakers, { enabled: true, duckGain: 0.25 });
  assert.equal(ducked['win-maren'], 1);
  assert.equal(ducked['win-pip'], 0.25);

  const off = computeDuckingMultipliers(speakers, { enabled: false, duckGain: 0.25 });
  assert.equal(off['win-maren'], 1);
  assert.equal(off['win-pip'], 1);

  const friendbotsOnly = computeDuckingMultipliers(
    [
      { agentKey: 'win-pip', role: 'friendbot' },
      { agentKey: 'win-moss', role: 'friendbot' },
    ],
    { enabled: true, duckGain: 0.25 },
  );
  assert.equal(friendbotsOnly['win-pip'], 1);
  assert.equal(friendbotsOnly['win-moss'], 1);
});

test('computeByteRmsAmplitude returns 0 for silence and positive energy for active waveform', () => {
  const silence = new Array(256).fill(128);
  assert.equal(computeByteRmsAmplitude(silence), 0);

  const loudWave = Array.from({ length: 256 }, (_, i) => (i % 2 === 0 ? 180 : 76));
  const amp = computeByteRmsAmplitude(loudWave);
  assert.ok(amp > 0.5 && amp <= 1, `Expected strong normalized amp, got ${amp}`);
});

test('blendVisemeOpenWithAmplitude uses pure viseme when amplitude is zero and blends when live', () => {
  assert.equal(blendVisemeOpenWithAmplitude(0.7, 0, true), 0.7);
  assert.equal(blendVisemeOpenWithAmplitude(0.1, 0.9, false), 0.1);
  const blended = blendVisemeOpenWithAmplitude(0.4, 0.9, true);
  assert.ok(blended > 0.6 && blended <= 1, `Expected blended aperture, got ${blended}`);
});
