import { Component, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AvatarSvg } from '../vendor/rigforge/components/AvatarSvg';
import { EnvironmentBackdrop } from '../vendor/rigforge/components/EnvironmentBackdrop';
import { BehaviorEngine, generateBehaviorProfile } from '../vendor/rigforge/engine/behaviorEngine';
import {
  computeTransitionEmotionWeights,
  EmotionInterpolator,
} from '../vendor/rigforge/engine/emotionInterpolator';
import { getDefaultEnvironmentForSpecies } from '../vendor/rigforge/engine/environmentEngine';
import { GazeReactiveEngine, resolveGazeConfig } from '../vendor/rigforge/engine/gazeEngine';
import {
  buildHabitatLightingProfile,
  resolveLightingConfig,
  sampleHabitatLightingFrame,
} from '../vendor/rigforge/engine/habitatLighting';
import { createRigMemory, stepRigFrame } from '../vendor/rigforge/engine/rigEngine';
import { getEffectiveSpecies } from '../vendor/rigforge/engine/species';
import { resolveSpringPhysicsConfig, SpringPhysicsEngine } from '../vendor/rigforge/engine/springPhysics';
import { resolveVoiceProfile } from '../vendor/rigforge/engine/voiceProfiles';
import { rigForgeAmbientHub } from '../lib/rigForgeAmbientHub';
import type { StageRoomId } from '../lib/types';
import type {
  AvatarProfile,
  EmotionId,
  GestureId,
  RigFrameState,
} from '../vendor/rigforge/engine/types';

interface RigForgeErrorBoundaryProps {
  fallback: ReactNode;
  children: ReactNode;
}

interface RigForgeErrorBoundaryState {
  hasError: boolean;
}

/** Prevents a malformed embedded Rig Forge profile from crashing the Stage tile. */
export class RigForgeErrorBoundary extends Component<
  RigForgeErrorBoundaryProps,
  RigForgeErrorBoundaryState
> {
  state: RigForgeErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): RigForgeErrorBoundaryState {
    return { hasError: true };
  }

  componentDidUpdate(prevProps: RigForgeErrorBoundaryProps): void {
    if (prevProps.children !== this.props.children && this.state.hasError) {
      this.setState({ hasError: false });
    }
  }

  render(): ReactNode {
    if (this.state.hasError) return this.props.fallback;
    return this.props.children;
  }
}

export interface RigForgeLiveStageProps {
  profile: AvatarProfile;
  emotion: EmotionId;
  gestureId: GestureId;
  gestureTriggerKey: number;
  speaking: boolean;
  viseme: 'rest' | 'A' | 'E' | 'I' | 'O' | 'U' | 'FV' | 'MBP';
  audioOpenness: number;
  paused?: boolean;
  muted?: boolean;
  compact?: boolean;
  ambientKey?: string;
  roomId?: StageRoomId;
  svgRef?: React.RefObject<SVGSVGElement | null>;
  className?: string;
}

function getPrefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function hashSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h % 9999) + 1;
}

