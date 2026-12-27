import type { RigForgeCharacter, StageEvent } from './types';

export interface StageMemoryCastEntry {
  characterId: string;
  name: string;
  role: 'director' | 'friendbot';
  lastUtterance: string;
}

export interface StageMemoryDigest {
  id: string;
  title: string;
  createdAt: string;
  summary: string;
  activeBroadcast: string;
  topics: string[];
  cast: StageMemoryCastEntry[];
  eventCount: number;
  enabled: boolean;
  roomId?: 'stage' | 'private';
}

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'that', 'this', 'with', 'from', 'your', 'about', 'into', 'have', 'will',
  'what', 'when', 'where', 'which', 'would', 'could', 'should', 'they', 'them', 'their', 'there',
  'here', 'were', 'been', 'being', 'more', 'some', 'such', 'than', 'then', 'also', 'just', 'like',
  'keep', 'make', 'need', 'next', 'each', 'only', 'over', 'back', 'very', 'good', 'well', 'does',
  'did', 'done', 'last', 'session', 'stage', 'cue', 'director', 'friendbot', 'ready', 'window',
  'windows', 'local', 'mode', 'agent', 'agents', 'using', 'before', 'after', 'still', 'both',
]);

function truncate(text: string, maxLen: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, Math.max(1, maxLen - 1)).trimEnd()}…`;
}

export function extractMemoryTopics(texts: readonly string[], maxTopics = 6): string[] {
  const counts = new Map<string, number>();
  texts.forEach((raw) => {
    const words = raw
      .toLowerCase()
      .replace(/[^a-z0-9\s-]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 4 && !STOP_WORDS.has(w) && !/^\d+$/.test(w));
    words.forEach((w) => counts.set(w, (counts.get(w) ?? 0) + 1));
  });

  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, maxTopics)
    .map(([word]) => word);
}

export function buildSessionDigest(params: {
  events: readonly StageEvent[];
  characters: readonly RigForgeCharacter[];
  activeBroadcast: string;
  title?: string;
  now?: string;
  roomId?: 'stage' | 'private';
}): StageMemoryDigest {
  const { events, characters, activeBroadcast, title, now, roomId } = params;
  const scopedRoom = roomId === 'private' ? 'private' : 'stage';
  const createdAt = now ?? new Date().toISOString();
  const roomEvents = events.filter((e) => (e.roomId === 'private' ? 'private' : 'stage') === scopedRoom);
  const dialogueEvents = roomEvents.filter(
    (e) => e.kind === 'user_prompt' || e.kind === 'director_broadcast' || e.kind === 'agent_output',
  );

  const prompts = dialogueEvents.filter(
    (e) => e.kind === 'user_prompt' || e.kind === 'director_broadcast',
  );
  const firstPrompt = prompts[0]?.text?.trim() ?? '';
  const latestPrompt = prompts[prompts.length - 1]?.text?.trim() ?? '';
  const broadcastClean = activeBroadcast.trim();

  const resolvedTitle =
    title?.trim() ||
    (broadcastClean ? truncate(broadcastClean, 48) : '') ||
    (firstPrompt ? truncate(firstPrompt, 48) : '') ||
    `Stage Session ${createdAt.slice(0, 10)}`;

  const topics = extractMemoryTopics(
    [
      broadcastClean,
      ...dialogueEvents.slice(-24).map((e) => e.text),
    ].filter(Boolean),
    6,
  );

  const cast: StageMemoryCastEntry[] = characters
    .map((char) => {
      const latest = [...dialogueEvents]
        .reverse()
        .find((e) => e.kind === 'agent_output' && e.sourceName === char.name);
      if (!latest) return null;
      return {
        characterId: char.id,
        name: char.name,
        role: char.role,
        lastUtterance: truncate(latest.text, 160),
      };
    })
    .filter((item): item is StageMemoryCastEntry => item !== null);

  const summaryParts: string[] = [];
  if (broadcastClean) {
    summaryParts.push(`Broadcast cue: "${truncate(broadcastClean, 90)}".`);
  }
  if (latestPrompt && latestPrompt !== broadcastClean) {
    summaryParts.push(`Latest topic: "${truncate(latestPrompt, 90)}".`);
  }
  if (cast.length > 0) {
    summaryParts.push(
      `Cast (${cast.map((c) => c.name).join(', ')}) wrapped with ${dialogueEvents.length} turns.`,
    );
  } else {
    summaryParts.push(`Captured ${events.length} stage events.`);
  }
  if (topics.length > 0) {
    summaryParts.push(`Key terms: ${topics.join(', ')}.`);
  }

  return {
    id: `mem-${Date.parse(createdAt) || Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    title: resolvedTitle,
    createdAt,
    summary: truncate(summaryParts.join(' '), 340),
    activeBroadcast: broadcastClean ? truncate(broadcastClean, 180) : '',
    topics,
    cast,
    eventCount: roomEvents.length,
    enabled: true,
    roomId: scopedRoom,
  };
}

