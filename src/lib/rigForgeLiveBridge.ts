import type { VisemeCode } from './visemeEngine';
import type { BehaviorState, MatchedReaction } from './types';
import type {
  AvatarProfile,
  EmotionId,
  GestureId,
  ReactionRule,
  VisemeId,
} from '../vendor/rigforge/engine/types';

const VALID_EMOTIONS = new Set<EmotionId>([
  'neutral',
  'happy',
  'sad',
  'angry',
  'surprised',
  'curious',
  'focused',
  'empathetic',
]);

const VALID_GESTURES = new Set<GestureId>([
  'none',
  'wave',
  'nod',
  'tilt',
  'shrug',
  'leanIn',
  'emphasize',
  'lookAway',
  'bounce',
  'droop',
  'bristle',
  'recoil',
]);

const VISEME_TO_RIG: Record<VisemeCode, VisemeId> = {
  REST: 'rest',
  MBP: 'MBP',
  FV: 'FV',
  EE: 'E',
  AA: 'A',
  OH: 'O',
  OO: 'U',
  SZ: 'I',
};

/** Maps Stage Framework viseme codes onto Rig Forge's live mouth shapes. */
export function mapStageVisemeToRigViseme(code: VisemeCode | string): VisemeId {
  return VISEME_TO_RIG[code as VisemeCode] ?? 'rest';
}

/** Validates the minimum structure needed to render an embedded Rig Forge profile safely. */
export function isValidRigProfile(value: unknown): value is AvatarProfile {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const obj = value as Record<string, unknown>;
  const visual = obj.visual as Record<string, unknown> | undefined;
  const personality = obj.personality as Record<string, unknown> | undefined;
  const movement = obj.movement as Record<string, unknown> | undefined;
  if (!visual || typeof visual !== 'object') return false;
  if (!visual.palette || typeof visual.palette !== 'object') return false;
  if (!visual.proportions || typeof visual.proportions !== 'object') return false;
  if (!visual.layers || typeof visual.layers !== 'object') return false;
  if (!personality || typeof personality !== 'object') return false;
  if (!movement || typeof movement !== 'object') return false;
  return true;
}

/** Strips Stage-only draft overrides so embedded profiles stay clean. */
export function sanitizeRigProfileForEmbed(profile: AvatarProfile): AvatarProfile {
  const { stage: _stage, ...rest } = profile;
  return rest;
}

/**
 * Resolves a Stage Framework BehaviorState into a Rig Forge EmotionId.
 * Prefers explicit `state.rigEmotion`, then falls back to keyword hints in id/label/toneBias.
 */
export function inferRigEmotionFromState(
  state: Pick<BehaviorState, 'id' | 'label' | 'toneBias' | 'rigEmotion'> | null | undefined,
  defaultEmotion: EmotionId = 'neutral',
): EmotionId {
  const safeDefault: EmotionId = VALID_EMOTIONS.has(defaultEmotion) ? defaultEmotion : 'neutral';
  if (!state) return safeDefault;

  const explicit = state.rigEmotion?.trim().toLowerCase() as EmotionId | undefined;
  if (explicit && VALID_EMOTIONS.has(explicit)) return explicit;

  const haystack = `${state.id} ${state.label} ${state.toneBias}`.toLowerCase();
  if (/(idle|rest|calm|ready|standby|listening|natural)/.test(haystack)) return safeDefault;
  if (/(happy|cheer|joy|praise|greet|welcome|celebrat|playful|excited|positive|warm)/.test(haystack)) {
    return 'happy';
  }
  if (/(empathet|caring|gentle|comfort|support|tender|kind)/.test(haystack)) return 'empathetic';
  if (/(sad|tired|fatigue|stress|down|sorrow|sigh|droop|melanchol)/.test(haystack)) return 'sad';
  if (/(angry|frustrat|alarm|urgent|fierce|tense|annoy|grump|mad)/.test(haystack)) return 'angry';
  if (/(surpris|wow|shock|startl|gasp|astonish|reveal)/.test(haystack)) return 'surprised';
  if (/(curious|question|wonder|explor|ask|intrigu|inquir)/.test(haystack)) return 'curious';
  if (/(focus|analy|debug|review|plan|critique|audit|build|verify|check|sharp|measured|technical)/.test(haystack)) {
    return 'focused';
  }

  return safeDefault;
}

