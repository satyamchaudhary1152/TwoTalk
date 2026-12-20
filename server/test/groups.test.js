import assert from 'node:assert/strict';
import test from 'node:test';
import jwt from 'jsonwebtoken';

Object.assign(process.env, {
  NODE_ENV: 'test',
  MONGODB_URI: 'mongodb://127.0.0.1:27017/twotalk_group_tests',
  JWT_SECRET: 'groups-test-jwt-secret-at-least-32-characters',
  CLIENT_URL: 'http://localhost:5173',
  GROUP_MAX_MEMBERS: '10',
  GROUP_INVITE_TTL_DAYS: '7'
});

const [
  { app },
  { env },
  { Group },
  { User },
  { UserPreferences },
  { Session },
  { GroupMessage },
  BlockedUser,
  groupService
] = await Promise.all([
  import('../src/app.js'),
  import('../src/config/env.js'),
  import('../src/models/Group.js'),
  import('../src/models/User.js'),
  import('../src/models/UserPreferences.js'),
  import('../src/models/Session.js'),
  import('../src/models/GroupMessage.js'),
  import('../src/models/BlockedUser.js').then((module) => module.default),
  import('../src/services/groups.js')
]);

const ownerId = '64b000000000000000000001';
const memberId = '64b000000000000000000002';
const groupId = '64b000000000000000000010';
const sessionId = '550e8400-e29b-41d4-a716-446655440001';
const owner = {
  _id: ownerId,
  username: 'owner',
  displayName: 'Group Owner',
  profilePicture: '',
  isOnline: true,
  lastSeen: null
};
const member = { ...owner, _id: memberId, username: 'member', displayName: 'Group Member' };

function queryFor(value) {
  return {
    select() { return this; },
    sort() { return this; },
    lean() { return Promise.resolve(value); },
    then(resolve, reject) { return Promise.resolve(value).then(resolve, reject); }
  };
}

