import assert from 'node:assert/strict';
import test from 'node:test';
import {
  getMessageHistoryCutoff,
  isMessageVisibleToUser,
  visibleMessagesFilter
} from '../src/services/messageVisibility.js';

test('message visibility combines personal and shared cutoffs', () => {
  const personalCutoff = new Date('2026-01-02T00:00:00.000Z');
  const sharedCutoff = new Date('2026-01-03T00:00:00.000Z');
  const conversation = {
    _id: 'conversation-id',
    historyCutoffs: new Map([['user-id', personalCutoff]]),
    bothHistoryCutoff: sharedCutoff
  };

  assert.equal(getMessageHistoryCutoff(conversation, 'user-id'), sharedCutoff);
  assert.deepEqual(visibleMessagesFilter(conversation, 'user-id'), {
    conversationId: 'conversation-id',
    deletedForBothAt: null,
    hiddenFor: { $ne: 'user-id' },
    createdAt: { $gt: sharedCutoff }
  });
});

test('messages without history markers remain visible until a cutoff is set', () => {
  const conversation = { _id: 'conversation-id', historyCutoffs: new Map(), bothHistoryCutoff: null };
  assert.deepEqual(visibleMessagesFilter(conversation, 'user-id'), {
    conversationId: 'conversation-id',
    deletedForBothAt: null,
    hiddenFor: { $ne: 'user-id' }
  });
});

test('messages before a clear stay hidden while messages after it can reappear', () => {
  const cutoff = new Date('2026-01-03T00:00:00.000Z');
  const conversation = {
    historyCutoffs: new Map([['user-id', cutoff]]),
    bothHistoryCutoff: null
  };
  const oldMessage = {
    createdAt: new Date('2026-01-02T23:59:59.999Z'),
    hiddenFor: [],
    deletedForBothAt: null
  };
  const newMessage = {
    createdAt: new Date('2026-01-03T00:00:00.001Z'),
    hiddenFor: [],
    deletedForBothAt: null
  };

  assert.equal(isMessageVisibleToUser(oldMessage, conversation, 'user-id'), false);
  assert.equal(isMessageVisibleToUser(newMessage, conversation, 'user-id'), true);
  assert.equal(isMessageVisibleToUser({ ...newMessage, hiddenFor: ['user-id'] }, conversation, 'user-id'), false);
  assert.equal(isMessageVisibleToUser({ ...newMessage, deletedForBothAt: cutoff }, conversation, 'user-id'), false);
});
