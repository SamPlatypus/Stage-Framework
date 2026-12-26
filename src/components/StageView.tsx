import { useState, type FormEvent } from 'react';
import { Mic, MicOff, Plus, Radio, RotateCcw, Send, Trash2 } from 'lucide-react';
import { AgentWindowCard } from './AgentWindowCard';
import { startLocalDictation, type SpeechRecognitionController } from '../lib/audioBridge';
import type { RigForgeCharacter, StageEvent, WindowRuntime } from '../lib/types';

interface StageViewProps {
  windows: WindowRuntime[];
  characters: RigForgeCharacter[];
  events: StageEvent[];
  activeBroadcast: string;
  isDispatching: boolean;
  onDispatchPrompt: (text: string, mode: 'prompt' | 'broadcast', targetWindowId: 'all' | string) => void;
  onTogglePause: (windowId: string) => void;
  onToggleMute: (windowId: string) => void;
  onSpeak: (windowId: string, text: string) => void;
  onSwapCharacter: (windowId: string, characterId: string) => void;
  onInspectCharacter: (characterId: string) => void;
  onRemoveWindow: (windowId: string) => void;
  onOpenAddWindow: () => void;
  onRestoreDefaults: () => void;
  onClearStream: () => void;
  onClearBroadcast: () => void;
}

const QUICK_PROMPTS = [
  'Scout the harbor gate and summarize what we should pack.',
  'Review our local MCP backbone ports and flag failure modes.',
  'Debate whether a 1B window helps or hurts fast triage.',
];