/** Picks a subtle one-shot gesture when entering a state or starting a spoken turn. */
export function inferRigGestureFromState(
  state: Pick<BehaviorState, 'id' | 'label' | 'toneBias' | 'rigGesture'> | null | undefined,
  event: 'state_change' | 'turn_start' = 'state_change',
): GestureId {
  const explicit = state?.rigGesture?.trim() as GestureId | undefined;
  if (explicit && VALID_GESTURES.has(explicit)) return explicit;

  const haystack = `${state?.id ?? ''} ${state?.label ?? ''} ${state?.toneBias ?? ''}`.toLowerCase();
  if (/(greet|welcome|hello|\bhi\b)/.test(haystack)) return 'wave';
  if (/(praise|cheer|happy|celebrat|excited)/.test(haystack)) return 'bounce';
  if (/(surpris|wow|shock|startl)/.test(haystack)) return 'recoil';
  if (/(question|curious|wonder)/.test(haystack)) return 'tilt';
  if (/(sad|tired|fatigue|sigh)/.test(haystack)) return 'droop';
  if (/(angry|tense|alarm)/.test(haystack)) return 'bristle';
  if (/(focus|analy|plan|review|debug)/.test(haystack)) return 'leanIn';

  return event === 'turn_start' ? 'nod' : 'none';
}

export interface RigForgeReactionEvaluation {
  matched: boolean;
  rule: ReactionRule | null;
  reaction: MatchedReaction | null;
  reason: string;
  emotion: EmotionId;
  gesture: GestureId;
  responseLine: string | null;
  toneNote: string | null;
  stateSlug: string | null;
}

const QUESTION_LEAD_RE =
  /^(who|what|where|when|why|how|can|could|would|should|is|are|do|does|did|will)\b/i;

