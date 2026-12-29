import test from 'node:test';
import assert from 'node:assert/strict';
import {
  inferRigEmotionFromState,
  inferRigGestureFromState,
  isValidRigProfile,
  mapStageVisemeToRigViseme,
  sanitizeRigProfileForEmbed,
} from './rigForgeLiveBridge';
import {
  createBlankCharacter,
  evaluateStateMachine,
  resolveCharacterImport,
  validateRigForge,
} from './rigforge';
import { BUILTIN_PROFILES, cloneProfile } from '../vendor/rigforge/engine/presets';

test('mapStageVisemeToRigViseme maps all Stage visemes and safely falls back', () => {
  assert.equal(mapStageVisemeToRigViseme('REST'), 'rest');
  assert.equal(mapStageVisemeToRigViseme('AA'), 'A');
  assert.equal(mapStageVisemeToRigViseme('EE'), 'E');
  assert.equal(mapStageVisemeToRigViseme('OH'), 'O');
  assert.equal(mapStageVisemeToRigViseme('OO'), 'U');
  assert.equal(mapStageVisemeToRigViseme('FV'), 'FV');
  assert.equal(mapStageVisemeToRigViseme('MBP'), 'MBP');
  assert.equal(mapStageVisemeToRigViseme('SZ'), 'I');
  assert.equal(mapStageVisemeToRigViseme('UNKNOWN'), 'rest');
});

test('inferRigEmotionFromState prefers explicit rigEmotion and falls back to hints', () => {
  assert.equal(
    inferRigEmotionFromState({ id: 'idle', label: 'Idle', toneBias: 'calm', rigEmotion: 'surprised' }, 'happy'),
    'surprised',
  );
  assert.equal(
    inferRigEmotionFromState({ id: 'greet', label: 'Greeting received', toneBias: 'warm' }, 'neutral'),
    'happy',
  );
  assert.equal(
    inferRigEmotionFromState({ id: 'debug', label: 'Focused review', toneBias: 'analytical' }, 'neutral'),
    'focused',
  );
  assert.equal(
    inferRigEmotionFromState({ id: 'ask', label: 'Open question asked', toneBias: 'inquisitive' }, 'neutral'),
    'curious',
  );
  assert.equal(
    inferRigEmotionFromState({ id: 'idle', label: 'Idle', toneBias: 'calm' }, 'empathetic'),
    'empathetic',
  );
});

test('inferRigGestureFromState maps state cues and turn starts cleanly', () => {
  assert.equal(
    inferRigGestureFromState({ id: 'x', label: 'X', toneBias: '', rigGesture: 'shrug' }, 'state_change'),
    'shrug',
  );
  assert.equal(
    inferRigGestureFromState({ id: 'greet', label: 'Welcome', toneBias: '' }, 'state_change'),
    'wave',
  );
  assert.equal(
    inferRigGestureFromState({ id: 'idle', label: 'Idle', toneBias: 'neutral' }, 'turn_start'),
    'nod',
  );
  assert.equal(
    inferRigGestureFromState({ id: 'idle', label: 'Idle', toneBias: 'neutral' }, 'state_change'),
    'none',
  );
});

test('isValidRigProfile accepts every built-in Rig Forge preset and rejects broken input', () => {
  assert.ok(BUILTIN_PROFILES.length >= 10);
  for (const profile of BUILTIN_PROFILES) {
    assert.equal(isValidRigProfile(profile), true, `Expected valid rigProfile for ${profile.id}`);
  }
  assert.equal(isValidRigProfile(null), false);
  assert.equal(isValidRigProfile({}), false);
  assert.equal(isValidRigProfile({ visual: {} }), false);

  const pip = cloneProfile(BUILTIN_PROFILES.find((p) => p.id === 'pip-frog')!);
  pip.stage = { role: 'director', systemPrompt: 'Secret stage draft' };
  const sanitized = sanitizeRigProfileForEmbed(pip);
  assert.equal(sanitized.stage, undefined);
  assert.equal(isValidRigProfile(sanitized), true);
});

test('validateRigForge catches missing triggerKeywords, missing KB tags, and bad rigProfile', () => {
  const base = createBlankCharacter('Probe');
  const bad = {
    ...base,
    stateMachine: {
      ...base.stateMachine,
      transitions: [{ from: '*', to: 'focused', reason: 'missing keywords' }],
    },
    knowledgeBase: [{ id: 'kb-bad', title: 'Bad Entry', content: 'no tags' }],
    rigProfile: { visual: {} },
  };
  const result = validateRigForge(bad);
  assert.equal(result.ok, false);
  const fields = result.issues.map((i) => i.field);
  assert.ok(fields.includes('stateMachine.transitions[0].triggerKeywords'));
  assert.ok(fields.includes('knowledgeBase[0].tags'));
  assert.ok(fields.includes('rigProfile.personality'));
  assert.ok(fields.includes('rigProfile.movement'));

  const pip = cloneProfile(BUILTIN_PROFILES.find((p) => p.id === 'pip-frog')!);
  const validWithRig = { ...base, rigProfile: sanitizeRigProfileForEmbed(pip) };
  assert.equal(validateRigForge(validWithRig).ok, true);
});

test('evaluateStateMachine matches leading-space Rig Forge keywords at index 0', () => {
  const char = createBlankCharacter('Pip Frog');
  char.stateMachine = {
    initialState: 'idle',
    states: [
      { id: 'idle', label: 'Idle', instruction: 'Wait', toneBias: 'calm' },
      { id: 'greet', label: 'Greeting', instruction: 'Say hi', toneBias: 'happy' },
    ],
    transitions: [
      { from: '*', to: 'greet', triggerKeywords: [' hi ', ' hi!', ' frog'], reason: 'Greeting' },
    ],
  };

  assert.equal(evaluateStateMachine(char, 'idle', 'hi there').nextStateId, 'greet');
  assert.equal(evaluateStateMachine(char, 'idle', 'frog pond').nextStateId, 'greet');
  assert.equal(evaluateStateMachine(char, 'idle', 'this morning').nextStateId, 'idle');
});

test('resolveCharacterImport updates matching ID in place or creates unique copy', () => {
  const original = createBlankCharacter('Unit Bitz');
  original.id = 'unit-r0b';
  const updated = { ...original, name: 'Unit Bitz v2', title: 'Upgraded Bot' };

  const replaced = resolveCharacterImport([original], updated, 'replace', new Date(1700000000000));
  assert.equal(replaced.replacedExisting, true);
  assert.equal(replaced.character.id, 'unit-r0b');
  assert.equal(replaced.character.name, 'Unit Bitz v2');

  const copied = resolveCharacterImport([original], updated, 'copy', new Date(1700000000000));
  assert.equal(copied.replacedExisting, false);
  assert.equal(copied.existingId, 'unit-r0b');
  assert.notEqual(copied.character.id, 'unit-r0b');
});
