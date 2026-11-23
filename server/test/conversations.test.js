import assert from 'node:assert/strict';
import test from 'node:test';
import { Conversation } from '../src/models/Conversation.js';
import { User } from '../src/models/User.js';
import { assertConversationAccess, startOrGetPrivateConversation } from '../src/services/conversation.js';

const userA = '64b000000000000000000001';
const userB = '64b000000000000000000002';
const userC = '64b000000000000000000003';

function mockConversation(id, participants) {
  const pairKey = [...participants].sort().join(':');
  return { _id: id, pairKey, participants };
}

test('reuses the legacy pair regardless of which participant starts the conversation', async (t) => {
  const legacyConversation = mockConversation('64b000000000000000000010', [userA, userB]);
  const originalFind = User.find;
  const originalFindOne = Conversation.findOne;
  const originalCreate = Conversation.create;
  let created = false;
  t.after(() => {
    User.find = originalFind;
    Conversation.findOne = originalFindOne;
  });
  User.find = () => ({ select: async () => [{ _id: userA }, { _id: userB }] });
  Conversation.findOne = async () => legacyConversation;
  Conversation.create = async () => {
    created = true;
    throw new Error('Existing conversations must be reused.');
  };
  t.after(() => { Conversation.create = originalCreate; });

  assert.equal(await startOrGetPrivateConversation(userA, userB), legacyConversation);
  assert.equal(await startOrGetPrivateConversation(userB, userA), legacyConversation);
  assert.equal(created, false);
});

test('creates separate two-person conversations and reuses a concurrently created pair', async (t) => {
  const originalFind = User.find;
  const originalFindOne = Conversation.findOne;
  const originalCreate = Conversation.create;
  const stored = new Map();
  t.after(() => {
    User.find = originalFind;
    Conversation.findOne = originalFindOne;
    Conversation.create = originalCreate;
  });
  User.find = (query) => ({
    select: async () => query._id.$in.map((id) => ({ _id: id }))
  });
  Conversation.findOne = async ({ pairKey }) => stored.get(pairKey) ?? null;
  Conversation.create = async ({ pairKey, participants }) => {
    const conversation = { _id: `64b00000000000000000001${stored.size}`, pairKey, participants };
    stored.set(pairKey, conversation);
    if (pairKey === [userA, userC].sort().join(':')) {
      throw Object.assign(new Error('Duplicate pair created concurrently'), { code: 11000 });
    }
    return conversation;
  };

  const first = await startOrGetPrivateConversation(userA, userC);
  const reversed = await startOrGetPrivateConversation(userC, userA);
  const other = await startOrGetPrivateConversation(userB, userC);

  assert.equal(reversed, first);
  assert.notEqual(other, first);
  assert.deepEqual(first.participants, [userA, userC].sort());
  assert.deepEqual(other.participants, [userB, userC].sort());
  assert.equal(first.participants.length, 2);
  assert.equal(other.participants.length, 2);
});

test('rejects access when the requester is not a conversation participant', async (t) => {
  const originalFindOne = Conversation.findOne;
  let query;
  t.after(() => { Conversation.findOne = originalFindOne; });
  Conversation.findOne = async (value) => {
    query = value;
    return null;
  };

  await assert.rejects(
    assertConversationAccess('64b000000000000000000010', userC),
    (error) => error.status === 404
  );
  assert.equal(query.participants, userC);
});