function slugifyReactionLabel(label: string): string {
  return label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * Safely splits a Rig Forge `ReactionRule.pattern` (plain words, pipe-separated terms,
 * simple regex anchors/groups, punctuation, or emojis) into literal match tokens.
 * Avoids executing arbitrary user regexes so malformed or catastrophic patterns cannot hang.
 */
function extractSafePatternTokens(rawPattern: string): string[] {
  const cleaned = rawPattern
    .trim()
    .replace(/^\(\?i\)/, '')
    .replace(/\(\?:/g, '(')
    .replace(/\\b/g, '')
    .replace(/[\^$]/g, '');

  // Peel one outer grouping pair if present, e.g. "(hi|hello|hey)"
  const unwrapped =
    cleaned.startsWith('(') && cleaned.endsWith(')') && cleaned.indexOf(')', 1) === cleaned.length - 1
      ? cleaned.slice(1, -1)
      : cleaned;

  const out: string[] = [];
  for (const part of unwrapped.split(/[|,]/)) {
    const token = part
      .replace(/\\([.*+?^${}()|[\]\\/])/g, '$1')
      .replace(/[()]/g, '')
      .trim()
      .toLowerCase();
    if (token.length > 0 && token.length <= 64) {
      out.push(token);
    }
  }
  return out;
}

function isWordChar(ch: string | undefined): boolean {
  return Boolean(ch && /[a-z0-9_]/i.test(ch));
}

function matchLiteralToken(lowerInput: string, token: string): boolean {
  const startsWord = isWordChar(token[0]);
  const endsWord = isWordChar(token[token.length - 1]);

  if (!startsWord && !endsWord) {
    // Punctuation or emoji token (e.g. ":)", "<3", "!?", "...", "🔥")
    return lowerInput.includes(token);
  }

  let from = 0;
  while (from <= lowerInput.length - token.length) {
    const idx = lowerInput.indexOf(token, from);
    if (idx === -1) return false;
    const prevOk = !startsWord || !isWordChar(lowerInput[idx - 1]);
    const nextOk = !endsWord || !isWordChar(lowerInput[idx + token.length]);
    if (prevOk && nextOk) return true;
    from = idx + 1;
  }
  return false;
}

/**
 * Evaluates `profile.personality.reactions` directly in O(n) safe time without regex compilation.
 * Supports plain words, pipe-separated groups, punctuation/emojis, and question triggers.
 */
export function evaluateRigForgeReactions(
  profile: Pick<AvatarProfile, 'personality'> | null | undefined,
  inputText: string,
): RigForgeReactionEvaluation {
  const defaultEmotion: EmotionId =
    profile?.personality?.defaultEmotion && VALID_EMOTIONS.has(profile.personality.defaultEmotion)
      ? profile.personality.defaultEmotion
      : 'neutral';

  const empty: RigForgeReactionEvaluation = {
    matched: false,
    rule: null,
    reaction: null,
    reason: 'No Rig Forge reaction rule matched.',
    emotion: defaultEmotion,
    gesture: 'none',
    responseLine: null,
    toneNote: null,
    stateSlug: null,
  };

  const trimmed = inputText.trim();
  const reactions = profile?.personality?.reactions;
  if (!trimmed || !Array.isArray(reactions) || reactions.length === 0) {
    return empty;
  }

  const lower = trimmed.toLowerCase();
  let firstQuestionFallback: { rule: ReactionRule; token: string } | null = null;

  for (const rule of reactions) {
    if (!rule || rule.triggerType === 'silence') continue;

    const tokens = typeof rule.pattern === 'string' ? extractSafePatternTokens(rule.pattern) : [];
    const matchedToken = tokens.find((tok) => matchLiteralToken(lower, tok));

    if (matchedToken) {
      const emotion: EmotionId = VALID_EMOTIONS.has(rule.emotion) ? rule.emotion : defaultEmotion;
      const gesture: GestureId = VALID_GESTURES.has(rule.gesture) ? rule.gesture : 'none';
      const label = rule.label?.trim() || 'Reaction';
      const responseLine = rule.responseLine?.trim() || '';
      const toneNote = rule.toneNote?.trim() || '';
      return {
        matched: true,
        rule,
        reaction: {
          label,
          emotion,
          gesture,
          responseLine,
          toneNote,
          triggerType: rule.triggerType,
        },
        reason: `${label} (pattern: "${matchedToken}")`,
        emotion,
        gesture,
        responseLine: responseLine || null,
        toneNote: toneNote || null,
        stateSlug: slugifyReactionLabel(label) || null,
      };
    }

    if (rule.triggerType === 'question' && !firstQuestionFallback) {
      if (trimmed.includes('?') || QUESTION_LEAD_RE.test(trimmed)) {
        firstQuestionFallback = { rule, token: trimmed.includes('?') ? '?' : 'question' };
      }
    }
  }

  if (firstQuestionFallback) {
    const { rule, token } = firstQuestionFallback;
    const emotion: EmotionId = VALID_EMOTIONS.has(rule.emotion) ? rule.emotion : defaultEmotion;
    const gesture: GestureId = VALID_GESTURES.has(rule.gesture) ? rule.gesture : 'none';
    const label = rule.label?.trim() || 'Question';
    const responseLine = rule.responseLine?.trim() || '';
    const toneNote = rule.toneNote?.trim() || '';
    return {
      matched: true,
      rule,
      reaction: {
        label,
        emotion,
        gesture,
        responseLine,
        toneNote,
        triggerType: rule.triggerType,
      },
      reason: `${label} (trigger: "${token}")`,
      emotion,
      gesture,
      responseLine: responseLine || null,
      toneNote: toneNote || null,
      stateSlug: slugifyReactionLabel(label) || null,
    };
  }

  return empty;
}
