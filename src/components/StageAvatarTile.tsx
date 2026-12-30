import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { ArrowLeftToLine, ArrowRightToLine, Focus, MessageSquare, Sparkles, Volume2, VolumeX, X } from 'lucide-react';
import {
  DEFAULT_VISEME_MAP,
  getActiveVisemeAt,
  getTimelineDurationMs,
  textToVisemeTimeline,
} from '../lib/visemeEngine';
import { getAgentAmplitude } from '../lib/audioBridge';
import {
  inferRigEmotionFromState,
  inferRigGestureFromState,
  isValidRigProfile,
  mapStageVisemeToRigViseme,
} from '../lib/rigForgeLiveBridge';
import {
  blendVisemeOpenWithAmplitude,
  formatSpatialPanLabel,
  type SpatialMix,
} from '../lib/spatialAudio';
import type { TileCameraState } from '../lib/stageBlocking';
import type { RigForgeCharacter, WindowRuntime } from '../lib/types';
import { RigForgeErrorBoundary, RigForgeLiveStage } from './RigForgeLiveStage';

interface StageAvatarTileProps {
  runtime: WindowRuntime;
  character: RigForgeCharacter;
  latestSpeechText: string;
  bounds: { x: number; y: number; w: number; h: number; z: number };
  layout?: 'absolute' | 'grid';
  compact?: boolean;
  testIdPrefix?: string;
  spatialMix?: SpatialMix;
  spatialEnabled?: boolean;
  isDucked?: boolean;
  queuePosition?: number;
  cameraState?: TileCameraState;
  isPinnedSpotlight?: boolean;
  isFocused: boolean;
  onFocus: () => void;
  onToggleSpotlight?: () => void;
  onMoveToPrivate?: () => void;
  onPromoteToStage?: () => void;
  onClose?: () => void;
  onStartDrag?: (e: ReactPointerEvent<HTMLDivElement>) => void;
  onStartResize?: (e: ReactPointerEvent<HTMLDivElement>) => void;
  onToggleMute: () => void;
  onSpeakSample: () => void;
}

