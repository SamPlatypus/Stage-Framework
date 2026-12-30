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

const MAX_SAFE_REGEX_LENGTH = 120;
const MAX_SAFE_REGEX_QUANTIFIERS = 8;

function isWordChar(ch: string | undefined): boolean {
  return Boolean(ch && /[a-z0-9_]/i.test(ch));
}

function isEmoticonParen(pattern: string, idx: number): boolean {
  const ch = pattern[idx];
  if (ch !== '(' && ch !== ')') return false;
  const prev1 = pattern[idx - 1];
  const prev2 = pattern[idx - 2];
  if (prev1 && /[:;=8]/.test(prev1) && prev2 !== '\\') return true;
  if (prev1 && /[-'^o]/.test(prev1) && prev2 && /[:;=8]/.test(prev2)) return true;
  return false;
}

/**
 * Checks whether a pattern contains a real unescaped bracket character class `[...]`.
 */
function hasUnescapedBracketClass(pattern: string): boolean {
  for (let i = 0; i < pattern.length; i += 1) {
    if (pattern[i] === '\\') {
      i += 1;
      continue;
    }
    if (pattern[i] === '[') {
      let j = i + 1;
      if (j < pattern.length && pattern[j] === '^') j += 1;
      if (j < pattern.length && pattern[j] === ']') j += 1;
      for (; j < pattern.length; j += 1) {
        if (pattern[j] === '\\') {
          j += 1;
          continue;
        }
        if (pattern[j] === ']') return true;
      }
      return false;
    }
  }
  return false;
}

/**
 * Detects regex constructs that literal token matching cannot express (e.g. `\d+`, `[xyz]`,
 * `colou?r`, `\w{2,4}`). Bare punctuation (`...`, `?`, `*`, `+`), smileys (`:)`, `:(`),
 * and plain word alternations (`hi|hello`) stay on the literal matcher.
 */
function hasNonLiteralRegexSyntax(pattern: string): boolean {
  if (/\\[dDwWsS]/.test(pattern)) return true;
  if (hasUnescapedBracketClass(pattern)) return true;

  for (let i = 0; i < pattern.length; i += 1) {
    const ch = pattern[i];
    if (ch === '\\') {
      i += 1;
      continue;
    }
    if (ch === '?' || ch === '+' || ch === '*') {
      const prev = pattern[i - 1];
      if (!prev || /\s/.test(prev) || prev === '(' || prev === '|' || prev === '?' || prev === '+' || prev === '*') {
        continue;
      }
      const prevIsEscapedAtom = i >= 2 && pattern[i - 2] === '\\' && !/[()|[\]{}^$.?*+]/.test(prev);
      if (ch === '?') {
        const next = pattern[i + 1];
        if (prev === ')' || prev === ']' || prevIsEscapedAtom || (next && /[a-z0-9\\([]/i.test(next))) {
          return true;
        }
      } else if (prev === ')' || prev === ']' || prevIsEscapedAtom || /[a-z0-9]/i.test(prev)) {
        return true;
      }
    }
    if (ch === '{') {
      const braceMatch = /^\{\d+(?:,\d*)?\}/.exec(pattern.slice(i));
      if (braceMatch && i > 0 && pattern[i - 1] !== ' ' && pattern[i - 1] !== '(' && pattern[i - 1] !== '|') {
        return true;
      }
    }
  }
  return false;
}

/**
 * Conservative ReDoS guard before compiling `new RegExp(pattern, 'i')`.
 * Rejects backreferences, lookarounds, overly long patterns, excessive quantifiers,
 * repeated wildcards (`.*.*`), and quantified groups containing quantifiers or alternation.
 */
function isSafeLinearRegex(pattern: string): boolean {
  if (!pattern || pattern.length > MAX_SAFE_REGEX_LENGTH) return false;
  if (/\\(?:[1-9]|k<)/.test(pattern)) return false;
  if (/\(\?(?:[=!<])/.test(pattern)) return false;

  const stack: Array<{ hasQuantifier: boolean; hasAlternation: boolean }> = [
    { hasQuantifier: false, hasAlternation: false },
  ];
  let inCharClass = false;
  let totalQuantifiers = 0;
  let dotStarCount = 0;
  let prevTokenQuantified = false;

  for (let i = 0; i < pattern.length; i += 1) {
    const ch = pattern[i];

    if (ch === '\\') {
      i += 1;
      if (i >= pattern.length) return false;
      prevTokenQuantified = false;
      continue;
    }

    if (inCharClass) {
      if (ch === ']') inCharClass = false;
      continue;
    }

    if (ch === '[') {
      inCharClass = true;
      prevTokenQuantified = false;
      continue;
    }

    if (ch === '(') {
      if (pattern[i + 1] === '?' && pattern[i + 2] === ':') {
        i += 2;
      }
      stack.push({ hasQuantifier: false, hasAlternation: false });
      prevTokenQuantified = false;
      continue;
    }

    if (ch === ')') {
      if (stack.length <= 1) return false;
      const closed = stack.pop()!;
      const parent = stack[stack.length - 1];
      if (closed.hasQuantifier) parent.hasQuantifier = true;

      const next = pattern[i + 1];
      const isQuant =
        next === '*' ||
        next === '+' ||
        next === '?' ||
        (next === '{' && /^\{\d+(?:,\d*)?\}/.test(pattern.slice(i + 1)));
      if (isQuant && (closed.hasQuantifier || closed.hasAlternation)) {
        return false;
      }
      prevTokenQuantified = false;
      continue;
    }

    if (ch === '|') {
      stack[stack.length - 1].hasAlternation = true;
      prevTokenQuantified = false;
      continue;
    }

    if (ch === '.' && (pattern[i + 1] === '*' || pattern[i + 1] === '+')) {
      dotStarCount += 1;
      if (dotStarCount > 1) return false;
    }

    let quantLen = 0;
    if (ch === '*' || ch === '+' || ch === '?') {
      quantLen = 1;
    } else if (ch === '{') {
      const m = /^\{\d+(?:,\d*)?\}/.exec(pattern.slice(i));
      if (m) quantLen = m[0].length;
    }

    if (quantLen > 0) {
      const isLazy = ch === '?' && prevTokenQuantified;
      if (!isLazy) {
        totalQuantifiers += 1;
        if (totalQuantifiers > MAX_SAFE_REGEX_QUANTIFIERS) return false;
        stack[stack.length - 1].hasQuantifier = true;
        prevTokenQuantified = ch !== '?';
      } else {
        prevTokenQuantified = false;
      }
      i += quantLen - 1;
      continue;
    }

    prevTokenQuantified = false;
  }

  return !inCharClass && stack.length === 1;
}

/**
 * Strips one balanced outer grouping pair `(...)` or `(?:...)` if and only if
 * the opening `(` matches the final `)`. Never alters smileys like `:)` or `:(`.
 */
function peelOuterGroup(pattern: string): string {
  if (!pattern.startsWith('(') || !pattern.endsWith(')')) return pattern;
  let depth = 0;
  let inCharClass = false;
  for (let i = 0; i < pattern.length; i += 1) {
    const ch = pattern[i];
    if (ch === '\\') {
      i += 1;
      continue;
    }
    if (inCharClass) {
      if (ch === ']') inCharClass = false;
      continue;
    }
    if (ch === '[') {
      inCharClass = true;
      continue;
    }
    if (isEmoticonParen(pattern, i)) continue;
    if (ch === '(') {
      depth += 1;
    } else if (ch === ')') {
      depth -= 1;
      if (depth === 0 && i < pattern.length - 1) {
        return pattern;
      }
    }
  }
  if (depth !== 0) return pattern;
  const inner = pattern.slice(1, -1);
  return inner.startsWith('?:') ? inner.slice(2) : inner;
}

/**
 * Splits a pattern on top-level unescaped `|` while preserving emoticons (`:(|:)`),
 * escaped pipes (`\|`), and bracket classes (`[a|b]`).
 */
function splitTopLevelPipe(pattern: string): string[] {
  const parts: string[] = [];
  let current = '';
  let inCharClass = false;
  let depth = 0;

  for (let i = 0; i < pattern.length; i += 1) {
    const ch = pattern[i];
    if (ch === '\\' && i + 1 < pattern.length) {
      current += ch + pattern[i + 1];
      i += 1;
      continue;
    }
    if (inCharClass) {
      current += ch;
      if (ch === ']') inCharClass = false;
      continue;
    }
    if (ch === '[') {
      inCharClass = true;
      current += ch;
      continue;
    }
    if (!isEmoticonParen(pattern, i)) {
      if (ch === '(') {
        depth += 1;
        current += ch;
        continue;
      }
      if (ch === ')' && depth > 0) {
        depth -= 1;
        current += ch;
        continue;
      }
    }
    if (ch === '|' && depth === 0) {
      parts.push(current);
      current = '';
      continue;
    }
    current += ch;
  }
  parts.push(current);
  return parts;
}

/**
 * Safely splits a Rig Forge `ReactionRule.pattern` (plain words, pipe-separated terms,
 * simple regex anchors/groups, escaped/literal smileys, punctuation, or emojis) into
 * literal match tokens without stripping literal parentheses from emoticons.
 */
function extractSafePatternTokens(rawPattern: string): string[] {
  const cleaned = rawPattern
    .trim()
    .replace(/^\(\?i\)/, '')
    .replace(/^\^(?=[a-z0-9(\\])/i, '')
    .replace(/(?<=[a-z0-9)]|\\b)\$$/i, '')
    .replace(/\\b/g, '');

  const unwrapped = peelOuterGroup(cleaned);
  const parts = splitTopLevelPipe(unwrapped);

  const out: string[] = [];
  for (const part of parts) {
    const token = part
      .replace(/\\([.*+?^${}()|[\]\\/])/g, '$1')
      .trim()
      .toLowerCase();
    if (token.length > 0 && token.length <= 64) {
      out.push(token);
    }
  }
  return out;
}

function matchLiteralToken(lowerInput: string, token: string): boolean {
  const startsWord = isWordChar(token[0]);
  const endsWord = isWordChar(token[token.length - 1]);

  if (!startsWord && !endsWord) {
    // Punctuation, smiley, or emoji token (e.g. ":)", ":(", "<3", "!?", "...", "🔥")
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

function matchReactionPattern(rawPattern: string, trimmedInput: string, lowerInput: string): string | null {
  const normalized = rawPattern.trim().replace(/^\(\?i\)/, '');
  if (!normalized) return null;

  if (hasNonLiteralRegexSyntax(normalized) && isSafeLinearRegex(normalized)) {
    try {
      const regex = new RegExp(normalized, 'i');
      const hit = regex.exec(trimmedInput);
      if (hit) return hit[0].slice(0, 40) || normalized;
      return null;
    } catch {
      // Invalid regex (e.g. `C++`): fall through to literal token matching
    }
  }

  const tokens = extractSafePatternTokens(rawPattern);
  return tokens.find((tok) => matchLiteralToken(lowerInput, tok)) ?? null;
}

/**
 * Evaluates `profile.personality.reactions` safely in Stage Framework.
 * Supports plain words, pipe-separated groups, literal/escaped smileys (`:)`, `:(`),
 * punctuation/emojis, safe linear regexes (`\d+`, `[xyz]`, `colou?r`), and question triggers.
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

    const matchedToken =
      typeof rule.pattern === 'string' ? matchReactionPattern(rule.pattern, trimmed, lower) : null;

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
