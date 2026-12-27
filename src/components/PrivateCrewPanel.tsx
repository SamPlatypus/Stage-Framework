import { useState } from 'react';
import {
  ArrowLeftToLine,
  MessageSquarePlus,
  Send,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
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
  onDispatchPrivate: (text: string, mode: 'prompt' | 'broadcast', target: 'all' | string) => Promise<void>;
  onPromoteToStage: (windowId: string) => void;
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
  onPromoteToStage,
  onToggleWindowMute,
  onRemoveWindow,
  onMountIntoPrivate,
}: PrivateCrewPanelProps) {
  const [draft, setDraft] = useState('');
  const [target, setTarget] = useState<'all' | string>('all');
  const [mountId, setMountId] = useState<string>(() => characters[characters.length - 1]?.id ?? characters[0]?.id ?? '');

  const charById = new Map(characters.map((c) => [c.id, c]));
  const roomEvents = events.filter((e) => e.roomId === 'private');

  const submit = (mode: 'prompt' | 'broadcast') => {
    const clean = draft.trim();
    if (!clean || isDispatching) return;
    setDraft('');
    void onDispatchPrivate(clean, mode, target);
  };

  return (
    <aside
      data-testid="private-crew-panel"
      aria-label="Private Crew broadcast zone"
      className="flex h-full min-h-0 min-w-0 flex-col border-l border-amber-500/30 bg-[#0d1118] text-slate-100"
    >
      {/* Header */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-amber-500/20 bg-amber-950/20 px-3 py-2">
        <div className="min-w-0">
          <p className="truncate text-xs font-semibold text-amber-200">
            Private Crew
          </p>
          <p className="truncate text-[10px] text-amber-200/60">
            Isolated scratchpad · {windows.length} bot{windows.length === 1 ? '' : 's'}
          </p>
        </div>
        <button
          type="button"
          data-testid="private-bus-mute-btn"
          aria-pressed={privateBusMuted}
          onClick={onToggleBusMute}
          title={privateBusMuted ? 'Unmute Private Crew audio bus' : 'Mute Private Crew audio bus'}
          className={`inline-flex h-7 items-center gap-1 rounded-md border px-2 text-[10px] font-medium transition-colors ${
            privateBusMuted
              ? 'border-amber-500/50 bg-amber-500/20 text-amber-200'
              : 'border-slate-700 bg-slate-900 text-slate-300 hover:text-white'
          }`}
        >
          {privateBusMuted ? <VolumeX className="h-3 w-3" /> : <Volume2 className="h-3 w-3" />}
          {privateBusMuted ? 'Muted' : 'Bus On'}
        </button>
      </div>

      {/* Private Broadcast Banner */}
      {privateBroadcast && (
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-amber-500/25 bg-amber-500/10 px-3 py-1.5 text-[11px] text-amber-100">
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

      {/* Mounted Pet Bots Strip */}
      <div className="shrink-0 space-y-1.5 border-b border-slate-800/80 px-3 py-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {windows.length === 0 ? (
            <span className="text-[11px] text-slate-400">
              No bots backstage yet. Move one from Main Stage or add below.
            </span>
          ) : (
            windows.map((w) => {
              const c = charById.get(w.characterId);
              if (!c) return null;
              return (
                <div
                  key={w.windowId}
                  data-testid={`private-bot-chip-${c.name.toLowerCase()}`}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-900/90 px-2 py-1 text-[11px]"
                >
                  <img
                    src={c.appearance.avatarUrl}
                    alt={c.name}
                    className="h-4 w-4 rounded-full object-cover object-top"
                  />
                  <span className="font-medium text-slate-100">{c.name}</span>
                  <button
                    type="button"
                    onClick={() => onToggleWindowMute(w.windowId)}
                    aria-label={w.muted ? `Unmute ${c.name}` : `Mute ${c.name}`}
                    className="text-slate-400 hover:text-slate-100"
                  >
                    {w.muted ? <VolumeX className="h-3 w-3 text-rose-400" /> : <Volume2 className="h-3 w-3" />}
                  </button>
                  <button
                    type="button"
                    data-testid={`promote-to-stage-${c.name.toLowerCase()}`}
                    onClick={() => onPromoteToStage(w.windowId)}
                    title={`Promote ${c.name} to Main Stage`}
                    aria-label={`Promote ${c.name} to Main Stage`}
                    className="text-amber-400 hover:text-amber-200"
                  >
                    <ArrowLeftToLine className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onRemoveWindow(w.windowId)}
                    aria-label={`Close ${c.name}`}
                    className="text-slate-500 hover:text-rose-400"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              );
            })
          )}
        </div>

        {characters.length > 0 && (
          <div className="flex items-center gap-1.5 pt-0.5">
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
      </div>

      {/* Private Chat Stream */}
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto px-3 py-2.5 text-xs">
        {roomEvents.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-800 p-3 text-center text-[11px] text-slate-500">
            Bounce ideas off your private crew here. Nothing in this channel appears on Main Stage or in Stage WebM recordings.
          </div>
        ) : (
          roomEvents.map((ev) => (
            <div
              key={ev.id}
              data-testid="private-event-item"
              className={`rounded-lg border p-2 ${
                ev.kind === 'user_prompt' || ev.kind === 'director_broadcast'
                  ? 'ml-4 border-amber-500/35 bg-amber-500/10'
                  : 'border-slate-800 bg-slate-900/75'
              }`}
            >
              <div className="mb-0.5 flex items-center justify-between gap-2 text-[10px] text-slate-400">
                <span className="font-semibold text-amber-200/90">{ev.sourceName}</span>
                <span className="font-mono">{ev.timestamp.slice(11, 16)}</span>
              </div>
              <p className="leading-relaxed text-slate-200">{ev.text}</p>
            </div>
          ))
        )}
      </div>

      {/* Private Composer */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit('prompt');
        }}
        className="shrink-0 space-y-1.5 border-t border-slate-800 bg-slate-950/90 p-2.5"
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
