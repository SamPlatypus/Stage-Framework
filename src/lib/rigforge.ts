import { evaluateRigForgeReactions } from './rigForgeLiveBridge';
import type {
  BehaviorState,
  KnowledgeEntry,
  MatchedReaction,
  RigForgeCharacter,
  ValidationIssue,
  ValidationResult,
} from './types';

const VALID_ROLES = new Set(['director', 'friendbot']);
const VALID_VERBOSITY = new Set(['concise', 'balanced', 'expansive']);
const VALID_ACCENTS = new Set(['slate', 'cobalt', 'sage', 'amber', 'rose', 'teal']);

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'your', 'about',
  'what', 'when', 'where', 'which', 'have', 'will', 'would', 'should', 'could',
  'just', 'like', 'been', 'were', 'they', 'them', 'then', 'than', 'also', 'some',
  'only', 'over', 'more', 'very', 'here', 'there', 'how', 'who', 'why', 'are',
  'was', 'not', 'but', 'can', 'out', 'our', 'all', 'any', 'one', 'two', 'you',
]);

export function validateRigForge(input: unknown): ValidationResult<RigForgeCharacter> {
  const issues: ValidationIssue[] = [];

  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return {
      ok: false,
      issues: [{ field: 'root', message: 'Character package must be a JSON object.' }],
    };
  }

  const obj = input as Record<string, unknown>;

  const requireString = (field: string, minLen = 1) => {
    const val = obj[field];
    if (typeof val !== 'string' || val.trim().length < minLen) {
      issues.push({ field, message: `${field} must be a non-empty string.` });
    }
  };

  if (obj.formatVersion !== '1.0.0') {
    issues.push({ field: 'formatVersion', message: 'formatVersion must be "1.0.0".' });
  }
  requireString('id', 2);
  requireString('name', 1);
  requireString('title', 2);
  requireString('systemPrompt', 12);

  if (typeof obj.role !== 'string' || !VALID_ROLES.has(obj.role)) {
    issues.push({ field: 'role', message: 'role must be "director" or "friendbot".' });
  }

  if (!obj.model || typeof obj.model !== 'object') {
    issues.push({ field: 'model', message: 'model binding object is required.' });
  } else {
    const model = obj.model as Record<string, unknown>;
    if (model.engine !== 'local-sim' && model.engine !== 'llama.cpp') {
      issues.push({ field: 'model.engine', message: 'model.engine must be "local-sim" or "llama.cpp".' });
    }
    if (typeof model.modelId !== 'string' || !model.modelId.trim()) {
      issues.push({ field: 'model.modelId', message: 'model.modelId is required.' });
    }
    if (typeof model.endpointUrl !== 'string' || !/^https?:\/\//.test(model.endpointUrl)) {
      issues.push({
        field: 'model.endpointUrl',
        message: 'model.endpointUrl must start with http:// or https://.',
      });
    }
    if (typeof model.temperature !== 'number' || model.temperature < 0 || model.temperature > 2) {
      issues.push({
        field: 'model.temperature',
        message: 'model.temperature must be a number between 0 and 2.',
      });
    }
    if (typeof model.contextSize !== 'number' || model.contextSize < 512) {
      issues.push({
        field: 'model.contextSize',
        message: 'model.contextSize must be at least 512 tokens.',
      });
    }
  }

  if (!obj.tone || typeof obj.tone !== 'object') {
    issues.push({ field: 'tone', message: 'tone profile is required.' });
  } else {
    const tone = obj.tone as Record<string, unknown>;
    if (typeof tone.verbosity !== 'string' || !VALID_VERBOSITY.has(tone.verbosity)) {
      issues.push({
        field: 'tone.verbosity',
        message: 'tone.verbosity must be concise, balanced, or expansive.',
      });
    }
  }

  if (!obj.voice || typeof obj.voice !== 'object') {
    issues.push({ field: 'voice', message: 'voice profile is required.' });
  } else {
    const voice = obj.voice as Record<string, unknown>;
    if (typeof voice.voiceId !== 'string' || !voice.voiceId.trim()) {
      issues.push({ field: 'voice.voiceId', message: 'voice.voiceId is required.' });
    }
    if (typeof voice.pitch !== 'number' || voice.pitch < 0.5 || voice.pitch > 2.0) {
      issues.push({ field: 'voice.pitch', message: 'voice.pitch must be between 0.5 and 2.0.' });
    }
    if (typeof voice.speed !== 'number' || voice.speed < 0.6 || voice.speed > 1.6) {
      issues.push({ field: 'voice.speed', message: 'voice.speed must be between 0.6 and 1.6.' });
    }
  }

  if (!obj.appearance || typeof obj.appearance !== 'object') {
    issues.push({ field: 'appearance', message: 'appearance configuration is required.' });
  } else {
    const appearance = obj.appearance as Record<string, unknown>;
    if (typeof appearance.accentTone !== 'string' || !VALID_ACCENTS.has(appearance.accentTone)) {
      issues.push({
        field: 'appearance.accentTone',
        message: 'appearance.accentTone must be one of slate, cobalt, sage, amber, rose, teal.',
      });
    }
  }

  if (!obj.stateMachine || typeof obj.stateMachine !== 'object') {
    issues.push({ field: 'stateMachine', message: 'stateMachine definition is required.' });
  } else {
    const sm = obj.stateMachine as Record<string, unknown>;
    const states = Array.isArray(sm.states) ? (sm.states as BehaviorState[]) : [];
    if (states.length === 0) {
      issues.push({ field: 'stateMachine.states', message: 'At least one state is required.' });
    } else if (!states.some((s) => s && s.id === sm.initialState)) {
      issues.push({
        field: 'stateMachine.initialState',
        message: 'initialState must match one of the declared state IDs.',
      });
    }
    const transitions = Array.isArray(sm.transitions) ? sm.transitions : [];
    transitions.forEach((tr, idx) => {
      if (!tr || typeof tr !== 'object') {
        issues.push({
          field: `stateMachine.transitions[${idx}]`,
          message: 'Transition entry must be an object.',
        });
        return;
      }
      const t = tr as Record<string, unknown>;
      if (!states.some((s) => s && s.id === t.to)) {
        issues.push({
          field: `stateMachine.transitions[${idx}].to`,
          message: `Transition target "${String(t.to)}" does not exist in states.`,
        });
      }
      if (
        !Array.isArray(t.triggerKeywords) ||
        !t.triggerKeywords.every((kw) => typeof kw === 'string')
      ) {
        issues.push({
          field: `stateMachine.transitions[${idx}].triggerKeywords`,
          message: 'Transition triggerKeywords must be an array of strings.',
        });
      }
    });
  }

  if (!Array.isArray(obj.knowledgeBase)) {
    issues.push({ field: 'knowledgeBase', message: 'knowledgeBase must be an array.' });
  } else {
    obj.knowledgeBase.forEach((entry, idx) => {
      if (!entry || typeof entry !== 'object') {
        issues.push({
          field: `knowledgeBase[${idx}]`,
          message: 'Knowledge base entry must be an object.',
        });
        return;
      }
      const kb = entry as Record<string, unknown>;
      if (!Array.isArray(kb.tags) || !kb.tags.every((t) => typeof t === 'string')) {
        issues.push({
          field: `knowledgeBase[${idx}].tags`,
          message: 'Knowledge base entry tags must be an array of strings.',
        });
      }
    });
  }

  if (obj.rigProfile !== undefined) {
    if (!obj.rigProfile || typeof obj.rigProfile !== 'object' || Array.isArray(obj.rigProfile)) {
      issues.push({ field: 'rigProfile', message: 'rigProfile must be a valid object when provided.' });
    } else {
      const rp = obj.rigProfile as Record<string, unknown>;
      if (!rp.visual || typeof rp.visual !== 'object') {
        issues.push({ field: 'rigProfile.visual', message: 'rigProfile.visual object is required.' });
      }
      if (!rp.personality || typeof rp.personality !== 'object') {
        issues.push({
          field: 'rigProfile.personality',
          message: 'rigProfile.personality object is required.',
        });
      }
      if (!rp.movement || typeof rp.movement !== 'object') {
        issues.push({
          field: 'rigProfile.movement',
          message: 'rigProfile.movement object is required.',
        });
      }
    }
  }

  if (!Array.isArray(obj.constraints)) {
    issues.push({ field: 'constraints', message: 'constraints must be an array of strings.' });
  }

  if (!Array.isArray(obj.mcpTools)) {
    issues.push({ field: 'mcpTools', message: 'mcpTools must be an array of tool names.' });
  }

  if (issues.length > 0) {
    return { ok: false, issues };
  }

  return { ok: true, value: input as RigForgeCharacter, issues: [] };
}

