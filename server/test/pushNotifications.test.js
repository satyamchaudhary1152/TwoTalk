import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import test from 'node:test';
import { generateVAPIDKeys } from 'web-push';

const vapidKeys = generateVAPIDKeys();
Object.assign(process.env, {
  NODE_ENV: 'test',
  MONGODB_URI: 'mongodb://127.0.0.1:27017/twotalk_push_tests',
  JWT_SECRET: 'test-only-jwt-secret-that-is-at-least-32-characters',
  CLIENT_URL: 'http://localhost:5173',
  USER_ONE_USERNAME: 'legacy-one',
  USER_ONE_EMAIL: 'legacy-one@example.com',
  USER_ONE_DISPLAY_NAME: 'Legacy One',
  USER_ONE_PASSWORD: 'LegacyOnePassword123',
  USER_TWO_USERNAME: 'legacy-two',
  USER_TWO_EMAIL: 'legacy-two@example.com',
  USER_TWO_DISPLAY_NAME: 'Legacy Two',
  USER_TWO_PASSWORD: 'LegacyTwoPassword123',
  VAPID_PUBLIC_KEY: vapidKeys.publicKey,
  VAPID_PRIVATE_KEY: vapidKeys.privateKey,
  VAPID_SUBJECT: 'mailto:push-tests@example.com'
});

const [
  { app },
  { env },
  { Conversation },
  { Message },
  { PushDelivery },
  { PushDeviceSubscription },
  { PushNotificationJob },
  { Session },
  { User },
  { processPendingPushJobs, buildPushPreview, pushProvider },
  { registerActiveDeviceSocket, removeActiveDeviceSocket, updateActiveDeviceSocket }
] = await Promise.all([
  import('../src/app.js'),
  import('../src/config/env.js'),
  import('../src/models/Conversation.js'),
  import('../src/models/Message.js'),
  import('../src/models/PushDelivery.js'),
  import('../src/models/PushDeviceSubscription.js'),
  import('../src/models/PushNotificationJob.js'),
  import('../src/models/Session.js'),
  import('../src/models/User.js'),
  import('../src/services/pushNotifications.js'),
  import('../src/services/activeDevices.js')
]);

function sessionIdForUser(userId) {
  const hex = String(userId).slice(-12).padStart(12, '0');
  return `550e8400-e29b-41d4-a716-${hex}`;
}

function patch(target, key, value) {
  const original = target[key];
  target[key] = value;
  return () => { target[key] = original; };
}

function fakeDeliveryState() {
  const deliveries = new Map();
  return {
    deliveries,
    findOneAndUpdate: async (filter, _update, options) => {
      if (options?.upsert) {
        const key = `${String(filter.messageId)}:${String(filter.subscriptionId)}`;
        if (!deliveries.has(key)) {
          deliveries.set(key, {
            _id: new mongoose.Types.ObjectId(),
            messageId: filter.messageId,
            subscriptionId: filter.subscriptionId,
            status: 'pending',
            attemptCount: 0
          });
        }
        return deliveries.get(key);
      }
      const delivery = [...deliveries.values()].find((item) => String(item._id) === String(filter._id));
      if (!delivery || ['sent', 'suppressed', 'expired', 'failed'].includes(delivery.status)) return null;
      delivery.status = 'sending';
      delivery.attemptCount += 1;
      return delivery;
    },
    updateOne: async (filter, update) => {
      const delivery = [...deliveries.values()].find((item) => String(item._id) === String(filter._id));
      if (delivery) delivery.status = update.$set.status;
      return { modifiedCount: delivery ? 1 : 0 };
    }
  };
}

function setupPushJobMocks({ subscriptions, message, conversation, sender, sendNotification, jobClaimLimit = 1 }) {
  const senderId = String(message.senderId);
  const recipientId = conversation.participants.find((id) => String(id) !== senderId);
  const deliveryState = fakeDeliveryState();
  const queriedUsers = [];
  let claims = 0;
  const restores = [
    patch(PushNotificationJob, 'findOneAndUpdate', async (_filter, _update, options) => {
      if (options?.upsert) return {};
      if (claims < jobClaimLimit) {
        claims += 1;
        return { _id: new mongoose.Types.ObjectId(), messageId: message._id, attemptCount: claims };
      }
      return null;
    }),
    patch(PushNotificationJob, 'updateOne', async () => ({ modifiedCount: 1 })),
    patch(PushDelivery, 'findOneAndUpdate', deliveryState.findOneAndUpdate),
    patch(PushDelivery, 'updateOne', deliveryState.updateOne),
    patch(Message, 'findById', async () => message),
    patch(Conversation, 'findById', () => ({ select: async () => conversation })),
    patch(User, 'findById', () => ({ select: async () => sender })),
    patch(PushDeviceSubscription, 'find', (filter) => {
      queriedUsers.push(String(filter.userId));
      return { select: async () => subscriptions };
    }),
    patch(PushDeviceSubscription, 'deleteOne', async () => ({ deletedCount: 0 })),
    patch(pushProvider, 'sendNotification', sendNotification)
  ];
  return {
    recipientId,
    queriedUsers,
    deliveryState,
    restore: () => restores.reverse().forEach((restore) => restore())
  };
}

