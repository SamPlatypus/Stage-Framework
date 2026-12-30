import { evaluateStateMachine, searchLocalKnowledge } from './rigforge';
import type {
  LocalServicesConfig,
  MatchedReaction,
  RigForgeCharacter,
  StageEvent,
  WindowRuntime,
} from './types';

export function createInitialWindows(characters: RigForgeCharacter[]): WindowRuntime[] {
  return characters.map((char, index) => ({
    windowId: `win-${char.id}`,
    characterId: char.id,
    order: index,
    paused: false,
    muted: false,
    currentStateId: char.stateMachine.initialState,
    lastTransitionReason: 'Mounted from .rigforge package.',
    lastRagHits: [],
    lastLatencyMs: null,
    lastBackendUsed: null,
    turnCount: 0,
    error: null,
    busy: false,
    speaking: false,
    roomId: 'stage',
  }));
}

export function createStageEvent(
  events: StageEvent[],
  partial: Omit<StageEvent, 'id' | 'seq' | 'timestamp'>,
): StageEvent {
  const nextSeq = events.length > 0 ? events[events.length - 1].seq + 1 : 1;
  return {
    ...partial,
    id: `evt-${Date.now()}-${nextSeq}-${Math.random().toString(36).slice(2, 6)}`,
    seq: nextSeq,
    timestamp: new Date().toISOString(),
  };
}

/**
 * Pure one-way reducer step: appends an immutable event onto the Stage Stream.
 * Windows never mutate each other's state directly.
 */
export function appendStageEvent(stream: StageEvent[], event: StageEvent): StageEvent[] {
  return [...stream, event];
}

/**
 * Builds the read-only context snapshot a single window receives before running inference.
 * Enforces strict one-way data flow (no raw peer internal state or private RAG leakage).
 */
export function buildWindowContextPacket(
  character: RigForgeCharacter,
  runtime: WindowRuntime,
  recentEvents: StageEvent[],
  activeBroadcast: string,
  userInput: string,
  stageMemoryBlock = '',
) {
  const ragHits = searchLocalKnowledge(character.knowledgeBase, `${activeBroadcast} ${userInput}`, 2);
  const transition = evaluateStateMachine(
    character,
    runtime.currentStateId,
    `${activeBroadcast} ${userInput}`,
  );
  const activeState =
    character.stateMachine.states.find((s) => s.id === transition.nextStateId) ??
    character.stateMachine.states[0];

  const targetRoom = runtime.roomId === 'private' ? 'private' : 'stage';
  const publicTrail = recentEvents
    .filter((e) => (e.roomId === 'private' ? 'private' : 'stage') === targetRoom)
    .filter((e) => e.kind === 'user_prompt' || e.kind === 'director_broadcast' || e.kind === 'agent_output')
    .slice(-6)
    .map((e) => `${e.sourceName}: ${e.text}`)
    .join('\n');

  const ragBlock = ragHits
    .map((hit) => `[${hit.entry.title}] ${hit.entry.content}`)
    .join('\n');

  const memoryClean = stageMemoryBlock.trim();
  const matchedReaction = transition.matchedReaction ?? null;
  const compiledSystemPrompt = [
    character.systemPrompt,
    `Role: ${character.role === 'director' ? 'Director / Stage Manager' : 'Specialized Friendbot'}.`,
    `Active state: ${activeState.label} — ${activeState.instruction} (tone bias: ${activeState.toneBias}).`,
    matchedReaction
      ? `Triggered Rig Forge reaction "${matchedReaction.label}": mood=${matchedReaction.emotion}, gesture=${matchedReaction.gesture}${matchedReaction.toneNote ? `, tone=${matchedReaction.toneNote}` : ''}${matchedReaction.responseLine ? `. Example reply: "${matchedReaction.responseLine}"` : '.'}`
      : '',
    `Tone profile: ${character.tone.verbosity} verbosity; ${character.tone.responseStyle}; ${character.tone.speakingCadence}.`,
    character.constraints.length > 0 ? `Constraints: ${character.constraints.join(' | ')}` : '',
    memoryClean ? `Stage Memory (previous sessions):\n${memoryClean}` : '',
    ragBlock ? `Local RAG context:\n${ragBlock}` : '',
    activeBroadcast ? `Director broadcast: "${activeBroadcast}"` : '',
  ]
    .filter(Boolean)
    .join('\n\n');

  return {
    compiledSystemPrompt,
    publicTrail,
    ragHits,
    transition,
    activeState,
    matchedReaction,
  };
}

