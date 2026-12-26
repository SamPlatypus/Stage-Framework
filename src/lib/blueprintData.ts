import type { PassStep } from './types';

export const ARCHITECTURE_PASSES: PassStep[] = [
  {
    passNumber: 1,
    title: 'Local Infrastructure & MCP Backbone',
    objective:
      'Stand up the local Express MCP JSON-RPC 2.0 router, model-agnostic llama.cpp HTTP adapter, and concurrent multi-window runtime shell with zero cloud dependency.',
    deliverables: [
      'JSON-RPC 2.0 /api/mcp router supporting tools/list, tools/call, resources/list, resources/read',
      'Model-agnostic llama.cpp proxy (/api/llama/chat + /api/llama/health) targeting any local port',
      'Deterministic local simulation engine so every window runs immediately offline',
      'Generated local launch script (llama-server + Kokoro + Whisper ports)',
    ],
    files: ['server.ts', 'src/lib/types.ts', 'src/lib/stageEngine.ts'],
    verification: 'Verify MCP tools/list returns active tools and llama.cpp health checks report honest offline/online status.',
    localStack: ['Express', 'MCP JSON-RPC 2.0', 'llama.cpp HTTP', 'Vite'],
  },
  {
    passNumber: 2,
    title: 'Character Loading System (.rigforge)',
    objective:
      'Implement the full portable .rigforge v1 specification parser, validator, serializer, local RAG keyword retriever, and finite state machine evaluator.',
    deliverables: [
      'Strict .rigforge schema validator surfacing field-level errors without silent fallbacks',
      'Bundled 4-agent ensemble: Maren (Director 12B), Moss (2B), Tessa (3B), Pip (1B)',
      'Import/export .rigforge JSON files directly from disk plus blank package creator',
      'Per-window executable FSM transitions and chunked local RAG retrieval',
    ],
    files: ['src/lib/rigforge.ts', 'src/lib/defaultCharacters.ts', 'src/components/RigForgeEditor.tsx'],
    verification: 'Unit-test schema validation, invalid JSON handling, RAG scoring, and FSM trigger evaluation.',
    localStack: ['.rigforge v1 JSON', 'TF-IDF Keyword RAG', 'Finite State Machine'],
  },
  {
    passNumber: 3,
    title: 'Stage Orchestration & One-Way Flow',
    objective:
      'Enforce strict unidirectional data flow from isolated window contexts into an append-only Shared Stage Stream coordinated by the Director model.',
    deliverables: [
      'Concurrent Promise.allSettled dispatch across all unpaused agent windows',
      'One-way event envelopes preventing bidirectional state extraction across peers',
      'Live Director Broadcast banner injected as read-only cue into subsequent turns',
      'Add, remove, pause, mute, solo, and hot-swap .rigforge windows on the fly',
    ],
    files: ['src/lib/stageEngine.ts', 'src/components/StageView.tsx', 'src/components/AgentWindowCard.tsx'],
    verification: 'Send a prompt across 4 windows and confirm ordered append-only events, FSM state updates, and persistence across reload.',
    localStack: ['Unidirectional Event Bus', 'Concurrent Runner', 'localStorage Persistence'],
  },
  {
    passNumber: 4,
    title: 'Visual & Audio Integration',
    objective:
      'Render distinct character avatars per window and wire local Kokoro TTS playback plus local Whisper / browser STT input bridges.',
    deliverables: [
      'Bespoke 1:1 studio avatars with compositor-only speaking indicator rings',
      'Local Kokoro FastAPI TTS proxy (/api/audio/kokoro) with pitch/rate-tuned Web Speech fallback',
      'Microphone dictation bridge targeting local Whisper.cpp (/api/audio/whisper) with browser STT fallback',
      'Per-window speak, stop, and mute controls respecting prefers-reduced-motion',
    ],
    files: ['src/lib/audioBridge.ts', 'server.ts', 'src/components/AgentWindowCard.tsx'],
    verification: 'Trigger voice preview from RigForge Studio and Stage window controls; confirm clean fallback when Kokoro is offline.',
    localStack: ['Kokoro FastAPI', 'Whisper.cpp', 'Web Speech API'],
  },
  {
    passNumber: 5,
    title: 'Polish, Optimization & RigForge Integration',
    objective:
      'Refine spatial hierarchy, dual-theme contrast, accessibility semantics, unit test coverage, and integrated launch configuration export.',
    deliverables: [
      'Dual-theme light/dark studio tokens with hairline elevation and tabular numerals',
      'Live MCP Backbone tool runner with raw JSON-RPC request/response inspector',
      'Complete Architecture blueprint with interactive pass checklist and launch script download',
      'Accessible native controls, zero decorative pulsing dots, and responsive mobile reflow',
    ],
    files: ['src/components/McpConsoleView.tsx', 'src/components/BlueprintView.tsx', 'src/App.tsx'],
    verification: 'Run node:test unit suite, tsc --noEmit, Vite build, and headless Chromium visual checks at 1440px and 390px.',
    localStack: ['Tailwind CSS v4', 'node:test + tsx', 'Playwright CLI'],
  },
];

export const RIGFORGE_SCHEMA_SUMMARY = [
  { field: 'formatVersion', type: '"1.0.0"', purpose: 'Pinned package version for forward-safe migrations.' },
  { field: 'role', type: '"director" | "friendbot"', purpose: 'Determines Stage Manager broadcast authority vs specialist lane.' },
  { field: 'model', type: 'ModelBinding', purpose: 'Engine (local-sim | llama.cpp), model class, local endpoint, ctx, temperature.' },
  { field: 'systemPrompt & constraints', type: 'string & string[]', purpose: 'Core persona instructions and hard guardrails injected per turn.' },
  { field: 'tone', type: 'ToneProfile', purpose: 'Verbosity, emotional range, response style, and cadence.' },
  { field: 'voice', type: 'VoiceProfile', purpose: 'Kokoro endpoint, voiceId, pitch (0.5–2.0), speed (0.6–1.6), inflection.' },
  { field: 'appearance', type: 'AppearanceConfig', purpose: 'Avatar path, accent token, silhouette class, and idle mood.' },
  { field: 'stateMachine', type: 'BehaviorStateMachine', purpose: 'Executable states and keyword-triggered transitions evaluated per turn.' },
  { field: 'knowledgeBase', type: 'KnowledgeEntry[]', purpose: 'Chunked local RAG entries scored via title, tag, and term match.' },
  { field: 'mcpTools', type: 'string[]', purpose: 'Allow-listed MCP tool identifiers exposed to this window.' },
];
