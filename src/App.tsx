import { useEffect, useRef, useState } from 'react';
import {
  Clapperboard,
  FileCode2,
  GitBranch,
  History,
  Layers,
  Menu,
  Monitor,
  Moon,
  Plus,
  Server,
  Sun,
  X,
} from 'lucide-react';
import { DEFAULT_CHARACTERS } from './lib/defaultCharacters';
import { createBlankCharacter } from './lib/rigforge';
import {
  appendStageEvent,
  createInitialWindows,
  createStageEvent,
  runWindowTurn,
} from './lib/stageEngine';
import {
  buildMemoryContextBlock,
  buildSessionDigest,
  getLatestMemorySnippet,
  type StageMemoryDigest,
} from './lib/stageMemory';
import { speakWithVoiceProfile, stopAgentSpeech, stopAllSpeech } from './lib/audioBridge';
import { getTimelineDurationMs, textToVisemeTimeline } from './lib/visemeEngine';
import { getEffectiveSpecies } from './vendor/rigforge/engine/species';
import { resolveVoiceProfile } from './vendor/rigforge/engine/voiceProfiles';
import type {
  LocalServicesConfig,
  RigForgeCharacter,
  StageEvent,
  WindowRuntime,
} from './lib/types';
import { DesktopOsView } from './components/DesktopOsView';
import { StageView } from './components/StageView';
import { RigForgeEditor } from './components/RigForgeEditor';
import { McpConsoleView } from './components/McpConsoleView';
import { BlueprintView } from './components/BlueprintView';
import { AddWindowModal } from './components/AddWindowModal';

type RouteView = 'desktop' | 'stage' | 'rigforge' | 'mcp' | 'architecture';

const STORAGE_KEYS = {
  characters: 'stage-framework-characters-v1',
  windows: 'stage-framework-windows-v1',
  events: 'stage-framework-events-v1',
  broadcast: 'stage-framework-broadcast-v1',
  privateBroadcast: 'stage-framework-private-broadcast-v1',
  services: 'stage-framework-services-v1',
  theme: 'stage-framework-theme-v1',
  memories: 'stage-framework-memory-v1',
};

const DEFAULT_SERVICES: LocalServicesConfig = {
  mcpEndpoint: '/api/mcp',
  kokoroEndpoint: 'http://127.0.0.1:8880/v1/audio/speech',
  whisperEndpoint: 'http://127.0.0.1:9000/inference',
  defaultLlamaEndpoint: 'http://127.0.0.1:8080/v1/chat/completions',
  autoSpeak: false,
};

function loadJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

const NAV_ITEMS: Array<{ id: RouteView; label: string; icon: typeof Layers }> = [
  { id: 'desktop', label: 'Desktop OS', icon: Monitor },
  { id: 'stage', label: 'Stage Grid', icon: Layers },
  { id: 'rigforge', label: 'RigForge', icon: FileCode2 },
  { id: 'mcp', label: 'MCP Backbone', icon: Server },
  { id: 'architecture', label: 'Architecture', icon: GitBranch },
];