export function StageAvatarTile({
  runtime,
  character,
  latestSpeechText,
  bounds,
  layout = 'absolute',
  compact = false,
  testIdPrefix = 'stage-tile',
  spatialMix,
  spatialEnabled = true,
  isDucked = false,
  queuePosition = 0,
  cameraState = 'normal',
  isPinnedSpotlight = false,
  isFocused,
  onFocus,
  onToggleSpotlight,
  onMoveToPrivate,
  onPromoteToStage,
  onClose,
  onStartDrag,
  onStartResize,
  onToggleMute,
  onSpeakSample,
}: StageAvatarTileProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const [preferSnapshot, setPreferSnapshot] = useState(false);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [amplitude, setAmplitude] = useState(0);
  const [gestureTriggerKey, setGestureTriggerKey] = useState(0);
  const prevStateIdRef = useRef(runtime.currentStateId);
  const prevSpeakingRef = useRef(runtime.speaking);

  const hasValidRig = useMemo(
    () => isValidRigProfile(character.rigProfile),
    [character.rigProfile],
  );
  const showLiveRig = hasValidRig && !preferSnapshot;

  const currentBehaviorState = useMemo(
    () =>
      character.stateMachine.states.find((s) => s.id === runtime.currentStateId) ??
      character.stateMachine.states[0] ??
      null,
    [character.stateMachine.states, runtime.currentStateId],
  );

  const liveEmotion = useMemo(
    () =>
      inferRigEmotionFromState(
        runtime.lastReaction
          ? {
              id: currentBehaviorState?.id ?? 'reaction',
              label: runtime.lastReaction.label,
              toneBias: runtime.lastReaction.toneNote,
              rigEmotion: runtime.lastReaction.emotion,
            }
          : currentBehaviorState,
        character.rigProfile?.personality?.defaultEmotion ?? 'neutral',
      ),
    [currentBehaviorState, runtime.lastReaction, character.rigProfile?.personality?.defaultEmotion],
  );

  const liveGesture = useMemo(
    () =>
      inferRigGestureFromState(
        runtime.lastReaction
          ? {
              id: currentBehaviorState?.id ?? 'reaction',
              label: runtime.lastReaction.label,
              toneBias: runtime.lastReaction.toneNote,
              rigGesture: runtime.lastReaction.gesture,
            }
          : currentBehaviorState,
        runtime.speaking ? 'turn_start' : 'state_change',
      ),
    [currentBehaviorState, runtime.lastReaction, runtime.speaking],
  );

  useEffect(() => {
    const stateChanged = prevStateIdRef.current !== runtime.currentStateId;
    const startedSpeaking = !prevSpeakingRef.current && runtime.speaking;
    prevStateIdRef.current = runtime.currentStateId;
    prevSpeakingRef.current = runtime.speaking;
    if ((stateChanged || startedSpeaking || runtime.lastReaction) && showLiveRig) {
      setGestureTriggerKey((k) => k + 1);
    }
  }, [runtime.currentStateId, runtime.speaking, runtime.lastReaction, showLiveRig]);

  const habitat = character.appearance.habitat ?? {
    label: 'Neutral Stage',
    accentHex: '#60a5fa',
    backgroundCss: 'radial-gradient(circle at 50% 25%, rgba(96,165,250,0.18), transparent 60%), #11161d',
  };

  const idleKind = character.appearance.idleAnimation ?? 'breathing';
  const skeleton = character.appearance.skeleton ?? {
    earStyle: 'none',
    tailStyle: 'none',
    visemeMap: DEFAULT_VISEME_MAP,
  };

  const timeline = useMemo(
    () =>
      textToVisemeTimeline(
        latestSpeechText || `${character.name} is ready on stage.`,
        character.voice.speed,
        skeleton.visemeMap,
      ),
    [latestSpeechText, character.name, character.voice.speed, skeleton.visemeMap],
  );

  // Run viseme lip-sync & live RMS amplitude polling only while this agent is actively speaking
  useEffect(() => {
    if (!runtime.speaking || runtime.muted) {
      setElapsedMs(0);
      setAmplitude(0);
      return;
    }
    const startedAt = performance.now();
    const duration = Math.max(800, getTimelineDurationMs(timeline));
    const timer = window.setInterval(() => {
      const next = (performance.now() - startedAt) % duration;
      setElapsedMs(next);
      setAmplitude(getAgentAmplitude(runtime.windowId));
    }, 55);
    return () => window.clearInterval(timer);
  }, [runtime.speaking, runtime.muted, runtime.windowId, timeline]);

  const speakingActive = runtime.speaking && !runtime.muted;
  const activeViseme = speakingActive
    ? getActiveVisemeAt(timeline, elapsedMs)
    : { code: 'REST' as const, ...DEFAULT_VISEME_MAP.REST, startMs: 0, endMs: 120 };
  const effectiveOpen = blendVisemeOpenWithAmplitude(
    activeViseme.open,
    amplitude,
    speakingActive,
  );
  const panLabel = spatialEnabled && spatialMix ? formatSpatialPanLabel(spatialMix.pan) : '';

  const bodyIdleClass =
    idleKind === 'head-tilt'
      ? 'anim-idle-head-tilt'
      : 'anim-idle-breathing';

  const earIdleClass =
    skeleton.earStyle !== 'none' && idleKind === 'ear-twitch' ? 'anim-idle-ear-twitch' : '';

  const tailIdleClass =
    skeleton.tailStyle !== 'none' && idleKind === 'tail-flick' ? 'anim-idle-tail-flick' : '';

  const isGrid = layout === 'grid';
  const isCompactWidth = compact || (isGrid ? bounds.w < 260 : bounds.w < 275);
  const isCompactHeight = compact || (isGrid ? bounds.h < 220 : bounds.h < 215);

  const computedOpacity =
    cameraState === 'dimmed' ? 0.42 : isDucked ? 0.76 : 1;
  const computedTransform =
    cameraState === 'spotlight'
      ? 'scale(1.012)'
      : cameraState === 'dimmed'
        ? 'scale(0.965)'
        : 'scale(1)';

  return (
    <section
      data-testid={`${testIdPrefix}-${character.id}`}
      data-speaking={speakingActive ? 'true' : 'false'}
      data-viseme={activeViseme.code}
      data-pan={spatialMix ? String(spatialMix.pan) : '0'}
      data-gain={spatialMix ? String(spatialMix.gain) : '1'}
      data-ducked={isDucked ? 'true' : 'false'}
      data-queue-pos={String(queuePosition)}
      data-camera={cameraState}
      data-idle={idleKind}
      data-compact={compact ? 'true' : 'false'}
      data-window-id={runtime.windowId}
      data-render-mode={showLiveRig ? 'live-rig' : 'snapshot'}
      aria-label={`${character.name} ${isGrid ? 'private crew' : 'stage'} tile`}
      onPointerDown={onFocus}
      className={`group relative flex flex-col overflow-hidden rounded-2xl border bg-[#0E131B] text-slate-100 transition-all duration-200 ${
        isGrid
          ? compact
            ? 'relative h-full min-h-[154px] w-full'
            : 'relative h-full min-h-[220px] w-full'
          : 'max-md:!static max-md:!h-[300px] max-md:!w-full md:absolute'
      }`}
      style={{
        ...(isGrid
          ? undefined
          : {
              left: `${bounds.x}px`,
              top: `${bounds.y}px`,
              width: `${bounds.w}px`,
              height: `${bounds.h}px`,
            }),
        zIndex: cameraState === 'spotlight' ? bounds.z + 40 : bounds.z,
        background: habitat.backgroundCss,
        opacity: computedOpacity,
        transform: computedTransform,
        filter: cameraState === 'dimmed' ? 'saturate(0.68)' : 'none',
        borderColor:
          cameraState === 'spotlight' || speakingActive
            ? habitat.accentHex
            : queuePosition > 0
              ? `${habitat.accentHex}AA`
              : isFocused
                ? `${habitat.accentHex}CC`
                : `${habitat.accentHex}66`,
        boxShadow:
          cameraState === 'spotlight'
            ? `0 0 0 2px ${habitat.accentHex}, 0 0 ${Math.round(34 + amplitude * 24)}px ${habitat.accentHex}88`
            : speakingActive
              ? `0 0 0 1px ${habitat.accentHex}, 0 0 ${Math.round(24 + amplitude * 22)}px ${habitat.accentHex}${isDucked ? '33' : '66'}`
              : `0 10px 34px rgba(0,0,0,0.45), 0 0 18px ${habitat.accentHex}20`,
      }}
    >
      {/* Full-bleed Live Rig Forge Character + Animated Habitat */}
      {showLiveRig && character.rigProfile && (
        <div className="pointer-events-auto absolute inset-0 z-0">
          <RigForgeErrorBoundary
            fallback={
              <div className="flex h-full w-full items-center justify-center bg-slate-950 text-xs text-slate-400">
                Live rig unavailable — using snapshot.
              </div>
            }
          >
            <RigForgeLiveStage
              profile={character.rigProfile}
              emotion={liveEmotion}
              gestureId={liveGesture}
              gestureTriggerKey={gestureTriggerKey}
              speaking={speakingActive}
              viseme={mapStageVisemeToRigViseme(activeViseme.code)}
              audioOpenness={effectiveOpen}
              paused={runtime.paused}
              muted={runtime.muted}
              compact={compact}
              ambientKey={runtime.windowId}
              roomId={runtime.roomId === 'private' ? 'private' : 'stage'}
            />
          </RigForgeErrorBoundary>
        </div>
      )}

      {/* Draggable / Subtle Header */}
      <div
        onPointerDown={onStartDrag}
        className={`relative z-10 flex shrink-0 select-none items-center justify-between gap-1.5 text-[11px] text-slate-200/95 ${
          compact ? 'h-6 px-2.5 pt-1' : 'h-8 px-3 pt-1.5'
        } ${showLiveRig ? 'bg-gradient-to-b from-slate-950/65 to-transparent' : ''} ${onStartDrag ? 'cursor-move' : ''}`}
      >
        <span className="min-w-0 truncate font-mono text-[10px] tracking-wide text-slate-200/90 drop-shadow-sm">
          {habitat.label}
          {panLabel ? ` · ${panLabel}` : ''}
        </span>
        <div className="flex shrink-0 items-center gap-1.5">
          <span className="font-mono text-[10px] text-slate-400">
            {speakingActive
              ? isDucked
                ? `Ducked · ${activeViseme.code}`
                : isCompactWidth
                  ? activeViseme.code
                  : `Speaking · ${activeViseme.code}`
              : queuePosition > 0
                ? `#${queuePosition}`
                : isPinnedSpotlight
                  ? 'Spot'
                  : isCompactWidth
                    ? ''
                    : showLiveRig
                      ? liveEmotion
                      : idleKind}
          </span>
          {hasValidRig && (
            <button
              type="button"
              data-testid={`toggle-rig-mode-${character.id}`}
              onClick={(e) => {
                e.stopPropagation();
                setPreferSnapshot((v) => !v);
              }}
              aria-label={showLiveRig ? `Switch ${character.name} to static snapshot` : `Switch ${character.name} to live rig`}
              aria-pressed={showLiveRig}
              title={showLiveRig ? 'Live Rig active (click for snapshot)' : 'Snapshot active (click for live rig)'}
              className={`flex h-5 w-5 items-center justify-center rounded transition-colors ${
                showLiveRig
                  ? 'bg-emerald-500/25 text-emerald-200 hover:bg-emerald-500/40'
                  : 'text-slate-400 hover:bg-white/10 hover:text-white'
              }`}
            >
              <Sparkles className="h-3 w-3" aria-hidden="true" />
            </button>
          )}
          {onMoveToPrivate && (
            <button
              type="button"
              data-testid={`stage-move-to-private-${character.name.toLowerCase()}`}
              onClick={(e) => {
                e.stopPropagation();
                onMoveToPrivate();
              }}
              aria-label={`Move ${character.name} to Private Crew`}
              title={`Move ${character.name} to Private Crew`}
              className="flex h-5 w-5 items-center justify-center rounded text-amber-400 transition-colors hover:bg-amber-500/20 hover:text-amber-200"
            >
              <ArrowRightToLine className="h-3 w-3" aria-hidden="true" />
            </button>
          )}
          {onPromoteToStage && (
            <button
              type="button"
              data-testid={`promote-to-stage-${character.name.toLowerCase()}`}
              onClick={(e) => {
                e.stopPropagation();
                onPromoteToStage();
              }}
              aria-label={`Promote ${character.name} to Main Stage`}
              title={`Promote ${character.name} to Main Stage`}
              className="flex h-5 w-5 items-center justify-center rounded text-amber-400 transition-colors hover:bg-amber-500/20 hover:text-amber-200"
            >
              <ArrowLeftToLine className="h-3 w-3" aria-hidden="true" />
            </button>
          )}
          {onToggleSpotlight && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleSpotlight();
              }}
              aria-label={isPinnedSpotlight ? `Release spotlight on ${character.name}` : `Spotlight ${character.name}`}
              aria-pressed={isPinnedSpotlight}
              title={isPinnedSpotlight ? 'Release camera spotlight' : 'Spotlight this speaker'}
              className={`flex h-5 w-5 items-center justify-center rounded transition-colors ${
                isPinnedSpotlight
                  ? 'bg-blue-500/30 text-blue-200'
                  : 'text-slate-400 hover:bg-white/10 hover:text-white'
              }`}
            >
              <Focus className="h-3 w-3" aria-hidden="true" />
            </button>
          )}
          {onClose && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onClose();
              }}
              aria-label={`Close ${character.name}`}
              title={`Close ${character.name}`}
              className="flex h-5 w-5 items-center justify-center rounded text-slate-400 transition-colors hover:bg-rose-500/20 hover:text-rose-300"
            >
              <X className="h-3 w-3" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {/* Central Avatar Render + Skeleton + Viseme Lip-Sync (Snapshot Fallback Only) */}
      {showLiveRig ? (
        <div className="pointer-events-none relative z-0 min-h-0 flex-1" />
      ) : (
        <div className={`relative z-0 flex min-h-0 flex-1 flex-col items-center justify-center ${compact ? 'px-2 py-2' : 'px-4 py-4'}`}>
          <div className={`relative flex items-center justify-center ${bodyIdleClass}`}>
            {/* Optional Tail / Cable Skeleton Accessory */}
            {skeleton.tailStyle !== 'none' && (
              <svg
                aria-hidden="true"
                viewBox="0 0 64 40"
                className={`pointer-events-none absolute opacity-90 ${compact ? '-right-8 bottom-1 h-7 w-9' : '-right-11 bottom-2 h-9 w-12'} ${tailIdleClass}`}
              >
                {skeleton.tailStyle === 'cable' ? (
                  <path
                    d="M2 24 C20 6, 38 36, 58 14"
                    fill="none"
                    stroke={habitat.accentHex}
                    strokeWidth="2.5"
                    strokeLinecap="round"
                  />
                ) : (
                  <path
                    d="M2 20 Q28 4 56 18 Q36 28 2 20 Z"
                    fill={`${habitat.accentHex}88`}
                    stroke={habitat.accentHex}
                    strokeWidth="1.5"
                  />
                )}
              </svg>
            )}

            {/* Optional Antenna / Ear Fin Skeleton Accessory */}
            {skeleton.earStyle !== 'none' && (
              <div className={`pointer-events-none absolute left-1/2 flex -translate-x-1/2 items-end ${compact ? '-top-3 gap-7' : '-top-4 gap-10'} ${earIdleClass}`}>
                {skeleton.earStyle === 'antenna' ? (
                  <>
                    <span className={`block w-0.5 rounded-full ${compact ? 'h-3' : 'h-4'}`} style={{ backgroundColor: habitat.accentHex }} />
                    <span className={`block w-0.5 rounded-full ${compact ? 'h-3.5' : 'h-5'}`} style={{ backgroundColor: habitat.accentHex }} />
                  </>
                ) : (
                  <>
                    <span className={`block rounded-t-full border border-b-0 ${compact ? 'h-2.5 w-2.5' : 'h-3.5 w-3'}`} style={{ borderColor: habitat.accentHex, backgroundColor: `${habitat.accentHex}33` }} />
                    <span className={`block rounded-t-full border border-b-0 ${compact ? 'h-2.5 w-2.5' : 'h-3.5 w-3'}`} style={{ borderColor: habitat.accentHex, backgroundColor: `${habitat.accentHex}33` }} />
                  </>
                )}
              </div>
            )}

            {/* Portrait Frame */}
            <div
              className={`relative shrink-0 overflow-hidden rounded-full border-2 bg-slate-900 ${
                compact
                  ? 'h-[64px] w-[64px]'
                  : isCompactHeight
                    ? 'h-[76px] w-[76px]'
                    : isCompactWidth
                      ? 'h-[100px] w-[100px]'
                      : bounds.w >= 410 && bounds.h >= 420
                        ? 'h-[168px] w-[168px]'
                        : 'h-[120px] w-[120px] sm:h-[132px] sm:w-[132px]'
              }`}
              style={{
                borderColor: habitat.accentHex,
                boxShadow: speakingActive
                  ? `0 0 ${Math.round(18 + amplitude * 24)}px ${habitat.accentHex}${isDucked ? '44' : '77'}`
                  : `0 0 0 4px ${habitat.accentHex}1F`,
              }}
            >
              {!imgFailed && character.appearance.avatarUrl ? (
                <img
                  src={character.appearance.avatarUrl}
                  alt={`${character.name} live avatar`}
                  referrerPolicy="no-referrer"
                  onError={() => setImgFailed(true)}
                  className="h-full w-full object-cover object-top"
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center text-2xl font-bold text-slate-200">
                  {character.name.slice(0, 1)}
                </div>
              )}
            </div>

            {/* Viseme-Driven Lip-Sync Indicator (blended with true RMS amplitude) */}
            <div
              aria-hidden="true"
              className="absolute -bottom-2.5 left-1/2 flex h-6 w-14 -translate-x-1/2 items-center justify-center rounded-full border bg-slate-950/90 backdrop-blur-sm"
              style={{ borderColor: `${habitat.accentHex}99` }}
            >
              <svg viewBox="0 0 40 20" className="h-4 w-9">
                <ellipse
                  cx="20"
                  cy="10"
                  rx={Math.max(5, 10 * activeViseme.width)}
                  ry={Math.max(1.6, 7.5 * effectiveOpen)}
                  fill={speakingActive ? habitat.accentHex : '#64748b'}
                />
              </svg>
            </div>
          </div>
        </div>
      )}

      {/* Tile Footer: Name Label + Mute / Speak Controls */}
      <div className={`relative z-10 flex shrink-0 items-center justify-between gap-2 bg-slate-950/75 ${showLiveRig ? '' : 'backdrop-blur-md'} ${compact ? 'px-2.5 py-1.5' : 'px-3 py-2'}`}>
        <div className="min-w-0">
          <p className={`truncate font-semibold text-white ${compact ? 'text-xs' : 'text-sm'}`}>{character.name}</p>
          <p className={`truncate text-slate-400 ${compact ? 'text-[10px]' : 'text-[11px]'}`}>
            {character.role === 'director' ? 'Director' : 'Friendbot'} · {character.model.modelClass}
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            disabled={runtime.muted}
            onClick={onSpeakSample}
            aria-label={`Speak line as ${character.name}`}
            title="Play voice & viseme lip-sync"
            className={`inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900/90 text-[11px] font-medium text-slate-200 transition-colors hover:border-slate-500 disabled:cursor-not-allowed disabled:opacity-40 ${
              compact ? 'h-6 px-1.5' : 'h-8 px-2'
            }`}
          >
            <MessageSquare className={compact ? 'h-3 w-3' : 'h-3.5 w-3.5'} aria-hidden="true" />
            {!isCompactWidth && <span>Speak</span>}
          </button>

          <button
            type="button"
            onClick={onToggleMute}
            aria-label={runtime.muted ? `Unmute ${character.name}` : `Mute ${character.name}`}
            title={runtime.muted ? 'Unmute agent TTS' : 'Mute agent TTS'}
            className={`flex items-center justify-center rounded-lg border transition-colors ${
              compact ? 'h-6 w-6' : 'h-8 w-8'
            } ${
              runtime.muted
                ? 'border-rose-500/60 bg-rose-500/20 text-rose-300'
                : 'border-slate-700 bg-slate-900/90 text-slate-200 hover:border-slate-500'
            }`}
          >
            {runtime.muted ? <VolumeX className={compact ? 'h-3.5 w-3.5' : 'h-4 w-4'} /> : <Volume2 className={compact ? 'h-3.5 w-3.5' : 'h-4 w-4'} />}
          </button>
        </div>
      </div>

      {/* Resize Handle */}
      {!isGrid && onStartResize && (
        <div
          onPointerDown={onStartResize}
          aria-hidden="true"
          className="absolute bottom-0 right-0 hidden h-3.5 w-3.5 cursor-nwse-resize md:block"
          style={{
            background:
              'linear-gradient(135deg, transparent 52%, rgba(226,232,240,0.45) 52%, rgba(226,232,240,0.45) 66%, transparent 66%, transparent 80%, rgba(226,232,240,0.45) 80%)',
          }}
        />
      )}
    </section>
  );
}