/**
 * Deterministic, zero-cloud local response synthesizer.
 * Used when a window is set to `local-sim` or when its local llama.cpp server is offline.
 */
export function synthesizeLocalAgentReply(
  character: RigForgeCharacter,
  inputText: string,
  activeStateLabel: string,
  ragTitles: string[],
  ragSnippets: string[],
  activeBroadcast: string,
  stageMemoryTitle = '',
  matchedReaction: MatchedReaction | null = null,
): string {
  // When a Rig Forge reaction includes an authored responseLine, play it verbatim in local mode.
  if (matchedReaction?.responseLine?.trim()) {
    return matchedReaction.responseLine.trim();
  }

  const cleanPrompt = inputText.trim().replace(/\s+/g, ' ');
  const topicSnippet =
    cleanPrompt.length > 84 ? `${cleanPrompt.slice(0, 81).trimEnd()}...` : cleanPrompt;
  const firstRag = ragSnippets[0] ?? '';
  const leadRef = ragTitles[0] ? `Drawing on "${ragTitles[0]}": ` : '';
  const cueTail = activeBroadcast ? ` Keeping the Director cue ("${activeBroadcast}") in view.` : '';
  const memoryTail = stageMemoryTitle.trim()
    ? ` Recalling prior session "${stageMemoryTitle.trim()}".`
    : '';

  if (character.role === 'director') {
    const ragLine = firstRag
      ? `${leadRef}${firstRag}`
      : 'Aligning active windows around one read-only snapshot before the next round.';
    return `Stage cue (${activeStateLabel}): On "${topicSnippet}", let each Friendbot report from its own lane without overlap. ${ragLine} Next step: gather archive caveats, hardware constraints, and one fast alternative, then lock the decision.${cueTail}${memoryTail}`;
  }

  switch (character.tone.responseStyle) {
    case 'warm-archivist': {
      const note = firstRag
        ? `${leadRef}${firstRag}`
        : `Nothing directly indexed yet for "${topicSnippet}", so I will log this carefully as a fresh field note.`;
      return `${note} From the ${activeStateLabel.toLowerCase()} desk, I would preserve context before committing — small details usually decide how a plan holds up later.${cueTail}${memoryTail}`;
    }
    case 'pragmatic-builder': {
      const spec = firstRag
        ? `${leadRef}${firstRag}`
        : `Check local endpoints, confirm schema validation, and keep one-way event writes isolated per window.`;
      return `[${activeStateLabel}] For "${topicSnippet}" — ${spec} Verify outputs through MCP before scaling up additional windows.${cueTail}${memoryTail}`;
    }
    case 'quick-improv': {
      const angle = firstRag
        ? `${firstRag} Worth testing that first?`
        : `What if we invert "${topicSnippet}" and try the smallest reversible version first?`;
      return `Quick angle (${activeStateLabel.toLowerCase()}): ${angle} Keeps us fast and leaves room to pivot!${memoryTail}`;
    }
    case 'editorial': {
      return `Reading "${topicSnippet}" in ${activeStateLabel.toLowerCase()} mode. ${leadRef}${firstRag || 'Framing the takeaway clearly before we broadcast wider.'}${cueTail}${memoryTail}`;
    }
    default: {
      return `${character.name} (${activeStateLabel}): ${leadRef}${firstRag || `Tracking "${topicSnippet}" inside isolated window context.`}${cueTail}${memoryTail}`;
    }
  }
}

export interface AgentTurnResult {
  text: string;
  backend: 'local-sim' | 'llama.cpp';
  latencyMs: number;
  nextStateId: string;
  transitionReason: string;
  stateChanged: boolean;
  ragTitles: string[];
  error: string | null;
  matchedReaction?: MatchedReaction | null;
}