export default function App() {
  const [view, setView] = useState<RouteView>('desktop');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [addModalOpen, setAddModalOpen] = useState(false);

  const [theme, setTheme] = useState<'light' | 'dark'>(() =>
    loadJson<'light' | 'dark'>(STORAGE_KEYS.theme, 'dark'),
  );

  const [characters, setCharacters] = useState<RigForgeCharacter[]>(() => {
    const saved = loadJson<RigForgeCharacter[] | null>(STORAGE_KEYS.characters, null);
    return saved && saved.length > 0 ? saved : DEFAULT_CHARACTERS;
  });

  const [windows, setWindows] = useState<WindowRuntime[]>(() => {
    const saved = loadJson<WindowRuntime[] | null>(STORAGE_KEYS.windows, null);
    if (saved) {
      return saved.map((w) => ({ ...w, busy: false, speaking: false }));
    }
    return createInitialWindows(DEFAULT_CHARACTERS);
  });

  const [events, setEvents] = useState<StageEvent[]>(() =>
    loadJson<StageEvent[]>(STORAGE_KEYS.events, []),
  );

  const [activeBroadcast, setActiveBroadcast] = useState<string>(() =>
    loadJson<string>(STORAGE_KEYS.broadcast, ''),
  );
  const [privateBroadcast, setPrivateBroadcast] = useState<string>(() =>
    loadJson<string>(STORAGE_KEYS.privateBroadcast, ''),
  );

  const [services, setServices] = useState<LocalServicesConfig>(() =>
    loadJson<LocalServicesConfig>(STORAGE_KEYS.services, DEFAULT_SERVICES),
  );

  const [selectedCharacterId, setSelectedCharacterId] = useState<string>(
    () => characters[0]?.id ?? DEFAULT_CHARACTERS[0].id,
  );

  const [memories, setMemories] = useState<StageMemoryDigest[]>(() => {
    const saved = loadJson<StageMemoryDigest[]>(STORAGE_KEYS.memories, []);
    return Array.isArray(saved) ? saved : [];
  });

  const [openMenuRequest, setOpenMenuRequest] = useState<{ tab: 'memory' | 'scenes' | 'stage'; nonce: number } | null>(null);

  const [isDispatching, setIsDispatching] = useState(false);
  const speakingTimersRef = useRef<Map<string, number>>(new Map());

  useEffect(() => {
    const timers = speakingTimersRef.current;
    return () => {
      timers.forEach((id) => window.clearTimeout(id));
      timers.clear();
      stopAllSpeech();
    };
  }, []);

  // Sync theme class on <html>
  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    try {
      localStorage.setItem(STORAGE_KEYS.theme, JSON.stringify(theme));
    } catch {
      // ignore storage quota errors
    }
  }, [theme]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.characters, JSON.stringify(characters));
    } catch {
      // ignore
    }
  }, [characters]);

  useEffect(() => {
    try {
      const persistable = windows.map((w) => ({ ...w, busy: false, speaking: false }));
      localStorage.setItem(STORAGE_KEYS.windows, JSON.stringify(persistable));
    } catch {
      // ignore
    }
  }, [windows]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.events, JSON.stringify(events.slice(-120)));
    } catch {
      // ignore
    }
  }, [events]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.memories, JSON.stringify(memories.slice(0, 30)));
    } catch {
      // ignore
    }
  }, [memories]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.broadcast, JSON.stringify(activeBroadcast));
    } catch {
      // ignore
    }
  }, [activeBroadcast]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.privateBroadcast, JSON.stringify(privateBroadcast));
    } catch {
      // ignore
    }
  }, [privateBroadcast]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.services, JSON.stringify(services));
    } catch {
      // ignore
    }
  }, [services]);

  const handleSaveCharacter = (updated: RigForgeCharacter) => {
    setCharacters((prev) => {
      const exists = prev.some((c) => c.id === updated.id);
      return exists ? prev.map((c) => (c.id === updated.id ? updated : c)) : [...prev, updated];
    });
  };

  const handleDeleteCharacter = (id: string) => {
    setCharacters((prev) => {
      const remaining = prev.filter((c) => c.id !== id);
      if (selectedCharacterId === id && remaining[0]) {
        setSelectedCharacterId(remaining[0].id);
      }
      return remaining;
    });
    setWindows((prev) => prev.filter((w) => w.characterId !== id));
  };

  const handleMountCharacter = (characterId: string, roomId: 'stage' | 'private' = 'stage') => {
    const char = characters.find((c) => c.id === characterId);
    if (!char) return;
    const nextOrder = windows.length > 0 ? Math.max(...windows.map((w) => w.order)) + 1 : 0;
    const newWindow: WindowRuntime = {
      windowId: `win-${char.id}-${Date.now().toString(36).slice(-4)}`,
      characterId: char.id,
      order: nextOrder,
      paused: false,
      muted: false,
      currentStateId: char.stateMachine.initialState,
      lastTransitionReason: `Mounted into ${roomId === 'private' ? 'Private Crew' : 'Main Stage'}.`,
      lastRagHits: [],
      lastLatencyMs: null,
      lastBackendUsed: null,
      turnCount: 0,
      error: null,
      busy: false,
      speaking: false,
      roomId,
    };
    setWindows((prev) => [...prev, newWindow]);
    setEvents((prev) =>
      appendStageEvent(
        prev,
        createStageEvent(prev, {
          kind: 'system_notice',
          sourceWindowId: newWindow.windowId,
          sourceName: 'Stage Runtime',
          sourceRole: 'director_bus',
          target: 'all',
          text: `Mounted "${char.name}" (.rigforge) into ${roomId === 'private' ? 'Private Crew' : 'Main Stage'}.`,
          roomId,
        }),
      ),
    );
    setView((prev) => (prev === 'desktop' ? 'desktop' : 'stage'));
  };

  const handleMoveWindowToRoom = (windowId: string, targetRoom: 'stage' | 'private') => {
    setWindows((prev) =>
      prev.map((w) => (w.windowId === windowId ? { ...w, roomId: targetRoom } : w)),
    );
  };

  const handleRemoveWindow = (windowId: string) => {
    setWindows((prev) => prev.filter((w) => w.windowId !== windowId));
  };

  const handleTogglePause = (windowId: string) => {
    setWindows((prev) =>
      prev.map((w) => (w.windowId === windowId ? { ...w, paused: !w.paused } : w)),
    );
  };

  const clearSpeakingTimer = (windowId: string) => {
    const existing = speakingTimersRef.current.get(windowId);
    if (existing !== undefined) {
      window.clearTimeout(existing);
      speakingTimersRef.current.delete(windowId);
    }
  };

  const handleToggleMute = (windowId: string) => {
    setWindows((prev) =>
      prev.map((w) => {
        if (w.windowId !== windowId) return w;
        const nextMuted = !w.muted;
        if (nextMuted) {
          clearSpeakingTimer(windowId);
          stopAgentSpeech(windowId);
          return { ...w, muted: true, speaking: false };
        }
        return { ...w, muted: false };
      }),
    );
  };

  const handleSwapCharacter = (windowId: string, characterId: string) => {
    const nextChar = characters.find((c) => c.id === characterId);
    if (!nextChar) return;
    setWindows((prev) =>
      prev.map((w) =>
        w.windowId === windowId
          ? {
              ...w,
              characterId: nextChar.id,
              currentStateId: nextChar.stateMachine.initialState,
              lastTransitionReason: `Hot-swapped to ${nextChar.name}.`,
              lastRagHits: [],
              error: null,
            }
          : w,
      ),
    );
  };

  const handleSpeak = async (
    windowId: string,
    text: string,
    allowSimultaneous = false,
    spatial?: { pan: number; gain: number },
  ): Promise<void> => {
    const win = windows.find((w) => w.windowId === windowId);
    const char = win ? characters.find((c) => c.id === win.characterId) : null;
    if (!win || !char || win.muted) return;

    const line = text.trim() || `${char.name} is ready on stage.`;
    const timeline = textToVisemeTimeline(line, char.voice.speed, char.appearance.skeleton?.visemeMap);
    const fallbackMs = Math.min(6500, Math.max(2200, getTimelineDurationMs(timeline)));

    if (!allowSimultaneous) {
      speakingTimersRef.current.forEach((timerId) => window.clearTimeout(timerId));
      speakingTimersRef.current.clear();
      setWindows((prev) =>
        prev.map((w) => ({ ...w, speaking: w.windowId === windowId })),
      );
    } else {
      clearSpeakingTimer(windowId);
      setWindows((prev) =>
        prev.map((w) => (w.windowId === windowId ? { ...w, speaking: true } : w)),
      );
    }

    const rigVoice = char.rigProfile
      ? resolveVoiceProfile(getEffectiveSpecies(char.rigProfile).id, char.rigProfile.id)
      : undefined;

    const startedAt = performance.now();
    const res = await speakWithVoiceProfile(line, char.voice, services.kokoroEndpoint, {
      agentKey: windowId,
      role: char.role,
      roomId: win.roomId === 'private' ? 'private' : 'stage',
      allowSimultaneous,
      spatial,
      rigVoice,
    });
    const elapsed = performance.now() - startedAt;

    if (res.used === 'kokoro' || (res.used === 'browser-fallback' && elapsed >= 1200)) {
      setWindows((prev) =>
        prev.map((w) => (w.windowId === windowId ? { ...w, speaking: false } : w)),
      );
      return;
    }

    // Keep viseme lip-sync animated when headless / browser TTS returns silently or fails
    const remainingMs = Math.max(1800, fallbackMs - (res.used === 'none' ? 0 : elapsed));
    await new Promise<void>((resolve) => {
      const timerId = window.setTimeout(() => {
        speakingTimersRef.current.delete(windowId);
        setWindows((prev) =>
          prev.map((w) => (w.windowId === windowId ? { ...w, speaking: false } : w)),
        );
        resolve();
      }, remainingMs);
      speakingTimersRef.current.set(windowId, timerId);
    });
  };

  const handleStopAllSpeech = () => {
    speakingTimersRef.current.forEach((timerId) => window.clearTimeout(timerId));
    speakingTimersRef.current.clear();
    stopAllSpeech();
    setWindows((prev) => prev.map((w) => (w.speaking ? { ...w, speaking: false } : w)));
  };

  const handleSpeakAll = (spatialByWindow?: Record<string, { pan: number; gain: number }>) => {
    windows.forEach((win) => {
      if ((win.roomId === 'private' ? 'private' : 'stage') !== 'stage' || win.muted) return;
      const char = characters.find((c) => c.id === win.characterId);
      if (!char) return;
      const latest = [...events]
        .reverse()
        .find((ev) => (ev.roomId === 'private' ? 'private' : 'stage') === 'stage' && ev.kind === 'agent_output' && ev.sourceWindowId === win.windowId);
      const line = latest?.text || char.appearance.idleMood || `${char.name} standing by.`;
      void handleSpeak(win.windowId, line, true, spatialByWindow?.[win.windowId]);
    });
  };

  const handleDispatchPrompt = async (
    text: string,
    mode: 'prompt' | 'broadcast',
    targetWindowId: 'all' | string,
    roomId: 'stage' | 'private' = 'stage',
  ): Promise<Array<{ windowId: string; characterId: string; name: string; role: 'director' | 'friendbot'; text: string }>> => {
    if (roomId === 'stage') handleStopAllSpeech();
    const isBroadcast = mode === 'broadcast';
    const currentRoomBroadcast = roomId === 'private' ? privateBroadcast : activeBroadcast;
    const effectiveBroadcast = isBroadcast ? text : currentRoomBroadcast;

    if (isBroadcast) {
      if (roomId === 'private') setPrivateBroadcast(text);
      else setActiveBroadcast(text);
    }

    const inboundEvent = createStageEvent(events, {
      kind: isBroadcast ? 'director_broadcast' : 'user_prompt',
      sourceWindowId: null,
      sourceName: isBroadcast ? (roomId === 'private' ? 'Private Bus' : 'Director Bus') : 'You',
      sourceRole: isBroadcast ? 'director_bus' : 'user',
      target: targetWindowId,
      text,
      roomId,
    });

    const baseStream = appendStageEvent(events, inboundEvent);
    setEvents(baseStream);

    const eligibleWindows = windows.filter(
      (w) =>
        !w.paused &&
        (w.roomId === 'private' ? 'private' : 'stage') === roomId &&
        (targetWindowId === 'all' || w.windowId === targetWindowId) &&
        characters.some((c) => c.id === w.characterId),
    );

    if (eligibleWindows.length === 0) return [];

    setIsDispatching(true);
    const eligibleIds = new Set(eligibleWindows.map((w) => w.windowId));
    setWindows((prev) =>
      prev.map((w) => (eligibleIds.has(w.windowId) ? { ...w, busy: true, error: null } : w)),
    );

    const producedReplies: Array<{
      windowId: string;
      characterId: string;
      name: string;
      role: 'director' | 'friendbot';
      text: string;
    }> = [];

    // Concurrent execution across isolated agent windows inside the target room
    const latestMemory = getLatestMemorySnippet(memories, undefined, roomId);
    await Promise.allSettled(
      eligibleWindows.map(async (win) => {
        const char = characters.find((c) => c.id === win.characterId)!;
        const stageMemoryBlock = buildMemoryContextBlock(memories, char.id, 3, roomId);
        const result = await runWindowTurn({
          character: char,
          runtime: win,
          recentEvents: baseStream,
          activeBroadcast: effectiveBroadcast,
          inputText: text,
          stageMemoryBlock,
          stageMemoryTitle: latestMemory?.title ?? '',
        });

        setWindows((prev) =>
          prev.map((item) =>
            item.windowId === win.windowId
              ? {
                  ...item,
                  busy: false,
                  currentStateId: result.nextStateId,
                  lastTransitionReason: result.transitionReason,
                  lastRagHits: result.ragTitles,
                  lastLatencyMs: result.latencyMs,
                  lastBackendUsed: result.backend,
                  turnCount: item.turnCount + 1,
                  error: result.error,
                  lastReaction: result.matchedReaction ?? null,
                }
              : item,
          ),
        );

        setEvents((prev) => {
          let nextStream = prev;
          if (result.stateChanged) {
            nextStream = appendStageEvent(
              nextStream,
              createStageEvent(nextStream, {
                kind: 'state_transition',
                sourceWindowId: win.windowId,
                sourceName: char.name,
                sourceRole: char.role,
                target: 'all',
                text: `${win.currentStateId} → ${result.nextStateId}: ${result.transitionReason}`,
                stateId: result.nextStateId,
                roomId,
              }),
            );
          }
          nextStream = appendStageEvent(
            nextStream,
            createStageEvent(nextStream, {
              kind: 'agent_output',
              sourceWindowId: win.windowId,
              sourceName: char.name,
              sourceRole: char.role,
              target: 'all',
              text: result.text,
              stateId: result.nextStateId,
              ragTitles: result.ragTitles,
              backend: result.backend,
              latencyMs: result.latencyMs,
              roomId,
            }),
          );
          return nextStream;
        });

        producedReplies.push({
          windowId: win.windowId,
          characterId: char.id,
          name: char.name,
          role: char.role,
          text: result.text,
        });
      }),
    );

    setIsDispatching(false);
    return producedReplies;
  };

  const handleRestoreDefaults = () => {
    setCharacters(DEFAULT_CHARACTERS);
    setWindows(createInitialWindows(DEFAULT_CHARACTERS));
    setSelectedCharacterId(DEFAULT_CHARACTERS[0].id);
    setActiveBroadcast('');
  };

  const handleCreateNewAndOpenEditor = () => {
    const fresh = createBlankCharacter(`Agent ${characters.length + 1}`);
    fresh.id = `agent-${Date.now().toString(36).slice(-5)}`;
    handleSaveCharacter(fresh);
    setSelectedCharacterId(fresh.id);
    setView('rigforge');
  };

  const activeNavLabel = NAV_ITEMS.find((n) => n.id === view)?.label ?? 'Stage';

  const SidebarContent = (
    <div className="flex h-full flex-col justify-between">
      <div>
        <div className="flex h-14 items-center border-b border-slate-200 px-5 dark:border-slate-800">
          <button
            type="button"
            onClick={() => {
              setView('stage');
              setMobileNavOpen(false);
            }}
            className="whitespace-nowrap font-display text-lg font-semibold tracking-tight text-slate-900 dark:text-slate-100"
          >
            Stage Framework
          </button>
        </div>

        <nav aria-label="Workspace navigation" className="space-y-1 p-3">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = view === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => {
                  setView(item.id);
                  setMobileNavOpen(false);
                }}
                className={`flex w-full items-center gap-2.5 whitespace-nowrap rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                  active
                    ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800/70 dark:hover:text-slate-100'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                {item.label}
              </button>
            );
          })}
        </nav>
      </div>

      <div className="space-y-3 border-t border-slate-200 p-4 dark:border-slate-800">
        <div className="text-xs text-slate-500 dark:text-slate-400">
          <p className="font-medium text-slate-700 dark:text-slate-300">Local-First Runtime</p>
          <p className="mt-0.5 tabular-nums">
            {windows.length} windows · {characters.length} packages
          </p>
        </div>
        <button
          type="button"
          onClick={() => setTheme((prev) => (prev === 'light' ? 'dark' : 'light'))}
          className="flex w-full items-center justify-between rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
        >
          <span>{theme === 'light' ? 'Dark Mode' : 'Light Mode'}</span>
          {theme === 'light' ? <Moon className="h-3.5 w-3.5" /> : <Sun className="h-3.5 w-3.5" />}
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-[#F5F7F9] text-slate-900 dark:bg-[#0D1117] dark:text-slate-100">
      {/* Desktop Sidebar */}
      <aside className="hidden w-[236px] shrink-0 border-r border-slate-200 bg-white lg:sticky lg:top-0 lg:block lg:h-screen dark:border-slate-800 dark:bg-[#11161D]">
        {SidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileNavOpen && (
        <div
          className="fixed inset-0 z-50 flex lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Mobile navigation"
        >
          <div
            className="fixed inset-0 bg-slate-950/40"
            onClick={() => setMobileNavOpen(false)}
          />
          <aside className="relative z-10 h-full w-[250px] border-r border-slate-200 bg-white dark:border-slate-800 dark:bg-[#11161D]">
            <button
              type="button"
              onClick={() => setMobileNavOpen(false)}
              aria-label="Close navigation menu"
              className="absolute right-3 top-3 flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <X className="h-4 w-4" />
            </button>
            {SidebarContent}
          </aside>
        </div>
      )}

      {/* Main Content Shell */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Bar Contract: Breadcrumb + Primary Action */}
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-4 border-b border-slate-200 bg-white/95 px-4 backdrop-blur-xs sm:px-6 dark:border-slate-800 dark:bg-[#11161D]/95">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open navigation menu"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100 lg:hidden dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="flex min-w-0 items-center gap-2 text-sm">
              <span className="hidden text-slate-400 sm:inline dark:text-slate-500">
                Stage Framework
              </span>
              <span className="hidden text-slate-300 sm:inline dark:text-slate-700" aria-hidden="true">
                /
              </span>
              <h1 className="truncate font-semibold text-slate-900 dark:text-slate-100">
                {activeNavLabel}
              </h1>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {view === 'desktop' && (
              <>
                <button
                  type="button"
                  data-testid="header-scenes-btn"
                  onClick={() => setOpenMenuRequest({ tab: 'scenes', nonce: Date.now() })}
                  title="Record and replay .scene.json timelines"
                  className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  <Clapperboard className="h-3.5 w-3.5 text-rose-500" aria-hidden="true" />
                  Scenes
                </button>
                <button
                  type="button"
                  data-testid="header-memory-btn"
                  onClick={() => setOpenMenuRequest({ tab: 'memory', nonce: Date.now() })}
                  title="Local stage memory digests injected into next sessions"
                  className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  <History className="h-3.5 w-3.5 text-emerald-500" aria-hidden="true" />
                  Memory
                  {memories.filter((m) => m.enabled).length > 0 && (
                    <span className="font-mono text-[11px] text-emerald-600 dark:text-emerald-400">
                      ({memories.filter((m) => m.enabled).length})
                    </span>
                  )}
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => setAddModalOpen(true)}
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              Add Window
            </button>
          </div>
        </header>

        {/* Active View */}
        <main
          className={
            view === 'desktop'
              ? 'w-full flex-1 p-0'
              : 'mx-auto w-full max-w-[1440px] flex-1 p-4 sm:p-6'
          }
        >
          {view === 'desktop' && (
            <DesktopOsView
              windows={windows}
              characters={characters}
              events={events}
              activeBroadcast={activeBroadcast}
              privateBroadcast={privateBroadcast}
              themeMode={theme}
              services={services}
              isDispatching={isDispatching}
              memories={memories}
              openMenuRequest={openMenuRequest}
              onSaveSessionMemory={(title, clearAfterSave, roomId = 'stage') => {
                const digest = buildSessionDigest({
                  events,
                  characters,
                  activeBroadcast: roomId === 'private' ? privateBroadcast : activeBroadcast,
                  title,
                  roomId,
                });
                setMemories((prev) => [digest, ...prev].slice(0, 30));
                if (clearAfterSave) {
                  setEvents((prev) =>
                    prev.filter((e) => (e.roomId === 'private' ? 'private' : 'stage') !== roomId),
                  );
                  if (roomId === 'private') setPrivateBroadcast('');
                  else setActiveBroadcast('');
                }
                return digest;
              }}
              onToggleMemoryEnabled={(id) =>
                setMemories((prev) =>
                  prev.map((m) => (m.id === id ? { ...m, enabled: !m.enabled } : m)),
                )
              }
              onDeleteMemory={(id) => setMemories((prev) => prev.filter((m) => m.id !== id))}
              onImportMemories={(incoming) =>
                setMemories((prev) => {
                  const existingIds = new Set(prev.map((m) => m.id));
                  const fresh = incoming.filter((m) => !existingIds.has(m.id));
                  return [...fresh, ...prev].slice(0, 30);
                })
              }
              onClearMemories={() => setMemories([])}
              onToggleThemeMode={setTheme}
              onDispatchPrompt={(text, mode, target, roomId = 'stage') =>
                handleDispatchPrompt(text, mode, target, roomId)
              }
              onMoveWindowToRoom={handleMoveWindowToRoom}
              onToggleMute={handleToggleMute}
              onSpeak={(winId, text, allowSimultaneous, spatial) =>
                handleSpeak(winId, text, allowSimultaneous, spatial)
              }
              onSpeakAll={handleSpeakAll}
              onStopAllSpeech={handleStopAllSpeech}
              onRemoveWindow={handleRemoveWindow}
              onMountCharacter={handleMountCharacter}
              onUpdateCharacter={handleSaveCharacter}
              onRestoreDefaults={handleRestoreDefaults}
              onClearBroadcast={() => setActiveBroadcast('')}
              onClearPrivateBroadcast={() => setPrivateBroadcast('')}
              onNavigateTab={(tab) => setView(tab)}
            />
          )}

          {view === 'stage' && (
            <StageView
              windows={windows}
              characters={characters}
              events={events}
              activeBroadcast={activeBroadcast}
              isDispatching={isDispatching}
              onDispatchPrompt={(text, mode, target) => void handleDispatchPrompt(text, mode, target)}
              onTogglePause={handleTogglePause}
              onToggleMute={handleToggleMute}
              onSpeak={(winId, text) => void handleSpeak(winId, text)}
              onSwapCharacter={handleSwapCharacter}
              onInspectCharacter={(charId) => {
                setSelectedCharacterId(charId);
                setView('rigforge');
              }}
              onRemoveWindow={handleRemoveWindow}
              onOpenAddWindow={() => setAddModalOpen(true)}
              onRestoreDefaults={handleRestoreDefaults}
              onClearStream={() => setEvents([])}
              onClearBroadcast={() => setActiveBroadcast('')}
            />
          )}

          {view === 'rigforge' && (
            <RigForgeEditor
              characters={characters}
              selectedId={selectedCharacterId}
              kokoroEndpoint={services.kokoroEndpoint}
              onSelectId={setSelectedCharacterId}
              onSaveCharacter={handleSaveCharacter}
              onDeleteCharacter={handleDeleteCharacter}
              onMountCharacter={handleMountCharacter}
            />
          )}

          {view === 'mcp' && (
            <McpConsoleView
              characters={characters}
              services={services}
              onUpdateServices={setServices}
            />
          )}

          {view === 'architecture' && <BlueprintView />}
        </main>
      </div>

      <AddWindowModal
        open={addModalOpen}
        characters={characters}
        onClose={() => setAddModalOpen(false)}
        onMount={handleMountCharacter}
        onCreateNew={handleCreateNewAndOpenEditor}
      />
    </div>
  );
}
