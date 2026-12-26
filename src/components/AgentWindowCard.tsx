import {
  Pause,
  Play,
  SlidersHorizontal,
  Volume2,
  VolumeX,
  X,
  ArrowUpRight,
} from 'lucide-react';
import { AgentAvatar } from './AgentAvatar';
import type { RigForgeCharacter, StageEvent, WindowRuntime } from '../lib/types';

interface AgentWindowCardProps {
  runtime: WindowRuntime;
  character: RigForgeCharacter;
  latestEvent: StageEvent | null;
  availableCharacters: RigForgeCharacter[];
  onTogglePause: (windowId: string) => void;
  onToggleMute: (windowId: string) => void;
  onSpeak: (windowId: string, text: string) => void;
  onSwapCharacter: (windowId: string, characterId: string) => void;
  onInspectCharacter: (characterId: string) => void;
  onRemoveWindow: (windowId: string) => void;
  onSoloPrompt: (windowId: string) => void;
}

export function AgentWindowCard({
  runtime,
  character,
  latestEvent,
  availableCharacters,
  onTogglePause,
  onToggleMute,
  onSpeak,
  onSwapCharacter,
  onInspectCharacter,
  onRemoveWindow,
  onSoloPrompt,
}: AgentWindowCardProps) {
  const activeState =
    character.stateMachine.states.find((s) => s.id === runtime.currentStateId) ??
    character.stateMachine.states[0];

  const isDirector = character.role === 'director';
  const engineLabel =
    runtime.lastBackendUsed === 'llama.cpp'
      ? 'llama.cpp'
      : character.model.engine === 'llama.cpp'
        ? 'llama.cpp (fallback sim)'
        : 'local-sim';

  const statusText = runtime.busy
    ? 'Generating'
    : runtime.paused
      ? 'Paused'
      : runtime.speaking
        ? 'Speaking'
        : 'Ready';

  const statusClass = runtime.busy
    ? 'text-blue-700 dark:text-blue-400'
    : runtime.paused
      ? 'text-amber-700 dark:text-amber-400'
      : runtime.speaking
        ? 'text-emerald-700 dark:text-emerald-400'
        : 'text-slate-500 dark:text-slate-400';

  return (
    <article
      data-testid={`agent-window-${character.id}`}
      className="flex flex-col rounded-xl border border-slate-200 bg-white transition-colors dark:border-slate-800 dark:bg-[#161B22]"
    >
      {/* Window Header */}
      <div className="flex items-start justify-between gap-3 px-4 pt-4 pb-3">
        <div className="flex min-w-0 items-center gap-3">
          <AgentAvatar
            src={character.appearance.avatarUrl}
            name={character.name}
            silhouette={character.appearance.silhouette}
            accentTone={character.appearance.accentTone}
            speaking={runtime.speaking}
            size="md"
          />
          <div className="min-w-0">
            <div className="flex items-baseline gap-2">
              <h3 className="truncate text-base font-semibold tracking-tight text-slate-900 dark:text-slate-100">
                {character.name}
              </h3>
              <span className="shrink-0 text-xs font-medium text-slate-500 dark:text-slate-400">
                {isDirector ? 'Director' : 'Friendbot'}
              </span>
            </div>
            <p className="truncate text-xs text-slate-500 dark:text-slate-400">
              {character.title}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => onTogglePause(runtime.windowId)}
            aria-label={runtime.paused ? `Resume window ${character.name}` : `Pause window ${character.name}`}
            title={runtime.paused ? 'Resume window' : 'Pause window'}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-blue-600 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
          >
            {runtime.paused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
          </button>
          <button
            type="button"
            onClick={() => onInspectCharacter(character.id)}
            aria-label={`Edit ${character.name} in RigForge`}
            title="Edit in RigForge"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-blue-600 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onRemoveWindow(runtime.windowId)}
            aria-label={`Remove window ${character.name}`}
            title="Remove window"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-rose-50 hover:text-rose-700 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-rose-600 dark:hover:bg-rose-950/40 dark:hover:text-rose-400"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Unboxed State & Metadata Strip */}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-y border-slate-100 px-4 py-2 text-xs text-slate-500 dark:border-slate-800/80 dark:text-slate-400">
        <span className={`font-medium ${statusClass}`}>{statusText}</span>
        <span aria-hidden="true">·</span>
        <span>
          State: <strong className="font-medium text-slate-700 dark:text-slate-200">{activeState?.label ?? runtime.currentStateId}</strong>
        </span>
        <span aria-hidden="true">·</span>
        <span className="font-mono">{engineLabel}</span>
        <span aria-hidden="true">·</span>
        <span className="font-mono tabular-nums">{character.model.modelClass}</span>
        {runtime.lastLatencyMs !== null && (
          <>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">{runtime.lastLatencyMs}ms</span>
          </>
        )}
      </div>

      {/* Main Window Output Body */}
      <div className="flex-1 px-4 py-3.5">
        {runtime.error && (
          <p className="mb-2.5 text-xs font-medium text-amber-700 dark:text-amber-400">
            {runtime.error}
          </p>
        )}

        {latestEvent ? (
          <div className="space-y-2.5">
            <p className="text-sm leading-relaxed text-slate-800 dark:text-slate-200">
              {latestEvent.text}
            </p>
            {runtime.lastRagHits.length > 0 && (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Local RAG: {runtime.lastRagHits.join(', ')}
              </p>
            )}
          </div>
        ) : (
          <div className="space-y-1.5">
            <p className="text-sm leading-relaxed text-slate-500 dark:text-slate-400">
              {character.appearance.idleMood}. Ready to process the next prompt or Director cue in its own isolated context.
            </p>
            <p className="font-mono text-xs text-slate-400 dark:text-slate-500">
              {character.model.modelId}
            </p>
          </div>
        )}
      </div>

      {/* Window Footer Controls */}
      <div className="flex items-center justify-between gap-2 border-t border-slate-100 px-4 py-2.5 dark:border-slate-800/80">
        <div className="flex min-w-0 items-center gap-2">
          <label htmlFor={`swap-${runtime.windowId}`} className="sr-only">
            Swap character for {character.name} window
          </label>
          <select
            id={`swap-${runtime.windowId}`}
            value={character.id}
            onChange={(e) => onSwapCharacter(runtime.windowId, e.target.value)}
            className="max-w-[155px] truncate rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-xs font-medium text-slate-700 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-blue-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
          >
            {availableCharacters.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} ({c.role === 'director' ? 'Director' : c.model.modelClass})
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => onSoloPrompt(runtime.windowId)}
            className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-2 py-1 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
          >
            Target
            <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
          </button>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => onToggleMute(runtime.windowId)}
            aria-label={runtime.muted ? `Unmute ${character.name}` : `Mute ${character.name}`}
            title={runtime.muted ? 'Unmute voice' : 'Mute voice'}
            className="flex h-7 w-7 items-center justify-center rounded-md text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
          >
            {runtime.muted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
          </button>
          <button
            type="button"
            disabled={!latestEvent || runtime.muted}
            onClick={() => latestEvent && onSpeak(runtime.windowId, latestEvent.text)}
            className="whitespace-nowrap rounded-md px-2 py-1 text-xs font-medium text-blue-700 transition-colors hover:bg-blue-50 disabled:cursor-not-allowed disabled:opacity-40 dark:text-blue-400 dark:hover:bg-blue-950/40"
          >
            Speak
          </button>
        </div>
      </div>
    </article>
  );
}