export function StageView({
  windows,
  characters,
  events,
  activeBroadcast,
  isDispatching,
  onDispatchPrompt,
  onTogglePause,
  onToggleMute,
  onSpeak,
  onSwapCharacter,
  onInspectCharacter,
  onRemoveWindow,
  onOpenAddWindow,
  onRestoreDefaults,
  onClearStream,
  onClearBroadcast,
}: StageViewProps) {
  const [composerText, setComposerText] = useState('');
  const [mode, setMode] = useState<'prompt' | 'broadcast'>('prompt');
  const [targetWindowId, setTargetWindowId] = useState<'all' | string>('all');
  const [streamFilter, setStreamFilter] = useState<'all' | 'agent_output' | 'cues' | 'system'>('all');
  const [dictating, setDictating] = useState(false);
  const [sttNote, setSttNote] = useState<string | null>(null);
  const [sttCtrl, setSttCtrl] = useState<SpeechRecognitionController | null>(null);

  const charById = new Map(characters.map((c) => [c.id, c]));

  const orderedWindows = [...windows].sort((a, b) => a.order - b.order);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = composerText.trim();
    if (!trimmed || isDispatching) return;
    onDispatchPrompt(trimmed, mode, mode === 'broadcast' ? 'all' : targetWindowId);
    setComposerText('');
  };

  const handleToggleDictation = () => {
    if (dictating && sttCtrl) {
      sttCtrl.stop();
      setDictating(false);
      setSttCtrl(null);
      return;
    }
    setSttNote(null);
    setDictating(true);
    const ctrl = startLocalDictation({
      onTranscript: (text) => {
        setComposerText((prev) => (prev ? `${prev} ${text}` : text));
      },
      onError: (msg) => setSttNote(msg),
      onEnd: () => {
        setDictating(false);
        setSttCtrl(null);
      },
    });
    if (ctrl) {
      setSttCtrl(ctrl);
    }
  };

  const filteredEvents = events.filter((ev) => {
    if (streamFilter === 'all') return true;
    if (streamFilter === 'agent_output') return ev.kind === 'agent_output';
    if (streamFilter === 'cues') return ev.kind === 'user_prompt' || ev.kind === 'director_broadcast';
    return ev.kind === 'state_transition' || ev.kind === 'mcp_tool_call' || ev.kind === 'system_notice';
  });

  const activeCount = windows.filter((w) => !w.paused).length;

  return (
    <div className="flex flex-col gap-5 lg:grid lg:grid-cols-[minmax(0,1fr)_370px] lg:items-start">
      {/* Left: Stage Runtime Area */}
      <section aria-label="Active Stage Windows" className="min-w-0 space-y-4">
        {/* Active Director Broadcast Strip */}
        {activeBroadcast && (
          <div className="flex items-start justify-between gap-3 rounded-xl border border-blue-200 bg-blue-50/70 px-4 py-3 dark:border-blue-900/60 dark:bg-blue-950/30">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-blue-800 dark:text-blue-300">
                Active Director Broadcast
              </p>
              <p className="mt-0.5 text-sm text-slate-800 dark:text-slate-200">{activeBroadcast}</p>
            </div>
            <button
              type="button"
              onClick={onClearBroadcast}
              className="shrink-0 whitespace-nowrap rounded-md px-2.5 py-1 text-xs font-medium text-blue-800 hover:bg-blue-100 dark:text-blue-300 dark:hover:bg-blue-900/40"
            >
              Clear
            </button>
          </div>
        )}

        {/* Composer Card */}
        <form
          onSubmit={handleSubmit}
          className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-[#161B22]"
        >
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div
              role="group"
              aria-label="Dispatch mode"
              className="inline-flex items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-900"
            >
              <button
                type="button"
                onClick={() => setMode('prompt')}
                className={`whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                  mode === 'prompt'
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                }`}
              >
                Send to Stage
              </button>
              <button
                type="button"
                onClick={() => setMode('broadcast')}
                className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                  mode === 'broadcast'
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                }`}
              >
                <Radio className="h-3.5 w-3.5" aria-hidden="true" />
                Director Broadcast
              </button>
            </div>

            {mode === 'prompt' && (
              <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                <label htmlFor="stage-target">Target</label>
                <select
                  id="stage-target"
                  value={targetWindowId}
                  onChange={(e) => setTargetWindowId(e.target.value)}
                  className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 focus-visible:outline-2 focus-visible:outline-blue-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                >
                  <option value="all">All active windows ({activeCount})</option>
                  {orderedWindows.map((win) => {
                    const ch = charById.get(win.characterId);
                    if (!ch) return null;
                    return (
                      <option key={win.windowId} value={win.windowId}>
                        {ch.name} only
                      </option>
                    );
                  })}
                </select>
              </div>
            )}
          </div>

          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
            <div className="min-w-0 flex-1">
              <label htmlFor="stage-composer" className="sr-only">
                {mode === 'broadcast' ? 'Director broadcast cue' : 'Stage prompt'}
              </label>
              <textarea
                id="stage-composer"
                rows={2}
                value={composerText}
                onChange={(e) => setComposerText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                    e.preventDefault();
                    handleSubmit(e);
                  }
                }}
                placeholder={
                  mode === 'broadcast'
                    ? 'Issue a one-way Director cue that updates context for every window...'
                    : 'Address the concurrent stage (all active windows run in parallel)...'
                }
                className="w-full resize-none rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus-visible:border-blue-600 focus-visible:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:placeholder:text-slate-500"
              />
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                onClick={handleToggleDictation}
                aria-label={dictating ? 'Stop voice dictation' : 'Start voice dictation'}
                title="Dictate via local speech recognition"
                className={`flex h-10 w-10 items-center justify-center rounded-lg border transition-colors ${
                  dictating
                    ? 'border-rose-300 bg-rose-50 text-rose-700 dark:border-rose-800 dark:bg-rose-950/50 dark:text-rose-300'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800'
                }`}
              >
                {dictating ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
              </button>

              <button
                type="submit"
                disabled={isDispatching || !composerText.trim() || orderedWindows.length === 0}
                className="inline-flex h-10 items-center gap-2 whitespace-nowrap rounded-lg bg-slate-900 px-4 text-sm font-medium text-white transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-45 dark:bg-blue-600 dark:hover:bg-blue-500"
              >
                <Send className="h-3.5 w-3.5" aria-hidden="true" />
                {isDispatching ? 'Running...' : mode === 'broadcast' ? 'Broadcast' : 'Send'}
              </button>
            </div>
          </div>

          {sttNote && (
            <p className="mt-2 text-xs text-amber-700 dark:text-amber-400">{sttNote}</p>
          )}

          {/* Quick Starter Prompts */}
          <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
            <span className="font-medium text-slate-400 dark:text-slate-500">Try:</span>
            {QUICK_PROMPTS.map((sample) => (
              <button
                key={sample}
                type="button"
                onClick={() => setComposerText(sample)}
                className="text-left underline decoration-slate-300 underline-offset-2 transition-colors hover:text-slate-900 hover:decoration-slate-500 dark:decoration-slate-700 dark:hover:text-slate-100"
              >
                {sample}
              </button>
            ))}
          </div>
        </form>

        {/* Window Summary Line */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-0.5 text-xs text-slate-500 dark:text-slate-400">
          <div className="tabular-nums">
            <span>{orderedWindows.length} mounted windows</span>
            <span className="mx-1.5" aria-hidden="true">·</span>
            <span>{activeCount} active</span>
            <span className="mx-1.5" aria-hidden="true">·</span>
            <span>One-way bus</span>
          </div>
          <span className="font-mono text-[11px] text-slate-400 dark:text-slate-500">
            Ctrl/Cmd + Enter to send
          </span>
        </div>

        {/* Concurrent Agent Windows Grid */}
        {orderedWindows.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-white px-6 py-16 text-center dark:border-slate-700 dark:bg-[#161B22]">
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              No character windows mounted
            </h3>
            <p className="mt-1.5 max-w-md text-sm text-slate-500 dark:text-slate-400">
              Add a .rigforge character package to launch an isolated agent window, or restore the default Director and Friendbot ensemble.
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={onOpenAddWindow}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                Add Window
              </button>
              <button
                type="button"
                onClick={onRestoreDefaults}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <RotateCcw className="h-4 w-4" aria-hidden="true" />
                Restore Default Stage
              </button>
            </div>
          </div>
        ) : (
          <div
            data-testid="windows-grid"
            className="grid grid-cols-1 gap-4 md:grid-cols-2"
          >
            {orderedWindows.map((win) => {
              const char = charById.get(win.characterId);
              if (!char) return null;
              const latest =
                [...events]
                  .reverse()
                  .find((e) => e.kind === 'agent_output' && e.sourceWindowId === win.windowId) ?? null;

              return (
                <AgentWindowCard
                  key={win.windowId}
                  runtime={win}
                  character={char}
                  latestEvent={latest}
                  availableCharacters={characters}
                  onTogglePause={onTogglePause}
                  onToggleMute={onToggleMute}
                  onSpeak={onSpeak}
                  onSwapCharacter={onSwapCharacter}
                  onInspectCharacter={onInspectCharacter}
                  onRemoveWindow={onRemoveWindow}
                  onSoloPrompt={(winId) => {
                    setMode('prompt');
                    setTargetWindowId(winId);
                    document.getElementById('stage-composer')?.focus();
                  }}
                />
              );
            })}
          </div>
        )}
      </section>

      {/* Right: Append-Only Shared Stage Stream */}
      <aside
        aria-label="Shared Stage Stream"
        className="flex max-h-[calc(100vh-7.5rem)] flex-col rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#161B22] lg:sticky lg:top-20"
      >
        <div className="flex items-center justify-between gap-2 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Shared Stage Stream
            </h2>
            <p className="font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
              {events.length} append-only events
            </p>
          </div>
          <button
            type="button"
            disabled={events.length === 0}
            onClick={onClearStream}
            aria-label="Clear stage stream"
            title="Clear stage stream"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-800 disabled:opacity-35 dark:hover:bg-slate-800 dark:hover:text-slate-100"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Stream Filter Controls */}
        <div className="flex items-center gap-1 border-b border-slate-100 px-3 py-2 dark:border-slate-800/80">
          {(
            [
              { id: 'all', label: 'All' },
              { id: 'agent_output', label: 'Replies' },
              { id: 'cues', label: 'Cues' },
              { id: 'system', label: 'FSM' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setStreamFilter(tab.id)}
              className={`whitespace-nowrap rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                streamFilter === tab.id
                  ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                  : 'text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Stream Feed */}
        <div
          data-testid="stage-stream-list"
          className="flex-1 divide-y divide-slate-100 overflow-y-auto px-4 dark:divide-slate-800/80"
        >
          {filteredEvents.length === 0 ? (
            <div className="py-12 text-center">
              <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                Stage stream is quiet
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Send a prompt or issue a Director broadcast to observe concurrent one-way event envelopes.
              </p>
            </div>
          ) : (
            [...filteredEvents].reverse().map((ev) => (
              <div key={ev.id} className="py-3">
                <div className="flex items-baseline justify-between gap-2 text-xs">
                  <div className="min-w-0 truncate">
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      {ev.sourceName}
                    </span>
                    <span className="mx-1.5 text-slate-300 dark:text-slate-600" aria-hidden="true">·</span>
                    <span className="text-slate-500 dark:text-slate-400">
                      {ev.kind === 'user_prompt'
                        ? 'Prompt'
                        : ev.kind === 'director_broadcast'
                          ? 'Broadcast'
                          : ev.kind === 'state_transition'
                            ? 'FSM Transition'
                            : ev.kind === 'mcp_tool_call'
                              ? 'MCP Tool'
                              : ev.kind === 'system_notice'
                                ? 'Notice'
                                : ev.stateId || 'Output'}
                    </span>
                  </div>
                  <span className="shrink-0 font-mono text-[11px] tabular-nums text-slate-400 dark:text-slate-500">
                    #{String(ev.seq).padStart(2, '0')}
                  </span>
                </div>
                <p className="mt-1 text-xs leading-relaxed text-slate-700 dark:text-slate-300">
                  {ev.text}
                </p>
                {(ev.backend || ev.latencyMs !== undefined) && (
                  <p className="mt-1 font-mono text-[11px] tabular-nums text-slate-400 dark:text-slate-500">
                    {[ev.backend, ev.latencyMs !== undefined ? `${ev.latencyMs}ms` : null]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                )}
              </div>
            ))
          )}
        </div>
      </aside>
    </div>
  );
}