export function parseRigForgeJson(raw: string): ValidationResult<RigForgeCharacter> {
  if (!raw.trim()) {
    return {
      ok: false,
      issues: [{ field: 'json', message: 'Input JSON is empty.' }],
    };
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    return validateRigForge(parsed);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Invalid JSON syntax.';
    return {
      ok: false,
      issues: [{ field: 'json', message: `JSON parse error: ${message}` }],
    };
  }
}

export function serializeRigForge(character: RigForgeCharacter): string {
  return JSON.stringify(character, null, 2);
}

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter((token) => token.length >= 3 && !STOP_WORDS.has(token));
}

export interface RagMatch {
  entry: KnowledgeEntry;
  score: number;
  matchedTerms: string[];
}

export function searchLocalKnowledge(
  entries: KnowledgeEntry[],
  query: string,
  limit = 2,
): RagMatch[] {
  const qTokens = Array.from(new Set(tokenize(query)));
  if (qTokens.length === 0 || entries.length === 0) {
    return [];
  }

  const scored: RagMatch[] = [];
  for (const entry of entries) {
    const titleTokens = new Set(tokenize(entry.title));
    const tagTokens = new Set(entry.tags.flatMap((t) => tokenize(t)));
    const bodyTokens = tokenize(entry.content);
    const bodySet = new Set(bodyTokens);

    let score = 0;
    const matchedTerms: string[] = [];

    for (const token of qTokens) {
      let termScore = 0;
      if (titleTokens.has(token)) termScore += 3.0;
      if (tagTokens.has(token)) termScore += 2.5;
      if (bodySet.has(token)) {
        const freq = bodyTokens.filter((bt) => bt === token).length;
        termScore += 1.0 + Math.min(freq - 1, 3) * 0.35;
      }
      if (termScore > 0) {
        score += termScore;
        matchedTerms.push(token);
      }
    }

    if (score > 0) {
      scored.push({ entry, score: Number(score.toFixed(2)), matchedTerms });
    }
  }

  return scored.sort((a, b) => b.score - a.score).slice(0, limit);
}

