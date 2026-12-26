import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildOrderedSpeechQueue,
  dequeueNextSpeaker,
  enqueueSpeaker,
  formatCaptionSubtitle,
  getQueuePosition,
  isDuckingActiveForTurnMode,
  removeSpeakerFromQueue,
  shouldHandleStageSpaceKey,
  truncateCaptionText,
  type SpeechQueueItem,
} from './stageDirecting';

const mkItem = (
  windowId: string,
  role: 'director' | 'friendbot',
  text: string,
): SpeechQueueItem => ({
  windowId,
  name: windowId,
  role,
  text,
  pan: 0,
  gain: 1,
  enqueuedAt: 1000,
});

test('turn-taking mode enables ducking strictly in ducking mode', () => {
  assert.equal(isDuckingActiveForTurnMode('ducking'), true);
  assert.equal(isDuckingActiveForTurnMode('free-for-all'), false);
  assert.equal(isDuckingActiveForTurnMode('queue'), false);
});

test('buildOrderedSpeechQueue prioritizes Directors before Friendbots', () => {
  const ordered = buildOrderedSpeechQueue([
    mkItem('moss', 'friendbot', 'Moss line'),
    mkItem('tessa', 'friendbot', 'Tessa line'),
    mkItem('maren', 'director', 'Director cue'),
    mkItem('pip', 'friendbot', 'Pip line'),
  ]);
  assert.deepEqual(
    ordered.map((x) => x.windowId),
    ['maren', 'moss', 'tessa', 'pip'],
  );
});

test('enqueue, dequeue, position, and remove manage FIFO speaker queue without duplicates', () => {
  let queue: SpeechQueueItem[] = [];
  queue = enqueueSpeaker(queue, mkItem('moss', 'friendbot', 'First'));
  queue = enqueueSpeaker(queue, mkItem('tessa', 'friendbot', 'Second'));
  queue = enqueueSpeaker(queue, mkItem('moss', 'friendbot', 'Updated first'));

  assert.equal(queue.length, 2);
  assert.equal(queue[0].text, 'Updated first');
  assert.equal(getQueuePosition(queue, 'moss'), 1);
  assert.equal(getQueuePosition(queue, 'tessa'), 2);
  assert.equal(getQueuePosition(queue, 'pip'), 0);

  const { next, rest } = dequeueNextSpeaker(queue);
  assert.equal(next?.windowId, 'moss');
  assert.equal(rest.length, 1);
  assert.deepEqual(removeSpeakerFromQueue(rest, 'tessa'), []);
});

test('shouldHandleStageSpaceKey ignores inputs, editors, modifiers, and open dialogs', () => {
  assert.equal(shouldHandleStageSpaceKey('DIV', false, false, false), true);
  assert.equal(shouldHandleStageSpaceKey('BODY', false, false, false), true);
  assert.equal(shouldHandleStageSpaceKey('INPUT', false, false, false), false);
  assert.equal(shouldHandleStageSpaceKey('TEXTAREA', false, false, false), false);
  assert.equal(shouldHandleStageSpaceKey('SELECT', false, false, false), false);
  assert.equal(shouldHandleStageSpaceKey('BUTTON', false, false, false), false);
  assert.equal(shouldHandleStageSpaceKey('DIV', true, false, false), false);
  assert.equal(shouldHandleStageSpaceKey('DIV', false, true, false), false);
  assert.equal(shouldHandleStageSpaceKey('DIV', false, false, true), false);
});

test('caption truncation and subtitle formatting preserve readability', () => {
  const longLine =
    'We need to coordinate every agent across the stage so that the director speaks first and each specialist follows cleanly with concise observations and clear next steps for the session.';
  const truncated = truncateCaptionText(longLine, 60);
  assert.ok(truncated.startsWith('…'));
  assert.ok(truncated.length <= 62);

  const formatted = formatCaptionSubtitle(
    {
      windowId: 'maren',
      speakerName: 'Maren',
      role: 'director',
      accentHex: '#3b82f6',
      text: 'All hands standing by.',
      isInterim: false,
      updatedAt: 1,
    },
    2,
  );
  assert.equal(formatted.speaker, 'Maren');
  assert.equal(formatted.body, 'All hands standing by.');
  assert.equal(formatted.queueNote, '2 queued');

  const listening = formatCaptionSubtitle(
    {
      windowId: 'user',
      speakerName: 'You',
      role: 'user',
      accentHex: '#10b981',
      text: 'Check status',
      isInterim: true,
      updatedAt: 2,
    },
    0,
  );
  assert.equal(listening.speaker, 'You (listening)');
  assert.equal(listening.queueNote, '');
});
