export type TurnTakingMode = 'free-for-all' | 'ducking' | 'queue';

export interface SpeechQueueItem {
  windowId: string;
  name: string;
  role: 'director' | 'friendbot';
  text: string;
  pan: number;
  gain: number;
  enqueuedAt: number;
}

export interface CaptionEntry {
  windowId: string;
  speakerName: string;
  role: 'director' | 'friendbot' | 'user';
  accentHex: string;
  text: string;
  isInterim?: boolean;
  updatedAt: number;
}

export function isDuckingActiveForTurnMode(mode: TurnTakingMode): boolean {
  return mode === 'ducking';
}

export function isQueueMode(mode: TurnTakingMode): boolean {
  return mode === 'queue';
}

export function enqueueSpeaker(
  queue: readonly SpeechQueueItem[],
  item: SpeechQueueItem,
): SpeechQueueItem[] {
  const existingIdx = queue.findIndex((q) => q.windowId === item.windowId);
  if (existingIdx >= 0) {
    return queue.map((q, idx) => (idx === existingIdx ? item : q));
  }
  return [...queue, item];
}

/**
 * Orders a batch of speakers for Queue mode:
 * Directors always speak before Friendbots while preserving relative order inside each group.
 */
export function buildOrderedSpeechQueue(items: readonly SpeechQueueItem[]): SpeechQueueItem[] {
  const directors = items.filter((item) => item.role === 'director');
  const others = items.filter((item) => item.role !== 'director');
  return [...directors, ...others];
}

export function dequeueNextSpeaker(queue: readonly SpeechQueueItem[]): {
  next: SpeechQueueItem | null;
  rest: SpeechQueueItem[];
} {
  if (queue.length === 0) {
    return { next: null, rest: [] };
  }
  const [next, ...rest] = queue;
  return { next, rest };
}

export function removeSpeakerFromQueue(
  queue: readonly SpeechQueueItem[],
  windowId: string,
): SpeechQueueItem[] {
  return queue.filter((q) => q.windowId !== windowId);
}

export function getQueuePosition(
  queue: readonly SpeechQueueItem[],
  windowId: string,
): number {
  const idx = queue.findIndex((q) => q.windowId === windowId);
  return idx >= 0 ? idx + 1 : 0;
}

export function shouldHandleStageSpaceKey(
  targetTagName: string | undefined,
  isContentEditable: boolean,
  hasModifierKey: boolean,
  isDialogOpen: boolean,
): boolean {
  if (hasModifierKey || isContentEditable || isDialogOpen) return false;
  const tag = (targetTagName || '').toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select' || tag === 'button') {
    return false;
  }
  return true;
}

export function truncateCaptionText(text: string, maxChars = 190): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxChars) return clean;
  const tail = clean.slice(clean.length - maxChars);
  const firstSpace = tail.indexOf(' ');
  const slice = firstSpace > 0 && firstSpace < 32 ? tail.slice(firstSpace + 1) : tail;
  return `…${slice}`;
}

export function formatCaptionSubtitle(
  entry: CaptionEntry,
  queueLength: number,
): { speaker: string; body: string; queueNote: string } {
  const speaker = entry.isInterim ? `${entry.speakerName} (listening)` : entry.speakerName;
  const body = truncateCaptionText(entry.text);
  const queueNote = queueLength > 0 ? `${queueLength} queued` : '';
  return { speaker, body, queueNote };
}