export interface TransitionResult {
  nextStateId: string;
  changed: boolean;
  reason: string;
  matchedReaction?: MatchedReaction | null;
}

export function evaluateStateMachine(
  character: RigForgeCharacter,
  currentStateId: string,
  inputText: string,
): TransitionResult {
  const validCurrent = character.stateMachine.states.some((s) => s.id === currentStateId)
    ? currentStateId
    : character.stateMachine.initialState;

  // Prefer direct Rig Forge ReactionRule matching when a live rigProfile is attached.
  // This preserves non-word/punctuation/emoji triggers, exact moods/gestures, and responseLine.
  if (character.rigProfile?.personality?.reactions?.length) {
    const evalRes = evaluateRigForgeReactions(character.rigProfile, inputText);
    if (evalRes.matched && evalRes.reaction) {
      const matchedState = character.stateMachine.states.find((s) => {
        if (evalRes.stateSlug && (s.id === evalRes.stateSlug || s.id.startsWith(`${evalRes.stateSlug}-`))) {
          return true;
        }
        return s.label.trim().toLowerCase() === evalRes.reaction!.label.trim().toLowerCase();
      });
      const nextStateId = matchedState?.id ?? validCurrent;
      return {
        nextStateId,
        changed: nextStateId !== validCurrent || Boolean(evalRes.reaction),
        reason: evalRes.reason,
        matchedReaction: evalRes.reaction,
      };
    }
  }

  // Always prepend a leading space so word-boundary keywords (e.g. " hi") match at index 0 too.
  const lower = ` ${inputText.toLowerCase()}`;

  for (const transition of character.stateMachine.transitions) {
    const matchesFrom = transition.from === '*' || transition.from === validCurrent;
    if (!matchesFrom) continue;

    if (!Array.isArray(transition.triggerKeywords)) continue;
    const matchedKeyword = transition.triggerKeywords.find((kw) =>
      typeof kw === 'string' && kw.length > 0 && lower.includes(kw.toLowerCase()),
    );
    if (matchedKeyword) {
      return {
        nextStateId: transition.to,
        changed: transition.to !== validCurrent,
        reason: `${transition.reason} (trigger: "${matchedKeyword.trim() || matchedKeyword}")`,
        matchedReaction: null,
      };
    }
  }

  return {
    nextStateId: validCurrent,
    changed: false,
    reason: 'Remained in current behavioral state.',
    matchedReaction: null,
  };
}

