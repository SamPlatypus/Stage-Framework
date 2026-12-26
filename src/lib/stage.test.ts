import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_CHARACTERS } from './defaultCharacters';
import {
  createBlankCharacter,
  evaluateStateMachine,
  parseRigForgeJson,
  searchLocalKnowledge,
  serializeRigForge,
  validateRigForge,
} from './rigforge';
import {
  appendStageEvent,
  buildWindowContextPacket,
  createInitialWindows,
  createStageEvent,
  generateLocalLaunchScript,
  synthesizeLocalAgentReply,
} from './stageEngine';

import {
  getActiveVisemeAt,
  getTimelineDurationMs,
  textToVisemeTimeline,
} from './visemeEngine';

test('all default .rigforge packages pass strict validation', () => {
  assert.equal(DEFAULT_CHARACTERS.length, 4);
  for (const char of DEFAULT_CHARACTERS) {
    const result = validateRigForge(char);
    assert.equal(result.ok, true, `${char.name} failed validation: ${JSON.stringify(result.issues)}`);
  }
});

test('all default characters define distinct habitat DNA, idle animation, and skeleton config', () => {
  const habitats = new Set(DEFAULT_CHARACTERS.map((c) => c.appearance.habitat?.label));
  assert.equal(habitats.size, 4, 'Each default character should have its own habitat DNA');
  for (const char of DEFAULT_CHARACTERS) {
    assert.ok(char.appearance.habitat?.backgroundCss, `${char.name} missing habitat backgroundCss`);
    assert.ok(char.appearance.habitat?.accentHex, `${char.name} missing habitat accentHex`);
    assert.ok(char.appearance.idleAnimation, `${char.name} missing idleAnimation`);
    assert.ok(char.appearance.skeleton, `${char.name} missing skeleton config`);
  }
});

test('viseme engine builds deterministic lip-sync timeline and looks up active shapes', () => {
  const timeline = textToVisemeTimeline('Map open!', 1.0);
  assert.ok(timeline.length >= 6);
  assert.equal(timeline[0].code, 'MBP');
  assert.equal(timeline[1].code, 'AA');
  const duration = getTimelineDurationMs(timeline);
  assert.ok(duration > 300);

  const midFrame = getActiveVisemeAt(timeline, timeline[1].startMs + 5);
  assert.equal(midFrame.code, 'AA');
  assert.ok(midFrame.open > 0.7);

  const endFrame = getActiveVisemeAt(timeline, duration + 500);
  assert.equal(endFrame.code, 'REST');
});

test('parseRigForgeJson rejects malformed JSON and invalid schemas cleanly', () => {
  const emptyResult = parseRigForgeJson('');
  assert.equal(emptyResult.ok, false);

  const badJson = parseRigForgeJson('{not valid json');
  assert.equal(badJson.ok, false);
  assert.match(badJson.issues[0].message, /JSON parse error/);

  const badSchema = parseRigForgeJson(JSON.stringify({ formatVersion: '0.9.0', name: '' }));
  assert.equal(badSchema.ok, false);
  assert.ok(badSchema.issues.length >= 4);
});

test('round-trip serialize and parse preserves character definition', () => {
  const blank = createBlankCharacter('Harbor Watch');
  const raw = serializeRigForge(blank);
  const parsed = parseRigForgeJson(raw);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.value?.id, 'harbor-watch');
  assert.equal(parsed.value?.stateMachine.initialState, 'idle');
});

test('local RAG retrieval ranks matching harbor gate notes highest', () => {
  const moss = DEFAULT_CHARACTERS.find((c) => c.id === 'moss-archivist')!;
  const hits = searchLocalKnowledge(moss.knowledgeBase, 'harbor gate salt fog pack', 2);
  assert.ok(hits.length >= 1);
  assert.equal(hits[0].entry.title, 'North Pier Salt Fog Log');
  assert.ok(hits[0].score > 3);
});

test('behavioral state machine evaluates keyword triggers and stays stable otherwise', () => {
  const tessa = DEFAULT_CHARACTERS.find((c) => c.id === 'tessa-systems')!;
  const debugHit = evaluateStateMachine(tessa, 'ready', 'We have an offline timeout bug on port 8082');
  assert.equal(debugHit.nextStateId, 'debugging');
  assert.equal(debugHit.changed, true);

  const stayHit = evaluateStateMachine(tessa, 'ready', 'Hello there good morning');
  assert.equal(stayHit.nextStateId, 'ready');
  assert.equal(stayHit.changed, false);
});

test('appendStageEvent maintains strict immutable one-way sequence ordering', () => {
  const first = createStageEvent([], {
    kind: 'user_prompt',
    sourceWindowId: null,
    sourceName: 'You',
    sourceRole: 'user',
    target: 'all',
    text: 'Scout the harbor gate.',
  });
  const stream1 = appendStageEvent([], first);
  const second = createStageEvent(stream1, {
    kind: 'agent_output',
    sourceWindowId: 'win-pip-scout',
    sourceName: 'Pip',
    sourceRole: 'friendbot',
    target: 'all',
    text: 'Check the east jetty stairs.',
    stateId: 'signaling',
  });
  const stream2 = appendStageEvent(stream1, second);

  assert.equal(stream1.length, 1);
  assert.equal(stream2.length, 2);
  assert.equal(stream2[0].seq, 1);
  assert.equal(stream2[1].seq, 2);
});

test('buildWindowContextPacket isolates RAG hits and includes active Director broadcast', () => {
  const pip = DEFAULT_CHARACTERS.find((c) => c.id === 'pip-scout')!;
  const windows = createInitialWindows([pip]);
  const packet = buildWindowContextPacket(
    pip,
    windows[0],
    [],
    'Keep updates under 30 seconds.',
    'Scout the harbor gate shortcut',
  );
  assert.equal(packet.transition.nextStateId, 'signaling');
  assert.equal(packet.ragHits[0]?.entry.title, 'East Jetty Shortcut Note');
  assert.match(packet.compiledSystemPrompt, /Keep updates under 30 seconds/);

  const reply = synthesizeLocalAgentReply(
    pip,
    'Scout the harbor gate shortcut',
    packet.activeState.label,
    packet.ragHits.map((h) => h.entry.title),
    packet.ragHits.map((h) => h.entry.content),
    'Keep updates under 30 seconds.',
  );
  assert.match(reply, /east jetty/i);
});

test('generateLocalLaunchScript includes every mounted window model and local audio ports', () => {
  const script = generateLocalLaunchScript(DEFAULT_CHARACTERS, {
    mcpEndpoint: '/api/mcp',
    kokoroEndpoint: 'http://127.0.0.1:8880/v1/audio/speech',
    whisperEndpoint: 'http://127.0.0.1:9000/inference',
    defaultLlamaEndpoint: 'http://127.0.0.1:8080/v1/chat/completions',
    autoSpeak: false,
  });
  assert.match(script, /mistral-nemo-12b-instruct-q4_k_m\.gguf/);
  assert.match(script, /--port 8081/);
  assert.match(script, /8880/);
  assert.match(script, /9000/);
});