export function buildMemoryContextBlock(
  digests: readonly StageMemoryDigest[],
  characterId?: string,
  maxDigests = 3,
  roomId?: 'stage' | 'private',
): string {
  const targetRoom = roomId ? (roomId === 'private' ? 'private' : 'stage') : null;
  const active = digests
    .filter((d) => d.enabled && (!targetRoom || (d.roomId === 'private' ? 'private' : 'stage') === targetRoom))
    .slice(0, maxDigests);
  if (active.length === 0) return '';

  const lines = active.map((d) => {
    const dateLabel = d.createdAt.slice(0, 10);
    const ownNote = characterId
      ? d.cast.find((c) => c.characterId === characterId)?.lastUtterance
      : undefined;
    const base = `[${dateLabel} — ${d.title}] ${d.summary}`;
    return ownNote ? `${base} (Your prior note: "${truncate(ownNote, 110)}")` : base;
  });

  const joined = lines.join('\n');
  return joined.length > 900 ? `${joined.slice(0, 899)}…` : joined;
}

export function getLatestMemorySnippet(
  digests: readonly StageMemoryDigest[],
  characterId?: string,
  roomId?: 'stage' | 'private',
): { title: string; summary: string; ownNote: string | null } | null {
  const targetRoom = roomId ? (roomId === 'private' ? 'private' : 'stage') : null;
  const latest = digests.find(
    (d) => d.enabled && (!targetRoom || (d.roomId === 'private' ? 'private' : 'stage') === targetRoom),
  );
  if (!latest) return null;
  const ownNote = characterId
    ? latest.cast.find((c) => c.characterId === characterId)?.lastUtterance ?? null
    : null;
  return {
    title: latest.title,
    summary: latest.summary,
    ownNote,
  };
}

function isValidDigest(value: unknown): value is StageMemoryDigest {
  if (!value || typeof value !== 'object') return false;
  const d = value as Record<string, unknown>;
  return (
    typeof d.id === 'string' &&
    typeof d.title === 'string' &&
    typeof d.createdAt === 'string' &&
    typeof d.summary === 'string' &&
    Array.isArray(d.topics) &&
    Array.isArray(d.cast)
  );
}

export function parseMemoryDigestJson(raw: string): StageMemoryDigest[] {
  const parsed: unknown = JSON.parse(raw);
  const list = Array.isArray(parsed) ? parsed : [parsed];
  const valid = list.filter(isValidDigest).map((d) => ({
    ...d,
    enabled: typeof d.enabled === 'boolean' ? d.enabled : true,
    activeBroadcast: typeof d.activeBroadcast === 'string' ? d.activeBroadcast : '',
    eventCount: typeof d.eventCount === 'number' ? d.eventCount : 0,
  }));
  if (valid.length === 0) {
    throw new Error('No valid stage memory digests found in JSON.');
  }
  return valid;
}

export function serializeMemoryDigests(digests: readonly StageMemoryDigest[]): string {
  return JSON.stringify(digests, null, 2);
}