export function slugifyCharacterId(name: string): string {
  const cleaned = name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || `character-${Date.now()}`;
}

export type CharacterImportMode = 'replace' | 'copy';

export interface ResolvedCharacterImport {
  character: RigForgeCharacter;
  replacedExisting: boolean;
  existingId: string | null;
}

/**
 * Resolves importing a `.rigforge` package against the loaded roster.
 * - `replace`: keeps the exact `id` so mounted stage windows update in place.
 * - `copy`: generates a unique suffixed `id` so both entries coexist.
 */
export function resolveCharacterImport(
  existingCharacters: RigForgeCharacter[],
  incoming: RigForgeCharacter,
  mode: CharacterImportMode,
  now = new Date(),
): ResolvedCharacterImport {
  const existing = existingCharacters.find((c) => c.id === incoming.id) ?? null;
  if (!existing || mode === 'replace') {
    return {
      character: {
        ...incoming,
        updatedAt: now.toISOString(),
      },
      replacedExisting: Boolean(existing),
      existingId: existing ? existing.id : null,
    };
  }

  let candidateId = `${incoming.id}-${now.getTime().toString(36).slice(-3)}`;
  let suffix = 2;
  while (existingCharacters.some((c) => c.id === candidateId)) {
    candidateId = `${incoming.id}-${suffix}`;
    suffix += 1;
  }

  return {
    character: {
      ...incoming,
      id: candidateId,
      updatedAt: now.toISOString(),
    },
    replacedExisting: false,
    existingId: existing.id,
  };
}

export function createBlankCharacter(partialName = 'New Agent'): RigForgeCharacter {
  const id = slugifyCharacterId(partialName);
  return {
    formatVersion: '1.0.0',
    id,
    name: partialName,
    title: 'Specialist Friendbot',
    role: 'friendbot',
    summary: 'Custom pluggable window ready for local llama.cpp or local simulation.',
    model: {
      engine: 'local-sim',
      modelClass: '1B-3B',
      modelId: 'llama-3.2-3b-instruct-q4_k_m.gguf',
      endpointUrl: 'http://127.0.0.1:8084/v1/chat/completions',
      contextSize: 4096,
      temperature: 0.65,
      maxTokens: 220,
    },
    systemPrompt:
      'You are a focused specialist running inside your own isolated Stage window. Contribute concise, concrete observations directly to the shared stage stream.',
    constraints: [
      'Never mutate another window directly.',
      'Stay concise and grounded in local knowledge base entries.',
    ],
    tone: {
      verbosity: 'concise',
      emotionalRange: 'Measured, attentive, curious',
      responseStyle: 'technical',
      speakingCadence: 'Direct sentences with clear next steps',
    },
    voice: {
      engine: 'kokoro',
      kokoroEndpoint: 'http://127.0.0.1:8880/v1/audio/speech',
      voiceId: 'af_heart',
      pitch: 1.0,
      speed: 1.0,
      inflection: 'crisp',
    },
    appearance: {
      avatarUrl: '/src/assets/images/avatar_friendbot_pip_1798288880190.jpg',
      accentTone: 'teal',
      silhouette: 'scout',
      idleMood: 'Listening for stage cue',
    },
    stateMachine: {
      initialState: 'idle',
      states: [
        {
          id: 'idle',
          label: 'Idle',
          instruction: 'Observe stage context and wait for a clear question.',
          toneBias: 'calm',
        },
        {
          id: 'focused',
          label: 'Focused',
          instruction: 'Respond with crisp analysis and concrete trade-offs.',
          toneBias: 'analytical',
        },
      ],
      transitions: [
        {
          from: '*',
          to: 'focused',
          triggerKeywords: ['plan', 'build', 'check', 'analyze', 'review'],
          reason: 'Escalated to focused evaluation.',
        },
      ],
    },
    knowledgeBase: [
      {
        id: 'kb-1',
        title: 'Window Operating Charter',
        tags: ['charter', 'stage', 'local'],
        content:
          'All output flows one-way from this window to the shared Stage Stream. No external cloud endpoints are called.',
      },
    ],
    mcpTools: ['stage.read_context', 'rag.search_local'],
    updatedAt: new Date().toISOString(),
  };
}
