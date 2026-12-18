import assert from 'node:assert/strict';
import test from 'node:test';
import mongoose from 'mongoose';

Object.assign(process.env, {
  NODE_ENV: 'test',
  MONGODB_URI: 'mongodb://127.0.0.1:27017/twotalk_privacy_tests',
  JWT_SECRET: 'privacy-test-jwt-secret-at-least-32-characters',
  CLIENT_URL: 'http://localhost:5173'
});

const [{ UserPreferences }, { User }, { Message }, privacy, { serializeMessageWithReply }, { serializeConversationSummary }] = await Promise.all([
  import('../src/models/UserPreferences.js'),
  import('../src/models/User.js'),
  import('../src/models/Message.js'),
  import('../src/services/privacy.js'),
  import('../src/services/messages.js'),
  import('../src/services/conversationSummaries.js')
]);

const subjectId = '64b000000000000000000001';
const viewerId = '64b000000000000000000002';

test('preferences model supplies backward-compatible defaults and rejects invalid or unknown fields', async () => {
  const preferences = new UserPreferences({ user: new mongoose.Types.ObjectId(subjectId) });
  assert.equal(preferences.privacy.phoneDiscovery, 'existing_behavior');
  assert.equal(preferences.privacy.readReceipts, true);
  assert.equal(preferences.revision, 1);
  assert.equal(preferences.schemaVersion, 1);
  assert.equal(UserPreferences.schema.options.timestamps, true);
  assert.equal(UserPreferences.schema.options.strict, 'throw');
  assert.equal(
    UserPreferences.schema.indexes().some(([index, options]) => index.user === 1 && options.unique),
    true
  );
  await preferences.validate();

  const invalid = new UserPreferences({
    user: new mongoose.Types.ObjectId(subjectId),
    privacy: { onlineVisibility: 'friends' }
  });
  await assert.rejects(invalid.validate(), (error) => error.name === 'ValidationError');
  assert.throws(() => new UserPreferences({
    user: new mongoose.Types.ObjectId(subjectId),
    admin: true
  }), /strict/i);
});

test('privacy policies allow everyone, fail closed for contacts and nobody, and always allow self-view', () => {
  const subject = {
    _id: subjectId,
    username: 'private-user',
    displayName: 'Private User',
    profilePicture: 'https://images.example/private.jpg',
    isOnline: true,
    lastSeen: new Date('2025-01-02T03:04:05.000Z'),
    about: 'Private about text',
    phoneNumber: '+14155552671'
  };
  const cases = [
    ['profilePhotoVisibility', 'profilePicture', ''],
    ['aboutVisibility', 'about', ''],
    ['phoneVisibility', 'phoneNumber', undefined],
    ['lastSeenVisibility', 'lastSeen', null],
    ['onlineVisibility', 'isOnline', null]
  ];

  for (const [setting, field, hiddenValue] of cases) {
    for (const value of ['everyone', 'contacts', 'nobody']) {
      const preferences = { privacy: { ...privacy.DEFAULT_PRIVACY, [setting]: value } };
      const output = privacy.serializeUserForViewer(subject, viewerId, preferences);
      const allowed = value === 'everyone';
      assert.equal(privacy.canViewerSeeField(preferences, field, viewerId, subjectId), allowed);
      if (field !== 'phoneNumber') {
        assert.equal(output[field], allowed ? subject[field] : hiddenValue);
      }
    }
  }

  const output = privacy.serializeUserForViewer(subject, viewerId, {
    privacy: { ...privacy.DEFAULT_PRIVACY, profilePhotoVisibility: 'nobody', aboutVisibility: 'contacts' }
  });
  assert.equal(output.profilePicture, '');
  assert.equal(output.about, '');
  assert.equal('phoneNumber' in output, false);
  assert.equal(privacy.serializeUserForViewer(subject, subjectId, {
    privacy: { profilePhotoVisibility: 'nobody', aboutVisibility: 'nobody', phoneVisibility: 'nobody' }
  }).profilePicture, subject.profilePicture);
});

