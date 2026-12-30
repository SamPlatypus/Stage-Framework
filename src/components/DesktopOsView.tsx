import { useEffect, useRef, useState, type FormEvent, type PointerEvent as ReactPointerEvent } from 'react';
import {
  ArrowRightToLine,
  ChevronDown,
  ChevronUp,
  Clapperboard,
  Columns2,
  Download,
  ExternalLink,
  Focus,
  Grid,
  Image as ImageIcon,
  LayoutGrid,
  Mic,
  MicOff,
  Minus,
  Monitor,
  Pause,
  Play,
  Plus,
  Radio,
  RotateCcw,
  Save,
  Send,
  Settings,
  Square,
  Trash2,
  Video,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { AgentAvatar } from './AgentAvatar';
import { PrivateCrewPanel } from './PrivateCrewPanel';
import { StageAvatarTile } from './StageAvatarTile';
import {
  getAgentAmplitude,
  getStageAudioRecordStream,
  probeKokoroAvailability,
  resetKokoroAvailabilityCache,
  setRoomAudioMuted,
  setStageDuckingEnabled,
  setStageSpatialEnabled,
  startLocalDictation,
  updateAgentSpatialMix,
  type SpeechRecognitionController,
} from '../lib/audioBridge';
import { rigForgeAmbientHub } from '../lib/rigForgeAmbientHub';
import {
  clampSplitRatio,
  DEFAULT_SPLIT_RATIO,
  filterEventsByRoom,
  filterWindowsByRoom,
  getRoomCounts,
  type RoomLayoutMode,
} from '../lib/stageRooms';
import {
  startStageWebmRecording,
  type WebmCaptureMode,
  type WebmRecorderHandle,
} from '../lib/stageWebmRecorder';
import { computeSpatialMix, type SpatialMix } from '../lib/spatialAudio';
import {
  BLOCKING_PRESETS,
  computeBlockingLayout,
  denormalizeCustomPreset,
  getTileCameraState,
  normalizeTileBounds,
  resolveSpotlightWindowId,
  type BlockingPresetId,
  type CustomBlockingPreset,
} from '../lib/stageBlocking';
import {
  buildOrderedSpeechQueue,
  dequeueNextSpeaker,
  enqueueSpeaker,
  formatCaptionSubtitle,
  getQueuePosition,
  isDuckingActiveForTurnMode,
  shouldHandleStageSpaceKey,
  type CaptionEntry,
  type SpeechQueueItem,
  type TurnTakingMode,
} from '../lib/stageDirecting';
import { generateLocalLaunchScript } from '../lib/stageEngine';
import {
  parseMemoryDigestJson,
  serializeMemoryDigests,
  type StageMemoryDigest,
} from '../lib/stageMemory';
import {
  appendSceneEvent,
  computeSceneSnapshotAt,
  createSceneDraft,
  finalizeSceneRecording,
  formatSceneTime,
  getEventsInWindow,
  parseSceneJson,
  serializeSceneRecording,
  type SceneEvent,
  type ScenePlaybackSpeed,
  type SceneRecording,
} from '../lib/stageScene';
import type {
  LocalServicesConfig,
  RigForgeCharacter,
  StageEvent,
  WindowRuntime,
} from '../lib/types';

export type WindowStylePreset = 'glass' | 'retro' | 'flat' | 'terminal';

interface WindowBounds {
  x: number;
  y: number;
  w: number;
  h: number;
  z: number;
  minimized: boolean;
  maximized: boolean;
  ragOpen: boolean;
  settingsOpen: boolean;
}

interface DesktopThemeState {
  style: WindowStylePreset;
  accent: string;
  bgImage: string;
  customCss: string;
  snapGrid: boolean;
}

export type StageBgPreset = 'dim-studio' | 'neon-void' | 'pure-black' | 'custom';

const BOUNDS_KEY = 'stage-os-bounds-v1';
const DESKTOP_THEME_KEY = 'stage-os-theme-v1';
const STAGE_VIEW_KEY = 'stage-os-view-prefs-v1';
const BLOCKING_CUSTOM_KEY = 'stage-os-blocking-v1';
const ROOM_PREFS_KEY = 'stage-os-room-prefs-v1';
const GRID_SIZE = 24;

function getStageBackgroundStyle(preset: StageBgPreset, customBg: string): React.CSSProperties {
  if (preset === 'pure-black') {
    return { backgroundColor: '#000000', backgroundImage: 'none' };
  }
  if (preset === 'neon-void') {
    return {
      backgroundColor: '#05070d',
      backgroundImage:
        'radial-gradient(circle at 50% 0%, rgba(56,189,248,0.16), transparent 45%), radial-gradient(circle at 50% 100%, rgba(16,185,129,0.11), transparent 42%), linear-gradient(to right, rgba(56,189,248,0.08) 1px, transparent 1px), linear-gradient(to bottom, rgba(56,189,248,0.08) 1px, transparent 1px)',
      backgroundSize: '100% 100%, 100% 100%, 40px 40px, 40px 40px',
    };
  }
  if (preset === 'custom' && customBg.trim()) {
    return {
      backgroundColor: '#05070d',
      backgroundImage: `linear-gradient(rgba(5,7,13,0.42), rgba(5,7,13,0.62)), url("${customBg.trim()}")`,
      backgroundSize: 'cover',
      backgroundPosition: 'center',
    };
  }
  // Dim Studio (soft overhead spotlight)
  return {
    backgroundColor: '#0b0e13',
    backgroundImage:
      'radial-gradient(ellipse 68% 54% at 50% -6%, rgba(226,232,240,0.22), rgba(148,163,184,0.06) 45%, transparent 72%), linear-gradient(180deg, #11161f 0%, #090c11 100%)',
  };
}

const ACCENTS = [
  { hex: '#3b82f6', label: 'Cobalt' },
  { hex: '#10b981', label: 'Emerald' },
  { hex: '#f59e0b', label: 'Amber' },
  { hex: '#06b6d4', label: 'Cyan' },
  { hex: '#ec4899', label: 'Rose' },
  { hex: '#64748b', label: 'Slate' },
];

const DEFAULT_THEME: DesktopThemeState = {
  style: 'glass',
  accent: '#3b82f6',
  bgImage: '',
  customCss: '',
  snapGrid: false,
};

function computeTiled(windows: WindowRuntime[], width: number, height: number): Record<string, WindowBounds> {
  const startX = width > 820 ? 92 : 14;
  const availW = Math.max(260, width - startX - 16);
  const availH = Math.max(240, height - 28);
  const cols = windows.length <= 1 || availW < 560 ? 1 : 2;
  const rows = Math.max(1, Math.ceil(windows.length / cols));
  const gap = 12;
  const winW = Math.max(240, Math.floor((availW - gap * (cols - 1)) / cols));
  const winH = Math.max(210, Math.floor((availH - gap * (rows - 1)) / rows));

  const map: Record<string, WindowBounds> = {};
  windows.forEach((win, i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    map[win.windowId] = {
      x: startX + col * (winW + gap),
      y: 14 + row * (winH + gap),
      w: winW,
      h: winH,
      z: 10 + i,
      minimized: false,
      maximized: false,
      ragOpen: false,
      settingsOpen: false,
    };
  });
  return map;
}

interface DesktopOsViewProps {
  windows: WindowRuntime[];
  characters: RigForgeCharacter[];
  events: StageEvent[];
  activeBroadcast: string;
  privateBroadcast: string;
  themeMode: 'light' | 'dark';
  services: LocalServicesConfig;
  isDispatching: boolean;
  onToggleThemeMode: (mode: 'light' | 'dark') => void;
  onDispatchPrompt: (
    text: string,
    mode: 'prompt' | 'broadcast',
    targetWindowId: 'all' | string,
    roomId?: 'stage' | 'private',
  ) => Promise<
    Array<{
      windowId: string;
      characterId: string;
      name: string;
      role: 'director' | 'friendbot';
      text: string;
    }>
  >;
  onMoveWindowToRoom: (windowId: string, targetRoom: 'stage' | 'private') => void;
  onToggleMute: (windowId: string) => void;
  onSpeak: (
    windowId: string,
    text: string,
    allowSimultaneous?: boolean,
    spatial?: { pan: number; gain: number },
  ) => Promise<void>;
  onSpeakAll: (spatialByWindow?: Record<string, { pan: number; gain: number }>) => void;
  onStopAllSpeech: () => void;
  onRemoveWindow: (windowId: string) => void;
  onMountCharacter: (characterId: string, roomId?: 'stage' | 'private') => void;
  onUpdateCharacter: (char: RigForgeCharacter) => void;
  onRestoreDefaults: () => void;
  onClearBroadcast: () => void;
  onClearPrivateBroadcast: () => void;
  onNavigateTab: (tab: 'rigforge' | 'mcp' | 'architecture') => void;
  memories: StageMemoryDigest[];
  openMenuRequest: { tab: 'memory' | 'scenes' | 'stage'; nonce: number } | null;
  onSaveSessionMemory: (
    title?: string,
    clearAfterSave?: boolean,
    roomId?: 'stage' | 'private',
  ) => StageMemoryDigest;
  onToggleMemoryEnabled: (id: string) => void;
  onDeleteMemory: (id: string) => void;
  onImportMemories: (digests: StageMemoryDigest[]) => void;
  onClearMemories: () => void;
}

const SCENES_STORAGE_KEY = 'stage-framework-scenes-v1';

export function DesktopOsView({
  windows,
  characters,
  events,
  activeBroadcast,
  privateBroadcast,
  themeMode,
  services,
  isDispatching,
  onToggleThemeMode,
  onDispatchPrompt,
  onMoveWindowToRoom,
  onToggleMute,
  onSpeak,
  onSpeakAll,
  onStopAllSpeech,
  onRemoveWindow,
  onMountCharacter,
  onUpdateCharacter,
  onRestoreDefaults,
  onClearBroadcast,
  onClearPrivateBroadcast,
  onNavigateTab,
  memories,
  openMenuRequest,
  onSaveSessionMemory,
  onToggleMemoryEnabled,
  onDeleteMemory,
  onImportMemories,
  onClearMemories,
}: DesktopOsViewProps) {
  const splitContainerRef = useRef<HTMLDivElement | null>(null);
  const desktopRef = useRef<HTMLDivElement | null>(null);
  const customBgFileRef = useRef<HTMLInputElement | null>(null);
  const memoryFileRef = useRef<HTMLInputElement | null>(null);
  const sceneFileRef = useRef<HTMLInputElement | null>(null);
  const zCounterRef = useRef(40);
  const stageWindows = filterWindowsByRoom(windows, 'stage');
  const privateWindows = filterWindowsByRoom(windows, 'private');
  const stageEvents = filterEventsByRoom(events, 'stage');
  const roomCounts = getRoomCounts(windows);

  const [roomLayout, setRoomLayout] = useState<RoomLayoutMode>(() => {
    try {
      const raw = localStorage.getItem(ROOM_PREFS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as { layout?: RoomLayoutMode };
        if (parsed.layout === 'stage' || parsed.layout === 'split' || parsed.layout === 'private') {
          return parsed.layout;
        }
      }
    } catch {
      // ignore
    }
    return 'stage';
  });
  const [splitRatio, setSplitRatio] = useState<number>(() => {
    try {
      const raw = localStorage.getItem(ROOM_PREFS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as { ratio?: number };
        if (typeof parsed.ratio === 'number') return clampSplitRatio(parsed.ratio);
      }
    } catch {
      // ignore
    }
    return DEFAULT_SPLIT_RATIO;
  });
  const [stageBusMuted, setStageBusMuted] = useState(false);
  const [privateBusMuted, setPrivateBusMuted] = useState(false);
  const [isResizingSplit, setIsResizingSplit] = useState(false);

  const [webmMode, setWebmMode] = useState<WebmCaptureMode>('canvas');
  const [isRecordingWebm, setIsRecordingWebm] = useState(false);
  const [webmElapsedMs, setWebmElapsedMs] = useState(0);
  const [webmFeedback, setWebmFeedback] = useState('');
  const [webmError, setWebmError] = useState('');
  const webmRecorderRef = useRef<WebmRecorderHandle | null>(null);
  const webmStartedAtRef = useRef<number>(0);
  const canvasFrameStateRef = useRef<{
    stageBg: string;
    stageCustomBg?: string;
    viewportW: number;
    viewportH: number;
    tiles: Array<{
      windowId: string;
      name: string;
      roleLabel: string;
      avatarUrl: string;
      accentHex: string;
      bgHex: string;
      x: number;
      y: number;
      w: number;
      h: number;
      speaking: boolean;
      camera: 'normal' | 'spotlight' | 'dimmed';
      mouthOpen: number;
      idleAnimation?: string;
      earStyle?: string;
      tailStyle?: string;
      habitatLabel?: string;
    }>;
    caption: { speaker: string; text: string; accentHex: string } | null;
  }>({
    stageBg: 'dim-studio',
    stageCustomBg: '',
    viewportW: 1020,
    viewportH: 640,
    tiles: [],
    caption: null,
  });
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuTab, setMenuTab] = useState<'stage' | 'memory' | 'scenes' | 'add' | 'themes' | 'models' | 'servers'>('stage');
  const [memoryTitleDraft, setMemoryTitleDraft] = useState('');
  const [memoryRoomScope, setMemoryRoomScope] = useState<'stage' | 'private'>('stage');
  const [memoryRoomFilter, setMemoryRoomFilter] = useState<'all' | 'stage' | 'private'>('all');
  const [clearAfterMemorySave, setClearAfterMemorySave] = useState(false);
  const [expandedMemoryId, setExpandedMemoryId] = useState<string | null>(null);
  const [memoryFeedback, setMemoryFeedback] = useState('');
  const [scenes, setScenes] = useState<SceneRecording[]>(() => {
    try {
      const raw = localStorage.getItem(SCENES_STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw) as SceneRecording[];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });
  const [sceneTitleDraft, setSceneTitleDraft] = useState('');
  const [scenesRoomScope, setScenesRoomScope] = useState<'stage' | 'private'>('stage');
  const [scenesRoomFilter, setScenesRoomFilter] = useState<'all' | 'stage' | 'private'>('all');
  const [sceneFeedback, setSceneFeedback] = useState('');
  const [kokoroStatusNote, setKokoroStatusNote] = useState('');
  const [isRecordingScene, setIsRecordingScene] = useState(false);
  const [recElapsedMs, setRecElapsedMs] = useState(0);
  const [recEventCount, setRecEventCount] = useState(0);
  const recDraftRef = useRef<Omit<SceneRecording, 'durationMs' | 'events'> | null>(null);
  const recEventsRef = useRef<SceneEvent[]>([]);
  const recStartedAtRef = useRef<number>(0);

  const [replayScene, setReplayScene] = useState<SceneRecording | null>(null);
  const [replayPlaying, setReplayPlaying] = useState(false);
  const [replaySpeed, setReplaySpeed] = useState<ScenePlaybackSpeed>(1);
  const [replayTimeMs, setReplayTimeMs] = useState(0);
  const replayLastMsRef = useRef<number>(0);
  const replayTimeRef = useRef<number>(0);
  const [broadcastDraft, setBroadcastDraft] = useState('');
  const [focusedId, setFocusedId] = useState<string | null>(() => windows[0]?.windowId ?? null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [dictatingWinId, setDictatingWinId] = useState<string | null>(null);
  const sttRef = useRef<SpeechRecognitionController | null>(null);
  const [hostMetrics, setHostMetrics] = useState<{ memoryMb: number; cpuLoad1m: number } | null>(null);
  const [clock, setClock] = useState(() =>
    new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
  );

  useEffect(() => {
    if (!openMenuRequest) return;
    setMenuOpen(true);
    setMenuTab(openMenuRequest.tab);
    setMemoryFeedback('');
    setSceneFeedback('');
  }, [openMenuRequest]);

  useEffect(() => {
    try {
      localStorage.setItem(SCENES_STORAGE_KEY, JSON.stringify(scenes.slice(0, 20)));
    } catch {
      // ignore quota errors
    }
  }, [scenes]);

  useEffect(() => {
    try {
      localStorage.setItem(ROOM_PREFS_KEY, JSON.stringify({ layout: roomLayout, ratio: splitRatio }));
    } catch {
      // ignore
    }
  }, [roomLayout, splitRatio]);

  useEffect(() => {
    setRoomAudioMuted('stage', stageBusMuted);
  }, [stageBusMuted]);

  useEffect(() => {
    setRoomAudioMuted('private', privateBusMuted);
  }, [privateBusMuted]);

  useEffect(() => {
    if (!isRecordingWebm) return;
    const id = window.setInterval(() => {
      setWebmElapsedMs(Math.max(0, Date.now() - webmStartedAtRef.current));
    }, 250);
    return () => window.clearInterval(id);
  }, [isRecordingWebm]);

  useEffect(() => {
    return () => {
      webmRecorderRef.current?.cancel();
      webmRecorderRef.current = null;
    };
  }, []);

  const startSplitResize = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!splitContainerRef.current) return;
    e.preventDefault();
    setIsResizingSplit(true);
    const rect = splitContainerRef.current.getBoundingClientRect();
    const onMove = (ev: PointerEvent) => {
      const nextRatio = clampSplitRatio((ev.clientX - rect.left) / Math.max(1, rect.width));
      setSplitRatio(nextRatio);
    };
    const onUp = () => {
      setIsResizingSplit(false);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.requestAnimationFrame(() => {
        const el = desktopRef.current;
        if (!el) return;
        el.scrollLeft = 0;
        const dr = el.getBoundingClientRect();
        if (dr.width < 120 || dr.height < 120) return;
        if (viewMode === 'stage') {
          const presetId =
            activeBlocking === 'gallery' ||
            activeBlocking === 'panel' ||
            activeBlocking === 'director-center' ||
            activeBlocking === 'one-on-one'
              ? activeBlocking
              : 'gallery';
          applyRectMapWithSpatial(computeBlockingLayout(presetId, getBlockingTiles(), { width: dr.width, height: dr.height }, focusedId), { width: dr.width, height: dr.height });
        } else {
          setBoundsMap((prev) => ({ ...prev, ...computeTiled(stageWindows, dr.width, dr.height) }));
        }
      });
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const downloadBlobFile = (blob: Blob, filename: string) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const startWebmRecording = async () => {
    if (isRecordingWebm) return;
    setWebmError('');
    setWebmFeedback('');
    try {
      const handle = await startStageWebmRecording({
        mode: webmMode,
        getFrame: () => canvasFrameStateRef.current,
        getAudioStream: () => getStageAudioRecordStream(),
        onUnexpectedStop: () => {
          setIsRecordingWebm(false);
          setWebmElapsedMs(0);
          webmRecorderRef.current = null;
          setWebmFeedback('Tab capture stopped.');
        },
      });
      webmRecorderRef.current = handle;
      webmStartedAtRef.current = Date.now();
      setWebmElapsedMs(0);
      setIsRecordingWebm(true);
      setWebmFeedback(
        handle.mode === 'canvas'
          ? 'Recording Main Stage canvas (.webm)…'
          : 'Recording selected tab (.webm)…',
      );
      if (handle.mode === 'canvas' && viewMode !== 'stage') {
        setViewMode('stage');
      }
    } catch (err) {
      setWebmError(err instanceof Error ? err.message : 'Unable to start WebM recording.');
    }
  };

  const stopWebmRecording = async () => {
    const handle = webmRecorderRef.current;
    if (!handle) return;
    webmRecorderRef.current = null;
    try {
      const result = await handle.stop();
      setIsRecordingWebm(false);
      setWebmElapsedMs(0);
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      const filename = `stage-${result.mode}-${stamp}.webm`;
      downloadBlobFile(result.blob, filename);
      setWebmFeedback(`Saved ${filename} (${formatSceneTime(result.durationMs)})`);
    } catch (err) {
      setIsRecordingWebm(false);
      setWebmElapsedMs(0);
      setWebmError(err instanceof Error ? err.message : 'Failed to finalize WebM video.');
    }
  };

  useEffect(() => {
    if (!isRecordingScene) return;
    const id = window.setInterval(() => {
      setRecElapsedMs(Math.max(0, Date.now() - recStartedAtRef.current));
    }, 250);
    return () => window.clearInterval(id);
  }, [isRecordingScene]);

  const recordSceneEvent = (
    event:
      | Omit<Extract<SceneEvent, { type: 'stage_bg' }>, 'tMs'>
      | Omit<Extract<SceneEvent, { type: 'blocking_change' }>, 'tMs'>
      | Omit<Extract<SceneEvent, { type: 'spotlight_change' }>, 'tMs'>
      | Omit<Extract<SceneEvent, { type: 'broadcast' }>, 'tMs'>
      | Omit<Extract<SceneEvent, { type: 'caption' }>, 'tMs'>
      | Omit<Extract<SceneEvent, { type: 'speech' }>, 'tMs'>,
  ) => {
    if (!isRecordingScene || !recDraftRef.current) return;
    const next = appendSceneEvent(recEventsRef.current, event, recStartedAtRef.current, Date.now());
    recEventsRef.current = next;
    setRecEventCount(next.length);
  };

  const startSceneRecording = () => {
    onStopAllSpeech();
    setReplayPlaying(false);
    setReplayScene(null);
    const draft = createSceneDraft({
      title: sceneTitleDraft,
      initialStageBg: stageBg,
      initialBlocking: typeof activeBlocking === 'string' ? activeBlocking : 'gallery',
      roomId: scenesRoomScope,
    });
    recDraftRef.current = draft;
    recEventsRef.current = [];
    recStartedAtRef.current = Date.now();
    setRecElapsedMs(0);
    setRecEventCount(0);
    setIsRecordingScene(true);
    setSceneTitleDraft('');
    setSceneFeedback(`Recording ${scenesRoomScope === 'private' ? 'Private' : 'Stage'} take "${draft.title}"…`);
    setViewMode('stage');
  };

  const stopSceneRecording = () => {
    if (!isRecordingScene || !recDraftRef.current) return;
    const elapsed = Math.max(0, Date.now() - recStartedAtRef.current);
    const saved = finalizeSceneRecording(recDraftRef.current, recEventsRef.current, elapsed);
    setScenes((prev) => [saved, ...prev].slice(0, 20));
    recDraftRef.current = null;
    recEventsRef.current = [];
    setIsRecordingScene(false);
    setRecElapsedMs(0);
    setRecEventCount(0);
    setSceneFeedback(`Saved "${saved.title}" (${saved.events.length} events · ${formatSceneTime(saved.durationMs)})`);
  };

  const applyReplaySnapshot = (scene: SceneRecording, atMs: number) => {
    const snap = computeSceneSnapshotAt(scene, atMs);
    if (snap.stageBg === 'dim-studio' || snap.stageBg === 'neon-void' || snap.stageBg === 'pure-black' || snap.stageBg === 'custom') {
      setStageBg(snap.stageBg);
    }
    if (snap.blocking === 'gallery' || snap.blocking === 'panel' || snap.blocking === 'director-center' || snap.blocking === 'one-on-one') {
      const rect = desktopRef.current?.getBoundingClientRect();
      const vp = rect ? { width: rect.width, height: Math.max(320, rect.height - 40) } : stageSize;
      applyRectMapWithSpatial(computeBlockingLayout(snap.blocking, getBlockingTiles(), vp, focusedId), vp);
      setActiveBlocking(snap.blocking);
    }
    setPinnedSpotlightId(snap.spotlightWindowId);
    if (snap.caption) {
      setLiveCaption({
        windowId: 'replay',
        speakerName: snap.caption.speakerName,
        role: 'friendbot',
        accentHex: snap.caption.accentHex,
        text: snap.caption.text,
        updatedAt: Date.now(),
      });
    } else if (snap.broadcast) {
      setLiveCaption({
        windowId: 'replay-broadcast',
        speakerName: 'Director Cue',
        role: 'user',
        accentHex: osTheme.accent,
        text: snap.broadcast,
        updatedAt: Date.now(),
      });
    } else {
      setLiveCaption(null);
    }
  };

  const startSceneReplay = (scene: SceneRecording) => {
    if (isRecordingScene) stopSceneRecording();
    onStopAllSpeech();
    setMenuOpen(false);
    setViewMode('stage');
    setReplayScene(scene);
    setReplayTimeMs(0);
    replayTimeRef.current = 0;
    replayLastMsRef.current = -1;
    applyReplaySnapshot(scene, 0);
    setReplayPlaying(true);
  };

  const stopSceneReplay = () => {
    setReplayPlaying(false);
    onStopAllSpeech();
    setReplayScene(null);
    setReplayTimeMs(0);
    replayTimeRef.current = 0;
    replayLastMsRef.current = -1;
  };

  const scrubSceneReplay = (nextMs: number) => {
    if (!replayScene) return;
    const clamped = Math.max(0, Math.min(replayScene.durationMs, nextMs));
    replayTimeRef.current = clamped;
    setReplayTimeMs(clamped);
    replayLastMsRef.current = clamped;
    applyReplaySnapshot(replayScene, clamped);
  };

  useEffect(() => {
    if (!replayPlaying || !replayScene) return;
    const tickMs = 100;
    const id = window.setInterval(() => {
      const next = Math.min(replayScene.durationMs, replayTimeRef.current + tickMs * replaySpeed);
      replayTimeRef.current = next;
      const slice = getEventsInWindow(replayScene, replayLastMsRef.current + 1, next);
      replayLastMsRef.current = next;
      slice.forEach((ev) => {
        if (ev.type === 'stage_bg') {
          if (ev.preset === 'dim-studio' || ev.preset === 'neon-void' || ev.preset === 'pure-black' || ev.preset === 'custom') {
            setStageBg(ev.preset);
          }
        } else if (ev.type === 'blocking_change') {
          if (ev.preset === 'gallery' || ev.preset === 'panel' || ev.preset === 'director-center' || ev.preset === 'one-on-one') {
            const rect = desktopRef.current?.getBoundingClientRect();
            const vp = rect ? { width: rect.width, height: Math.max(320, rect.height - 40) } : stageSize;
            applyRectMapWithSpatial(computeBlockingLayout(ev.preset, getBlockingTiles(), vp, focusedId), vp);
            setActiveBlocking(ev.preset);
          }
        } else if (ev.type === 'spotlight_change') {
          setPinnedSpotlightId(ev.spotlightWindowId);
        } else if (ev.type === 'broadcast') {
          setLiveCaption({
            windowId: 'replay-broadcast',
            speakerName: 'Director Cue',
            role: 'user',
            accentHex: osTheme.accent,
            text: ev.text,
            updatedAt: Date.now(),
          });
        } else if (ev.type === 'caption') {
          setLiveCaption({
            windowId: 'replay',
            speakerName: ev.speakerName,
            role: 'friendbot',
            accentHex: ev.accentHex,
            text: ev.text,
            updatedAt: Date.now(),
          });
        } else if (ev.type === 'speech') {
          const win = stageWindows.find((w) => w.windowId === ev.windowId);
          setLiveCaption({
            windowId: ev.windowId,
            speakerName: ev.speakerName,
            role: ev.role,
            accentHex: ev.role === 'director' ? '#60a5fa' : '#34d399',
            text: ev.text,
            updatedAt: Date.now(),
          });
          if (win && !win.muted) {
            const b = boundsMap[win.windowId] ?? { x: 0, y: 0, w: 300, h: 240 };
            const mix = computeSpatialMix(b, stageSize);
            void onSpeak(win.windowId, ev.text, true, { pan: mix.pan, gain: mix.gain });
          }
        }
      });
      setReplayTimeMs(next);
      if (next >= replayScene.durationMs) {
        setReplayPlaying(false);
      }
    }, tickMs);
    return () => window.clearInterval(id);
  }, [replayPlaying, replayScene, replaySpeed]);
  const [probeRows, setProbeRows] = useState<Array<{ label: string; detail: string; ok: boolean }>>([]);
  const [probing, setProbing] = useState(false);

  const [viewMode, setViewMode] = useState<'text' | 'stage'>('text');
  const [stageBg, setStageBg] = useState<StageBgPreset>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STAGE_VIEW_KEY) || '{}') as {
        stageBg?: StageBgPreset;
      };
      return saved.stageBg ?? 'dim-studio';
    } catch {
      return 'dim-studio';
    }
  });
  const [stageCustomBg, setStageCustomBg] = useState<string>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STAGE_VIEW_KEY) || '{}') as {
        stageCustomBg?: string;
      };
      return saved.stageCustomBg ?? '';
    } catch {
      return '';
    }
  });
  const [spatialEnabled, setSpatialEnabled] = useState<boolean>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STAGE_VIEW_KEY) || '{}') as {
        spatialEnabled?: boolean;
      };
      return saved.spatialEnabled ?? true;
    } catch {
      return true;
    }
  });
  const [ambientEnabled, setAmbientEnabled] = useState(false);
  const [turnMode, setTurnMode] = useState<TurnTakingMode>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STAGE_VIEW_KEY) || '{}') as {
        turnMode?: TurnTakingMode;
        duckingEnabled?: boolean;
      };
      if (saved.turnMode === 'free-for-all' || saved.turnMode === 'ducking' || saved.turnMode === 'queue') {
        return saved.turnMode;
      }
      if (saved.duckingEnabled === false) return 'free-for-all';
      return 'ducking';
    } catch {
      return 'ducking';
    }
  });
  const duckingEnabled = isDuckingActiveForTurnMode(turnMode);
  const [captionsEnabled, setCaptionsEnabled] = useState<boolean>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STAGE_VIEW_KEY) || '{}') as {
        captionsEnabled?: boolean;
      };
      return saved.captionsEnabled ?? true;
    } catch {
      return true;
    }
  });
  const [spotlightEnabled, setSpotlightEnabled] = useState<boolean>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STAGE_VIEW_KEY) || '{}') as {
        spotlightEnabled?: boolean;
      };
      return saved.spotlightEnabled ?? false;
    } catch {
      return false;
    }
  });
  const [activeBlocking, setActiveBlocking] = useState<BlockingPresetId | string>('gallery');
  const [blockingMenuOpen, setBlockingMenuOpen] = useState(false);
  const [customPresetName, setCustomPresetName] = useState('');
  const [customPresets, setCustomPresets] = useState<CustomBlockingPreset[]>(() => {
    try {
      const raw = localStorage.getItem(BLOCKING_CUSTOM_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw) as CustomBlockingPreset[];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });
  const [pinnedSpotlightId, setPinnedSpotlightId] = useState<string | null>(null);
  const [stageBroadcastOpen, setStageBroadcastOpen] = useState(false);
  const [stageBroadcastDraft, setStageBroadcastDraft] = useState('');
  const [stageBroadcastTarget, setStageBroadcastTarget] = useState<'all' | string>('all');
  const [speechQueue, setSpeechQueue] = useState<SpeechQueueItem[]>([]);
  const speechQueueRef = useRef<SpeechQueueItem[]>([]);
  const queueRunningRef = useRef(false);
  const queueGenRef = useRef(0);
  const [liveCaption, setLiveCaption] = useState<CaptionEntry | null>(null);
  const [pttActive, setPttActive] = useState(false);
  const [pttNotice, setPttNotice] = useState<string | null>(null);
  const pttCtrlRef = useRef<SpeechRecognitionController | null>(null);
  const pttTranscriptRef = useRef('');
  const [stageSize, setStageSize] = useState<{ width: number; height: number }>({
    width: 1020,
    height: 680,
  });
  const [customBgOpen, setCustomBgOpen] = useState(false);

  useEffect(() => {
    speechQueueRef.current = speechQueue;
  }, [speechQueue]);

  useEffect(() => {
    try {
      localStorage.setItem(
        STAGE_VIEW_KEY,
        JSON.stringify({ stageBg, stageCustomBg, spatialEnabled, turnMode, captionsEnabled, spotlightEnabled }),
      );
    } catch {
      // ignore storage quota errors
    }
  }, [stageBg, stageCustomBg, spatialEnabled, turnMode, captionsEnabled, spotlightEnabled]);

  useEffect(() => {
    try {
      localStorage.setItem(BLOCKING_CUSTOM_KEY, JSON.stringify(customPresets));
    } catch {
      // ignore storage quota errors
    }
  }, [customPresets]);

  useEffect(() => {
    setStageSpatialEnabled(spatialEnabled);
  }, [spatialEnabled]);

  useEffect(() => {
    rigForgeAmbientHub.setEnabled(ambientEnabled);
  }, [ambientEnabled]);

  useEffect(() => {
    return () => {
      rigForgeAmbientHub.setEnabled(false);
    };
  }, []);

  useEffect(() => {
    setStageDuckingEnabled(duckingEnabled);
  }, [duckingEnabled]);

  useEffect(() => {
    const el = desktopRef.current;
    if (!el) return;
    const syncSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setStageSize({ width: rect.width, height: rect.height });
      }
    };
    syncSize();
    const ro = new ResizeObserver(syncSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const [osTheme, setOsTheme] = useState<DesktopThemeState>(() => {
    try {
      const saved = localStorage.getItem(DESKTOP_THEME_KEY);
      return saved ? { ...DEFAULT_THEME, ...(JSON.parse(saved) as Partial<DesktopThemeState>) } : DEFAULT_THEME;
    } catch {
      return DEFAULT_THEME;
    }
  });

  const [boundsMap, setBoundsMap] = useState<Record<string, WindowBounds>>(() => {
    try {
      const saved = localStorage.getItem(BOUNDS_KEY);
      if (saved) return JSON.parse(saved) as Record<string, WindowBounds>;
    } catch {
      // ignore
    }
    return computeTiled(windows, 1020, 680);
  });

  // Sync newly mounted windows with default cascaded positions
  useEffect(() => {
    setBoundsMap((prev) => {
      let changed = false;
      const next = { ...prev };
      windows.forEach((win, i) => {
        if (!next[win.windowId]) {
          const offset = (i % 5) * 28;
          next[win.windowId] = {
            x: 100 + offset,
            y: 28 + offset,
            w: 480,
            h: 310,
            z: ++zCounterRef.current,
            minimized: false,
            maximized: false,
            ragOpen: false,
            settingsOpen: false,
          };
          changed = true;
        }
      });
      return changed ? next : prev;
    });
  }, [windows]);

  // Persist bounds & theme
  useEffect(() => {
    try {
      localStorage.setItem(BOUNDS_KEY, JSON.stringify(boundsMap));
    } catch {
      // ignore
    }
  }, [boundsMap]);

  useEffect(() => {
    try {
      localStorage.setItem(DESKTOP_THEME_KEY, JSON.stringify(osTheme));
    } catch {
      // ignore
    }
  }, [osTheme]);

  // Inject custom CSS theme safely into dedicated <style> element
  useEffect(() => {
    let styleEl = document.getElementById('stage-os-custom-css') as HTMLStyleElement | null;
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = 'stage-os-custom-css';
      document.head.appendChild(styleEl);
    }
    styleEl.textContent = osTheme.customCss || '';
  }, [osTheme.customCss]);

  // Clock & real local host telemetry for System Tray
  useEffect(() => {
    const clockTimer = setInterval(() => {
      setClock(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
    }, 15000);

    const fetchMetrics = async () => {
      try {
        const res = await fetch('/api/launch-status');
        if (!res.ok) return;
        const data = (await res.json()) as { memoryMb?: number; cpuLoad1m?: number };
        if (typeof data.memoryMb === 'number') {
          setHostMetrics({ memoryMb: data.memoryMb, cpuLoad1m: data.cpuLoad1m ?? 0 });
        }
      } catch {
        // ignore
      }
    };
    void fetchMetrics();
    const metricTimer = setInterval(() => void fetchMetrics(), 15000);

    return () => {
      clearInterval(clockTimer);
      clearInterval(metricTimer);
    };
  }, []);

  // Fit cleanly inside actual desktop viewport width on first mount so right-column tiles never clip
  const hasTiledRef = useRef(false);
  useEffect(() => {
    if (hasTiledRef.current) return;
    hasTiledRef.current = true;
    const saved = localStorage.getItem(BOUNDS_KEY);
    if (!desktopRef.current) return;
    const rect = desktopRef.current.getBoundingClientRect();
    if (rect.width <= 400 || rect.height <= 300) return;

    if (!saved) {
      setBoundsMap(computeTiled(windows, rect.width, rect.height));
      return;
    }

    // Also softly clamp persisted bounds if viewport is narrower than saved positions
    setBoundsMap((prev) => {
      let changed = false;
      const next = { ...prev };
      Object.keys(next).forEach((key) => {
        const b = next[key];
        if (!b || b.maximized) return;
        const maxW = Math.max(290, rect.width - 24);
        const w = Math.min(b.w, maxW);
        const x = Math.max(0, Math.min(b.x, rect.width - w - 12));
        if (w !== b.w || x !== b.x) {
          next[key] = { ...b, x, w };
          changed = true;
        }
      });
      return changed ? next : prev;
    });
  }, [windows]);

  const bringToFront = (windowId: string) => {
    setFocusedId(windowId);
    setBoundsMap((prev) => {
      const current = prev[windowId];
      if (!current) return prev;
      zCounterRef.current += 1;
      return {
        ...prev,
        [windowId]: { ...current, z: zCounterRef.current, minimized: false },
      };
    });
  };

  const snap = (val: number) => (osTheme.snapGrid ? Math.round(val / GRID_SIZE) * GRID_SIZE : Math.round(val));

  const startDrag = (
    e: ReactPointerEvent<HTMLDivElement>,
    windowId: string,
    ignoreMaximized = false,
  ) => {
    if ((e.target as HTMLElement).closest('button') || window.innerWidth < 768) return;
    const current = boundsMap[windowId];
    if (!current || (current.maximized && !ignoreMaximized)) return;
    e.preventDefault();
    bringToFront(windowId);

    const startX = e.clientX;
    const startY = e.clientY;
    const origX = current.x;
    const origY = current.y;

    const handleMove = (ev: PointerEvent) => {
      const rect = desktopRef.current?.getBoundingClientRect();
      const maxX = rect ? Math.max(0, rect.width - 140) : 1400;
      const maxY = rect ? Math.max(0, rect.height - 60) : 800;
      const nx = Math.max(0, Math.min(maxX, snap(origX + (ev.clientX - startX))));
      const ny = Math.max(0, Math.min(maxY, snap(origY + (ev.clientY - startY))));
      setBoundsMap((prev) => {
        const cur = prev[windowId];
        if (!cur) return prev;
        if (rect && rect.width > 0 && rect.height > 0) {
          const mix = computeSpatialMix(
            { x: nx, y: ny, w: cur.w, h: cur.h },
            { width: rect.width, height: rect.height },
          );
          updateAgentSpatialMix(windowId, mix.pan, mix.gain);
        }
        return { ...prev, [windowId]: { ...cur, x: nx, y: ny } };
      });
    };

    const handleUp = () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
  };

  const startResize = (
    e: ReactPointerEvent<HTMLDivElement>,
    windowId: string,
    ignoreMaximized = false,
  ) => {
    if (window.innerWidth < 768) return;
    const current = boundsMap[windowId];
    if (!current || (current.maximized && !ignoreMaximized)) return;
    e.preventDefault();
    e.stopPropagation();
    bringToFront(windowId);

    const startX = e.clientX;
    const startY = e.clientY;
    const origW = current.w;
    const origH = current.h;

    const handleMove = (ev: PointerEvent) => {
      const rect = desktopRef.current?.getBoundingClientRect();
      const nw = Math.max(300, snap(origW + (ev.clientX - startX)));
      const nh = Math.max(220, snap(origH + (ev.clientY - startY)));
      setBoundsMap((prev) => {
        const cur = prev[windowId];
        if (!cur) return prev;
        if (rect && rect.width > 0 && rect.height > 0) {
          const mix = computeSpatialMix(
            { x: cur.x, y: cur.y, w: nw, h: nh },
            { width: rect.width, height: rect.height },
          );
          updateAgentSpatialMix(windowId, mix.pan, mix.gain);
        }
        return { ...prev, [windowId]: { ...cur, w: nw, h: nh } };
      });
    };

    const handleUp = () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
  };

  const tileAll = () => {
    const rect = desktopRef.current?.getBoundingClientRect() ?? { width: 1200, height: 680 };
    const next = computeTiled(stageWindows, rect.width, rect.height);
    setBoundsMap((prev) => ({ ...prev, ...next }));
  };

  const updateBoundFlag = (windowId: string, patch: Partial<WindowBounds>) => {
    setBoundsMap((prev) => {
      const cur = prev[windowId];
      if (!cur) return prev;
      return { ...prev, [windowId]: { ...cur, ...patch } };
    });
  };

  const handleWindowSend = (e: FormEvent, windowId: string) => {
    e.preventDefault();
    const text = (drafts[windowId] ?? '').trim();
    if (!text || isDispatching) return;
    setDrafts((prev) => ({ ...prev, [windowId]: '' }));
    onDispatchPrompt(text, 'prompt', windowId);
  };

  const handleVoiceToggle = (windowId: string) => {
    if (dictatingWinId === windowId && sttRef.current) {
      sttRef.current.stop();
      setDictatingWinId(null);
      sttRef.current = null;
      return;
    }
    setDictatingWinId(windowId);
    const ctrl = startLocalDictation({
      onTranscript: (text) => {
        setDrafts((prev) => ({ ...prev, [windowId]: prev[windowId] ? `${prev[windowId]} ${text}` : text }));
      },
      onError: () => {
        setDictatingWinId(null);
      },
      onEnd: () => {
        setDictatingWinId(null);
        sttRef.current = null;
      },
    });
    if (ctrl) sttRef.current = ctrl;
  };

  const runServerProbe = async () => {
    setProbing(true);
    const rows: Array<{ label: string; detail: string; ok: boolean }> = [];
    try {
      const mcp = await fetch('/api/mcp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
      });
      const json = (await mcp.json()) as { result?: { tools?: unknown[] } };
      rows.push({
        label: 'MCP Router (/api/mcp)',
        detail: mcp.ok ? `Online · ${json.result?.tools?.length ?? 0} tools` : `HTTP ${mcp.status}`,
        ok: mcp.ok,
      });
    } catch {
      rows.push({ label: 'MCP Router (/api/mcp)', detail: 'Offline', ok: false });
    }

    for (const c of characters) {
      try {
        const res = await fetch('/api/llama/health', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ endpointUrl: c.model.endpointUrl }),
        });
        const data = (await res.json()) as { reachable?: boolean; latencyMs?: number };
        rows.push({
          label: `${c.name} (llama.cpp)`,
          detail: data.reachable ? `Online · ${data.latencyMs}ms` : 'Offline (sim)',
          ok: Boolean(data.reachable),
        });
      } catch {
        rows.push({ label: `${c.name} (llama.cpp)`, detail: 'Offline (sim)', ok: false });
      }
    }
    resetKokoroAvailabilityCache();
    const kokoroEp = characters.find((c) => c.voice.engine === 'kokoro' && c.voice.kokoroEndpoint)?.voice.kokoroEndpoint
      || services.kokoroEndpoint
      || 'http://127.0.0.1:8880';
    const kokoroOk = await probeKokoroAvailability(kokoroEp);
    rows.push({
      label: 'Kokoro TTS (/api/audio/kokoro)',
      detail: kokoroOk ? 'Online (Web Audio)' : 'Offline (browser fallback cached)',
      ok: kokoroOk,
    });
    setKokoroStatusNote(kokoroOk ? `Kokoro online at ${kokoroEp}` : 'Kokoro offline — using browser speech fallback until rechecked.');

    setProbeRows(rows);
    setProbing(false);
  };

  const recheckKokoroOnly = async () => {
    resetKokoroAvailabilityCache();
    const kokoroEp = characters.find((c) => c.voice.engine === 'kokoro' && c.voice.kokoroEndpoint)?.voice.kokoroEndpoint
      || services.kokoroEndpoint
      || 'http://127.0.0.1:8880';
    setKokoroStatusNote('Checking Kokoro TTS…');
    const ok = await probeKokoroAvailability(kokoroEp);
    setKokoroStatusNote(ok ? `Kokoro online at ${kokoroEp}` : 'Kokoro offline — fallback cached (no repeated 503s).');
  };

  const downloadLaunchScript = () => {
    const script = generateLocalLaunchScript(characters, services);
    const blob = new Blob([script], { type: 'text/x-shellscript' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'launch-stage-local.sh';
    a.click();
    URL.revokeObjectURL(url);
  };

  const charById = new Map(characters.map((c) => [c.id, c]));
  const totalTokens = stageEvents.reduce((acc, ev) => acc + Math.max(4, Math.round(ev.text.length / 4)), 0);
  const visibleCount = stageWindows.filter((w) => !boundsMap[w.windowId]?.minimized).length;

  const getBlockingTiles = () =>
    stageWindows.map((win) => {
      const char = charById.get(win.characterId);
      return {
        windowId: win.windowId,
        role: (char?.role ?? 'friendbot') as 'director' | 'friendbot',
        name: char?.name ?? 'Agent',
      };
    });

  const applyRectMapWithSpatial = (
    rects: Record<string, { x: number; y: number; w: number; h: number; z: number }>,
    vp: { width: number; height: number },
  ) => {
    setBoundsMap((prev) => {
      const next = { ...prev };
      Object.entries(rects).forEach(([winId, r]) => {
        const existing = next[winId] ?? {
          x: r.x,
          y: r.y,
          w: r.w,
          h: r.h,
          z: r.z,
          minimized: false,
          maximized: false,
          ragOpen: false,
          settingsOpen: false,
        };
        next[winId] = { ...existing, x: r.x, y: r.y, w: r.w, h: r.h, z: r.z, minimized: false, maximized: false };
        const mix = computeSpatialMix({ x: r.x, y: r.y, w: r.w, h: r.h }, vp);
        updateAgentSpatialMix(winId, mix.pan, mix.gain);
      });
      return next;
    });
  };

  useEffect(() => {
    if (roomLayout === 'private') return;
    const raf = window.requestAnimationFrame(() => {
      const el = desktopRef.current;
      if (!el) return;
      el.scrollLeft = 0;
      const rect = el.getBoundingClientRect();
      if (rect.width < 120 || rect.height < 120) return;
      if (viewMode === 'stage') {
        const presetId =
          activeBlocking === 'gallery' ||
          activeBlocking === 'panel' ||
          activeBlocking === 'director-center' ||
          activeBlocking === 'one-on-one'
            ? activeBlocking
            : 'gallery';
        const layout = computeBlockingLayout(
          presetId,
          getBlockingTiles(),
          { width: rect.width, height: rect.height },
          focusedId,
        );
        applyRectMapWithSpatial(layout, { width: rect.width, height: rect.height });
      } else {
        const next = computeTiled(stageWindows, rect.width, rect.height);
        setBoundsMap((prev) => ({ ...prev, ...next }));
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, [roomLayout, viewMode]);

  const applyBlockingPreset = (preset: BlockingPresetId) => {
    const rect = desktopRef.current?.getBoundingClientRect();
    const captionReserve =
      viewMode === 'stage' && captionsEnabled && (liveCaption || pttActive || speechQueue.length > 0) ? 40 : 0;
    const vp = rect
      ? { width: rect.width, height: Math.max(320, rect.height - captionReserve) }
      : stageSize;
    const layout = computeBlockingLayout(preset, getBlockingTiles(), vp, focusedId);
    applyRectMapWithSpatial(layout, vp);
    setActiveBlocking(preset);
    setBlockingMenuOpen(false);
    recordSceneEvent({ type: 'blocking_change', preset });
  };

  const saveCustomBlockingPreset = () => {
    const rect = desktopRef.current?.getBoundingClientRect();
    const vp = rect ? { width: rect.width, height: rect.height } : stageSize;
    const label = customPresetName.trim() || `Custom ${customPresets.length + 1}`;
    const slots = normalizeTileBounds(
      boundsMap,
      vp,
      stageWindows.map((w) => w.windowId),
    );
    const created: CustomBlockingPreset = {
      id: `custom-${Date.now().toString(36)}`,
      name: label,
      createdAt: Date.now(),
      slots,
    };
    setCustomPresets((prev) => [...prev, created]);
    setActiveBlocking(created.id);
    setCustomPresetName('');
  };

  const applyCustomPreset = (preset: CustomBlockingPreset) => {
    const rect = desktopRef.current?.getBoundingClientRect();
    const vp = rect ? { width: rect.width, height: rect.height } : stageSize;
    const layout = denormalizeCustomPreset(preset, getBlockingTiles(), vp);
    applyRectMapWithSpatial(layout, vp);
    setActiveBlocking(preset.id);
    setBlockingMenuOpen(false);
  };

  const deleteCustomPreset = (presetId: string) => {
    setCustomPresets((prev) => prev.filter((p) => p.id !== presetId));
    if (activeBlocking === presetId) setActiveBlocking('gallery');
  };

  const getSpatialForWindow = (windowId: string, idx = 0): SpatialMix => {
    const b = boundsMap[windowId] ?? {
      x: 92 + (idx % 2) * 480,
      y: 16 + Math.floor(idx / 2) * 290,
      w: 440,
      h: 270,
    };
    return computeSpatialMix({ x: b.x, y: b.y, w: b.w, h: b.h }, stageSize);
  };

  const clearQueueAndStop = () => {
    queueGenRef.current += 1;
    queueRunningRef.current = false;
    speechQueueRef.current = [];
    setSpeechQueue([]);
    onStopAllSpeech();
    setLiveCaption(null);
  };

  const pumpSpeechQueue = async (gen: number) => {
    if (queueRunningRef.current) return;
    queueRunningRef.current = true;
    try {
      while (gen === queueGenRef.current && speechQueueRef.current.length > 0) {
        const { next, rest } = dequeueNextSpeaker(speechQueueRef.current);
        if (!next) break;
        speechQueueRef.current = rest;
        setSpeechQueue(rest);

        const win = stageWindows.find((w) => w.windowId === next.windowId);
        const char = win ? charById.get(win.characterId) : null;
        if (!win || !char || win.muted) continue;

        setLiveCaption({
          windowId: win.windowId,
          speakerName: char.name,
          role: char.role,
          accentHex: char.appearance.habitat?.accentHex ?? osTheme.accent,
          text: next.text,
          updatedAt: Date.now(),
        });

        await onSpeak(win.windowId, next.text, false, { pan: next.pan, gain: next.gain });
      }
    } finally {
      if (gen === queueGenRef.current) {
        queueRunningRef.current = false;
      }
    }
  };

  const triggerStageLine = (
    win: WindowRuntime,
    char: RigForgeCharacter,
    text: string,
    spatial: SpatialMix,
  ) => {
    if (win.muted) return;
    const item: SpeechQueueItem = {
      windowId: win.windowId,
      name: char.name,
      role: char.role,
      text,
      pan: spatial.pan,
      gain: spatial.gain,
      enqueuedAt: Date.now(),
    };

    if (turnMode === 'queue') {
      const alreadySpeaking = stageWindows.some((w) => w.speaking && !w.muted);
      if (queueRunningRef.current || alreadySpeaking) {
        const nextQueue = enqueueSpeaker(speechQueueRef.current, item);
        speechQueueRef.current = nextQueue;
        setSpeechQueue(nextQueue);
        if (!queueRunningRef.current) {
          void pumpSpeechQueue(queueGenRef.current);
        }
        return;
      }
      queueGenRef.current += 1;
      speechQueueRef.current = [item];
      setSpeechQueue([item]);
      void pumpSpeechQueue(queueGenRef.current);
      return;
    }

    setLiveCaption({
      windowId: win.windowId,
      speakerName: char.name,
      role: char.role,
      accentHex: char.appearance.habitat?.accentHex ?? osTheme.accent,
      text,
      updatedAt: Date.now(),
    });
    recordSceneEvent({
      type: 'speech',
      windowId: win.windowId,
      speakerName: char.name,
      role: char.role,
      text,
    });
    void onSpeak(win.windowId, text, true, { pan: spatial.pan, gain: spatial.gain });
  };

  const triggerStageBatchSpeech = (
    items?: Array<{ windowId: string; name: string; role: 'director' | 'friendbot'; text: string }>,
  ) => {
    const candidates: SpeechQueueItem[] = (
      items
        ? items
        : stageWindows.map((win) => {
            const char = charById.get(win.characterId);
            const latest = [...stageEvents]
              .reverse()
              .find((ev) => ev.kind === 'agent_output' && ev.sourceWindowId === win.windowId);
            return {
              windowId: win.windowId,
              name: char?.name ?? 'Agent',
              role: char?.role ?? 'friendbot',
              text: latest?.text || char?.appearance.idleMood || 'Standing by.',
            };
          })
    )
      .filter((entry) => {
        const win = stageWindows.find((w) => w.windowId === entry.windowId);
        return Boolean(win && !win.muted);
      })
      .map((entry, idx) => {
        const mix = getSpatialForWindow(entry.windowId, idx);
        return {
          windowId: entry.windowId,
          name: entry.name,
          role: entry.role,
          text: entry.text,
          pan: mix.pan,
          gain: mix.gain,
          enqueuedAt: Date.now(),
        };
      });

    if (candidates.length === 0) return;

    if (turnMode === 'queue') {
      const ordered = buildOrderedSpeechQueue(candidates);
      queueGenRef.current += 1;
      queueRunningRef.current = false;
      onStopAllSpeech();
      speechQueueRef.current = ordered;
      setSpeechQueue(ordered);
      void pumpSpeechQueue(queueGenRef.current);
      return;
    }

    const spatialMap: Record<string, { pan: number; gain: number }> = {};
    candidates.forEach((c) => {
      spatialMap[c.windowId] = { pan: c.pan, gain: c.gain };
    });
    const lead = candidates.find((c) => c.role === 'director') ?? candidates[0];
    const leadWin = stageWindows.find((w) => w.windowId === lead.windowId);
    const leadChar = leadWin ? charById.get(leadWin.characterId) : null;
    setLiveCaption({
      windowId: lead.windowId,
      speakerName: lead.name,
      role: lead.role,
      accentHex: leadChar?.appearance.habitat?.accentHex ?? osTheme.accent,
      text: lead.text,
      updatedAt: Date.now(),
    });
    recordSceneEvent({
      type: 'speech',
      windowId: lead.windowId,
      speakerName: lead.name,
      role: lead.role,
      text: lead.text,
    });
    if (items) {
      candidates.forEach((c) => {
        void onSpeak(c.windowId, c.text, true, { pan: c.pan, gain: c.gain });
      });
    } else {
      onSpeakAll(spatialMap);
    }
  };

  const handleStageBroadcastSubmit = async (
    text: string,
    mode: 'broadcast' | 'prompt',
    target: 'all' | string,
  ) => {
    const clean = text.trim();
    if (!clean || isDispatching) return;
    setPttNotice(null);
    setStageBroadcastDraft('');
    setStageBroadcastOpen(false);
    setLiveCaption({
      windowId: 'user',
      speakerName: mode === 'broadcast' ? 'Director Cue' : 'You',
      role: 'user',
      accentHex: osTheme.accent,
      text: clean,
      updatedAt: Date.now(),
    });
    recordSceneEvent({ type: 'broadcast', text: clean });
    const replies = await onDispatchPrompt(clean, mode, target, 'stage');
    if (viewMode === 'stage' && replies.length > 0) {
      triggerStageBatchSpeech(replies);
    }
  };

  const stopPtt = () => {
    const ctrl = pttCtrlRef.current;
    pttCtrlRef.current = null;
    setPttActive(false);
    if (ctrl) {
      ctrl.stop();
    }
  };

  const startPtt = () => {
    if (pttActive || viewMode !== 'stage') return;
    setPttNotice(null);
    pttTranscriptRef.current = '';
    setPttActive(true);
    setLiveCaption({
      windowId: 'user',
      speakerName: 'You',
      role: 'user',
      accentHex: '#ef4444',
      text: 'Listening… release Space or click Talk to send.',
      isInterim: true,
      updatedAt: Date.now(),
    });

    const ctrl = startLocalDictation({
      interimResults: true,
      continuous: true,
      onInterim: (interimText) => {
        pttTranscriptRef.current = interimText;
        setLiveCaption({
          windowId: 'user',
          speakerName: 'You',
          role: 'user',
          accentHex: '#ef4444',
          text: interimText,
          isInterim: true,
          updatedAt: Date.now(),
        });
      },
      onTranscript: (finalText) => {
        const clean = finalText.trim();
        pttTranscriptRef.current = '';
        if (clean) {
          void handleStageBroadcastSubmit(clean, 'prompt', stageBroadcastTarget);
        }
      },
      onError: (msg) => {
        setPttActive(false);
        pttCtrlRef.current = null;
        setLiveCaption(null);
        setPttNotice(msg);
        setStageBroadcastOpen(true);
      },
      onEnd: () => {
        setPttActive(false);
        pttCtrlRef.current = null;
      },
    });

    if (ctrl) {
      pttCtrlRef.current = ctrl;
    } else {
      setPttActive(false);
    }
  };

  // Global Space key Push-to-Talk in Stage Mode
  useEffect(() => {
    if (viewMode !== 'stage') return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || e.repeat) return;
      const target = e.target as HTMLElement | null;
      if (
        !shouldHandleStageSpaceKey(
          target?.tagName,
          Boolean(target?.isContentEditable),
          e.ctrlKey || e.metaKey || e.altKey,
          menuOpen || customBgOpen || blockingMenuOpen,
        )
      ) {
        return;
      }
      e.preventDefault();
      if (!pttActive) {
        startPtt();
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if (e.code !== 'Space') return;
      if (pttActive) {
        e.preventDefault();
        stopPtt();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
    };
  });

  // Stop PTT cleanly when exiting Stage View
  useEffect(() => {
    if (viewMode !== 'stage' && pttCtrlRef.current) {
      stopPtt();
    }
  }, [viewMode]);

  const isRetro = osTheme.style === 'retro';
  const isGlass = osTheme.style === 'glass';
  const isTerminal = osTheme.style === 'terminal';

  const getWindowClass = (isFocused: boolean) => {
    if (isRetro) {
      return themeMode === 'light'
        ? `rounded-none border-2 border-t-white border-l-white border-r-[#404040] border-b-[#404040] bg-[#c0c0c0] text-black shadow-[2px_2px_0_rgba(0,0,0,0.55)]`
        : `rounded-none border-2 border-t-slate-400 border-l-slate-400 border-r-black border-b-black bg-[#1e242c] text-slate-100 shadow-[2px_2px_0_rgba(0,0,0,0.7)]`;
    }
    if (isTerminal) {
      return `rounded-[2px] border font-mono ${isFocused ? 'border-emerald-400' : 'border-emerald-500/40'} bg-[#06100a] text-emerald-100`;
    }
    if (isGlass) {
      return `rounded-xl border backdrop-blur-xl ${
        isFocused ? 'border-slate-300/60 dark:border-slate-500/70' : 'border-slate-300/35 dark:border-slate-700/70'
      } bg-white/80 dark:bg-[#131a24]/82 shadow-2xl`;
    }
    return `rounded-lg border ${
      isFocused ? 'border-blue-500/70' : 'border-slate-300 dark:border-slate-800'
    } bg-white dark:bg-[#161b22] shadow-lg`;
  };

  // Sync live Main Stage snapshot for the offscreen Canvas WebM compositor (never includes Private Crew)
  {
    const dirWin = stageWindows.find((w) => charById.get(w.characterId)?.role === 'director');
    const speakingIds = stageWindows.filter((w) => w.speaking && !w.muted).map((w) => w.windowId);
    const activeSpot = resolveSpotlightWindowId({
      enabled: spotlightEnabled,
      pinnedWindowId: pinnedSpotlightId,
      speakingWindowIds: speakingIds,
      directorWindowId: dirWin?.windowId ?? null,
    });
    canvasFrameStateRef.current = {
      stageBg,
      stageCustomBg,
      viewportW: Math.max(320, stageSize.width || 1020),
      viewportH: Math.max(240, stageSize.height || 640),
      tiles: stageWindows.map((w, idx) => {
        const c = charById.get(w.characterId);
        const b = boundsMap[w.windowId] ?? {
          x: 92 + (idx % 2) * 440,
          y: 16 + Math.floor(idx / 2) * 280,
          w: 400,
          h: 260,
        };
        const amp = w.speaking && !w.muted ? getAgentAmplitude(w.windowId) : 0;
        return {
          windowId: w.windowId,
          name: c?.name ?? 'Agent',
          roleLabel: `${c?.role === 'director' ? 'Director' : 'Friendbot'} · ${c?.model.modelClass ?? ''}`,
          avatarUrl: c?.appearance.avatarUrl ?? '',
          accentHex: c?.appearance.habitat?.accentHex ?? '#60a5fa',
          bgHex: '#0f172a',
          x: b.x,
          y: b.y,
          w: b.w,
          h: b.h,
          speaking: w.speaking && !w.muted,
          camera: getTileCameraState(w.windowId, activeSpot),
          mouthOpen: w.speaking && !w.muted ? Math.max(0.22, Math.min(1, 0.35 + amp * 1.1)) : 0.08,
          idleAnimation: c?.appearance.idleAnimation ?? 'breathing',
          earStyle: c?.appearance.skeleton?.earStyle ?? 'none',
          tailStyle: c?.appearance.skeleton?.tailStyle ?? 'none',
          habitatLabel: c?.appearance.habitat?.label ?? '',
        };
      }),
      caption:
        captionsEnabled && liveCaption
          ? {
              speaker: liveCaption.speakerName,
              text: liveCaption.text,
              accentHex: liveCaption.accentHex,
            }
          : null,
    };
  }

  return (
    <div
      data-os-style={osTheme.style}
      className="relative flex h-[calc(100vh-3.5rem)] w-full flex-col overflow-hidden"
      style={{ '--os-accent': osTheme.accent } as React.CSSProperties}
    >
      {/* Slim Room Channel Switcher Bar (keeps Stage Mode taskbar exact-fit) */}
      <div
        data-testid="room-switcher-bar"
        className="flex h-8 shrink-0 items-center justify-between gap-2 border-b border-slate-300 bg-slate-100/95 px-2.5 text-[11px] dark:border-slate-800 dark:bg-[#090d14]"
      >
        <div className="flex items-center gap-1">
          {([
            { id: 'stage', label: `Main Stage (${roomCounts.stage})` },
            { id: 'split', label: 'Split' },
            { id: 'private', label: `Private (${roomCounts.private})` },
          ] as const).map((item) => {
            const active = roomLayout === item.id;
            return (
              <button
                key={item.id}
                type="button"
                data-testid={`room-mode-${item.id}`}
                aria-pressed={active}
                onClick={() => setRoomLayout(item.id)}
                className={`inline-flex h-6 items-center gap-1 rounded px-2 font-semibold transition-colors ${
                  active
                    ? item.id === 'private'
                      ? 'bg-amber-600 text-white'
                      : 'bg-slate-900 text-white dark:bg-blue-600'
                    : 'text-slate-600 hover:bg-slate-200 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200'
                }`}
              >
                {item.id === 'split' && <Columns2 className="h-3 w-3" aria-hidden="true" />}
                {item.label}
              </button>
            );
          })}
          {roomLayout === 'split' && (
            <span className="ml-1 hidden font-mono text-[10px] text-slate-500 sm:inline">
              {Math.round(splitRatio * 100)}/{Math.round((1 - splitRatio) * 100)}
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          {isRecordingWebm && (
            <button
              type="button"
              data-testid="room-bar-webm-stop"
              onClick={() => void stopWebmRecording()}
              className="inline-flex h-6 items-center gap-1 rounded border border-rose-500/60 bg-rose-500/20 px-2 font-mono text-[10px] font-semibold text-rose-600 hover:bg-rose-500/30 dark:text-rose-300"
            >
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-rose-500" aria-hidden="true" />
              WEBM {formatSceneTime(webmElapsedMs)} · Stop
            </button>
          )}
          {(roomLayout === 'split' || roomCounts.private > 0) && (
            <button
              type="button"
              data-testid="stage-bus-mute-btn"
              aria-pressed={stageBusMuted}
              onClick={() => setStageBusMuted((m) => !m)}
              title={stageBusMuted ? 'Unmute Main Stage audio bus' : 'Mute Main Stage audio bus'}
              className={`inline-flex h-6 items-center gap-1 rounded border px-2 text-[10px] font-medium transition-colors ${
                stageBusMuted
                  ? 'border-rose-500/50 bg-rose-500/15 text-rose-600 dark:text-rose-300'
                  : 'border-slate-300 bg-white text-slate-600 hover:text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:text-white'
              }`}
            >
              {stageBusMuted ? <VolumeX className="h-3 w-3" /> : <Volume2 className="h-3 w-3" />}
              {stageBusMuted ? 'Stage Muted' : 'Stage Bus'}
            </button>
          )}
        </div>
      </div>

      {/* Dual-Room Workspace Container */}
      <div
        ref={splitContainerRef}
        className={`relative flex min-h-0 flex-1 overflow-hidden ${isResizingSplit ? 'select-none' : ''}`}
      >
      {/* Desktop Surface (Main Stage Channel) */}
      <div
        ref={desktopRef}
        data-testid="main-stage-room"
        onPointerDown={(e) => {
          if (!(e.target as HTMLElement).closest('[data-command-menu]') && !(e.target as HTMLElement).closest('[data-start-btn]')) {
            setMenuOpen(false);
          }
        }}
        style={{
          ...(roomLayout === 'split' ? { width: `${splitRatio * 100}%`, flexShrink: 0 } : undefined),
          ...(osTheme.bgImage
            ? { backgroundImage: `url("${osTheme.bgImage}")`, backgroundSize: 'cover', backgroundPosition: 'center' }
            : !isRetro && !isTerminal && themeMode === 'dark'
              ? {
                  backgroundImage:
                    'radial-gradient(circle at 18% 18%, rgba(59,130,246,0.14), transparent 45%), radial-gradient(circle at 82% 76%, rgba(16,185,129,0.08), transparent 40%)',
                }
              : undefined),
        }}
        className={`relative min-w-0 overflow-y-auto md:overflow-hidden ${
          roomLayout === 'private' ? 'hidden' : roomLayout === 'split' ? 'h-full' : 'flex-1'
        } ${
          isTerminal
            ? 'bg-[#040805]'
            : isRetro && themeMode === 'light'
              ? 'bg-[#008080]'
              : themeMode === 'dark'
                ? 'bg-[#0B0F14]'
                : 'bg-[#DCE6F2]'
        }`}
      >
        {/* Snap-to-grid subtle guide */}
        {osTheme.snapGrid && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0"
            style={{
              backgroundImage:
                'linear-gradient(to right, rgba(148,163,184,0.12) 1px, transparent 1px), linear-gradient(to bottom, rgba(148,163,184,0.12) 1px, transparent 1px)',
              backgroundSize: `${GRID_SIZE}px ${GRID_SIZE}px`,
            }}
          />
        )}

        {/* Left Desktop Shortcut Column (Desktop only, hidden in Stage Mode) */}
        <div
          className={
            viewMode === 'stage'
              ? 'hidden'
              : 'absolute left-3 top-3 z-[2] hidden flex-col gap-2 md:flex'
          }
        >
          {[
            { label: 'Command', icon: LayoutGrid, action: () => { setMenuTab('stage'); setMenuOpen(true); } },
            { label: 'Tile All', icon: Grid, action: tileAll },
            { label: 'Add Bot', icon: Plus, action: () => { setMenuTab('add'); setMenuOpen(true); } },
            { label: 'Themes', icon: Settings, action: () => { setMenuTab('themes'); setMenuOpen(true); } },
            { label: 'Standalone', icon: ExternalLink, action: () => window.location.assign('/desktop-os/index.html') },
          ].map((s) => {
            const Icon = s.icon;
            return (
              <button
                key={s.label}
                type="button"
                onClick={s.action}
                className={`flex w-[68px] flex-col items-center gap-1 rounded-md px-1 py-2 text-[11px] font-medium transition-colors hover:bg-white/20 ${
                  isRetro && themeMode === 'light'
                    ? 'text-white'
                    : isTerminal
                      ? 'text-emerald-200'
                      : 'text-slate-900 dark:text-slate-100'
                }`}
              >
                <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-400/35 bg-white/75 text-slate-800 backdrop-blur-sm dark:border-slate-600/50 dark:bg-slate-900/75 dark:text-slate-100">
                  <Icon className="h-4 w-4" aria-hidden="true" />
                </span>
                <span className="truncate drop-shadow-xs">{s.label}</span>
              </button>
            );
          })}
        </div>

        {/* Floating Broadcast Cue Banner */}
        {activeBroadcast && (
          <div className="sticky top-2 z-[600] mx-auto mt-2 flex w-[min(640px,calc(100%-24px))] items-center justify-between gap-3 rounded-lg border border-blue-500/60 bg-slate-950/88 px-3.5 py-2 text-xs text-slate-100 backdrop-blur-md">
            <p className="truncate">
              <strong className="font-semibold text-blue-400">Director Broadcast:</strong> {activeBroadcast}
            </p>
            <button
              type="button"
              onClick={onClearBroadcast}
              className="shrink-0 rounded px-2 py-0.5 text-[11px] font-medium text-slate-200 hover:bg-white/15"
            >
              Clear
            </button>
          </div>
        )}

        {/* Windows Canvas (Text Mode) */}
        <div
          className={
            viewMode === 'stage'
              ? 'hidden pointer-events-none'
              : 'relative flex flex-col gap-3 p-3 pb-16 transition-opacity duration-200 md:block md:h-full md:p-0 opacity-100'
          }
        >
          {stageWindows.map((win) => {
            const char = charById.get(win.characterId);
            const b = boundsMap[win.windowId];
            if (!char || !b || b.minimized) return null;

            const isFocused = focusedId === win.windowId;
            const winEvents = stageEvents.filter(
              (ev) =>
                ev.kind === 'director_broadcast' ||
                (ev.kind === 'user_prompt' && (ev.target === 'all' || ev.target === win.windowId)) ||
                (ev.kind === 'agent_output' && ev.sourceWindowId === win.windowId),
            );

            return (
              <section
                key={win.windowId}
                data-testid={`os-window-${char.id}`}
                aria-label={`${char.name} window`}
                onPointerDown={() => bringToFront(win.windowId)}
                className={`flex flex-col overflow-hidden md:absolute ${getWindowClass(isFocused)} ${
                  b.maximized ? 'md:!inset-0 md:!h-full md:!w-full md:!rounded-none' : 'min-h-[300px] md:min-h-[220px]'
                }`}
                style={{
                  left: b.maximized ? 0 : `${b.x}px`,
                  top: b.maximized ? 0 : `${b.y}px`,
                  width: b.maximized ? '100%' : `${b.w}px`,
                  height: b.maximized ? '100%' : `${b.h}px`,
                  zIndex: b.z,
                  borderColor: isFocused && !isRetro ? osTheme.accent : undefined,
                }}
              >
                {/* Draggable Window Titlebar */}
                <div
                  onPointerDown={(e) => startDrag(e, win.windowId)}
                  className={`flex h-9 shrink-0 cursor-move select-none items-center justify-between gap-2 px-2.5 ${
                    isRetro
                      ? 'text-white'
                      : isTerminal
                        ? 'border-b border-emerald-500/35 bg-[#0a1910]'
                        : 'border-b border-slate-200/80 bg-slate-100/90 dark:border-slate-700/70 dark:bg-slate-900/90'
                  }`}
                  style={isRetro ? { backgroundColor: osTheme.accent } : undefined}
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <AgentAvatar
                      src={char.appearance.avatarUrl}
                      name={char.name}
                      silhouette={char.appearance.silhouette}
                      accentTone={char.appearance.accentTone}
                      speaking={win.speaking}
                      size="sm"
                    />
                    <span className="truncate text-xs font-semibold">{char.name}</span>
                    <span className={`hidden shrink-0 text-[10px] sm:inline ${isRetro ? 'text-white/85' : 'text-slate-500 dark:text-slate-400'}`}>
                      {char.role === 'director' ? 'Director' : char.model.modelClass}
                    </span>
                  </div>

                  <div className="flex shrink-0 items-center gap-0.5">
                    <button
                      type="button"
                      data-testid={`move-to-private-${char.name.toLowerCase()}`}
                      onClick={() => onMoveWindowToRoom(win.windowId, 'private')}
                      title={`Move ${char.name} to Private Crew`}
                      aria-label={`Move ${char.name} to Private Crew`}
                      className="flex h-6 w-6 items-center justify-center rounded text-amber-500 hover:bg-amber-500/15"
                    >
                      <ArrowRightToLine className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onToggleMute(win.windowId)}
                      aria-label={win.muted ? `Unmute ${char.name}` : `Mute ${char.name}`}
                      className="flex h-6 w-6 items-center justify-center rounded hover:bg-black/10 dark:hover:bg-white/10"
                    >
                      {win.muted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => updateBoundFlag(win.windowId, { settingsOpen: !b.settingsOpen })}
                      aria-label={`Settings for ${char.name}`}
                      className="flex h-6 w-6 items-center justify-center rounded hover:bg-black/10 dark:hover:bg-white/10"
                    >
                      <Settings className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => updateBoundFlag(win.windowId, { minimized: true })}
                      aria-label={`Minimize ${char.name}`}
                      className="hidden h-6 w-6 items-center justify-center rounded hover:bg-black/10 md:flex dark:hover:bg-white/10"
                    >
                      <Minus className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => updateBoundFlag(win.windowId, { maximized: !b.maximized })}
                      aria-label={b.maximized ? `Restore ${char.name}` : `Maximize ${char.name}`}
                      className="hidden h-6 w-6 items-center justify-center rounded hover:bg-black/10 md:flex dark:hover:bg-white/10"
                    >
                      <Square className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onRemoveWindow(win.windowId)}
                      aria-label={`Close ${char.name}`}
                      className="flex h-6 w-6 items-center justify-center rounded hover:bg-rose-500/25 hover:text-rose-400"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {/* Per-Window Settings Gear Drawer */}
                {b.settingsOpen && (
                  <div className="grid grid-cols-1 gap-2 border-b border-slate-200 bg-slate-50 px-3 py-2.5 text-[11px] dark:border-slate-800 dark:bg-slate-900">
                    <div className="flex items-center gap-2">
                      <label className="w-16 shrink-0 text-slate-500">Backend</label>
                      <select
                        value={char.model.engine}
                        onChange={(e) =>
                          onUpdateCharacter({
                            ...char,
                            model: { ...char.model, engine: e.target.value as 'local-sim' | 'llama.cpp' },
                          })
                        }
                        className="flex-1 rounded border border-slate-300 bg-white px-2 py-1 font-mono text-[11px] dark:border-slate-700 dark:bg-slate-950"
                      >
                        <option value="local-sim">local-sim</option>
                        <option value="llama.cpp">llama.cpp</option>
                      </select>
                    </div>
                    <div className="flex items-center gap-2">
                      <label className="w-16 shrink-0 text-slate-500">Endpoint</label>
                      <input
                        type="url"
                        value={char.model.endpointUrl}
                        onChange={(e) =>
                          onUpdateCharacter({ ...char, model: { ...char.model, endpointUrl: e.target.value } })
                        }
                        className="flex-1 rounded border border-slate-300 bg-white px-2 py-1 font-mono text-[11px] dark:border-slate-700 dark:bg-slate-950"
                      />
                    </div>
                  </div>
                )}

                {/* Meta & Expandable RAG Context Toggle */}
                <div
                  className={`flex shrink-0 items-center justify-between gap-2 border-b px-3 py-1 text-[10.5px] ${
                    isRetro && themeMode === 'light'
                      ? 'border-[#808080] bg-[#d4d0c8] text-neutral-800'
                      : isTerminal
                        ? 'border-emerald-500/25 bg-[#040c07] text-emerald-300/80'
                        : 'border-slate-200/70 text-slate-500 dark:border-slate-800/80 dark:text-slate-400'
                  }`}
                >
                  <span className="truncate font-mono">
                    {win.busy ? 'Generating...' : `${char.model.engine} · ${char.title}`}
                  </span>
                  <button
                    type="button"
                    onClick={() => updateBoundFlag(win.windowId, { ragOpen: !b.ragOpen })}
                    className="inline-flex shrink-0 items-center gap-0.5 font-semibold"
                    style={{ color: osTheme.accent }}
                  >
                    RAG ({char.knowledgeBase.length})
                    {b.ragOpen ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                  </button>
                </div>

                {b.ragOpen && (
                  <div className="max-h-28 shrink-0 overflow-y-auto border-b border-slate-200/70 bg-slate-50/90 px-3 py-2 text-[11px] dark:border-slate-800 dark:bg-slate-950/70">
                    {char.knowledgeBase.map((entry) => (
                      <div key={entry.id} className="mb-1.5 border-b border-dashed border-slate-200 pb-1.5 last:mb-0 last:border-b-0 last:pb-0 dark:border-slate-800">
                        <p className="font-semibold">{entry.title}</p>
                        <p className="text-slate-500 dark:text-slate-400">{entry.content}</p>
                      </div>
                    ))}
                  </div>
                )}

                {/* Chat Viewport */}
                <div className="flex flex-1 flex-col gap-2 overflow-y-auto p-3">
                  {winEvents.length === 0 ? (
                    <div
                      className={`rounded-lg border border-dashed p-2.5 text-xs ${
                        isRetro && themeMode === 'light'
                          ? 'rounded-none border-[#606060] bg-white text-neutral-800'
                          : isTerminal
                            ? 'rounded-[2px] border-emerald-500/40 bg-[#040a06] text-emerald-200/85'
                            : 'border-slate-300/80 text-slate-500 dark:border-slate-700/80 dark:text-slate-400'
                      }`}
                    >
                      {char.appearance.idleMood}. Send a message below or open Command to broadcast across the stage.
                    </div>
                  ) : (
                    winEvents.slice(-8).map((ev) => {
                      const isUser = ev.kind === 'user_prompt';
                      const isCue = ev.kind === 'director_broadcast';
                      return (
                        <div
                          key={ev.id}
                          className={`rounded-lg border px-2.5 py-2 text-xs leading-relaxed ${
                            isUser
                              ? 'ml-auto max-w-[88%] border-blue-500/40 bg-blue-500/12'
                              : isCue
                                ? 'border-dashed border-amber-500/50 bg-amber-500/10'
                                : 'border-slate-200/80 bg-slate-100/75 dark:border-slate-700/60 dark:bg-slate-900/70'
                          }`}
                        >
                          <div className="mb-0.5 flex items-center justify-between gap-2 text-[10px] text-slate-500 dark:text-slate-400">
                            <span className="font-semibold">{ev.sourceName}</span>
                            {ev.kind === 'agent_output' && (
                              <button
                                type="button"
                                disabled={win.muted}
                                onClick={() => onSpeak(win.windowId, ev.text)}
                                className="font-medium hover:underline disabled:opacity-40"
                                style={{ color: osTheme.accent }}
                              >
                                Speak
                              </button>
                            )}
                          </div>
                          <p>{ev.text}</p>
                        </div>
                      );
                    })
                  )}
                </div>

                {/* Input Field with Voice / Text Toggle */}
                <form
                  onSubmit={(e) => handleWindowSend(e, win.windowId)}
                  className="flex shrink-0 items-center gap-1.5 border-t border-slate-200/80 bg-slate-100/70 p-2 dark:border-slate-800 dark:bg-slate-900/80"
                >
                  <input
                    type="text"
                    value={drafts[win.windowId] ?? ''}
                    onChange={(e) => setDrafts((prev) => ({ ...prev, [win.windowId]: e.target.value }))}
                    placeholder={`Message ${char.name}...`}
                    aria-label={`Message ${char.name}`}
                    className="min-w-0 flex-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                  <button
                    type="button"
                    onClick={() => handleVoiceToggle(win.windowId)}
                    aria-label={`Voice input for ${char.name}`}
                    className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md border transition-colors ${
                      dictatingWinId === win.windowId
                        ? 'border-rose-500 bg-rose-500/20 text-rose-400'
                        : 'border-slate-300 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300'
                    }`}
                  >
                    {dictatingWinId === win.windowId ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
                  </button>
                  <button
                    type="submit"
                    disabled={isDispatching}
                    aria-label={`Send to ${char.name}`}
                    className="flex h-7 shrink-0 items-center gap-1 rounded-md px-2.5 text-xs font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-45"
                    style={{ backgroundColor: osTheme.accent }}
                  >
                    <Send className="h-3 w-3" />
                  </button>
                </form>

                {/* Resize Handle */}
                {!b.maximized && (
                  <div
                    onPointerDown={(e) => startResize(e, win.windowId)}
                    aria-hidden="true"
                    className="absolute bottom-0 right-0 hidden h-3.5 w-3.5 cursor-nwse-resize md:block"
                    style={{
                      background:
                        'linear-gradient(135deg, transparent 52%, rgba(148,163,184,0.55) 52%, rgba(148,163,184,0.55) 66%, transparent 66%, transparent 80%, rgba(148,163,184,0.55) 80%)',
                    }}
                  />
                )}
              </section>
            );
          })}
        </div>

        {/* Full-Viewport Stage Mode Overlay (inherits window arrangement) */}
        {viewMode === 'stage' && (
          <div
            data-testid="stage-mode-overlay"
            data-stage-bg={stageBg}
            role="region"
            aria-label="Stage View Avatar Gallery"
            className="anim-stage-enter absolute inset-0 z-[700] flex flex-col overflow-hidden"
            style={getStageBackgroundStyle(stageBg, stageCustomBg)}
          >
            {/* Docked Top Stage Broadcast Composer (auto-closes on submit, never covers portraits) */}
            {stageBroadcastOpen && (
              <div
                data-testid="stage-broadcast-bar"
                role="region"
                aria-label="Stage broadcast composer"
                className="relative z-[940] shrink-0 border-b border-slate-700/80 bg-slate-950/95 px-3 py-2 text-xs text-slate-100 backdrop-blur-xl sm:px-4"
              >
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleStageBroadcastSubmit(
                      stageBroadcastDraft,
                      'broadcast',
                      stageBroadcastTarget,
                    );
                  }}
                  className="mx-auto flex max-w-[780px] flex-wrap items-center gap-2 sm:flex-nowrap"
                >
                  <select
                    aria-label="Broadcast target"
                    value={stageBroadcastTarget}
                    onChange={(e) => setStageBroadcastTarget(e.target.value)}
                    className="h-8 rounded-lg border border-slate-700 bg-slate-900 px-2 text-[11px] text-slate-100"
                  >
                    <option value="all">All Agents</option>
                    {stageWindows.map((w) => {
                      const c = charById.get(w.characterId);
                      return c ? (
                        <option key={w.windowId} value={w.windowId}>
                          {c.name}
                        </option>
                      ) : null;
                    })}
                  </select>
                  <input
                    type="text"
                    value={stageBroadcastDraft}
                    onChange={(e) => setStageBroadcastDraft(e.target.value)}
                    placeholder="Send a live cue or question to the stage…"
                    aria-label="Stage broadcast message"
                    autoFocus
                    className="h-8 min-w-[160px] flex-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 text-xs text-slate-100 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={isDispatching || !stageBroadcastDraft.trim()}
                    className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg bg-blue-600 px-3 text-[11px] font-semibold text-white hover:bg-blue-500 disabled:opacity-45"
                  >
                    <Radio className="h-3.5 w-3.5" aria-hidden="true" />
                    Broadcast
                  </button>
                  <button
                    type="button"
                    disabled={isDispatching || !stageBroadcastDraft.trim()}
                    onClick={() =>
                      void handleStageBroadcastSubmit(
                        stageBroadcastDraft,
                        'prompt',
                        stageBroadcastTarget,
                      )
                    }
                    className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 text-[11px] font-medium text-slate-200 hover:bg-slate-800 disabled:opacity-45"
                  >
                    <Send className="h-3 w-3" aria-hidden="true" />
                    Ask
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setStageBroadcastOpen(false);
                      setPttNotice(null);
                    }}
                    aria-label="Close broadcast bar"
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-white"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </form>
                {pttNotice && (
                  <p className="mx-auto mt-1.5 max-w-[780px] text-[11px] text-amber-300" role="status">
                    {pttNotice}
                  </p>
                )}
              </div>
            )}

            {/* Main Stage Avatar Grid Area */}
            <div className="relative min-h-0 flex-1 overflow-y-auto md:overflow-hidden">
              {stageWindows.length === 0 ? (
                <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center text-slate-300">
                  <p className="text-sm font-medium">No agents currently on Main Stage.</p>
                  <button
                    type="button"
                    onClick={() => setViewMode('text')}
                    className="rounded-lg border border-slate-600 bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800"
                  >
                    Return to Text View
                  </button>
                </div>
              ) : (
                <div className="relative flex flex-col gap-3 p-3 pb-16 md:block md:h-full md:px-0 md:pb-2 md:pt-1">
                  {(() => {
                    const directorWin = stageWindows.find((w) => charById.get(w.characterId)?.role === 'director');
                    const speakingIds = stageWindows.filter((w) => w.speaking && !w.muted).map((w) => w.windowId);
                    const directorSpeaking =
                      duckingEnabled &&
                      stageWindows.some((w) => {
                        const c = charById.get(w.characterId);
                        return c?.role === 'director' && w.speaking && !w.muted;
                      });
                    const activeSpotlightId = resolveSpotlightWindowId({
                      enabled: spotlightEnabled,
                      pinnedWindowId: pinnedSpotlightId,
                      speakingWindowIds: speakingIds,
                      directorWindowId: directorWin?.windowId ?? null,
                    });

                    return stageWindows.map((win, idx) => {
                      const char = charById.get(win.characterId);
                      if (!char) return null;
                      const fallbackSlot = {
                        x: 92 + (idx % 2) * 480,
                        y: 16 + Math.floor(idx / 2) * 290,
                        w: 440,
                        h: 270,
                        z: 10 + idx,
                      };
                      const b = boundsMap[win.windowId] ?? fallbackSlot;
                      const spatialMix: SpatialMix = computeSpatialMix(
                        { x: b.x, y: b.y, w: b.w, h: b.h },
                        stageSize,
                      );
                      const isDucked =
                        directorSpeaking && char.role !== 'director' && win.speaking && !win.muted;
                      const cameraState = getTileCameraState(win.windowId, activeSpotlightId);
                      const latestSpeech = [...stageEvents]
                        .reverse()
                        .find((ev) => ev.kind === 'agent_output' && ev.sourceWindowId === win.windowId);

                      return (
                        <StageAvatarTile
                          key={win.windowId}
                          runtime={win}
                          character={char}
                          latestSpeechText={latestSpeech?.text || char.appearance.idleMood}
                          bounds={{ x: b.x, y: b.y, w: b.w, h: b.h, z: b.z }}
                          spatialMix={spatialMix}
                          spatialEnabled={spatialEnabled}
                          isDucked={isDucked}
                          queuePosition={getQueuePosition(speechQueue, win.windowId)}
                          cameraState={cameraState}
                          isPinnedSpotlight={pinnedSpotlightId === win.windowId}
                          isFocused={focusedId === win.windowId}
                          onFocus={() => bringToFront(win.windowId)}
                          onMoveToPrivate={() => onMoveWindowToRoom(win.windowId, 'private')}
                          onToggleSpotlight={() => {
                            const nextId = pinnedSpotlightId === win.windowId ? null : win.windowId;
                            setPinnedSpotlightId(nextId);
                            recordSceneEvent({ type: 'spotlight_change', spotlightWindowId: nextId });
                          }}
                          onStartDrag={(e) => startDrag(e, win.windowId, true)}
                          onStartResize={(e) => startResize(e, win.windowId, true)}
                          onToggleMute={() => onToggleMute(win.windowId)}
                          onSpeakSample={() =>
                            triggerStageLine(
                              win,
                              char,
                              latestSpeech?.text || char.appearance.idleMood,
                              spatialMix,
                            )
                          }
                        />
                      );
                    });
                  })()}
                </div>
              )}
            </div>

            {/* Docked Scene Recorder / Replay / WebM Transport Strip (independent of captions) */}
            {(isRecordingScene || replayScene || isRecordingWebm) && (
              <div
                data-testid="stage-scene-bar"
                role="region"
                aria-label="Scene recorder transport"
                className="relative z-[925] flex h-9 shrink-0 items-center justify-between gap-3 border-t border-slate-800 bg-slate-950/95 px-4 text-[11px] text-slate-100 backdrop-blur-xl"
              >
                {isRecordingScene ? (
                  <>
                    <div className="flex items-center gap-2 font-mono">
                      <span className="h-2 w-2 animate-pulse rounded-full bg-rose-500" aria-hidden="true" />
                      <span className="font-semibold text-rose-400">REC</span>
                      <span>{formatSceneTime(recElapsedMs)}</span>
                      <span className="text-slate-500">· {recEventCount} events</span>
                    </div>
                    <div className="flex items-center gap-2">
                      {isRecordingWebm && (
                        <button
                          type="button"
                          onClick={() => void stopWebmRecording()}
                          className="inline-flex items-center gap-1 rounded border border-rose-500/50 bg-rose-500/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-rose-200 hover:bg-rose-500/30"
                        >
                          WEBM {formatSceneTime(webmElapsedMs)} · Stop
                        </button>
                      )}
                      <button
                        type="button"
                        data-testid="stage-scene-stop-btn"
                        onClick={stopSceneRecording}
                        className="inline-flex items-center gap-1 rounded border border-rose-500/60 bg-rose-500/20 px-2.5 py-0.5 font-semibold text-rose-200 hover:bg-rose-500/30"
                      >
                        <Square className="h-2.5 w-2.5 fill-current" aria-hidden="true" />
                        Stop &amp; Save
                      </button>
                    </div>
                  </>
                ) : isRecordingWebm && !replayScene ? (
                  <>
                    <div className="flex items-center gap-2 font-mono">
                      <span className="h-2 w-2 animate-pulse rounded-full bg-rose-500" aria-hidden="true" />
                      <span className="font-semibold text-rose-400">WEBM REC</span>
                      <span>{formatSceneTime(webmElapsedMs)}</span>
                      <span className="text-slate-500">· {webmMode === 'canvas' ? 'Canvas' : 'Tab'}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => void stopWebmRecording()}
                      className="inline-flex items-center gap-1 rounded border border-rose-500/60 bg-rose-500/20 px-2.5 py-0.5 font-semibold text-rose-200 hover:bg-rose-500/30"
                    >
                      <Square className="h-2.5 w-2.5 fill-current" aria-hidden="true" />
                      Stop &amp; Download
                    </button>
                  </>
                ) : replayScene ? (
                  <>
                    <div className="flex min-w-0 items-center gap-2">
                      <button
                        type="button"
                        data-testid="replay-play-toggle"
                        aria-label={replayPlaying ? 'Pause replay' : 'Play replay'}
                        onClick={() => {
                          if (!replayPlaying && replayTimeMs >= replayScene.durationMs) {
                            scrubSceneReplay(0);
                          }
                          setReplayPlaying((p) => !p);
                        }}
                        className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded border border-blue-500/50 bg-blue-500/20 text-blue-200 hover:bg-blue-500/30"
                      >
                        {replayPlaying ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
                      </button>
                      <span className="truncate font-semibold text-slate-200">{replayScene.title}</span>
                      <button
                        type="button"
                        data-testid="replay-speed-toggle"
                        onClick={() => setReplaySpeed((s) => (s === 1 ? 2 : 1))}
                        className="shrink-0 rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-200 hover:border-slate-500"
                      >
                        {replaySpeed}×
                      </button>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={replayScene.durationMs}
                      step={10}
                      value={replayTimeMs}
                      onChange={(e) => scrubSceneReplay(Number(e.target.value))}
                      aria-label="Replay timeline scrubber"
                      className="h-1 flex-1 accent-blue-500"
                    />
                    <div className="flex shrink-0 items-center gap-2 font-mono text-[10px] text-slate-400">
                      <span>{formatSceneTime(replayTimeMs)} / {formatSceneTime(replayScene.durationMs)}</span>
                      <button
                        type="button"
                        onClick={stopSceneReplay}
                        aria-label="Close replay bar"
                        className="rounded p-0.5 text-slate-400 hover:bg-slate-800 hover:text-white"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </>
                ) : null}
              </div>
            )}

            {/* Docked Single-Line Live Captions Subtitle Strip (never covers tile buttons) */}
            {captionsEnabled &&
              (liveCaption || pttActive || speechQueue.length > 0) &&
              (() => {
                const activeCaption = liveCaption;
                const formatted = activeCaption
                  ? formatCaptionSubtitle(activeCaption, speechQueue.length)
                  : null;
                return (
                  <div
                    data-testid="stage-captions-bar"
                    role="status"
                    aria-live="polite"
                    className="relative z-[920] flex h-10 shrink-0 items-center justify-between gap-3 border-t border-slate-800 bg-slate-950/94 px-4 text-slate-100 backdrop-blur-xl"
                  >
                    <div className="min-w-0 flex-1 truncate">
                      {formatted ? (
                        <p className="truncate text-xs text-slate-100">
                          <span
                            className="mr-2 font-semibold"
                            style={{ color: activeCaption?.accentHex || '#60a5fa' }}
                          >
                            {formatted.speaker}
                          </span>
                          <span className="text-slate-200">{formatted.body}</span>
                        </p>
                      ) : (
                        <p className="truncate text-xs text-slate-300">
                          {pttActive ? 'Listening for voice cue…' : `${speechQueue.length} speakers queued`}
                        </p>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-2 text-[11px] font-mono tabular-nums text-slate-400">
                      {formatted?.queueNote && <span>{formatted.queueNote}</span>}
                      {(speechQueue.length > 0 || stageWindows.some((w) => w.speaking)) && (
                        <button
                          type="button"
                          onClick={clearQueueAndStop}
                          className="rounded-md border border-slate-700 bg-slate-900 px-2 py-0.5 font-sans text-[11px] font-medium text-slate-200 hover:bg-slate-800"
                        >
                          Stop
                        </button>
                      )}
                    </div>
                  </div>
                );
              })()}

            {/* Blocking Presets & Stage Camera Popover */}
            {blockingMenuOpen && (
              <div
                data-testid="stage-blocking-popover"
                role="dialog"
                aria-label="Blocking presets and stage camera"
                className="fixed bottom-12 right-3 z-[960] w-[min(320px,calc(100vw-24px))] space-y-3 rounded-xl border border-slate-700 bg-slate-950/95 p-3.5 text-xs text-slate-100 shadow-2xl backdrop-blur-xl"
              >
                <div className="flex items-center justify-between">
                  <span className="font-semibold">Blocking & Camera</span>
                  <button
                    type="button"
                    onClick={() => setBlockingMenuOpen(false)}
                    aria-label="Close blocking menu"
                    className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>

                {/* Camera Spotlight Toggle */}
                <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-900/70 px-2.5 py-2">
                  <div className="min-w-0">
                    <p className="font-medium text-slate-100">Spotlight Speaker</p>
                    <p className="text-[10.5px] text-slate-400">Emphasize active speaker, dim idle tiles</p>
                  </div>
                  <button
                    type="button"
                    data-testid="stage-spotlight-toggle"
                    aria-pressed={spotlightEnabled}
                    onClick={() => {
                      setSpotlightEnabled((prev) => {
                        const next = !prev;
                        if (!next) setPinnedSpotlightId(null);
                        return next;
                      });
                    }}
                    className={`inline-flex h-7 shrink-0 items-center gap-1 rounded-md border px-2.5 text-[11px] font-semibold transition-colors ${
                      spotlightEnabled
                        ? 'border-blue-500 bg-blue-500/20 text-blue-300'
                        : 'border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800'
                    }`}
                  >
                    <Focus className="h-3 w-3" aria-hidden="true" />
                    {spotlightEnabled ? 'On' : 'Off'}
                  </button>
                </div>

                {pinnedSpotlightId && (
                  <button
                    type="button"
                    onClick={() => setPinnedSpotlightId(null)}
                    className="w-full rounded-md border border-slate-700 bg-slate-900 py-1.5 text-[11px] font-medium text-slate-200 hover:bg-slate-800"
                  >
                    Release Pinned Camera Spotlight
                  </button>
                )}

                {/* Built-in Presets */}
                <div className="grid grid-cols-2 gap-1.5">
                  {BLOCKING_PRESETS.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      data-testid={`blocking-preset-${p.id}`}
                      onClick={() => applyBlockingPreset(p.id)}
                      className={`rounded-lg border px-2.5 py-2 text-left transition-colors ${
                        activeBlocking === p.id
                          ? 'border-blue-500 bg-blue-500/15 text-white'
                          : 'border-slate-800 bg-slate-900/70 text-slate-200 hover:border-slate-600'
                      }`}
                    >
                      <p className="font-semibold">{p.label}</p>
                      <p className="mt-0.5 text-[10px] leading-tight text-slate-400">{p.description}</p>
                    </button>
                  ))}
                </div>

                {/* Custom Presets Save/Apply */}
                <div className="space-y-2 border-t border-slate-800 pt-2.5">
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      value={customPresetName}
                      onChange={(e) => setCustomPresetName(e.target.value)}
                      placeholder="Custom layout name…"
                      aria-label="Custom blocking preset name"
                      className="min-w-0 flex-1 rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-100 placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
                    />
                    <button
                      type="button"
                      data-testid="blocking-save-btn"
                      onClick={saveCustomBlockingPreset}
                      className="inline-flex shrink-0 items-center gap-1 rounded-md bg-blue-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-blue-500"
                    >
                      <Save className="h-3 w-3" aria-hidden="true" />
                      Save
                    </button>
                  </div>

                  {customPresets.length > 0 && (
                    <div className="max-h-28 space-y-1 overflow-y-auto">
                      {customPresets.map((cp) => (
                        <div
                          key={cp.id}
                          className="flex items-center justify-between gap-2 rounded-md border border-slate-800 bg-slate-900/70 px-2 py-1"
                        >
                          <button
                            type="button"
                            onClick={() => applyCustomPreset(cp)}
                            className="min-w-0 flex-1 truncate text-left text-[11px] font-medium text-slate-200 hover:text-blue-300"
                          >
                            {cp.name}
                          </button>
                          <button
                            type="button"
                            onClick={() => deleteCustomPreset(cp.id)}
                            aria-label={`Delete preset ${cp.name}`}
                            className="rounded p-1 text-slate-500 hover:bg-rose-500/20 hover:text-rose-300"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Custom Stage Background Picker Popover (only when custom preset selected) */}
            {stageBg === 'custom' && customBgOpen && (
              <div
                role="dialog"
                aria-label="Custom Stage Background"
                className="fixed bottom-12 right-3 z-[960] w-[min(340px,calc(100vw-24px))] space-y-2.5 rounded-xl border border-slate-700 bg-slate-950/95 p-3.5 text-xs text-slate-100 shadow-2xl backdrop-blur-xl"
              >
                <div className="flex items-center justify-between">
                  <span className="font-semibold">Custom Stage Background</span>
                  <button
                    type="button"
                    onClick={() => setCustomBgOpen(false)}
                    aria-label="Close background picker"
                    className="rounded p-1 hover:bg-slate-800"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
                <div className="space-y-1">
                  <label htmlFor="stage-custom-bg-url" className="text-[11px] text-slate-400">
                    Image URL or local path
                  </label>
                  <input
                    id="stage-custom-bg-url"
                    type="text"
                    value={stageCustomBg}
                    onChange={(e) => setStageCustomBg(e.target.value)}
                    placeholder="https://... or /backgrounds/stage.jpg"
                    className="w-full rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-[11px] text-slate-100"
                  />
                </div>
                <div className="flex items-center justify-between gap-2">
                  <input
                    ref={customBgFileRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      const reader = new FileReader();
                      reader.onload = () => setStageCustomBg(String(reader.result || ''));
                      reader.readAsDataURL(file);
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => customBgFileRef.current?.click()}
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-[11px] font-medium hover:bg-slate-800"
                  >
                    <ImageIcon className="h-3.5 w-3.5" />
                    Choose Local File
                  </button>
                  {stageCustomBg && (
                    <button
                      type="button"
                      onClick={() => setStageCustomBg('')}
                      className="rounded-md px-2 py-1 text-[11px] text-slate-400 hover:bg-slate-800 hover:text-white"
                    >
                      Clear
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

        {/* Command Center Start Menu */}
        {menuOpen && (
          <div
            data-command-menu
            role="dialog"
            aria-label="Command Center Menu"
            className="fixed bottom-12 left-3 z-[950] flex max-h-[calc(100vh-8rem)] w-[min(510px,calc(100vw-24px))] flex-col overflow-hidden rounded-xl border border-slate-300 bg-white/95 shadow-2xl backdrop-blur-xl lg:left-[248px] dark:border-slate-700 dark:bg-[#131A24]/95"
          >
            <div className="flex items-center justify-between border-b border-slate-200 bg-slate-100/90 px-4 py-3 dark:border-slate-800 dark:bg-slate-900/90">
              <div>
                <h2 className="text-sm font-semibold">Command Center</h2>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Stage Manager · Theme Engine · Standalone Launcher
                </p>
              </div>
              <button
                type="button"
                onClick={() => setMenuOpen(false)}
                aria-label="Close Command Center"
                className="flex h-7 w-7 items-center justify-center rounded-md hover:bg-slate-200 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex gap-1 overflow-x-auto border-b border-slate-200 px-3 pt-2 dark:border-slate-800">
              {(
                [
                  { id: 'stage', label: 'Stage' },
                  { id: 'memory', label: memories.length > 0 ? `Memory (${memories.length})` : 'Memory' },
                  { id: 'scenes', label: scenes.length > 0 ? `Scenes (${scenes.length})` : 'Scenes' },
                  { id: 'add', label: 'Add Bot' },
                  { id: 'themes', label: 'Theme' },
                  { id: 'models', label: 'Models' },
                  { id: 'servers', label: 'Servers' },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  data-testid={`command-tab-${t.id}`}
                  onClick={() => setMenuTab(t.id)}
                  className={`whitespace-nowrap border-b-2 px-2 py-2 text-xs font-semibold transition-colors ${
                    menuTab === t.id
                      ? 'border-blue-500 text-slate-900 dark:text-white'
                      : 'border-transparent text-slate-500 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <div className="flex-1 space-y-3 overflow-y-auto p-4 text-xs">
              {menuTab === 'stage' && (
                <>
                  <div className="space-y-2">
                    <label className="font-semibold text-slate-600 dark:text-slate-300">
                      Broadcast Directive to Stage
                    </label>
                    <textarea
                      rows={2}
                      value={broadcastDraft}
                      onChange={(e) => setBroadcastDraft(e.target.value)}
                      placeholder="Issue a one-way Director cue to every window..."
                      className="w-full rounded-lg border border-slate-300 bg-slate-50 p-2.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                    />
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          if (!broadcastDraft.trim()) return;
                          onDispatchPrompt(broadcastDraft.trim(), 'broadcast', 'all');
                          setBroadcastDraft('');
                          setMenuOpen(false);
                        }}
                        className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-semibold text-white"
                        style={{ backgroundColor: osTheme.accent }}
                      >
                        <Radio className="h-3.5 w-3.5" />
                        Broadcast
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          tileAll();
                          setMenuOpen(false);
                        }}
                        className="rounded-lg border border-slate-300 px-3 py-1.5 font-semibold dark:border-slate-700"
                      >
                        Tile All
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onRestoreDefaults();
                          setMenuOpen(false);
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-rose-500/40 px-3 py-1.5 font-semibold text-rose-500"
                      >
                        <RotateCcw className="h-3 w-3" />
                        Reset
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-3 dark:border-slate-800">
                    <div>
                      <p className="font-semibold text-slate-700 dark:text-slate-200">Session Memory</p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        {memories.filter((m) => m.enabled).length} active digest{memories.filter((m) => m.enabled).length === 1 ? '' : 's'} injected on next turn
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        const saved = onSaveSessionMemory();
                        setMemoryFeedback(`Saved "${saved.title}"`);
                        setExpandedMemoryId(saved.id);
                        setMenuTab('memory');
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/50 bg-emerald-500/10 px-2.5 py-1.5 font-semibold text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300"
                    >
                      <Save className="h-3.5 w-3.5" />
                      End & Save
                    </button>
                  </div>

                  <div className="flex items-center justify-between border-t border-slate-200 pt-3 dark:border-slate-800">
                    <label className="inline-flex cursor-pointer items-center gap-2">
                      <input
                        type="checkbox"
                        checked={osTheme.snapGrid}
                        onChange={(e) => setOsTheme((prev) => ({ ...prev, snapGrid: e.target.checked }))}
                      />
                      <span>Snap windows to 24px grid</span>
                    </label>
                    <a
                      href="/desktop-os/index.html"
                      className="inline-flex items-center gap-1 font-semibold hover:underline"
                      style={{ color: osTheme.accent }}
                    >
                      Standalone HTML
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  </div>
                </>
              )}

              {menuTab === 'memory' && (
                <div className="space-y-3" data-testid="memory-panel">
                  <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/80 p-3 dark:border-slate-800 dark:bg-slate-900/60">
                    <p className="font-semibold text-slate-800 dark:text-slate-100">
                      Local Stage Memory
                    </p>
                    <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                      Save a compact JSON digest scoped to Main Stage or Private Crew so each room recalls only its own prior context.
                    </p>
                    <div className="flex items-center gap-1.5" role="group" aria-label="Memory save room scope">
                      {(['stage', 'private'] as const).map((rm) => (
                        <button
                          key={rm}
                          type="button"
                          data-testid={`memory-scope-${rm}`}
                          aria-pressed={memoryRoomScope === rm}
                          onClick={() => setMemoryRoomScope(rm)}
                          className={`flex-1 rounded border px-2 py-1 text-[11px] font-semibold transition-colors ${
                            memoryRoomScope === rm
                              ? rm === 'private'
                                ? 'border-amber-500 bg-amber-500/20 text-amber-700 dark:text-amber-200'
                                : 'border-blue-500 bg-blue-600 text-white'
                              : 'border-slate-300 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                          }`}
                        >
                          {rm === 'stage' ? 'Main Stage' : 'Private Crew'}
                        </button>
                      ))}
                    </div>
                    <input
                      type="text"
                      value={memoryTitleDraft}
                      onChange={(e) => setMemoryTitleDraft(e.target.value)}
                      placeholder={memoryRoomScope === 'private' ? 'Private digest title (optional)…' : 'Session title (optional)…'}
                      aria-label="Session memory title"
                      className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                    />
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300">
                        <input
                          type="checkbox"
                          checked={clearAfterMemorySave}
                          onChange={(e) => setClearAfterMemorySave(e.target.checked)}
                        />
                        Clear {memoryRoomScope === 'private' ? 'private' : 'stage'} stream after saving
                      </label>
                      <button
                        type="button"
                        data-testid="memory-save-btn"
                        onClick={() => {
                          const saved = onSaveSessionMemory(memoryTitleDraft, clearAfterMemorySave, memoryRoomScope);
                          setMemoryTitleDraft('');
                          setExpandedMemoryId(saved.id);
                          setMemoryFeedback(`Saved ${memoryRoomScope === 'private' ? 'Private' : 'Stage'} digest "${saved.title}"`);
                        }}
                        className="inline-flex items-center gap-1.5 rounded-md bg-emerald-600 px-3 py-1.5 font-semibold text-white hover:bg-emerald-500"
                      >
                        <Save className="h-3.5 w-3.5" />
                        End & Save Session
                      </button>
                    </div>
                    {memoryFeedback && (
                      <p className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400" role="status">
                        {memoryFeedback}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                        Saved ({memories.filter((m) => memoryRoomFilter === 'all' || (m.roomId === 'private' ? 'private' : 'stage') === memoryRoomFilter).length})
                      </span>
                      <div className="flex items-center rounded border border-slate-300 p-0.5 text-[10px] dark:border-slate-700">
                        {(['all', 'stage', 'private'] as const).map((flt) => (
                          <button
                            key={flt}
                            type="button"
                            data-testid={`memory-filter-${flt}`}
                            aria-pressed={memoryRoomFilter === flt}
                            onClick={() => setMemoryRoomFilter(flt)}
                            className={`rounded px-1.5 py-0.5 font-semibold capitalize ${
                              memoryRoomFilter === flt
                                ? flt === 'private'
                                  ? 'bg-amber-500/25 text-amber-700 dark:text-amber-200'
                                  : 'bg-blue-600 text-white'
                                : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                            }`}
                          >
                            {flt}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={memories.length === 0}
                        onClick={() => {
                          const blob = new Blob([serializeMemoryDigests(memories)], {
                            type: 'application/json',
                          });
                          const url = URL.createObjectURL(blob);
                          const a = document.createElement('a');
                          a.href = url;
                          a.download = 'stage-memory.json';
                          a.click();
                          URL.revokeObjectURL(url);
                        }}
                        className="inline-flex items-center gap-1 rounded border border-slate-300 px-2 py-1 text-[11px] font-medium disabled:opacity-40 dark:border-slate-700"
                      >
                        <Download className="h-3 w-3" />
                        Export
                      </button>
                      <button
                        type="button"
                        onClick={() => memoryFileRef.current?.click()}
                        className="rounded border border-slate-300 px-2 py-1 text-[11px] font-medium dark:border-slate-700"
                      >
                        Import
                      </button>
                      <input
                        ref={memoryFileRef}
                        type="file"
                        accept=".json,application/json"
                        hidden
                        onChange={async (e) => {
                          const file = e.target.files?.[0];
                          if (!file) return;
                          try {
                            const incoming = parseMemoryDigestJson(await file.text());
                            onImportMemories(incoming);
                            setMemoryFeedback(`Imported ${incoming.length} memory digest(s).`);
                          } catch (err) {
                            setMemoryFeedback(
                              err instanceof Error ? err.message : 'Invalid memory JSON file.',
                            );
                          }
                          e.target.value = '';
                        }}
                      />
                      {memories.length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            onClearMemories();
                            setMemoryFeedback('Cleared all saved memories.');
                          }}
                          className="rounded border border-rose-500/40 px-2 py-1 text-[11px] font-medium text-rose-500 hover:bg-rose-500/10"
                        >
                          Clear
                        </button>
                      )}
                    </div>
                  </div>

                  {(() => {
                    const filteredMemories = memories.filter(
                      (m) => memoryRoomFilter === 'all' || (m.roomId === 'private' ? 'private' : 'stage') === memoryRoomFilter,
                    );
                    if (filteredMemories.length === 0) {
                      return (
                        <div className="rounded-lg border border-dashed border-slate-300 p-4 text-center text-[11px] text-slate-500 dark:border-slate-700 dark:text-slate-400">
                          No saved {memoryRoomFilter === 'all' ? 'stage' : memoryRoomFilter} memories yet. Click End &amp; Save Session after a run.
                        </div>
                      );
                    }
                    return (
                    <div className="space-y-2">
                      {filteredMemories.map((mem) => {
                        const expanded = expandedMemoryId === mem.id;
                        const memRoom = mem.roomId === 'private' ? 'private' : 'stage';
                        return (
                          <div
                            key={mem.id}
                            data-testid="memory-item"
                            data-room={memRoom}
                            className={`rounded-lg border p-2.5 transition-colors ${
                              mem.enabled
                                ? memRoom === 'private'
                                  ? 'border-amber-500/40 bg-amber-500/5'
                                  : 'border-emerald-500/40 bg-emerald-500/5'
                                : 'border-slate-200 bg-slate-50/40 opacity-70 dark:border-slate-800 dark:bg-slate-900/40'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <button
                                type="button"
                                onClick={() => setExpandedMemoryId(expanded ? null : mem.id)}
                                className="min-w-0 flex-1 text-left"
                              >
                                <div className="flex items-center gap-1.5">
                                  <span
                                    className={`shrink-0 rounded px-1 py-0.5 text-[9px] font-semibold uppercase ${
                                      memRoom === 'private'
                                        ? 'bg-amber-500/20 text-amber-700 dark:text-amber-300'
                                        : 'bg-blue-500/20 text-blue-700 dark:text-blue-300'
                                    }`}
                                  >
                                    {memRoom}
                                  </span>
                                  <p className="truncate font-semibold text-slate-800 dark:text-slate-100">
                                    {mem.title}
                                  </p>
                                </div>
                                <p className="mt-0.5 font-mono text-[10px] text-slate-500">
                                  {mem.createdAt.slice(0, 10)} · {mem.eventCount} events · {mem.cast.length} agents
                                </p>
                              </button>
                              <div className="flex shrink-0 items-center gap-1">
                                <button
                                  type="button"
                                  aria-pressed={mem.enabled}
                                  onClick={() => onToggleMemoryEnabled(mem.id)}
                                  className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${
                                    mem.enabled
                                      ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                      : 'border-slate-300 text-slate-500 dark:border-slate-700 dark:text-slate-400'
                                  }`}
                                >
                                  {mem.enabled ? 'Active' : 'Off'}
                                </button>
                                <button
                                  type="button"
                                  aria-label={`Delete memory ${mem.title}`}
                                  onClick={() => onDeleteMemory(mem.id)}
                                  className="rounded p-1 text-slate-400 hover:bg-rose-500/15 hover:text-rose-500"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            </div>
                            <p className="mt-1.5 text-[11px] leading-relaxed text-slate-600 dark:text-slate-300">
                              {mem.summary}
                            </p>
                            {expanded && (
                              <div className="mt-2 space-y-1.5 border-t border-slate-200 pt-2 text-[11px] dark:border-slate-800">
                                {mem.topics.length > 0 && (
                                  <p className="font-mono text-[10px] text-slate-500">
                                    Topics: {mem.topics.join(' · ')}
                                  </p>
                                )}
                                {mem.cast.map((c) => (
                                  <p key={c.characterId} className="text-slate-600 dark:text-slate-300">
                                    <span className="font-semibold text-slate-800 dark:text-slate-100">
                                      {c.name}:
                                    </span>{' '}
                                    {c.lastUtterance}
                                  </p>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                    );
                  })()}
                </div>
              )}

              {menuTab === 'scenes' && (
                <div className="space-y-3" data-testid="scenes-panel">
                  {/* Tier 2 WebM Video Recorder */}
                  <div
                    data-testid="webm-recorder-card"
                    className="space-y-2 rounded-lg border border-blue-500/30 bg-blue-500/5 p-3 dark:border-blue-500/30 dark:bg-blue-950/20"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <p className="font-semibold text-slate-800 dark:text-slate-100">
                        WebM Video Recorder
                      </p>
                      {isRecordingWebm && (
                        <span className="inline-flex items-center gap-1.5 font-mono text-[10px] font-semibold text-rose-500">
                          <span className="h-2 w-2 animate-pulse rounded-full bg-rose-500" />
                          {formatSceneTime(webmElapsedMs)}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        data-testid="webm-mode-canvas"
                        disabled={isRecordingWebm}
                        aria-pressed={webmMode === 'canvas'}
                        onClick={() => setWebmMode('canvas')}
                        className={`flex-1 rounded border px-2 py-1 text-[11px] font-semibold transition-colors disabled:opacity-60 ${
                          webmMode === 'canvas'
                            ? 'border-blue-500 bg-blue-600 text-white'
                            : 'border-slate-300 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                        }`}
                      >
                        Canvas (Main Stage)
                      </button>
                      <button
                        type="button"
                        data-testid="webm-mode-tab"
                        disabled={isRecordingWebm}
                        aria-pressed={webmMode === 'tab'}
                        onClick={() => setWebmMode('tab')}
                        className={`flex-1 rounded border px-2 py-1 text-[11px] font-semibold transition-colors disabled:opacity-60 ${
                          webmMode === 'tab'
                            ? 'border-blue-500 bg-blue-600 text-white'
                            : 'border-slate-300 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                        }`}
                      >
                        Tab Capture
                      </button>
                    </div>
                    <p className="text-[10px] leading-relaxed text-slate-500 dark:text-slate-400">
                      {webmMode === 'canvas'
                        ? 'Records Main Stage only at 1280×720, even while chatting in Private Crew.'
                        : 'Uses browser tab sharing (getDisplayMedia) if permitted by your browser.'}{' '}
                      Kokoro Web Audio is captured; browser fallback TTS is excluded.
                    </p>
                    <div className="flex items-center justify-end gap-2">
                      {!isRecordingWebm ? (
                        <button
                          type="button"
                          data-testid="webm-record-btn"
                          onClick={() => void startWebmRecording()}
                          className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-3 py-1.5 font-semibold text-white hover:bg-blue-500"
                        >
                          <Video className="h-3.5 w-3.5" />
                          Record WebM
                        </button>
                      ) : (
                        <button
                          type="button"
                          data-testid="webm-stop-btn"
                          onClick={() => void stopWebmRecording()}
                          className="inline-flex items-center gap-1.5 rounded-md border border-rose-500/60 bg-rose-500/15 px-3 py-1.5 font-semibold text-rose-600 hover:bg-rose-500/25 dark:text-rose-300"
                        >
                          <Square className="h-3 w-3 fill-current" />
                          Stop &amp; Download .webm
                        </button>
                      )}
                    </div>
                    {webmError && (
                      <p className="text-[11px] font-medium text-rose-500" role="alert">
                        {webmError}
                      </p>
                    )}
                    {webmFeedback && !webmError && (
                      <p className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400" role="status">
                        {webmFeedback}
                      </p>
                    )}
                  </div>

                  <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/80 p-3 dark:border-slate-800 dark:bg-slate-900/60">
                    <div className="flex items-center justify-between gap-2">
                      <p className="font-semibold text-slate-800 dark:text-slate-100">
                        JSON Scene Recorder
                      </p>
                      {isRecordingScene && (
                        <span className="inline-flex items-center gap-1.5 font-mono text-[10px] font-semibold text-rose-500">
                          <span className="h-2 w-2 animate-pulse rounded-full bg-rose-500" />
                          REC {formatSceneTime(recElapsedMs)} · {recEventCount} ev
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                      Capture stage background shifts, blocking changes, spotlight cues, broadcasts, and speeches as a lightweight .scene.json timeline.
                    </p>
                    <div className="flex items-center gap-1.5" role="group" aria-label="Scene take room scope">
                      {(['stage', 'private'] as const).map((rm) => (
                        <button
                          key={rm}
                          type="button"
                          disabled={isRecordingScene}
                          data-testid={`scenes-scope-${rm}`}
                          aria-pressed={scenesRoomScope === rm}
                          onClick={() => setScenesRoomScope(rm)}
                          className={`flex-1 rounded border px-2 py-1 text-[11px] font-semibold transition-colors disabled:opacity-60 ${
                            scenesRoomScope === rm
                              ? rm === 'private'
                                ? 'border-amber-500 bg-amber-500/20 text-amber-700 dark:text-amber-200'
                                : 'border-blue-500 bg-blue-600 text-white'
                              : 'border-slate-300 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                          }`}
                        >
                          {rm === 'stage' ? 'Main Stage' : 'Private Crew'}
                        </button>
                      ))}
                    </div>
                    <input
                      type="text"
                      value={sceneTitleDraft}
                      onChange={(e) => setSceneTitleDraft(e.target.value)}
                      disabled={isRecordingScene}
                      placeholder={scenesRoomScope === 'private' ? 'Private take title (optional)…' : 'Scene take title (optional)…'}
                      aria-label="Scene recording title"
                      className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs disabled:opacity-50 dark:border-slate-700 dark:bg-slate-950"
                    />
                    <div className="flex items-center justify-end gap-2">
                      {!isRecordingScene ? (
                        <button
                          type="button"
                          data-testid="scene-record-btn"
                          onClick={startSceneRecording}
                          className="inline-flex items-center gap-1.5 rounded-md bg-rose-600 px-3 py-1.5 font-semibold text-white hover:bg-rose-500"
                        >
                          <Clapperboard className="h-3.5 w-3.5" />
                          Record Scene
                        </button>
                      ) : (
                        <button
                          type="button"
                          data-testid="scene-stop-btn"
                          onClick={stopSceneRecording}
                          className="inline-flex items-center gap-1.5 rounded-md border border-rose-500/60 bg-rose-500/15 px-3 py-1.5 font-semibold text-rose-600 hover:bg-rose-500/25 dark:text-rose-300"
                        >
                          <Square className="h-3 w-3 fill-current" />
                          Stop &amp; Save
                        </button>
                      )}
                    </div>
                    {sceneFeedback && (
                      <p className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400" role="status">
                        {sceneFeedback}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                        Scenes ({scenes.filter((s) => scenesRoomFilter === 'all' || (s.roomId === 'private' ? 'private' : 'stage') === scenesRoomFilter).length})
                      </span>
                      <div className="flex items-center rounded border border-slate-300 p-0.5 text-[10px] dark:border-slate-700">
                        {(['all', 'stage', 'private'] as const).map((flt) => (
                          <button
                            key={flt}
                            type="button"
                            data-testid={`scenes-filter-${flt}`}
                            aria-pressed={scenesRoomFilter === flt}
                            onClick={() => setScenesRoomFilter(flt)}
                            className={`rounded px-1.5 py-0.5 font-semibold capitalize ${
                              scenesRoomFilter === flt
                                ? flt === 'private'
                                  ? 'bg-amber-500/25 text-amber-700 dark:text-amber-200'
                                  : 'bg-blue-600 text-white'
                                : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                            }`}
                          >
                            {flt}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => sceneFileRef.current?.click()}
                        className="rounded border border-slate-300 px-2 py-1 text-[11px] font-medium dark:border-slate-700"
                      >
                        Import .scene.json
                      </button>
                      <input
                        ref={sceneFileRef}
                        type="file"
                        accept=".json,.scene.json,application/json"
                        hidden
                        onChange={async (e) => {
                          const file = e.target.files?.[0];
                          if (!file) return;
                          try {
                            const incoming = parseSceneJson(await file.text());
                            setScenes((prev) => {
                              const seen = new Set(prev.map((s) => s.id));
                              return [...incoming.filter((s) => !seen.has(s.id)), ...prev].slice(0, 20);
                            });
                            setSceneFeedback(`Imported ${incoming.length} scene recording(s).`);
                          } catch (err) {
                            setSceneFeedback(
                              err instanceof Error ? err.message : 'Invalid .scene.json file.',
                            );
                          }
                          e.target.value = '';
                        }}
                      />
                      {scenes.length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setScenes([]);
                            stopSceneReplay();
                            setSceneFeedback('Cleared all saved scenes.');
                          }}
                          className="rounded border border-rose-500/40 px-2 py-1 text-[11px] font-medium text-rose-500 hover:bg-rose-500/10"
                        >
                          Clear
                        </button>
                      )}
                    </div>
                  </div>

                  {(() => {
                    const filteredScenes = scenes.filter(
                      (s) => scenesRoomFilter === 'all' || (s.roomId === 'private' ? 'private' : 'stage') === scenesRoomFilter,
                    );
                    if (filteredScenes.length === 0) {
                      return (
                        <div className="rounded-lg border border-dashed border-slate-300 p-4 text-center text-[11px] text-slate-500 dark:border-slate-700 dark:text-slate-400">
                          No recorded {scenesRoomFilter === 'all' ? '' : `${scenesRoomFilter} `}scenes yet. Click Record Scene to capture a live take.
                        </div>
                      );
                    }
                    return (
                    <div className="space-y-2">
                      {filteredScenes.map((sc) => {
                        const scRoom = sc.roomId === 'private' ? 'private' : 'stage';
                        return (
                        <div
                          key={sc.id}
                          data-testid="scene-item"
                          data-room={scRoom}
                          className="rounded-lg border border-slate-200 bg-white/70 p-2.5 dark:border-slate-800 dark:bg-slate-900/60"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <span
                                  className={`shrink-0 rounded px-1 py-0.5 text-[9px] font-semibold uppercase ${
                                    scRoom === 'private'
                                      ? 'bg-amber-500/20 text-amber-700 dark:text-amber-300'
                                      : 'bg-blue-500/20 text-blue-700 dark:text-blue-300'
                                  }`}
                                >
                                  {scRoom}
                                </span>
                                <p className="truncate font-semibold text-slate-800 dark:text-slate-100">
                                  {sc.title}
                                </p>
                              </div>
                              <p className="mt-0.5 font-mono text-[10px] text-slate-500">
                                {formatSceneTime(sc.durationMs)} · {sc.events.length} events · {sc.initialBlocking}
                              </p>
                            </div>
                            <div className="flex shrink-0 items-center gap-1">
                              <button
                                type="button"
                                data-testid="scene-play-btn"
                                onClick={() => startSceneReplay(sc)}
                                className="inline-flex items-center gap-1 rounded border border-blue-500/60 bg-blue-500/15 px-2 py-0.5 text-[10px] font-semibold text-blue-700 hover:bg-blue-500/25 dark:text-blue-300"
                              >
                                <Play className="h-2.5 w-2.5 fill-current" />
                                Play
                              </button>
                              <button
                                type="button"
                                aria-label={`Export ${sc.title}`}
                                onClick={() => {
                                  const blob = new Blob([serializeSceneRecording(sc)], {
                                    type: 'application/json',
                                  });
                                  const url = URL.createObjectURL(blob);
                                  const a = document.createElement('a');
                                  a.href = url;
                                  a.download = `${sc.title.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'stage-take'}.scene.json`;
                                  a.click();
                                  URL.revokeObjectURL(url);
                                }}
                                className="rounded p-1 text-slate-500 hover:bg-slate-200 dark:text-slate-400 dark:hover:bg-slate-800"
                              >
                                <Download className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                aria-label={`Delete scene ${sc.title}`}
                                onClick={() => {
                                  setScenes((prev) => prev.filter((item) => item.id !== sc.id));
                                  if (replayScene?.id === sc.id) stopSceneReplay();
                                }}
                                className="rounded p-1 text-slate-400 hover:bg-rose-500/15 hover:text-rose-500"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>
                        </div>
                        );
                      })}
                    </div>
                    );
                  })()}
                </div>
              )}

              {menuTab === 'add' && (
                <div className="space-y-2">
                  {characters.map((char) => (
                    <div
                      key={char.id}
                      className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 p-2.5 dark:border-slate-800"
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <AgentAvatar
                          src={char.appearance.avatarUrl}
                          name={char.name}
                          silhouette={char.appearance.silhouette}
                          accentTone={char.appearance.accentTone}
                          size="sm"
                        />
                        <div className="min-w-0">
                          <p className="truncate font-semibold">{char.name}</p>
                          <p className="truncate text-[11px] text-slate-500">
                            {char.role} · {char.model.modelClass}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          onMountCharacter(char.id);
                          setMenuOpen(false);
                        }}
                        className="rounded-md px-2.5 py-1 font-semibold text-white"
                        style={{ backgroundColor: osTheme.accent }}
                      >
                        Mount
                      </button>
                    </div>
                  ))}
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      onNavigateTab('rigforge');
                    }}
                    className="w-full rounded-lg border border-slate-300 py-2 font-semibold dark:border-slate-700"
                  >
                    Open Full RigForge Editor
                  </button>
                </div>
              )}

              {menuTab === 'themes' && (
                <div className="space-y-3.5">
                  <div>
                    <p className="mb-1.5 font-semibold text-slate-500">Color Mode</p>
                    <div className="grid grid-cols-2 gap-2">
                      {(['dark', 'light'] as const).map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => onToggleThemeMode(m)}
                          className={`rounded-lg border py-1.5 font-semibold capitalize ${
                            themeMode === m
                              ? 'border-blue-500 bg-blue-500/15'
                              : 'border-slate-300 dark:border-slate-700'
                          }`}
                        >
                          {m} Mode
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <p className="mb-1.5 font-semibold text-slate-500">Window Style Preset</p>
                    <div className="grid grid-cols-2 gap-2">
                      {(
                        [
                          { id: 'glass', label: 'Glassmorphism' },
                          { id: 'retro', label: 'Retro Win98' },
                          { id: 'flat', label: 'Flat' },
                          { id: 'terminal', label: 'Terminal' },
                        ] as const
                      ).map((preset) => (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => setOsTheme((prev) => ({ ...prev, style: preset.id }))}
                          className={`rounded-lg border py-1.5 font-semibold ${
                            osTheme.style === preset.id
                              ? 'border-blue-500 bg-blue-500/15'
                              : 'border-slate-300 dark:border-slate-700'
                          }`}
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <p className="mb-1.5 font-semibold text-slate-500">Accent Color</p>
                    <div className="flex gap-2">
                      {ACCENTS.map((a) => (
                        <button
                          key={a.hex}
                          type="button"
                          aria-label={`${a.label} accent`}
                          onClick={() => setOsTheme((prev) => ({ ...prev, accent: a.hex }))}
                          className={`h-6 w-6 rounded-md border-2 ${
                            osTheme.accent === a.hex ? 'border-white ring-1 ring-slate-500' : 'border-transparent'
                          }`}
                          style={{ backgroundColor: a.hex }}
                        />
                      ))}
                    </div>
                  </div>

                  <div>
                    <p className="mb-1.5 font-semibold text-slate-500">Desktop Background (Local File)</p>
                    <div className="flex items-center gap-2">
                      <input
                        type="file"
                        accept="image/*"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (!file) return;
                          const reader = new FileReader();
                          reader.onload = () => setOsTheme((prev) => ({ ...prev, bgImage: String(reader.result || '') }));
                          reader.readAsDataURL(file);
                        }}
                        className="min-w-0 flex-1 text-[11px]"
                      />
                      {osTheme.bgImage && (
                        <button
                          type="button"
                          onClick={() => setOsTheme((prev) => ({ ...prev, bgImage: '' }))}
                          className="rounded border border-slate-300 px-2 py-1 dark:border-slate-700"
                        >
                          Clear
                        </button>
                      )}
                    </div>
                  </div>

                  <div>
                    <p className="mb-1 font-semibold text-slate-500">Custom CSS Stylesheet</p>
                    <textarea
                      rows={2}
                      value={osTheme.customCss}
                      onChange={(e) => setOsTheme((prev) => ({ ...prev, customCss: e.target.value }))}
                      placeholder="[data-os-style] { /* override */ }"
                      className="w-full rounded-lg border border-slate-300 bg-slate-950 p-2 font-mono text-[11px] text-slate-100 dark:border-slate-700"
                    />
                  </div>
                </div>
              )}

              {menuTab === 'models' && (
                <div className="space-y-2">
                  {characters.map((char) => (
                    <div
                      key={char.id}
                      className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 p-2.5 dark:border-slate-800"
                    >
                      <div className="min-w-0">
                        <p className="font-semibold">{char.name}</p>
                        <p className="truncate font-mono text-[10px] text-slate-500">{char.model.modelId}</p>
                      </div>
                      <select
                        value={char.model.engine}
                        onChange={(e) =>
                          onUpdateCharacter({
                            ...char,
                            model: { ...char.model, engine: e.target.value as 'local-sim' | 'llama.cpp' },
                          })
                        }
                        className="rounded border border-slate-300 bg-white px-2 py-1 font-mono text-[11px] dark:border-slate-700 dark:bg-slate-950"
                      >
                        <option value="local-sim">local-sim</option>
                        <option value="llama.cpp">llama.cpp</option>
                      </select>
                    </div>
                  ))}
                </div>
              )}

              {menuTab === 'servers' && (
                <div className="space-y-3">
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={probing}
                      onClick={() => void runServerProbe()}
                      className="rounded-lg px-3 py-1.5 font-semibold text-white disabled:opacity-50"
                      style={{ backgroundColor: osTheme.accent }}
                    >
                      {probing ? 'Checking...' : 'Check Local Servers'}
                    </button>
                    <button
                      type="button"
                      data-testid="recheck-kokoro-btn"
                      onClick={() => void recheckKokoroOnly()}
                      className="rounded-lg border border-slate-300 px-3 py-1.5 font-semibold dark:border-slate-700"
                    >
                      Recheck Kokoro
                    </button>
                    <button
                      type="button"
                      onClick={downloadLaunchScript}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-3 py-1.5 font-semibold dark:border-slate-700"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Download .sh
                    </button>
                  </div>

                  {kokoroStatusNote && (
                    <p className="text-[11px] text-slate-500 dark:text-slate-400" role="status">
                      {kokoroStatusNote}
                    </p>
                  )}

                  {probeRows.length > 0 && (
                    <div className="space-y-1.5">
                      {probeRows.map((row) => (
                        <div
                          key={row.label}
                          className="flex items-center justify-between rounded-md border border-slate-200 px-2.5 py-1.5 dark:border-slate-800"
                        >
                          <span className="font-medium">{row.label}</span>
                          <span className={`font-mono text-[10.5px] ${row.ok ? 'text-emerald-500' : 'text-amber-500'}`}>
                            {row.detail}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="rounded-lg border border-slate-200 p-2.5 dark:border-slate-800">
                    <p className="font-semibold">Standalone Zero-Dependency Folder</p>
                    <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                      Runs pure HTML/CSS/JS with zero node_modules at <code className="font-mono">/desktop-os/</code>.
                    </p>
                    <a
                      href="/desktop-os/index.html"
                      className="mt-2 inline-flex items-center gap-1 font-semibold hover:underline"
                      style={{ color: osTheme.accent }}
                    >
                      Launch Standalone Desktop OS
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

      {/* End Desktop Surface — optional resizable splitter + Private Crew */}
      {roomLayout === 'split' && (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize Main Stage and Private Crew split"
          data-testid="room-split-handle"
          onPointerDown={startSplitResize}
          onDoubleClick={() => setSplitRatio(DEFAULT_SPLIT_RATIO)}
          title="Drag to resize · Double-click to reset 65/35"
          className="group relative z-[850] flex w-1.5 shrink-0 cursor-col-resize items-center justify-center bg-slate-300 transition-colors hover:bg-amber-500 dark:bg-slate-800 dark:hover:bg-amber-500"
        >
          <span className="h-8 w-0.5 rounded-full bg-slate-500/60 group-hover:bg-white" />
        </div>
      )}

      {(roomLayout === 'split' || roomLayout === 'private') && (
        <div className="min-h-0 min-w-0 flex-1">
          <PrivateCrewPanel
            windows={privateWindows}
            characters={characters}
            events={events}
            privateBroadcast={privateBroadcast}
            privateBusMuted={privateBusMuted}
            isDispatching={isDispatching}
            onToggleBusMute={() => setPrivateBusMuted((m) => !m)}
            onClearPrivateBroadcast={onClearPrivateBroadcast}
            onDispatchPrivate={async (text, mode, target) => {
              const replies = await onDispatchPrompt(text, mode, target, 'private');
              if (!privateBusMuted && replies.length > 0) {
                replies.forEach((reply) => {
                  const win = privateWindows.find((w) => w.windowId === reply.windowId);
                  if (!win || !win.muted) {
                    void onSpeak(reply.windowId, reply.text, true);
                  }
                });
              }
            }}
            onSpeakWindow={(winId, text) => {
              void onSpeak(winId, text, true);
            }}
            onPromoteToStage={(winId) => onMoveWindowToRoom(winId, 'stage')}
            onPitchToStage={(text) => {
              if (roomLayout === 'private') setRoomLayout('split');
              void handleStageBroadcastSubmit(text, 'broadcast', 'all');
            }}
            onToggleWindowMute={onToggleMute}
            onRemoveWindow={onRemoveWindow}
            onMountIntoPrivate={(charId) => onMountCharacter(charId, 'private')}
          />
        </div>
      )}
      </div>

      {/* Taskbar & System Tray */}
      <footer className="relative z-[900] flex h-11 shrink-0 items-center gap-2 border-t border-slate-300 bg-white/90 px-2.5 backdrop-blur-md dark:border-slate-800 dark:bg-[#0B0F14]/95">
        <button
          type="button"
          data-start-btn
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen((prev) => !prev)}
          className="inline-flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border border-slate-300 bg-slate-100 px-3 text-xs font-semibold text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
        >
          <LayoutGrid className="h-3.5 w-3.5" style={{ color: osTheme.accent }} />
          Command
        </button>

        <div
          className={
            viewMode === 'stage'
              ? 'hidden flex-1'
              : 'hidden min-w-0 flex-1 items-center gap-1.5 overflow-x-auto sm:flex'
          }
        >
          {stageWindows.map((win) => {
            const char = charById.get(win.characterId);
            const b = boundsMap[win.windowId];
            if (!char || !b) return null;
            const active = focusedId === win.windowId && !b.minimized;
            return (
              <button
                key={win.windowId}
                type="button"
                onClick={() => {
                  if (b.minimized) {
                    updateBoundFlag(win.windowId, { minimized: false });
                  }
                  bringToFront(win.windowId);
                }}
                className={`h-7 shrink-0 whitespace-nowrap rounded-md border px-2.5 text-[11px] font-medium transition-colors ${
                  active
                    ? 'border-blue-500 bg-slate-200 text-slate-900 dark:bg-slate-800 dark:text-white'
                    : b.minimized
                      ? 'border-dashed border-slate-400/50 text-slate-500 opacity-75'
                      : 'border-slate-300 text-slate-600 dark:border-slate-800 dark:text-slate-300'
                }`}
              >
                {char.name}
              </button>
            );
          })}
        </div>
        {viewMode === 'stage' && <div className="hidden flex-1 sm:block" aria-hidden="true" />}

        {/* Stage View / Text View Toggle (Prominent System Tray Action) */}
        <button
          type="button"
          data-testid="stage-view-toggle"
          onClick={() => {
            setMenuOpen(false);
            setCustomBgOpen(false);
            setViewMode((prev) => (prev === 'text' ? 'stage' : 'text'));
          }}
          className={`inline-flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border px-2.5 text-xs font-semibold transition-colors ${
            viewMode === 'stage'
              ? 'border-blue-500 bg-blue-600 text-white hover:bg-blue-500'
              : 'border-slate-300 bg-slate-900 text-white hover:bg-slate-800 dark:border-blue-500/60 dark:bg-blue-600 dark:hover:bg-blue-500'
          }`}
        >
          {viewMode === 'stage' ? (
            <>
              <Monitor className="h-3.5 w-3.5" aria-hidden="true" />
              Text View
            </>
          ) : (
            <>
              <Video className="h-3.5 w-3.5" aria-hidden="true" />
              Stage View
            </>
          )}
        </button>

        {/* Stage Controls — visible ONLY in Stage Mode */}
        {viewMode === 'stage' && (
          <div className="flex shrink-0 items-center gap-1.5">
            <select
              aria-label="Stage background"
              data-testid="stage-bg-select"
              value={stageBg}
              onChange={(e) => {
                const next = e.target.value as StageBgPreset;
                setStageBg(next);
                setCustomBgOpen(next === 'custom');
                recordSceneEvent({ type: 'stage_bg', preset: next });
              }}
              className="h-7 rounded-md border border-slate-300 bg-white px-2 text-[11px] font-medium text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            >
              <option value="dim-studio">Dim Studio</option>
              <option value="neon-void">Neon Void</option>
              <option value="pure-black">Pure Black</option>
              <option value="custom">Custom</option>
            </select>
            {stageBg === 'custom' && (
              <button
                type="button"
                onClick={() => setCustomBgOpen((prev) => !prev)}
                aria-label="Configure custom stage background"
                className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-300 bg-white px-2 text-[11px] font-medium text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
              >
                <ImageIcon className="h-3 w-3" aria-hidden="true" />
                Image
              </button>
            )}
            <select
              aria-label="Turn-taking mode"
              data-testid="stage-turn-mode-select"
              value={turnMode}
              onChange={(e) => {
                const next = e.target.value as TurnTakingMode;
                setTurnMode(next);
                if (next !== 'queue' && speechQueueRef.current.length > 0) {
                  speechQueueRef.current = [];
                  setSpeechQueue([]);
                }
              }}
              className="hidden h-7 rounded-md border border-slate-300 bg-white px-2 text-[11px] font-medium text-slate-900 sm:block dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            >
              <option value="ducking">Ducking</option>
              <option value="free-for-all">Free-for-All</option>
              <option value="queue">Queue</option>
            </select>
            <button
              type="button"
              data-testid="stage-blocking-btn"
              aria-expanded={blockingMenuOpen}
              onClick={() => {
                setCustomBgOpen(false);
                setBlockingMenuOpen((prev) => !prev);
              }}
              title="Stage blocking presets & Spotlight speaker camera"
              className={`hidden h-7 items-center gap-1 whitespace-nowrap rounded-md border px-2 text-[11px] font-medium transition-colors sm:inline-flex ${
                blockingMenuOpen || spotlightEnabled
                  ? 'border-blue-500/60 bg-blue-500/15 text-blue-700 dark:text-blue-300'
                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800'
              }`}
            >
              <Grid className="h-3 w-3" aria-hidden="true" />
              Blocking
            </button>
            <button
              type="button"
              data-testid="stage-spatial-toggle"
              aria-pressed={spatialEnabled}
              onClick={() => setSpatialEnabled((prev) => !prev)}
              title="Pan voices left-to-right by tile position (Kokoro Web Audio)"
              className={`hidden h-7 items-center whitespace-nowrap rounded-md border px-2 text-[11px] font-medium transition-colors md:inline-flex ${
                spatialEnabled
                  ? 'border-blue-500/60 bg-blue-500/15 text-blue-700 dark:text-blue-300'
                  : 'border-slate-300 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400'
              }`}
            >
              Spatial
            </button>
            <button
              type="button"
              data-testid="stage-ambient-toggle"
              aria-pressed={ambientEnabled}
              onClick={() => setAmbientEnabled((prev) => !prev)}
              title="Toggle Rig Forge procedural habitat soundscapes (muted by room bus & per-tile mute)"
              className={`hidden h-7 items-center whitespace-nowrap rounded-md border px-2 text-[11px] font-medium transition-colors md:inline-flex ${
                ambientEnabled
                  ? 'border-teal-500/60 bg-teal-500/15 text-teal-700 dark:text-teal-300'
                  : 'border-slate-300 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400'
              }`}
            >
              Ambient
            </button>
            <button
              type="button"
              data-testid="stage-captions-toggle"
              aria-pressed={captionsEnabled}
              onClick={() => setCaptionsEnabled((prev) => !prev)}
              title="Toggle live captions subtitle bar"
              className={`inline-flex h-7 items-center whitespace-nowrap rounded-md border px-2 text-[11px] font-semibold transition-colors ${
                captionsEnabled
                  ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                  : 'border-slate-300 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400'
              }`}
            >
              CC
            </button>
            <button
              type="button"
              data-testid="stage-ptt-btn"
              aria-pressed={pttActive}
              onClick={() => {
                if (pttActive) stopPtt();
                else startPtt();
              }}
              title="Push to talk (or hold Space)"
              className={`inline-flex h-7 items-center gap-1 whitespace-nowrap rounded-md border px-2 text-[11px] font-medium transition-colors ${
                pttActive
                  ? 'border-rose-500 bg-rose-500/20 text-rose-600 dark:text-rose-300'
                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800'
              }`}
            >
              {pttActive ? <MicOff className="h-3 w-3" aria-hidden="true" /> : <Mic className="h-3 w-3" aria-hidden="true" />}
              <span className="hidden sm:inline">{pttActive ? 'Listening' : 'Talk'}</span>
            </button>
            <button
              type="button"
              data-testid="stage-broadcast-btn"
              aria-pressed={stageBroadcastOpen}
              onClick={() => setStageBroadcastOpen((prev) => !prev)}
              title="Broadcast a cue to all mounted agents"
              className={`inline-flex h-7 items-center gap-1 whitespace-nowrap rounded-md border px-2 text-[11px] font-medium transition-colors ${
                stageBroadcastOpen
                  ? 'border-blue-500/70 bg-blue-500/20 text-blue-700 dark:text-blue-300'
                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800'
              }`}
            >
              <Radio className="h-3 w-3" aria-hidden="true" />
              <span className="hidden sm:inline">Broadcast</span>
            </button>
            <button
              type="button"
              data-testid="stage-speak-all-btn"
              onClick={() => triggerStageBatchSpeech()}
              className="hidden h-7 items-center gap-1 whitespace-nowrap rounded-md border border-slate-300 bg-slate-100 px-2 text-[11px] font-medium text-slate-800 hover:bg-slate-200 sm:inline-flex dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <Volume2 className="h-3 w-3" aria-hidden="true" />
              Speak All
            </button>
          </div>
        )}

        {/* System Tray */}
        <div className="hidden shrink-0 items-center gap-2.5 border-l border-slate-300 pl-3 font-mono text-[11px] tabular-nums text-slate-500 sm:flex dark:border-slate-800 dark:text-slate-400">
          <span>{visibleCount}/{stageWindows.length} Bots</span>
          <span className={viewMode === 'stage' ? 'hidden 2xl:inline' : 'hidden xl:inline'} aria-hidden="true">|</span>
          <span className={viewMode === 'stage' ? 'hidden 2xl:inline' : 'hidden xl:inline'}>{totalTokens} tok</span>
          <span className={viewMode === 'stage' ? 'hidden 2xl:inline' : 'hidden lg:inline'} aria-hidden="true">|</span>
          <span className={viewMode === 'stage' ? 'hidden 2xl:inline' : 'hidden lg:inline'}>
            {hostMetrics ? `MEM ${hostMetrics.memoryMb}MB` : 'LOCAL'}
          </span>
          <span className={viewMode === 'stage' ? 'hidden 2xl:inline' : 'hidden xl:inline'} aria-hidden="true">|</span>
          <span className={viewMode === 'stage' ? 'hidden 2xl:inline' : 'hidden xl:inline'}>
            {isDispatching ? 'Running' : 'Ready'}
          </span>
          <span aria-hidden="true">|</span>
          <span>{clock}</span>
        </div>
      </footer>
    </div>
  );
}