export async function runWindowTurn(params: {
  character: RigForgeCharacter;
  runtime: WindowRuntime;
  recentEvents: StageEvent[];
  activeBroadcast: string;
  inputText: string;
  stageMemoryBlock?: string;
  stageMemoryTitle?: string;
}): Promise<AgentTurnResult> {
  const {
    character,
    runtime,
    recentEvents,
    activeBroadcast,
    inputText,
    stageMemoryBlock = '',
    stageMemoryTitle = '',
  } = params;
  const startedAt = performance.now();

  const packet = buildWindowContextPacket(
    character,
    runtime,
    recentEvents,
    activeBroadcast,
    inputText,
    stageMemoryBlock,
  );
  const ragTitles = packet.ragHits.map((h) => h.entry.title);
  const ragSnippets = packet.ragHits.map((h) => h.entry.content);

  if (character.model.engine === 'llama.cpp') {
    try {
      const response = await fetch('/api/llama/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          endpointUrl: character.model.endpointUrl,
          model: character.model.modelId,
          temperature: character.model.temperature,
          maxTokens: character.model.maxTokens,
          messages: [
            { role: 'system', content: packet.compiledSystemPrompt },
            ...(packet.publicTrail
              ? [{ role: 'user', content: `Recent shared stage stream:\n${packet.publicTrail}` }]
              : []),
            { role: 'user', content: inputText },
          ],
        }),
      });
      if (!response.ok) {
        const errPayload = (await response.json().catch(() => ({}))) as { error?: string };
        throw new Error(errPayload.error || `llama.cpp proxy HTTP ${response.status}`);
      }
      const data = (await response.json()) as { text?: string };
      if (!data.text) {
        throw new Error('Empty completion from local llama.cpp server.');
      }
      return {
        text: data.text.trim(),
        backend: 'llama.cpp',
        latencyMs: Math.round(performance.now() - startedAt),
        nextStateId: packet.transition.nextStateId,
        transitionReason: packet.transition.reason,
        stateChanged: packet.transition.changed,
        ragTitles,
        error: null,
        matchedReaction: packet.matchedReaction,
      };
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Unable to reach llama.cpp endpoint.';
      return {
        text: synthesizeLocalAgentReply(
          character,
          inputText,
          packet.activeState.label,
          ragTitles,
          ragSnippets,
          activeBroadcast,
          stageMemoryTitle,
          packet.matchedReaction,
        ),
        backend: 'local-sim',
        latencyMs: Math.round(performance.now() - startedAt),
        nextStateId: packet.transition.nextStateId,
        transitionReason: packet.transition.reason,
        stateChanged: packet.transition.changed,
        ragTitles,
        error: `llama.cpp unavailable (${errMsg}); ran local simulator.`,
        matchedReaction: packet.matchedReaction,
      };
    }
  }

  // Simulate realistic staggered concurrency so users perceive independent windows processing
  const roleDelay = character.role === 'director' ? 180 : 120 + (runtime.order % 3) * 90;
  await new Promise((resolve) => setTimeout(resolve, roleDelay));

  return {
    text: synthesizeLocalAgentReply(
      character,
      inputText,
      packet.activeState.label,
      ragTitles,
      ragSnippets,
      activeBroadcast,
      stageMemoryTitle,
      packet.matchedReaction,
    ),
    backend: 'local-sim',
    latencyMs: Math.round(performance.now() - startedAt),
    nextStateId: packet.transition.nextStateId,
    transitionReason: packet.transition.reason,
    stateChanged: packet.transition.changed,
    ragTitles,
    error: null,
    matchedReaction: packet.matchedReaction,
  };
}

export function generateLocalLaunchScript(
  characters: RigForgeCharacter[],
  services: LocalServicesConfig,
): string {
  const lines: string[] = [
    '#!/usr/bin/env bash',
    '# Stage Framework — Fully Local Launch Script (generated from active windows)',
    '# Requires: llama-server (llama.cpp), kokoro-fastapi (optional), whisper-server (optional)',
    'set -euo pipefail',
    '',
    'echo "Starting local Stage Framework inference pool..."',
    '',
  ];

  characters.forEach((char) => {
    let port = '8080';
    try {
      port = new URL(char.model.endpointUrl).port || port;
    } catch {
      port = '8080';
    }
    lines.push(
      `# ${char.name} (${char.role === 'director' ? 'Director' : 'Friendbot'} · ${char.model.modelClass})`,
      `llama-server \\`,
      `  --model "./models/${char.model.modelId}" \\`,
      `  --port ${port} \\`,
      `  --ctx-size ${char.model.contextSize} \\`,
      `  --host 127.0.0.1 &`,
      '',
    );
  });

  let kokoroPort = '8880';
  let whisperPort = '9000';
  try {
    kokoroPort = new URL(services.kokoroEndpoint).port || kokoroPort;
    whisperPort = new URL(services.whisperEndpoint).port || whisperPort;
  } catch {
    // keep defaults
  }

  lines.push(
    '# Optional local TTS (Kokoro) and STT (Whisper.cpp)',
    `# docker run -d --name kokoro -p 127.0.0.1:${kokoroPort}:8880 ghcr.io/remsky/kokoro-fastapi-cpu:latest`,
    `# whisper-server -m ./models/ggml-base.en.bin --host 127.0.0.1 --port ${whisperPort}`,
    '',
    'echo "All local endpoints launched. Start Stage UI with: npm run dev"',
    'wait',
  );

  return lines.join('\n');
}
