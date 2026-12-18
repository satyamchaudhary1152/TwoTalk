import assert from 'node:assert/strict';
import test from 'node:test';
import { reconcileConversationHistoryCutoff } from '../src/utils/conversationHistoryCutoff.js';

test('switching conversations does not reuse the previous conversation history cutoff', () => {
  const previous = {
    conversationId: 'conversation-a',
    cutoffAt: new Date('2026-12-18T10:00:00.000Z')
  };
  const messages = [
    { createdAt: new Date('2026-12-17T10:00:00.000Z') },
    { createdAt: new Date('2026-12-18T09:00:00.000Z') }
  ];
  const current = reconcileConversationHistoryCutoff(previous, 'conversation-b', null);

  assert.deepEqual(current, { conversationId: 'conversation-b', cutoffAt: null });
  assert.deepEqual(messages.filter((message) => (
    !current.cutoffAt || message.createdAt > new Date(current.cutoffAt)
  )), messages);
});

test('switching conversations adopts the new conversation cutoff', () => {
  const cutoffAt = new Date('2026-12-17T10:00:00.000Z');

  assert.deepEqual(
    reconcileConversationHistoryCutoff({
      conversationId: 'conversation-a',
      cutoffAt: new Date('2026-12-18T10:00:00.000Z')
    }, 'conversation-b', cutoffAt),
    { conversationId: 'conversation-b', cutoffAt }
  );
});

test('the active conversation retains an event cutoff while summary data is stale', () => {
  const cutoffAt = new Date('2026-12-18T10:00:00.000Z');

  assert.deepEqual(
    reconcileConversationHistoryCutoff({
      conversationId: 'conversation-a',
      cutoffAt
    }, 'conversation-a', null),
    { conversationId: 'conversation-a', cutoffAt }
  );
});
