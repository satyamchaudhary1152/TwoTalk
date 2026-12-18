import assert from 'node:assert/strict';
import test from 'node:test';
import {
  readPinnedConversationIds,
  removeUnavailablePinnedConversations,
  togglePinnedConversation,
  writePinnedConversationIds
} from '../src/utils/pinnedConversations.js';

function createStorage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem(key) { return values.get(key) ?? null; },
    setItem(key, value) { values.set(key, value); }
  };
}

test('pinned conversation IDs persist in per-user local storage', () => {
  const storage = createStorage();
  const ids = togglePinnedConversation(new Set(), 'conversation-a');

  writePinnedConversationIds('pins:user-a', ids, storage);

  assert.deepEqual(readPinnedConversationIds('pins:user-a', storage), new Set(['conversation-a']));
  assert.deepEqual(readPinnedConversationIds('pins:user-b', storage), new Set());
});

test('unpinning and removing unavailable conversations keeps local pins accurate', () => {
  const pinned = new Set(['conversation-a', 'conversation-b']);
  const unpinned = togglePinnedConversation(pinned, 'conversation-a');
  const available = removeUnavailablePinnedConversations(unpinned, [{ _id: 'conversation-b' }]);

  assert.deepEqual(available, new Set(['conversation-b']));
});

test('malformed local storage data is surfaced to the caller', () => {
  const storage = createStorage({ 'pins:user-a': '{"conversation":"a"}' });

  assert.throws(() => readPinnedConversationIds('pins:user-a', storage), /invalid format/);
});
