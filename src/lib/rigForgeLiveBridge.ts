import type { VisemeCode } from './visemeEngine';
import type { BehaviorState } from './types';
import type {
  AvatarProfile,
  EmotionId,
  GestureId,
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
