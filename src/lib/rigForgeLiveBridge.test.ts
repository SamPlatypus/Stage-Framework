import test from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateRigForgeReactions,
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
import { synthesizeLocalAgentReply } from './stageEngine';
import { BUILTIN_PROFILES, cloneProfile } from '../vendor/rigforge/engine/presets';
import { buildSoundscapeRecipe } from '../vendor/rigforge/engine/ambientAudioEngine';
import { getDefaultEnvironmentForSpecies } from '../vendor/rigforge/engine/environmentEngine';
import { formatTextForVoiceProfile } from '../vendor/rigforge/engine/speechEngine';
import { resolveVoiceProfile } from '../vendor/rigforge/engine/voiceProfiles';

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

test('evaluateRigForgeReactions handles pipe patterns, punctuation/emoji, questions, and skips silence', () => {
  const profile = cloneProfile(BUILTIN_PROFILES.find((p) => p.id === 'pip-frog')!);
  profile.personality.reactions = [
    {
      id: 'silence-rule',
      label: 'Idle drift',
      triggerType: 'silence',
      pattern: '.*',
      emotion: 'sad',
      gesture: 'droop',
      intensity: 60,
      delayMs: 0,
      toneNote: 'quiet',
      responseLine: 'Still here.',
    },
    {
      id: 'emoji-rule',
      label: 'Sparkle cheer',
      triggerType: 'praise',
      pattern: '(✨|:)|<3)',
      emotion: 'happy',
      gesture: 'bounce',
      intensity: 85,
      delayMs: 0,
      toneNote: 'bubbly',
      responseLine: 'Ribbit! Love those vibes!',
    },
    {
      id: 'greet-rule',
      label: 'Pond hello',
      triggerType: 'greeting',
      pattern: '^(?:hi|hello|ribbit)\\b',
      emotion: 'empathetic',
      gesture: 'wave',
      intensity: 80,
      delayMs: 0,
      toneNote: 'warm',
      responseLine: 'Hey friend! Welcome to the lily pad.',
    },
    {
      id: 'q-rule',
      label: 'Curious question',
      triggerType: 'question',
      pattern: '',
      emotion: 'curious',
      gesture: 'tilt',
      intensity: 75,
      delayMs: 0,
      toneNote: 'inquisitive',
      responseLine: 'Ooh, tell me more!',
    },
  ];

  // Punctuation / emoji matches even though stageExport plain-word extractor skips it
  const emojiHit = evaluateRigForgeReactions(profile, 'you did great <3');
  assert.equal(emojiHit.matched, true);
  assert.equal(emojiHit.emotion, 'happy');
  assert.equal(emojiHit.gesture, 'bounce');
  assert.equal(emojiHit.responseLine, 'Ribbit! Love those vibes!');

  // Anchored regex-like alternation matches word boundaries safely
  const greetHit = evaluateRigForgeReactions(profile, 'ribbit friend');
  assert.equal(greetHit.matched, true);
  assert.equal(greetHit.emotion, 'empathetic');
  assert.equal(greetHit.gesture, 'wave');
  assert.equal(evaluateRigForgeReactions(profile, 'this is fine').matched, false);

  // Question trigger catches '?' and interrogative lead word
  const qHit = evaluateRigForgeReactions(profile, 'How does this pond work');
  assert.equal(qHit.matched, true);
  assert.equal(qHit.emotion, 'curious');
  assert.equal(qHit.gesture, 'tilt');

  // Silence rule is never fired by user text
  assert.equal(evaluateRigForgeReactions(profile, 'quiet day').matched, false);

  // ReDoS-style malformed pattern never throws or hangs
  profile.personality.reactions.unshift({
    id: 'bad-re',
    label: 'Broken regex',
    triggerType: 'keyword',
    pattern: '((a+)+)+$',
    emotion: 'angry',
    gesture: 'bristle',
    intensity: 70,
    delayMs: 0,
    toneNote: 'tense',
    responseLine: 'Should not hang',
  });
  const safeRes = evaluateRigForgeReactions(profile, 'a'.repeat(50) + '!');
  assert.equal(safeRes.matched, false);
});

test('evaluateStateMachine attaches matchedReaction and synthesizeLocalAgentReply speaks responseLine', () => {
  const char = createBlankCharacter('Pip Frog');
  const pip = cloneProfile(BUILTIN_PROFILES.find((p) => p.id === 'pip-frog')!);
  pip.personality.reactions = [
    {
      id: 'heart-rule',
      label: 'Heart react',
      triggerType: 'praise',
      pattern: '<3',
      emotion: 'happy',
      gesture: 'bounce',
      intensity: 90,
      delayMs: 0,
      toneNote: 'joyful',
      responseLine: 'Ribbit! Thank you so much!',
    },
  ];
  char.rigProfile = sanitizeRigProfileForEmbed(pip);

  const transition = evaluateStateMachine(char, 'idle', 'nice work <3');
  assert.ok(transition.matchedReaction);
  assert.equal(transition.matchedReaction?.emotion, 'happy');
  assert.equal(transition.matchedReaction?.gesture, 'bounce');
  assert.equal(transition.matchedReaction?.responseLine, 'Ribbit! Thank you so much!');

  const reply = synthesizeLocalAgentReply(
    char,
    'nice work <3',
    'Idle',
    [],
    [],
    '',
    '',
    transition.matchedReaction,
  );
  assert.equal(reply, 'Ribbit! Thank you so much!');
});

test('vendored ambient audio recipe and speech text shaper run cleanly on Rig Forge presets', () => {
  const env = getDefaultEnvironmentForSpecies('frog', 'pip-frog');
  const recipe = buildSoundscapeRecipe(env);
  assert.ok(recipe.noiseKind);
  assert.ok(recipe.filterFreqHz >= 80 && recipe.filterFreqHz <= 3200);
  assert.ok(recipe.droneFreqHz >= 40 && recipe.droneFreqHz <= 360);

  const voice = resolveVoiceProfile('frog', 'pip-frog');
  const shaped = formatTextForVoiceProfile('Hello from the glowing wetland pond!', voice);
  assert.ok(shaped.length > 0);
});
