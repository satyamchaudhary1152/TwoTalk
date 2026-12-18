import assert from 'node:assert/strict';
import test from 'node:test';
import { matchesSwipeGesture } from '../src/utils/messageSwipeGesture.js';

test('a missing message ID does not match an inactive swipe gesture', () => {
  assert.equal(matchesSwipeGesture(null, undefined), false);
});

test('only the message with a matching ID uses the active swipe gesture', () => {
  const gesture = { messageId: 'message-a', offset: 32 };

  assert.equal(matchesSwipeGesture(gesture, 'message-a'), true);
  assert.equal(matchesSwipeGesture(gesture, 'message-b'), false);
  assert.equal(matchesSwipeGesture(null, 'message-a'), false);
});
