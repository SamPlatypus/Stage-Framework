import type { AvatarProfile as RigForgeAvatarProfile } from '../vendor/rigforge/engine/types';

export type AgentRole = 'director' | 'friendbot';
export type StageRoomId = 'stage' | 'private';

export type VerbosityLevel = 'concise' | 'balanced' | 'expansive';

export type ResponseStyle =
  | 'analytical'
  | 'warm-archivist'
  | 'pragmatic-builder'
  | 'quick-improv'
  | 'editorial'
  | 'technical';

export type AccentTone = 'slate' | 'cobalt' | 'sage' | 'amber' | 'rose' | 'teal';

export interface ToneProfile {
  verbosity: VerbosityLevel;
  emotionalRange: string;
  responseStyle: ResponseStyle;
  speakingCadence: string;
}

export interface VoiceProfile {
  engine: 'kokoro' | 'browser-fallback';
  kokoroEndpoint: string;
  voiceId: string;
  pitch: number; // 0.5 - 2.0
  speed: number; // 0.6 - 1.6
  inflection: 'neutral' | 'warm' | 'crisp' | 'expressive' | 'measured';
}

export type IdleAnimationKind = 'breathing' | 'ear-twitch' | 'tail-flick' | 'head-tilt';

export interface HabitatConfig {
  label: string;
  backgroundCss: string;
  accentHex: string;
}

export interface AvatarSkeletonConfig {
  earStyle: 'none' | 'antenna' | 'bot-fin';
  tailStyle: 'none' | 'pointer' | 'cable';
  visemeMap: Record<'REST' | 'MBP' | 'FV' | 'EE' | 'AA' | 'OH' | 'OO' | 'SZ', { open: number; width: number }>;
}

export interface AppearanceConfig {
  avatarUrl: string;
  accentTone: AccentTone;
  silhouette: 'portrait' | 'automaton' | 'engineer' | 'scout';
  idleMood: string;
  habitat?: HabitatConfig;
  idleAnimation?: IdleAnimationKind;
  skeleton?: AvatarSkeletonConfig;
}

export interface BehaviorState {
  id: string;
  label: string;
  instruction: string;
  toneBias: string;
  rigEmotion?: string;
  rigGesture?: string;
}

export interface BehaviorTransition {
  from: string; // state id or '*'
  to: string;
  triggerKeywords: string[];
  reason: string;
}

export interface BehaviorStateMachine {
  initialState: string;
  states: BehaviorState[];
  transitions: BehaviorTransition[];
}

export interface KnowledgeEntry {
  id: string;
  title: string;
  tags: string[];
  content: string;
}

export interface ModelBinding {
  engine: 'local-sim' | 'llama.cpp';
  modelClass: '7B-14B' | '1B-3B' | 'custom';
  modelId: string;
  endpointUrl: string;
  contextSize: number;
  temperature: number;
  maxTokens: number;
}

export interface RigForgeCharacter {
  formatVersion: '1.0.0';
  id: string;
  name: string;
  title: string;
  role: AgentRole;
  summary: string;
  model: ModelBinding;
  systemPrompt: string;
  constraints: string[];
  tone: ToneProfile;
  voice: VoiceProfile;
  appearance: AppearanceConfig;
  stateMachine: BehaviorStateMachine;
  knowledgeBase: KnowledgeEntry[];
  mcpTools: string[];
  /** Optional full Rig Forge SVG/rig profile for live animated rendering on Stage. */
  rigProfile?: RigForgeAvatarProfile;
  updatedAt: string;
}

export interface MatchedReaction {
  label: string;
  emotion: string;
  gesture: string;
  responseLine: string;
  toneNote: string;
  triggerType: string;
}

export interface WindowRuntime {
  windowId: string;
  characterId: string;
  order: number;
  paused: boolean;
  muted: boolean;
  currentStateId: string;
  lastTransitionReason: string;
  lastRagHits: string[];
  lastLatencyMs: number | null;
  lastBackendUsed: 'local-sim' | 'llama.cpp' | null;
  turnCount: number;
  error: string | null;
  busy: boolean;
  speaking: boolean;
  roomId?: StageRoomId;
  lastReaction?: MatchedReaction | null;
}

export type StageEventKind =
  | 'user_prompt'
  | 'director_broadcast'
  | 'agent_output'
  | 'state_transition'
  | 'mcp_tool_call'
  | 'system_notice';

export interface StageEvent {
  id: string;
  seq: number;
  timestamp: string;
  kind: StageEventKind;
  sourceWindowId: string | null;
  sourceName: string;
  sourceRole: AgentRole | 'user' | 'director_bus' | 'mcp';
  target: 'all' | string;
  text: string;
  stateId?: string;
  ragTitles?: string[];
  toolName?: string;
  backend?: 'local-sim' | 'llama.cpp';
  latencyMs?: number;
  roomId?: StageRoomId;
}

export interface LocalServicesConfig {
  mcpEndpoint: string;
  kokoroEndpoint: string;
  whisperEndpoint: string;
  defaultLlamaEndpoint: string;
  autoSpeak: boolean;
}

export interface StageSnapshot {
  version: 1;
  activeBroadcast: string;
  turnIndex: number;
  events: StageEvent[];
}

export interface ValidationIssue {
  field: string;
  message: string;
}

export interface ValidationResult<T> {
  ok: boolean;
  value?: T;
  issues: ValidationIssue[];
}

export interface McpToolDescriptor {
  name: string;
  description: string;
  inputSchema: {
    type: 'object';
    properties: Record<string, { type: string; description: string }>;
    required?: string[];
  };
}

export interface McpResourceDescriptor {
  uri: string;
  name: string;
  mimeType: string;
  description: string;
}

export interface JsonRpcRequest {
  jsonrpc: '2.0';
  id: string | number;
  method: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: string | number | null;
  result?: unknown;
  error?: {
    code: number;
    message: string;
    data?: unknown;
  };
}

export interface PassStep {
  passNumber: number;
  title: string;
  objective: string;
  deliverables: string[];
  files: string[];
  verification: string;
  localStack: string[];
}