function messageFixture() {
  const senderId = new mongoose.Types.ObjectId();
  const recipientId = new mongoose.Types.ObjectId();
  const conversationId = new mongoose.Types.ObjectId();
  return {
    message: {
      _id: new mongoose.Types.ObjectId(),
      conversationId,
      senderId,
      type: 'text',
      text: '  Hello from TwoTalk  ',
      createdAt: new Date(),
      hiddenFor: [],
      deletedForBothAt: null
    },
    conversation: {
      _id: conversationId,
      participants: [senderId, recipientId],
      historyCutoffs: new Map(),
      bothHistoryCutoff: null
    },
    sender: { displayName: 'Sender Name', username: 'sender' }
  };
}

test('message preview is bounded and image messages stay generic', () => {
  assert.equal(buildPushPreview({ type: 'text', text: '  hello  there  ' }), 'hello there');
  assert.equal(buildPushPreview({ type: 'image', text: 'private caption' }), 'Shared a photo');
  assert.equal(buildPushPreview({ type: 'text', text: '' }), 'Sent you a message');
});

test('push dispatch sends once per device and suppresses only the visible device', async () => {
  const { message, conversation, sender } = messageFixture();
  const deviceOne = '11111111-1111-4111-8111-111111111111';
  const deviceTwo = '22222222-2222-4222-8222-222222222222';
  const subscriptionOne = { _id: new mongoose.Types.ObjectId(), deviceId: deviceOne, endpoint: 'https://push.example/one', keys: {} };
  const subscriptionTwo = { _id: new mongoose.Types.ObjectId(), deviceId: deviceTwo, endpoint: 'https://push.example/two', keys: {} };
  const requests = [];
  const mock = setupPushJobMocks({
    subscriptions: [subscriptionOne, subscriptionTwo],
    message,
    conversation,
    sender,
    sendNotification: async (subscription, payload) => {
      requests.push({ subscription, payload: JSON.parse(payload) });
    }
  });
  const socketId = 'visible-tab';
  registerActiveDeviceSocket(mock.recipientId, deviceOne, socketId);
  updateActiveDeviceSocket(mock.recipientId, deviceOne, socketId, {
    conversationId: String(conversation._id),
    visible: true
  });
  try {
    await processPendingPushJobs();
    assert.equal(requests.length, 1);
    assert.equal(requests[0].subscription.endpoint, subscriptionTwo.endpoint);
    assert.equal(requests[0].payload.title, 'Sender Name');
    assert.equal(requests[0].payload.body, 'Hello from TwoTalk');
    assert.equal(requests[0].payload.conversationId, String(conversation._id));
    assert.equal(requests[0].payload.messageId, String(message._id));
    assert.deepEqual(mock.queriedUsers, [String(mock.recipientId)]);
    assert.equal([...mock.deliveryState.deliveries.values()].filter((item) => item.status === 'suppressed').length, 1);
  } finally {
    removeActiveDeviceSocket(mock.recipientId, deviceOne, socketId);
    mock.restore();
  }
});

test('delivery ledger prevents a duplicate send when a message job is retried', async () => {
  const { message, conversation, sender } = messageFixture();
  const subscription = {
    _id: new mongoose.Types.ObjectId(),
    deviceId: '33333333-3333-4333-8333-333333333333',
    endpoint: 'https://push.example/device',
    keys: {}
  };
  let sends = 0;
  const mock = setupPushJobMocks({
    subscriptions: [subscription],
    message,
    conversation,
    sender,
    jobClaimLimit: 2,
    sendNotification: async () => { sends += 1; }
  });
  try {
    await processPendingPushJobs();
    assert.equal(sends, 1);
    assert.ok([...mock.deliveryState.deliveries.values()].some((item) => item.status === 'sent'));
  } finally {
    mock.restore();
  }
});

test('expired subscriptions are removed without logging subscription data', async () => {
  const { message, conversation, sender } = messageFixture();
  const subscription = {
    _id: new mongoose.Types.ObjectId(),
    deviceId: '44444444-4444-4444-8444-444444444444',
    endpoint: 'https://push.example/expired',
    keys: {}
  };
  const mock = setupPushJobMocks({
    subscriptions: [subscription],
    message,
    conversation,
    sender,
    sendNotification: async () => { throw Object.assign(new Error('provider expired'), { statusCode: 410 }); }
  });
  const deleted = [];
  const restoreDelete = patch(PushDeviceSubscription, 'deleteOne', async (filter) => {
    deleted.push(filter);
    return { deletedCount: 1 };
  });
  try {
    await processPendingPushJobs();
    assert.equal(deleted.length, 1);
    assert.equal(String(deleted[0]._id), String(subscription._id));
    assert.ok([...mock.deliveryState.deliveries.values()].some((item) => item.status === 'expired'));
  } finally {
    restoreDelete();
    mock.restore();
  }
});