async function startServer(t, authenticatedUserId = ownerId) {
  const server = await new Promise((resolve) => {
    const listener = app.listen(0, () => resolve(listener));
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const originalSessionFindOne = Session.findOne;
  const originalUserFindById = User.findById;
  Session.findOne = async (filter) => (
    filter.sessionId === sessionId
    && String(filter.userId) === authenticatedUserId
    && filter.revokedAt === null
    ? { sessionId, userId: ownerId, revokedAt: null, expiresAt: new Date(Date.now() + 60_000) }
    : null
  );
  User.findById = async (id) => (
    String(id) === ownerId ? owner
      : String(id) === memberId ? member
        : null
  );
  t.after(() => {
    Session.findOne = originalSessionFindOne;
    User.findById = originalUserFindById;
  });

  const token = jwt.sign(
    { sub: authenticatedUserId, sid: sessionId },
    env.JWT_SECRET,
    { algorithm: 'HS256', expiresIn: '5m' }
  );
  const request = (path, method = 'GET', body) => fetch(
    `http://127.0.0.1:${server.address().port}/api${path}`,
    {
      method,
      headers: {
        Origin: env.clientOrigins[0],
        Cookie: `twotalk_token=${token}`,
        ...(body ? { 'Content-Type': 'application/json' } : {})
      },
      ...(body ? { body: JSON.stringify(body) } : {})
    }
  );
  return { request, server };
}

function makeGroup(overrides = {}) {
  return {
    _id: groupId,
    name: 'Study group',
    description: '',
    avatarUrl: '',
    ownerId,
    visibility: 'invite',
    settings: {
      memberCanInvite: false,
      memberCanEditGroup: false,
      studyActivityVisibility: 'members'
    },
    members: [{ userId: ownerId, role: 'owner', joinedAt: new Date(), studyActivityVisible: true, notificationLevel: 'all' }],
    invitations: [],
    deletedAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides
  };
}

function installSerializationMocks(t) {
  const originalUserFind = User.find;
  const originalPreferencesFind = UserPreferences.find;
  User.find = () => ({ select: async () => [owner, member] });
  UserPreferences.find = () => queryFor([]);
  t.after(() => {
    User.find = originalUserFind;
    UserPreferences.find = originalPreferencesFind;
  });
}

test('per-user chat clear updates only the current member history cutoff', async (t) => {
  const { request } = await startServer(t);
  const originalFindOne = Group.findOne;
  const originalFindOneAndUpdate = Group.findOneAndUpdate;
  let filter;
  let update;
  Group.findOne = () => queryFor(makeGroup());
  Group.findOneAndUpdate = async (nextFilter, nextUpdate) => {
    filter = nextFilter;
    update = nextUpdate;
    return makeGroup();
  };
  t.after(() => {
    Group.findOne = originalFindOne;
    Group.findOneAndUpdate = originalFindOneAndUpdate;
  });

  const response = await request(`/groups/${groupId}/messages`, 'DELETE');
  assert.equal(response.status, 204);
  assert.equal(String(filter._id), groupId);
  assert.equal(String(filter['members.userId']), ownerId);
  assert.ok(update.$max['members.$.historyCutoffAt']);
  assert.ok(update.$max['members.$.lastReadAt']);
});

test('avatar patch validates account-owned Cloudinary public IDs', async (t) => {
  const { request } = await startServer(t);
  installSerializationMocks(t);
  const originalFindOne = Group.findOne;
  const originalFindOneAndUpdate = Group.findOneAndUpdate;
  let update;
  Group.findOne = () => queryFor(makeGroup());
  Group.findOneAndUpdate = async (_filter, nextUpdate) => {
    update = nextUpdate;
    return makeGroup({
      avatarUrl: 'https://res.cloudinary.com/demo/image/upload/twotalk/user_64b000000000000000000001/avatar',
      avatarPublicId: 'twotalk/user_64b000000000000000000001/avatar'
    });
  };
  t.after(() => {
    Group.findOne = originalFindOne;
    Group.findOneAndUpdate = originalFindOneAndUpdate;
  });

  const invalid = await request(`/groups/${groupId}`, 'PATCH', {
    avatarUrl: 'https://res.cloudinary.com/demo/image/upload/twotalk/user_64b000000000000000000002/avatar',
    avatarPublicId: 'twotalk/user_64b000000000000000000002/avatar'
  });
  assert.equal(invalid.status, 400);
  assert.equal(update, undefined);

  const valid = await request(`/groups/${groupId}`, 'PATCH', {
    avatarUrl: 'https://res.cloudinary.com/demo/image/upload/twotalk/user_64b000000000000000000001/avatar',
    avatarPublicId: 'twotalk/user_64b000000000000000000001/avatar'
  });
  assert.equal(valid.status, 200);
  assert.equal(update.$set.avatarPublicId, 'twotalk/user_64b000000000000000000001/avatar');
});

test('group message deletion persists a deleted state and excludes deleted history', async (t) => {
  const { request } = await startServer(t);
  const originalGroupFindOne = Group.findOne;
  const originalMessageFindOne = GroupMessage.findOne;
  const originalMessageFindOneAndUpdate = GroupMessage.findOneAndUpdate;
  let findFilter;
  let updateFilter;
  let update;
  Group.findOne = () => queryFor(makeGroup());
  GroupMessage.findOne = async (filter) => {
    findFilter = filter;
    return {
      _id: '64b000000000000000000099',
      groupId,
      senderId: ownerId,
      deletedAt: null
    };
  };
  GroupMessage.findOneAndUpdate = async (filter, nextUpdate) => {
    updateFilter = filter;
    update = nextUpdate;
    return {
      _id: '64b000000000000000000099',
      groupId,
      senderId: ownerId,
      deletedAt: new Date()
    };
  };
  t.after(() => {
    Group.findOne = originalGroupFindOne;
    GroupMessage.findOne = originalMessageFindOne;
    GroupMessage.findOneAndUpdate = originalMessageFindOneAndUpdate;
  });

  const response = await request(
    `/groups/${groupId}/messages/64b000000000000000000099`,
    'DELETE'
  );
  assert.equal(response.status, 204);
  assert.equal(findFilter.deletedAt, null);
  assert.equal(updateFilter.deletedAt, null);
  assert.ok(update.$set.deletedAt);
  assert.equal(update.$set.text, '');
});

test('group creation validates input and serializes members without private account fields', async (t) => {
  const { request } = await startServer(t);
  installSerializationMocks(t);
  const originalCreate = Group.create;
  let created;
  Group.create = async (input) => {
    created = input;
    return makeGroup({ ...input, _id: groupId });
  };
  t.after(() => { Group.create = originalCreate; });

  const invalid = await request('/groups', 'POST', {
    name: 'Study group',
    ownerId: memberId
  });
  assert.equal(invalid.status, 400);
  assert.equal(created, undefined);

  const response = await request('/groups', 'POST', {
    name: '  Study group  ',
    description: 'Study together',
    visibility: 'invite'
  });
  const body = await response.json();
  assert.equal(response.status, 201);
  assert.equal(created.name, 'Study group');
  assert.equal(String(created.ownerId), ownerId);
  assert.equal(created.members.length, 1);
  assert.equal(created.members[0].role, 'owner');
  assert.equal(body.group.members[0].username, 'owner');
  assert.equal('phoneNumber' in body.group.members[0], false);
  assert.equal(body.group.settings.studyActivityVisibility, 'members');
  assert.equal(env.GROUP_MAX_MEMBERS, 10);
});

test('group invitation link acceptance uses a one-document membership update', async (t) => {
  const { request } = await startServer(t, memberId);
  installSerializationMocks(t);
  const originalGroupFindOne = Group.findOne;
  const originalGroupFindOneAndUpdate = Group.findOneAndUpdate;
  const originalBlockedExists = BlockedUser.exists;
  const inviteGroup = makeGroup({
    invitations: [{
      _id: '64b000000000000000000099',
      invitedBy: ownerId,
      tokenHash: 'secret-hash',
      expiresAt: new Date(Date.now() + 60_000),
      createdAt: new Date()
    }]
  });
  let atomicFilter;
  let atomicUpdate;
  Group.findOne = () => queryFor(inviteGroup);
  Group.findOneAndUpdate = async (filter, update) => {
    atomicFilter = filter;
    atomicUpdate = update;
    return makeGroup({
      members: [
        ...inviteGroup.members,
        { userId: memberId, role: 'member', joinedAt: new Date() }
      ],
      invitations: []
    });
  };
  BlockedUser.exists = async () => false;
  t.after(() => {
    Group.findOne = originalGroupFindOne;
    Group.findOneAndUpdate = originalGroupFindOneAndUpdate;
    BlockedUser.exists = originalBlockedExists;
  });

  const response = await request('/groups/join/abcdefghijklmnopqrstuvwxyz1234567890AB', 'POST', {});
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.ok(atomicFilter.invitations.$elemMatch.tokenHash);
  assert.equal(atomicFilter.$expr.$lt[1], env.GROUP_MAX_MEMBERS);
  assert.equal(atomicUpdate.$push.members.role, 'member');
  assert.ok(atomicUpdate.$pull.invitations.tokenHash);
  assert.equal(JSON.stringify(body).includes('secret-hash'), false);
});

test('group role checks reject non-admin management and permit configured member invites', () => {
  const group = makeGroup({
    settings: { memberCanInvite: true },
    members: [
      { userId: ownerId, role: 'owner' },
      { userId: memberId, role: 'member' }
    ]
  });

  test('group message idempotency is scoped to a group and sender', () => {
    const idempotencyIndex = GroupMessage.schema.indexes()
      .find(([key, options]) => options.name === 'unique_group_sender_client_message');
    assert.ok(idempotencyIndex);
    assert.deepEqual(idempotencyIndex[0], {
      groupId: 1,
      senderId: 1,
      clientMessageId: 1
    });
    assert.equal(idempotencyIndex[1].unique, true);
  });

  assert.equal(groupService.assertGroupPermission(group, memberId, 'invite'), 'member');
  assert.throws(
    () => groupService.assertGroupPermission(group, memberId, 'manage'),
    (error) => error.status === 403
  );
  assert.throws(
    () => groupService.assertGroupPermission(
      makeGroup({
        settings: { memberCanSendMessages: false },
        members: [
          { userId: ownerId, role: 'owner' },
          { userId: memberId, role: 'member' }
        ]
      }),
      memberId,
      'send'
    ),
    (error) => error.status === 403
  );
});
