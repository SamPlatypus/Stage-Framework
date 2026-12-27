import { useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  MessageSquarePlus,
  Radio,
  Send,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { StageAvatarTile } from './StageAvatarTile';
import type { RigForgeCharacter, StageEvent, WindowRuntime } from '../lib/types';

interface PrivateCrewPanelProps {
  windows: WindowRuntime[];
  characters: RigForgeCharacter[];
  events: StageEvent[];
  privateBroadcast: string;
  privateBusMuted: boolean;
  isDispatching: boolean;
  onToggleBusMute: () => void;
  onClearPrivateBroadcast: () => void;
  onDispatchPrivate: (
    text: string,
    mode: 'prompt' | 'broadcast',
    target: 'all' | string,
  ) => Promise<void>;
  onSpeakWindow: (windowId: string, text: string) => void;
  onPromoteToStage: (windowId: string) => void;
  onPitchToStage: (text: string, sourceName: string) => void;
  onToggleWindowMute: (windowId: string) => void;
  onRemoveWindow: (windowId: string) => void;
  onMountIntoPrivate: (characterId: string) => void;
}

export function PrivateCrewPanel({
  windows,
  characters,
  events,
  privateBroadcast,
  privateBusMuted,
  isDispatching,
  onToggleBusMute,
  onClearPrivateBroadcast,
  onDispatchPrivate,
  onSpeakWindow,
  onPromoteToStage,
  onPitchToStage,
  onToggleWindowMute,
  onRemoveWindow,
  onMountIntoPrivate,
}: PrivateCrewPanelProps) {
  const [draft, setDraft] = useState('');
  const [target, setTarget] = useState<'all' | string>('all');
  const [mountId, setMountId] = useState<string>(
    () => characters[characters.length - 1]?.id ?? characters[0]?.id ?? '',
  );
  const [focusedPrivateId, setFocusedPrivateId] = useState<string | null>(null);
  const [transcriptOpen, setTranscriptOpen] = useState(false);
  const [densityMode, setDensityMode] = useState<'auto' | 'compact' | 'standard'>('auto');
  const [lastPitchedId, setLastPitchedId] = useState<string | null>(null);
  const logEndRef = useRef<HTMLDivElement | null>(null);
  const stageAreaRef = useRef<HTMLDivElement | null>(null);
  const [stageAreaWidth, setStageAreaWidth] = useState(420);

  const charById = new Map(characters.map((c) => [c.id, c]));
  const roomEvents = events.filter((e) => e.roomId === 'private');
  const latestEvent = roomEvents.length > 0 ? roomEvents[roomEvents.length - 1] : null;

  // Keep private target selector valid when bots move or close
  useEffect(() => {
    if (target !== 'all' && !windows.some((w) => w.windowId === target)) {
      setTarget('all');
    }
  }, [windows, target]);

  // Measure live width so avatar tiles adapt cleanly between split and full Private view
  useEffect(() => {
    const el = stageAreaRef.current;
    if (!el) return;
    const sync = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0) setStageAreaWidth(rect.width);
    };
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Scroll transcript to newest line when open
  useEffect(() => {
    if (transcriptOpen) {
      logEndRef.current?.scrollIntoView({ block: 'end' });
    }
  }, [roomEvents.length, transcriptOpen]);

  const submit = (mode: 'prompt' | 'broadcast') => {
    const clean = draft.trim();
    if (!clean || isDispatching) return;
    setDraft('');
    setTranscriptOpen(true);
    void onDispatchPrivate(clean, mode, target);
  };

  const cols =
    windows.length <= 1 || stageAreaWidth < 430
      ? 1
      : stageAreaWidth >= 900 && windows.length >= 3
        ? 3
        : 2;

  const isCompact =
    densityMode === 'compact' ||
    (densityMode === 'auto' && windows.length >= 2 && stageAreaWidth < 500);

  const handlePitch = (id: string, text: string, sourceName: string) => {
    const clean = text.trim();
    if (!clean) return;
    setLastPitchedId(id);
    onPitchToStage(clean, sourceName);
    window.setTimeout(() => {
      setLastPitchedId((prev) => (prev === id ? null : prev));
    }, 1800);
  };

  const latestAgentEvent = [...roomEvents].reverse().find((ev) => ev.kind === 'agent_output') ?? null;

  return (
    <aside
      data-testid="private-crew-panel"
      aria-label="Private Crew broadcast zone"
      className="flex h-full min-h-0 min-w-0 flex-col border-l border-amber-500/30 bg-[#0b0e14] text-slate-100"
      style={{
        backgroundImage:
          'radial-gradient(ellipse 80% 48% at 50% -10%, rgba(245,158,11,0.14), transparent 65%), linear-gradient(180deg, #11151d 0%, #090c11 100%)',
      }}
    >
      {/* Compact Header */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-amber-500/20 bg-amber-950/20 px-3 py-1.5">
        <div className="min-w-0">
          <p className="truncate text-xs font-semibold text-amber-200">Private Crew Stage</p>
          <p className="truncate text-[10px] text-amber-200/60">
            Isolated live avatars · {windows.length} bot{windows.length === 1 ? '' : 's'}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {windows.length >= 2 && (
            <button
              type="button"
              data-testid="private-density-btn"
              onClick={() =>
                setDensityMode((m) => (m === 'standard' ? 'compact' : m === 'compact' ? 'auto' : 'standard'))
              }
              title={`Avatar sizing: ${densityMode} (click to cycle)`}
              className={`inline-flex h-6 shrink-0 items-center rounded-md border px-1.5 text-[10px] font-medium transition-colors ${
                isCompact
                  ? 'border-amber-500/45 bg-amber-500/15 text-amber-200'
                  : 'border-slate-700 bg-slate-900 text-slate-300 hover:text-white'
              }`}
            >
              {isCompact ? 'Fit' : 'Std'}
            </button>
          )}
          <button
            type="button"
            data-testid="private-bus-mute-btn"
            aria-pressed={privateBusMuted}
            onClick={onToggleBusMute}
            title={privateBusMuted ? 'Unmute Private Crew audio bus' : 'Mute Private Crew audio bus'}
            className={`inline-flex h-6 shrink-0 items-center gap-1 rounded-md border px-2 text-[10px] font-medium transition-colors ${
              privateBusMuted
                ? 'border-amber-500/50 bg-amber-500/20 text-amber-200'
                : 'border-slate-700 bg-slate-900 text-slate-300 hover:text-white'
            }`}
          >
            {privateBusMuted ? <VolumeX className="h-3 w-3" /> : <Volume2 className="h-3 w-3" />}
            {privateBusMuted ? 'Muted' : 'Bus On'}
          </button>
        </div>
      </div>

      {/* Add RigForge Bot Toolbar */}
      {characters.length > 0 && (
        <div className="flex shrink-0 items-center gap-1.5 border-b border-slate-800/80 bg-slate-950/55 px-2.5 py-1.5">
          <select
            value={mountId}
            onChange={(e) => setMountId(e.target.value)}
            aria-label="Choose bot to add to Private Crew"
            className="h-6 min-w-0 flex-1 rounded border border-slate-700 bg-slate-950 px-1.5 text-[10px] text-slate-200"
          >
            {characters.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} ({c.role})
              </option>
            ))}
          </select>
          <button
            type="button"
            data-testid="private-mount-btn"
            onClick={() => mountId && onMountIntoPrivate(mountId)}
            className="inline-flex h-6 shrink-0 items-center gap-1 rounded border border-amber-500/40 bg-amber-500/15 px-2 text-[10px] font-semibold text-amber-200 hover:bg-amber-500/25"
          >
            <MessageSquarePlus className="h-3 w-3" />
            Add Bot
          </button>
        </div>
      )}

      {/* Private Broadcast Banner */}
      {privateBroadcast && (
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-amber-500/25 bg-amber-500/10 px-3 py-1 text-[11px] text-amber-100">
          <span className="truncate">
            <strong className="mr-1 font-semibold text-amber-300">Cue:</strong>
            {privateBroadcast}
          </span>
          <button
            type="button"
            onClick={onClearPrivateBroadcast}
            aria-label="Clear private broadcast cue"
            className="rounded p-0.5 text-amber-300/80 hover:bg-amber-500/20 hover:text-amber-100"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      )}

      {/* Live RigForge Character Avatar Stage Grid */}
      <div
        ref={stageAreaRef}
        data-testid="private-avatars-stage"
        className="min-h-0 flex-1 overflow-y-auto p-2.5"
      >
        {windows.length === 0 ? (
          <div className="flex h-full min-h-[180px] flex-col items-center justify-center rounded-xl border border-dashed border-amber-500/25 bg-slate-950/35 p-4 text-center">
            <p className="text-xs font-medium text-amber-100/90">No avatars backstage yet</p>
            <p className="mt-1 max-w-[240px] text-[11px] text-slate-400">
              Move a character from Main Stage or pick a .rigforge bot above to load their live animated window here.
            </p>
          </div>
        ) : (
          <div
            data-compact-grid={isCompact ? 'true' : 'false'}
            className={isCompact ? 'grid gap-2' : 'grid gap-2.5'}
            style={{
              gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
              gridAutoRows: isCompact
                ? 'minmax(160px, 1fr)'
                : cols === 1 && windows.length === 1
                  ? 'minmax(270px, 1fr)'
                  : 'minmax(248px, 1fr)',
            }}
          >
            {windows.map((w, idx) => {
              const c = charById.get(w.characterId);
              if (!c) return null;
              const latestSpeech = [...roomEvents]
                .reverse()
                .find((ev) => ev.kind === 'agent_output' && ev.sourceWindowId === w.windowId);
              const tileWidth = Math.max(180, Math.floor((stageAreaWidth - 20 - (cols - 1) * 10) / cols));
              return (
                <StageAvatarTile
                  key={w.windowId}
                  runtime={w}
                  character={c}
                  layout="grid"
                  compact={isCompact}
                  testIdPrefix="private-tile"
                  latestSpeechText={latestSpeech?.text || c.appearance.idleMood}
                  bounds={{ x: 0, y: 0, w: tileWidth, h: isCompact ? 168 : 240, z: 10 + idx }}
                  spatialEnabled={false}
                  isFocused={focusedPrivateId === w.windowId}
                  onFocus={() => setFocusedPrivateId(w.windowId)}
                  onPromoteToStage={() => onPromoteToStage(w.windowId)}
                  onClose={() => onRemoveWindow(w.windowId)}
                  onToggleMute={() => onToggleWindowMute(w.windowId)}
                  onSpeakSample={() => {
                    if (!privateBusMuted) {
                      onSpeakWindow(w.windowId, latestSpeech?.text || c.appearance.idleMood);
                    }
                  }}
                />
              );
            })}
          </div>
        )}
      </div>

      {/* Collapsible Isolated Transcript Drawer */}
      <div className="shrink-0 border-t border-slate-800/90 bg-slate-950/75">
        <div className="flex items-center gap-1 pr-2">
          <button
            type="button"
            data-testid="private-transcript-toggle"
            aria-expanded={transcriptOpen}
            onClick={() => setTranscriptOpen((prev) => !prev)}
            className="flex min-w-0 flex-1 items-center justify-between gap-2 px-3 py-1.5 text-left text-[10.5px] transition-colors hover:bg-slate-900/70"
          >
            <span className="min-w-0 flex-1 truncate">
              <strong className="mr-1.5 font-semibold text-amber-300">
                Chat ({roomEvents.length})
              </strong>
              <span className="text-slate-400">
                {latestEvent
                  ? `${latestEvent.sourceName}: ${latestEvent.text}`
                  : 'Private scratchpad — isolated from Main Stage & WebM'}
              </span>
            </span>
            {transcriptOpen ? (
              <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-400" />
            ) : (
              <ChevronUp className="h-3.5 w-3.5 shrink-0 text-slate-400" />
            )}
          </button>
          {latestAgentEvent && !transcriptOpen && (
            <button
              type="button"
              data-testid="private-quick-pitch-btn"
              onClick={() => handlePitch(latestAgentEvent.id, latestAgentEvent.text, latestAgentEvent.sourceName)}
              title="Immediately broadcast latest Private reply to Main Stage"
              className="inline-flex h-5 shrink-0 items-center gap-1 rounded border border-blue-500/45 bg-blue-500/15 px-1.5 text-[9.5px] font-semibold text-blue-200 hover:bg-blue-500/30"
            >
              <Radio className="h-2.5 w-2.5" />
              {lastPitchedId === latestAgentEvent.id ? 'Pitched' : 'Pitch'}
            </button>
          )}
        </div>

        {transcriptOpen && (
          <div className="max-h-36 space-y-1.5 overflow-y-auto border-t border-slate-800/70 px-2.5 py-2 text-[11px]">
            {roomEvents.length === 0 ? (
              <p className="py-1 text-center text-[10.5px] text-slate-500">
                No private messages yet.
              </p>
            ) : (
              roomEvents.map((ev) => (
                <div
                  key={ev.id}
                  data-testid="private-event-item"
                  className={`rounded-md border px-2 py-1.5 ${
                    ev.kind === 'user_prompt' || ev.kind === 'director_broadcast'
                      ? 'ml-4 border-amber-500/35 bg-amber-500/10'
                      : 'border-slate-800 bg-slate-900/80'
                  }`}
                >
                  <div className="mb-0.5 flex items-center justify-between gap-2 text-[9.5px] text-slate-400">
                    <span className="truncate font-semibold text-amber-200/90">{ev.sourceName}</span>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {ev.kind === 'agent_output' && (
                        <button
                          type="button"
                          data-testid="private-pitch-btn"
                          onClick={() => handlePitch(ev.id, ev.text, ev.sourceName)}
                          title="Immediately broadcast this reply to Main Stage"
                          className="inline-flex items-center gap-1 rounded border border-blue-500/45 bg-blue-500/15 px-1.5 py-0.5 text-[9.5px] font-semibold text-blue-200 transition-colors hover:bg-blue-500/30"
                        >
                          <Radio className="h-2.5 w-2.5" />
                          {lastPitchedId === ev.id ? 'Pitched' : 'Pitch to Stage'}
                        </button>
                      )}
                      <span className="font-mono">{ev.timestamp.slice(11, 16)}</span>
                    </div>
                  </div>
                  <p className="leading-snug text-slate-200">{ev.text}</p>
                </div>
              ))
            )}
            <div ref={logEndRef} />
          </div>
        )}
      </div>

      {/* Private Composer */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit('prompt');
        }}
        className="shrink-0 space-y-1.5 border-t border-slate-800 bg-slate-950/90 p-2"
      >
        <div className="flex items-center gap-1.5">
          <select
            value={target}
            onChange={(e) => setTarget(e.target.value)}
            aria-label="Private Crew target"
            className="h-7 rounded border border-slate-700 bg-slate-900 px-1.5 text-[10px] text-slate-200"
          >
            <option value="all">All Private</option>
            {windows.map((w) => {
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
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Message private crew…"
            aria-label="Message private crew"
            className="h-7 min-w-0 flex-1 rounded border border-slate-700 bg-slate-900 px-2 text-[11px] text-slate-100 placeholder:text-slate-500 focus:border-amber-500 focus:outline-none"
          />
        </div>
        <div className="flex items-center justify-end gap-1.5">
          <button
            type="button"
            disabled={isDispatching || !draft.trim() || windows.length === 0}
            onClick={() => submit('broadcast')}
            className="rounded border border-amber-500/40 bg-amber-500/15 px-2.5 py-1 text-[10px] font-semibold text-amber-200 hover:bg-amber-500/25 disabled:opacity-45"
          >
            Cue All
          </button>
          <button
            type="submit"
            disabled={isDispatching || !draft.trim() || windows.length === 0}
            className="inline-flex items-center gap-1 rounded bg-amber-600 px-2.5 py-1 text-[10px] font-semibold text-white hover:bg-amber-500 disabled:opacity-45"
          >
            <Send className="h-3 w-3" />
            Send
          </button>
        </div>
      </form>
    </aside>
  );
}