test('phone discovery is independent from profile phone visibility and defaults to existing behavior', () => {
  assert.equal(privacy.canDiscoverByPhone({ privacy: { phoneDiscovery: 'existing_behavior' } }), true);
  assert.equal(privacy.canDiscoverByPhone({ privacy: { phoneDiscovery: 'everyone' } }), true);
  assert.equal(privacy.canDiscoverByPhone({ privacy: { phoneDiscovery: 'contacts' } }), false);
  assert.equal(privacy.canDiscoverByPhone({ privacy: { phoneDiscovery: 'nobody' } }), false);
  assert.equal(privacy.canDiscoverByPhone({ privacy: { phoneDiscovery: 'invalid' } }), false);
  assert.equal(privacy.canViewerSeeField(
    { privacy: { onlineVisibility: 'invalid' } },
    'isOnline',
    viewerId,
    subjectId
  ), false);
});

test('read-receipt serialization hides only the reader status and preserves delivery status', async () => {
  const conversation = { participants: [subjectId, viewerId] };
  const message = {
    _id: '64b000000000000000000010',
    conversationId: '64b000000000000000000020',
    senderId: subjectId,
    replyTo: null,
    type: 'text',
    text: 'Message',
    status: 'read',
    reactions: [],
    clientMessageId: 'receipt-test',
    createdAt: new Date(),
    updatedAt: new Date()
  };
  const hidden = await serializeMessageWithReply(message, subjectId, conversation, {
    recipientReadReceiptsEnabled: false
  });
  const visible = await serializeMessageWithReply(message, subjectId, conversation, {
    recipientReadReceiptsEnabled: true
  });
  const delivered = await serializeMessageWithReply({ ...message, status: 'delivered' }, subjectId, conversation, {
    recipientReadReceiptsEnabled: false
  });

  assert.equal(hidden.status, 'delivered');
  assert.equal(visible.status, 'read');
  assert.equal(delivered.status, 'delivered');
  assert.equal(message.status, 'read');
  assert.equal(privacy.DEFAULT_PRIVACY.readReceipts, true);
});

test('conversation summaries apply profile and presence privacy while preserving unread accounting', async (t) => {
  const originals = {
    userFindById: User.findById,
    messageFindOne: Message.findOne,
    messageCountDocuments: Message.countDocuments,
    preferencesFindOne: UserPreferences.findOne
  };
  const conversation = {
    _id: '64b000000000000000000030',
    participants: [subjectId, viewerId],
    historyCutoffs: new Map(),
    bothHistoryCutoff: null
  };
  const account = {
    _id: subjectId,
    username: 'private-user',
    displayName: 'Private User',
    profilePicture: 'https://images.example/private.jpg',
    isOnline: true,
    lastSeen: new Date('2025-01-02T03:04:05.000Z'),
    phoneNumber: '+14155552671'
  };
  let unreadFilter;
  User.findById = () => ({ select: async () => account });
  Message.findOne = () => ({ sort: async () => null });
  Message.countDocuments = async (filter) => {
    unreadFilter = filter;
    return 2;
  };
  UserPreferences.findOne = () => ({
    select() { return this; },
    lean: async () => ({
      user: subjectId,
      privacy: {
        ...privacy.DEFAULT_PRIVACY,
        profilePhotoVisibility: 'nobody',
        onlineVisibility: 'contacts',
        lastSeenVisibility: 'nobody'
      },
      revision: 2,
      schemaVersion: 1
    })
  });
  t.after(() => {
    User.findById = originals.userFindById;
    Message.findOne = originals.messageFindOne;
    Message.countDocuments = originals.messageCountDocuments;
    UserPreferences.findOne = originals.preferencesFindOne;
  });

  const summary = await serializeConversationSummary(conversation, viewerId);
  assert.equal(summary.otherUser.profilePicture, '');
  assert.equal(summary.otherUser.isOnline, null);
  assert.equal(summary.otherUser.lastSeen, null);
  assert.equal('phoneNumber' in summary.otherUser, false);
  assert.equal(summary.unreadCount, 2);
  assert.deepEqual(unreadFilter.status, { $ne: 'read' });
});
