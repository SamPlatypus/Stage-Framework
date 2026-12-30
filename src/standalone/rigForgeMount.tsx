import { createRoot, type Root } from 'react-dom/client';
import { RigForgeErrorBoundary, RigForgeLiveStage, type RigForgeLiveStageProps } from '../components/RigForgeLiveStage';
import {
  evaluateRigForgeReactions,
  inferRigEmotionFromState,
  inferRigGestureFromState,
  isValidRigProfile,
  mapStageVisemeToRigViseme,
} from '../lib/rigForgeLiveBridge';
import { rigForgeAmbientHub } from '../lib/rigForgeAmbientHub';
import { getEffectiveSpecies } from '../vendor/rigforge/engine/species';
import { resolveVoiceProfile } from '../vendor/rigforge/engine/voiceProfiles';
import { formatTextForVoiceProfile, pickSystemVoice } from '../vendor/rigforge/engine/speechEngine';
import type { AvatarProfile } from '../vendor/rigforge/engine/types';
import type { StageRoomId } from '../lib/types';

export interface StandaloneMountProps {
  profile: AvatarProfile;
  emotion?: RigForgeLiveStageProps['emotion'];
  gestureId?: RigForgeLiveStageProps['gestureId'];
  gestureTriggerKey?: number;
  speaking?: boolean;
  viseme?: string;
  audioOpenness?: number;
  paused?: boolean;
  muted?: boolean;
  compact?: boolean;
  ambientKey?: string;
  roomId?: StageRoomId;
}

const rootsByEl = new Map<HTMLElement, Root>();

function renderInto(root: Root, props: StandaloneMountProps): void {
  const defaultEmotion = props.profile?.personality?.defaultEmotion ?? 'neutral';
  root.render(
    <RigForgeErrorBoundary
      fallback={
        <div
          style={{
            display: 'flex',
            height: '100%',
            width: '100%',
            alignItems: 'center',
            justifyContent: 'center',
            background: '#090d16',
            color: '#94a3b8',
            fontSize: '11px',
          }}
        >
          Live rig unavailable
        </div>
      }
    >
      <RigForgeLiveStage
        profile={props.profile}
        emotion={props.emotion ?? defaultEmotion}
        gestureId={props.gestureId ?? 'none'}
        gestureTriggerKey={props.gestureTriggerKey ?? 0}
        speaking={Boolean(props.speaking)}
        viseme={mapStageVisemeToRigViseme(props.viseme ?? 'REST')}
        audioOpenness={typeof props.audioOpenness === 'number' ? props.audioOpenness : 0}
        paused={Boolean(props.paused)}
        muted={Boolean(props.muted)}
        compact={Boolean(props.compact)}
        ambientKey={props.ambientKey}
        roomId={props.roomId === 'private' ? 'private' : 'stage'}
      />
    </RigForgeErrorBoundary>,
  );
}

function mount(el: HTMLElement | null, props: StandaloneMountProps): boolean {
  if (!el || !isValidRigProfile(props?.profile)) return false;
  let root = rootsByEl.get(el);
  if (!root) {
    root = createRoot(el);
    rootsByEl.set(el, root);
  }
  renderInto(root, props);
  return true;
}

function unmount(el: HTMLElement | null): void {
  if (!el) return;
  const root = rootsByEl.get(el);
  if (!root) return;
  rootsByEl.delete(el);
  try {
    root.unmount();
  } catch {
    // ignore teardown race if element was already detached
  }
}

function unmountDetached(): void {
  rootsByEl.forEach((root, el) => {
    if (!el.isConnected) {
      rootsByEl.delete(el);
      try {
        root.unmount();
      } catch {
        // ignore
      }
    }
  });
}

function shapeSpeechForProfile(
  profile: AvatarProfile | null | undefined,
  text: string,
  voices: SpeechSynthesisVoice[],
) {
  if (!profile || !isValidRigProfile(profile)) return null;
  const voiceProfile = resolveVoiceProfile(getEffectiveSpecies(profile).id, profile.id);
  return {
    text: formatTextForVoiceProfile(text, voiceProfile),
    pitch: Math.min(2, Math.max(0.5, voiceProfile.pitch)),
    rate: Math.min(1.6, Math.max(0.6, voiceProfile.speed)),
    voice: pickSystemVoice(voices, voiceProfile),
  };
}

const RigForgeLiveApi = {
  isValidProfile: isValidRigProfile,
  mount,
  update: mount,
  unmount,
  unmountDetached,
  evaluateReaction: evaluateRigForgeReactions,
  inferEmotion: inferRigEmotionFromState,
  inferGesture: inferRigGestureFromState,
  mapViseme: mapStageVisemeToRigViseme,
  shapeSpeechForProfile,
  setAmbientEnabled: (enabled: boolean) => rigForgeAmbientHub.setEnabled(Boolean(enabled)),
  isAmbientEnabled: () => rigForgeAmbientHub.isEnabled(),
  setRoomMuted: (roomId: StageRoomId, muted: boolean) =>
    rigForgeAmbientHub.setRoomMuted(roomId === 'private' ? 'private' : 'stage', Boolean(muted)),
  getActiveRootCount: () => rootsByEl.size,
};

declare global {
  interface Window {
    RigForgeLive?: typeof RigForgeLiveApi;
  }
}

if (typeof window !== 'undefined') {
  window.RigForgeLive = RigForgeLiveApi;
}

export { RigForgeLiveApi };