test('subscription endpoints are authenticated, private, and scoped to one device', { timeout: 30_000 }, async () => {
  const userId = new mongoose.Types.ObjectId();
  const user = { _id: userId };
  const records = [];
  const sessionId = sessionIdForUser(userId);
  const token = jwt.sign({ sub: String(userId), sid: sessionId }, env.JWT_SECRET, { expiresIn: '5m' });
  const originalFindById = User.findById;
  const originalSessionFindOne = Session.findOne;
  const originalExists = PushDeviceSubscription.exists;
  const originalFindOne = PushDeviceSubscription.findOne;
  const originalFindOneAndUpdate = PushDeviceSubscription.findOneAndUpdate;
  const originalDeleteOne = PushDeviceSubscription.deleteOne;

  User.findById = async () => user;
  Session.findOne = async (filter) => {
    if (
      filter.sessionId === sessionId
      && String(filter.userId) === String(userId)
      && filter.revokedAt === null
      && filter.expiresAt?.$gt instanceof Date
    ) {
      return {
        sessionId,
        userId,
        revokedAt: null,
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
        lastActiveAt: new Date()
      };
    }
    return null;
  };
  PushDeviceSubscription.exists = async (filter) => records.some((item) => (
    String(item.userId) === String(filter.userId) && item.deviceId === filter.deviceId
  ));
  PushDeviceSubscription.findOne = (filter) => ({
    select: async () => records.find((item) => item.endpoint === filter.endpoint) ?? null
  });
  PushDeviceSubscription.findOneAndUpdate = async (filter, update) => {
    let record = records.find((item) => String(item.userId) === String(filter.userId) && item.deviceId === filter.deviceId);
    if (!record) {
      record = { userId: filter.userId, deviceId: filter.deviceId };
      records.push(record);
    }
    Object.assign(record, update.$set);
    return record;
  };
  PushDeviceSubscription.deleteOne = async (filter) => {
    const index = records.findIndex((item) => String(item.userId) === String(filter.userId) && item.deviceId === filter.deviceId);
    if (index >= 0) records.splice(index, 1);
    return { deletedCount: index >= 0 ? 1 : 0 };
  };

  const server = await new Promise((resolve) => {
    const listener = app.listen(0, () => resolve(listener));
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}/api/push`;
  const headers = { Cookie: `twotalk_token=${token}`, 'Content-Type': 'application/json', Origin: 'http://localhost:5173' };
  const request = (path, options = {}) => fetch(`${baseUrl}${path}`, { ...options, headers: { ...headers, ...options.headers } });
  const firstDevice = '55555555-5555-4555-8555-555555555555';
  const secondDevice = '66666666-6666-4666-8666-666666666666';
  const buildSubscription = (deviceId, suffix) => ({
    deviceId,
    subscription: {
      endpoint: `https://fcm.googleapis.com/fcm/send/${suffix}`,
      expirationTime: null,
      keys: { auth: 'abcdefghijklmnopqrstuv', p256dh: 'abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGH' }
    }
  });

  try {
    assert.equal((await fetch(`${baseUrl}/config`)).status, 401);
    const first = await request('/subscriptions', {
      method: 'POST',
      body: JSON.stringify(buildSubscription(firstDevice, 'first'))
    });
    const second = await request('/subscriptions', {
      method: 'POST',
      body: JSON.stringify(buildSubscription(secondDevice, 'second'))
    });
    assert.equal(first.status, 201);
    assert.equal(second.status, 201);
    assert.deepEqual(await first.json(), { enabled: true });

    const configResponse = await request(`/config?deviceId=${firstDevice}`);
    const config = await configResponse.json();
    assert.equal(config.configured, true);
    assert.equal(config.enabled, true);
    assert.equal(config.publicKey, vapidKeys.publicKey);
    assert.equal(JSON.stringify(config).includes('privateKey'), false);
    assert.equal(JSON.stringify(config).includes('abcdefghijklmnopqrstuv'), false);
    assert.equal(records.length, 2);

    const invalidEndpoint = await request('/subscriptions', {
      method: 'POST',
      body: JSON.stringify({
        ...buildSubscription('77777777-7777-4777-8777-777777777777', 'internal'),
        subscription: {
          ...buildSubscription('77777777-7777-4777-8777-777777777777', 'internal').subscription,
          endpoint: 'https://127.0.0.1/private'
        }
      })
    });
    assert.equal(invalidEndpoint.status, 400);
    assert.equal(records.length, 2);

    const removal = await request('/subscriptions', {
      method: 'DELETE',
      body: JSON.stringify({ deviceId: firstDevice })
    });
    assert.equal(removal.status, 204);
    assert.equal(records.length, 1);
    assert.equal(records[0].deviceId, secondDevice);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    User.findById = originalFindById;
    Session.findOne = originalSessionFindOne;
    PushDeviceSubscription.exists = originalExists;
    PushDeviceSubscription.findOne = originalFindOne;
    PushDeviceSubscription.findOneAndUpdate = originalFindOneAndUpdate;
    PushDeviceSubscription.deleteOne = originalDeleteOne;
  }
});