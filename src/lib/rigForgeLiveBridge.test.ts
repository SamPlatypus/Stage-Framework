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
      pattern: '(✨|:\\)|<3)',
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

  // ReDoS-style malformed patterns never throw or hang
  for (const badPattern of ['((a+)+)+$', '(a|aa)+$', '(a?)+$', '.*.*.*boom']) {
    profile.personality.reactions.unshift({
      id: `bad-re-${badPattern}`,
      label: 'Broken regex',
      triggerType: 'keyword',
      pattern: badPattern,
      emotion: 'angry',
      gesture: 'bristle',
      intensity: 70,
      delayMs: 0,
      toneNote: 'tense',
      responseLine: 'Should not hang',
    });
    const safeRes = evaluateRigForgeReactions(profile, 'a'.repeat(50) + '!');
    assert.equal(safeRes.matched, false, `Expected safe rejection for ${badPattern}`);
    profile.personality.reactions.shift();
  }
});

test('evaluateRigForgeReactions distinguishes smileys, keeps bare punctuation literal, and supports safe regexes', () => {
  const profile = cloneProfile(BUILTIN_PROFILES.find((p) => p.id === 'pip-frog')!);
  profile.personality.reactions = [
    {
      id: 'happy-smiley',
      label: 'Happy smiley',
      triggerType: 'praise',
      pattern: ':)|:-)',
      emotion: 'happy',
      gesture: 'bounce',
      intensity: 80,
      delayMs: 0,
      toneNote: 'cheerful',
      responseLine: 'Smiles back!',
    },
    {
      id: 'sad-smiley',
      label: 'Sad smiley',
      triggerType: 'keyword',
      pattern: ':\\(|:-\\(',
      emotion: 'sad',
      gesture: 'droop',
      intensity: 75,
      delayMs: 0,
      toneNote: 'gentle',
      responseLine: 'Aww, what happened?',
    },
    {
      id: 'dots',
      label: 'Dots',
      triggerType: 'keyword',
      pattern: '...',
      emotion: 'curious',
      gesture: 'tilt',
      intensity: 60,
      delayMs: 0,
      toneNote: 'pensive',
      responseLine: 'Thinking...',
    },
    {
      id: 'price',
      label: 'Price',
      triggerType: 'keyword',
      pattern: '$50',
      emotion: 'surprised',
      gesture: 'bounce',
      intensity: 60,
      delayMs: 0,
      toneNote: 'alert',
      responseLine: 'Fifty bucks!',
    },
    {
      id: 'digits',
      label: 'Digits',
      triggerType: 'keyword',
      pattern: '\\d+',
      emotion: 'focused',
      gesture: 'leanIn',
      intensity: 70,
      delayMs: 0,
      toneNote: 'exact',
      responseLine: 'Got a number!',
    },
    {
      id: 'char-class',
      label: 'XYZ',
      triggerType: 'keyword',
      pattern: '[xyz]',
      emotion: 'surprised',
      gesture: 'recoil',
      intensity: 70,
      delayMs: 0,
      toneNote: 'alert',
      responseLine: 'Spotted x, y, or z!',
    },
    {
      id: 'optional-u',
      label: 'Color spelling',
      triggerType: 'keyword',
      pattern: 'colou?r',
      emotion: 'empathetic',
      gesture: 'nod',
      intensity: 65,
      delayMs: 0,
      toneNote: 'warm',
      responseLine: 'Nice shade!',
    },
  ];

  // Smileys must NOT collapse to ':'
  assert.equal(evaluateRigForgeReactions(profile, 'note: hello').matched, false);
  const happyHit = evaluateRigForgeReactions(profile, 'feeling good :)');
  assert.equal(happyHit.matched, true);
  assert.equal(happyHit.rule?.id, 'happy-smiley');
  assert.equal(happyHit.emotion, 'happy');

  const happyNoseHit = evaluateRigForgeReactions(profile, 'hi :-)');
  assert.equal(happyNoseHit.rule?.id, 'happy-smiley');

  const sadHit = evaluateRigForgeReactions(profile, 'oh no :(');
  assert.equal(sadHit.matched, true);
  assert.equal(sadHit.rule?.id, 'sad-smiley');
  assert.equal(sadHit.emotion, 'sad');

  // Unescaped sad/happy alternation splits cleanly
  const unescapedProfile = cloneProfile(profile);
  unescapedProfile.personality.reactions = [
    { ...profile.personality.reactions[0], pattern: ":(|:'(" },
  ];
  assert.equal(evaluateRigForgeReactions(unescapedProfile, 'hello :)').matched, false);
  assert.equal(evaluateRigForgeReactions(unescapedProfile, 'note: hi').matched, false);
  assert.equal(evaluateRigForgeReactions(unescapedProfile, 'aww :(').matched, true);
  assert.equal(evaluateRigForgeReactions(unescapedProfile, "sniffling :'(").matched, true);

  // Bare '...' matches literal ellipsis, NOT arbitrary 3 characters
  assert.equal(evaluateRigForgeReactions(profile, 'plain words').matched, false);
  assert.equal(evaluateRigForgeReactions(profile, 'well...').rule?.id, 'dots');

  // Safe regexes: \d+, [xyz], colou?r
  assert.equal(evaluateRigForgeReactions(profile, 'score 42').rule?.id, 'digits');
  assert.equal(evaluateRigForgeReactions(profile, 'no numbers').matched, false);
  assert.equal(evaluateRigForgeReactions(profile, 'try y').rule?.id, 'char-class');
  assert.equal(evaluateRigForgeReactions(profile, 'abc').matched, false);
  assert.equal(evaluateRigForgeReactions(profile, 'favorite color').rule?.id, 'optional-u');
  assert.equal(evaluateRigForgeReactions(profile, 'favourite colour').rule?.id, 'optional-u');
  assert.equal(evaluateRigForgeReactions(profile, 'colr').matched, false);

  // Literal dollar amount preserved (not stripped into '50')
  assert.equal(evaluateRigForgeReactions(profile, 'costs $50').rule?.id, 'price');
  assert.equal(evaluateRigForgeReactions(profile, '50').rule?.id, 'digits');

  // Emoticons ending in $ or starting with ^ keep their symbols intact
  const symProfile = cloneProfile(profile);
  symProfile.personality.reactions = [
    { ...profile.personality.reactions[0], id: 'blush', pattern: ':$|:-$' },
    { ...profile.personality.reactions[0], id: 'joy', pattern: '^_^' },
    { ...profile.personality.reactions[0], id: 'mixed', pattern: 'yay|:$' },
  ];
  assert.equal(evaluateRigForgeReactions(symProfile, 'note: call me').matched, false);
  assert.equal(evaluateRigForgeReactions(symProfile, 'oops :$').rule?.id, 'blush');
  assert.equal(evaluateRigForgeReactions(symProfile, 'shy :-$').rule?.id, 'blush');
  assert.equal(evaluateRigForgeReactions(symProfile, 'my_file').matched, false);
  assert.equal(evaluateRigForgeReactions(symProfile, 'yay ^_^').rule?.id, 'joy');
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