export function RigForgeLiveStage({
  profile,
  emotion,
  gestureId,
  gestureTriggerKey,
  speaking,
  viseme,
  audioOpenness,
  paused = false,
  muted = false,
  compact = false,
  ambientKey,
  roomId = 'stage',
  svgRef,
  className = '',
}: RigForgeLiveStageProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);

  const species = useMemo(() => getEffectiveSpecies(profile), [profile]);
  const voiceProfile = useMemo(
    () => resolveVoiceProfile(species.id, profile.id),
    [species.id, profile.id],
  );
  const environment = useMemo(
    () => profile.environment ?? getDefaultEnvironmentForSpecies(species.id, profile.id),
    [profile.environment, species.id, profile.id],
  );
  const lightingProfile = useMemo(() => buildHabitatLightingProfile(environment), [environment]);
  const lightingConfig = useMemo(() => resolveLightingConfig(environment), [environment]);

  // Mutable simulation engines persisted across renders without re-initializing on speech frames
  const profileRef = useRef(profile);
  profileRef.current = profile;
  const emotionRef = useRef<EmotionId>(emotion);
  emotionRef.current = emotion;
  const speakingRef = useRef(speaking);
  speakingRef.current = speaking;
  const visemeRef = useRef(viseme);
  visemeRef.current = viseme;
  const openRef = useRef(audioOpenness);
  openRef.current = audioOpenness;
  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  const pointerRef = useRef({ x: 0, y: 0, active: false });
  const rippleRef = useRef<{ x: number; y: number; startedAtMs: number } | null>(null);
  const gestureRef = useRef<{ id: GestureId; startMs: number }>({ id: 'none', startMs: 0 });
  const lastGestureKeyRef = useRef(0);

  const rigMemoryRef = useRef(createRigMemory(emotion));
  const behaviorEngineRef = useRef<BehaviorEngine | null>(null);
  const springEngineRef = useRef<SpringPhysicsEngine | null>(null);
  const gazeEngineRef = useRef<GazeReactiveEngine | null>(null);
  const interpolatorRef = useRef<EmotionInterpolator | null>(null);

  const initialFrame = useMemo<RigFrameState>(() => {
    return stepRigFrame(
      profile,
      {
        timeMs: 0,
        emotion,
        gestureId: 'none',
        gestureStartMs: 0,
        pointerX: 0,
        pointerY: 0,
        isSpeaking: false,
        viseme: 'rest',
        audioOpenness: 0,
        reducedMotion: false,
      },
      createRigMemory(emotion),
    );
    // Only seed initial state for a given profile identity
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile.id, species.id]);

  const [renderState, setRenderState] = useState<{
    frame: RigFrameState;
    timeMs: number;
    pointerX: number;
    pointerY: number;
    pointerActive: boolean;
    rippleOrigin: { x: number; y: number; startedAtMs: number } | null;
  }>({
    frame: initialFrame,
    timeMs: 0,
    pointerX: 0,
    pointerY: 0,
    pointerActive: false,
    rippleOrigin: null,
  });

  // (Re)initialize species-bound simulation engines when character identity or species changes
  useEffect(() => {
    const seed = hashSeed(profile.id || profile.name || species.id);
    const behProfile = generateBehaviorProfile(species, { presetId: profile.id, seed });
    behaviorEngineRef.current = new BehaviorEngine(behProfile, {
      intensity: 95,
      paused: false,
      nowMs: performance.now(),
    });
    springEngineRef.current = new SpringPhysicsEngine(species);
    gazeEngineRef.current = new GazeReactiveEngine(species, seed * 17);
    interpolatorRef.current = new EmotionInterpolator(
      emotionRef.current,
      species.emotionInterpolation
        ? {
            durationMs: species.emotionInterpolation.durationMs,
            easing: species.emotionInterpolation.easing,
            morphScale: species.emotionInterpolation.morphScale,
          }
        : undefined,
      performance.now(),
    );
    rigMemoryRef.current = createRigMemory(emotionRef.current);
  }, [profile.id, profile.name, species]);

  // Smoothly interpolate when Stage state machine switches emotion
  useEffect(() => {
    interpolatorRef.current?.setTarget(emotion, performance.now());
  }, [emotion]);

  // Trigger one-shot gestures on turn start / state transition / tap
  useEffect(() => {
    if (gestureTriggerKey === lastGestureKeyRef.current) return;
    lastGestureKeyRef.current = gestureTriggerKey;
    if (gestureId !== 'none') {
      gestureRef.current = { id: gestureId, startMs: performance.now() };
      if (gestureId === 'recoil' || gestureId === 'bounce') {
        springEngineRef.current?.triggerJolt(0.75);
      }
    }
  }, [gestureId, gestureTriggerKey]);

  // Main animation loop — drives full Rig Forge rig + animated habitat backdrop
  useEffect(() => {
    let rafId = 0;
    let lastEmitMs = 0;
    const prefersReduced = getPrefersReducedMotion();

    const tick = (nowMs: number) => {
      rafId = window.requestAnimationFrame(tick);

      if (pausedRef.current || document.hidden) {
        return;
      }

      // Adaptive pacing keeps 4-6 simultaneous live rigs smooth on desktop & Android WebView
      const minInterval = speakingRef.current ? 33 : 60;
      if (nowMs - lastEmitMs < minInterval) {
        return;
      }
      lastEmitMs = nowMs;

      const activeProfile = profileRef.current;
      const behSnap = behaviorEngineRef.current?.update(nowMs);
      const interpolatedPose = interpolatorRef.current?.update(nowMs);
      const interpSnap = interpolatorRef.current?.getSnapshot();
      const transitionWeights = interpSnap
        ? computeTransitionEmotionWeights(
            interpSnap.fromEmotion,
            interpSnap.targetEmotion,
            interpSnap.easedProgress,
          )
        : undefined;

      const gazeCfg = resolveGazeConfig(activeProfile);
      const gazeRes = gazeEngineRef.current?.step({
        timeMs: nowMs,
        pointerX: pointerRef.current.x,
        pointerY: pointerRef.current.y,
        pointerActive: pointerRef.current.active,
        audioAmplitude: openRef.current,
        reducedMotion: prefersReduced,
        config: gazeCfg,
      });

      const rawFrame = stepRigFrame(
        activeProfile,
        {
          timeMs: nowMs,
          emotion: emotionRef.current,
          interpolatedPose,
          transitionWeights,
          gestureId: gestureRef.current.id,
          gestureStartMs: gestureRef.current.startMs,
          pointerX: pointerRef.current.x,
          pointerY: pointerRef.current.y,
          isSpeaking: speakingRef.current,
          viseme: visemeRef.current,
          audioOpenness: openRef.current,
          reducedMotion: prefersReduced,
          behavior: behSnap?.offsets,
          gazeOverride: gazeRes
            ? {
                x: gazeRes.gazeX,
                y: gazeRes.gazeY,
                headLeadX: gazeRes.headLeadX,
                headLeadY: gazeRes.headLeadY,
                pupilBonus: gazeRes.pupilBonus,
                earAlert: gazeRes.earAlert,
                breathLift: gazeRes.breathLift,
                forceBlink: gazeRes.forceBlink,
              }
            : undefined,
        },
        rigMemoryRef.current,
      );

      const springCfg = prefersReduced
        ? { ...resolveSpringPhysicsConfig(activeProfile), enabled: false }
        : resolveSpringPhysicsConfig(activeProfile);

      const steppedFrame = springEngineRef.current
        ? springEngineRef.current.step(rawFrame, nowMs, springCfg)
        : rawFrame;

      setRenderState({
        frame: steppedFrame,
        timeMs: nowMs,
        pointerX: pointerRef.current.x,
        pointerY: pointerRef.current.y,
        pointerActive: pointerRef.current.active,
        rippleOrigin: rippleRef.current,
      });
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, []);

  const lightingFrame = useMemo(
    () =>
      sampleHabitatLightingFrame(lightingProfile, {
        config: lightingConfig,
        timeMs: renderState.timeMs,
        pointerX: renderState.pointerX,
        pointerY: renderState.pointerY,
        pointerActive: renderState.pointerActive,
      }),
    [lightingProfile, lightingConfig, renderState.timeMs, renderState.pointerX, renderState.pointerY, renderState.pointerActive],
  );

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return;
    const x = Math.max(-1, Math.min(1, ((e.clientX - rect.left) / rect.width) * 2 - 1));
    const y = Math.max(-1, Math.min(1, ((e.clientY - rect.top) / rect.height) * 2 - 1));
    pointerRef.current = { x, y, active: true };
  };

  const handlePointerLeave = () => {
    pointerRef.current = { x: 0, y: 0, active: false };
  };

  // Register this live habitat with the shared Stage Ambient Hub
  useEffect(() => {
    if (!ambientKey) return;
    rigForgeAmbientHub.registerSlot({
      windowId: ambientKey,
      roomId,
      environment,
      tileMuted: muted,
      speaking,
      paused,
    });
  }, [ambientKey, roomId, environment, muted, speaking, paused]);

  useEffect(() => {
    if (!ambientKey) return;
    return () => {
      rigForgeAmbientHub.unregisterSlot(ambientKey);
    };
  }, [ambientKey]);

  const handleTap = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return;
    const rx = Math.max(-1, Math.min(1, ((e.clientX - rect.left) / rect.width) * 2 - 1));
    const ry = Math.max(-1, Math.min(1, ((e.clientY - rect.top) / rect.height) * 2 - 1));
    const now = performance.now();
    rippleRef.current = { x: rx, y: ry, startedAtMs: now };
    gestureRef.current = { id: 'bounce', startMs: now };
    springEngineRef.current?.triggerJolt(0.65);
    if (ambientKey) {
      rigForgeAmbientHub.triggerTap(ambientKey);
    }
  };

  return (
    <div
      ref={containerRef}
      data-testid="rigforge-live-stage"
      data-rig-species={species.id}
      data-rig-emotion={emotion}
      data-rig-speaking={speaking ? 'true' : 'false'}
      data-rig-viseme={viseme}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      onClick={handleTap}
      className={`relative h-full w-full overflow-hidden select-none ${className}`}
    >
      {/* Full animated Rig Forge habitat backdrop (god-rays, terrain, particles, ripples) */}
      <EnvironmentBackdrop
        environment={environment}
        timeMs={renderState.timeMs}
        pointerX={renderState.pointerX}
        pointerY={renderState.pointerY}
        pointerActive={renderState.pointerActive}
        rippleOrigin={renderState.rippleOrigin}
      />

      {/* Atmospheric halo & ground bounce (GPU-composited gradients, zero SVG filter stall) */}
      {lightingFrame.enabled && lightingFrame.haloAlpha > 0.01 && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-[2]"
          style={{
            background: `radial-gradient(40% 44% at 50% 56%, ${lightingProfile.rimColor}, transparent 72%)`,
            opacity: Number((lightingFrame.haloAlpha * 0.65).toFixed(3)),
          }}
        />
      )}
      {lightingFrame.enabled && lightingConfig.groundBounce && lightingFrame.bounceAlpha > 0.01 && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 z-[3] h-[44%]"
          style={{
            background: `radial-gradient(64% 62% at 50% 96%, ${lightingProfile.bounceColor}, transparent 76%)`,
            opacity: Number((lightingFrame.bounceAlpha * 0.48).toFixed(3)),
          }}
        />
      )}

      {/* Live Rig Forge SVG character */}
      <div
        className={`relative z-[4] flex h-full w-full items-end justify-center ${
          compact ? 'px-1 pt-4 pb-5' : 'px-2 pt-5 pb-6'
        }`}
      >
        <div className="flex h-full w-full max-w-[380px] items-end justify-center">
          <AvatarSvg
            profile={profile}
            frame={renderState.frame}
            voiceProfile={voiceProfile}
            svgRef={svgRef}
          />
        </div>
      </div>

      {/* Foreground atmospheric post-FX veil (no mix-blend-mode readback) */}
      {lightingFrame.enabled &&
        lightingConfig.postFx &&
        (lightingFrame.tintAlpha > 0.005 || lightingFrame.vignetteAlpha > 0.01) && (
          <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-[5] overflow-hidden">
            {lightingFrame.tintAlpha > 0.005 && (
              <div
                className="absolute inset-0"
                style={{
                  background: `linear-gradient(180deg, ${lightingProfile.ambientTintColor} 0%, transparent 48%, ${lightingProfile.bounceColor} 100%)`,
                  opacity: Number((lightingFrame.tintAlpha * 0.28).toFixed(3)),
                }}
              />
            )}
            {lightingFrame.vignetteAlpha > 0.01 && (
              <div
                className="absolute inset-0"
                style={{
                  background: `radial-gradient(circle at 50% 44%, transparent 52%, ${lightingProfile.shadowColor} 110%)`,
                  opacity: Number(lightingFrame.vignetteAlpha.toFixed(3)),
                }}
              />
            )}
          </div>
        )}
    </div>
  );
}
