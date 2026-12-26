import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_CHARACTERS } from './defaultCharacters';
import {
  buildMemoryContextBlock,
  buildSessionDigest,
  extractMemoryTopics,
  getLatestMemorySnippet,
  parseMemoryDigestJson,
  serializeMemoryDigests,
} from './stageMemory';
import type { StageEvent } from './types';

function makeEvents(): StageEvent[] {
  return [
    {
      id: 'evt-1',
      seq: 1,
      timestamp: '2026-12-26T10:00:00.000Z',
      kind: 'director_broadcast',
      sourceWindowId: null,
      sourceName: 'Director Bus',
      sourceRole: 'director_bus',
      target: 'all',
      text: 'Plan the harbor lighting rig check before dusk',
    },
    {
      id: 'evt-2',
      seq: 2,
      timestamp: '2026-12-26T10:00:05.000Z',
      kind: 'agent_output',
      sourceWindowId: 'win-maren',
      sourceName: 'Maren',
      sourceRole: 'director',
      target: 'all',
      text: 'Assign harbor lighting verification to Tessa and keep radio logs open.',
    },
    {
      id: 'evt-3',
      seq: 3,
      timestamp: '2026-12-26T10:00:08.000Z',
      kind: 'agent_output',
      sourceWindowId: 'win-tessa',
      sourceName: 'Tessa',
      sourceRole: 'friendbot',
      target: 'all',
      text: 'Harbor beacon dimmer wiring passed voltage inspection.',
    },
  ];
}

test('extractMemoryTopics filters stopwords and ranks recurring domain terms', () => {
  const topics = extractMemoryTopics([
    'Harbor lighting check for the harbor beacon',
    'Lighting voltage check passed on harbor pier',
  ]);
  assert.equal(topics[0], 'harbor');
  assert.ok(topics.includes('lighting'));
  assert.ok(!topics.includes('the'));
  assert.ok(!topics.includes('for'));
});

test('buildSessionDigest compresses events, broadcast, topics, and cast utterances', () => {
  const digest = buildSessionDigest({
    events: makeEvents(),
    characters: DEFAULT_CHARACTERS,
    activeBroadcast: 'Plan the harbor lighting rig check before dusk',
    now: '2026-12-26T10:05:00.000Z',
  });
  assert.equal(digest.enabled, true);
  assert.equal(digest.eventCount, 3);
  assert.equal(digest.cast.length, 2);
  assert.ok(digest.topics.includes('harbor'));
  assert.match(digest.summary, /Maren, Tessa/);
  assert.match(digest.title, /harbor lighting/i);
});

test('buildMemoryContextBlock includes only enabled digests and personalizes agent note', () => {
  const d1 = buildSessionDigest({
    events: makeEvents(),
    characters: DEFAULT_CHARACTERS,
    activeBroadcast: 'Harbor lighting check',
    title: 'Harbor Rehearsal',
    now: '2026-12-26T10:05:00.000Z',
  });
  const d2 = { ...d1, id: 'mem-disabled', title: 'Ignored Session', enabled: false };

  const block = buildMemoryContextBlock([d2, d1], DEFAULT_CHARACTERS.find((c) => c.name === 'Tessa')?.id);
  assert.match(block, /Harbor Rehearsal/);
  assert.doesNotMatch(block, /Ignored Session/);
  assert.match(block, /Your prior note:/);
  assert.match(block, /voltage inspection/i);
});

test('getLatestMemorySnippet returns active memory metadata or null when disabled', () => {
  const d1 = buildSessionDigest({
    events: makeEvents(),
    characters: DEFAULT_CHARACTERS,
    activeBroadcast: 'Harbor lighting',
    title: 'Dock Session',
  });
  assert.equal(getLatestMemorySnippet([{ ...d1, enabled: false }]), null);
  const snap = getLatestMemorySnippet([d1], DEFAULT_CHARACTERS.find((c) => c.name === 'Maren')?.id);
  assert.ok(snap);
  assert.equal(snap?.title, 'Dock Session');
  assert.ok(snap?.ownNote?.includes('harbor lighting'));
});

test('parseMemoryDigestJson round-trips serialized digests and rejects invalid payloads', () => {
  const d1 = buildSessionDigest({
    events: makeEvents(),
    characters: DEFAULT_CHARACTERS,
    activeBroadcast: 'Test save',
    title: 'Roundtrip Check',
  });
  const parsed = parseMemoryDigestJson(serializeMemoryDigests([d1]));
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].title, 'Roundtrip Check');
  assert.throws(() => parseMemoryDigestJson('{"bad":true}'));
});
