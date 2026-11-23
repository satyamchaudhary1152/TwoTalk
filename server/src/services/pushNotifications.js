import * as webPushModule from 'web-push';
import { env } from '../config/env.js';
import { Conversation } from '../models/Conversation.js';
import { Message } from '../models/Message.js';
import { PushDelivery } from '../models/PushDelivery.js';
import { PushDeviceSubscription } from '../models/PushDeviceSubscription.js';
import { PushNotificationJob } from '../models/PushNotificationJob.js';
import { User } from '../models/User.js';
import { isMessageVisibleToUser } from './messageVisibility.js';
import { isDeviceViewingConversation } from './activeDevices.js';

const maxAttempts = 5;
const leaseDurationMs = 2 * 60 * 1000;
const jobBatchSize = 20;
let workerTimer;
let workerRunning = false;
export const pushProvider = { ...webPushModule };

if (env.vapidConfigured) {
  pushProvider.setVapidDetails(env.VAPID_SUBJECT, env.VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_KEY);
}

export async function enqueuePrivateMessageNotification(message, conversation) {
  if (!env.vapidConfigured || !['text', 'image'].includes(message.type)) return;
  const recipientId = conversation.participants.find((id) => String(id) !== String(message.senderId));
  if (!recipientId) return;
  await PushNotificationJob.findOneAndUpdate(
    { messageId: message._id },
    {
      $setOnInsert: {
        messageId: message._id,
        status: 'pending',
        attemptCount: 0,
        nextAttemptAt: new Date()
      }
    },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
}

async function claimNextJob(now) {
  return PushNotificationJob.findOneAndUpdate({
    $or: [
      { status: { $in: ['pending', 'retry'] }, nextAttemptAt: { $lte: now } },
      { status: 'sending', leaseUntil: { $lte: now } }
    ]
  }, {
    $set: { status: 'sending', leaseUntil: new Date(now.getTime() + leaseDurationMs) },
    $inc: { attemptCount: 1 }
  }, { new: true, sort: { nextAttemptAt: 1, createdAt: 1 } });
}

async function claimDelivery(messageId, userId, subscriptionId, now) {
  let delivery;
  try {
    delivery = await PushDelivery.findOneAndUpdate(
      { messageId, subscriptionId },
      {
        $setOnInsert: { messageId, subscriptionId, userId, status: 'pending', attemptCount: 0 }
      },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
  } catch (error) {
    if (error?.code !== 11000) throw error;
    delivery = await PushDelivery.findOne({ messageId, subscriptionId });
  }
  if (!delivery) return null;
  return PushDelivery.findOneAndUpdate({
    _id: delivery._id,
    $or: [
      { status: { $in: ['pending', 'failed'] } },
      { status: 'sending', leaseUntil: { $lte: now } }
    ]
  }, {
    $set: { status: 'sending', leaseUntil: new Date(now.getTime() + leaseDurationMs) },
    $inc: { attemptCount: 1 }
  }, { new: true });
}

async function finishDelivery(delivery, status) {
  await PushDelivery.updateOne(
    { _id: delivery._id },
    { $set: { status, leaseUntil: null } }
  );
}

function messagePreview(message) {
  if (message.type === 'image') return 'Shared a photo';
  return String(message.text ?? '').replace(/\s+/g, ' ').trim().slice(0, 160) || 'Sent you a message';
}

async function deliverToSubscription({ message, conversation, sender, recipientId, subscription }) {
  const now = new Date();
  const delivery = await claimDelivery(message._id, recipientId, subscription._id, now);
  if (!delivery) return false;

  if (isDeviceViewingConversation(recipientId, subscription.deviceId, conversation._id)) {
    await finishDelivery(delivery, 'suppressed');
    return false;
  }

  try {
    await pushProvider.sendNotification({
      endpoint: subscription.endpoint,
      expirationTime: subscription.expirationTime?.getTime() ?? null,
      keys: subscription.keys
    }, JSON.stringify({
      title: sender?.displayName || sender?.username || 'New message',
      body: messagePreview(message),
      conversationId: String(conversation._id),
      messageId: String(message._id)
    }), { TTL: 86400, urgency: 'normal' });
    await finishDelivery(delivery, 'sent');
    return false;
  } catch (error) {
    const statusCode = Number(error?.statusCode);
    if (statusCode === 404 || statusCode === 410) {
      await PushDeviceSubscription.deleteOne({ _id: subscription._id });
      await finishDelivery(delivery, 'expired');
      return false;
    }

    await finishDelivery(delivery, 'failed');
    if (statusCode >= 400 && statusCode < 500 && statusCode !== 408 && statusCode !== 429) {
      console.error('Push provider rejected a notification:', statusCode);
      return false;
    }
    if (delivery.attemptCount < maxAttempts) {
      console.error('Web Push delivery will be retried:', error?.name ?? 'PushError');
      return true;
    }
    console.error('Web Push delivery exhausted retries:', error?.name ?? 'PushError');
    return false;
  }
}

async function deliverJob(job) {
  const message = await Message.findById(job.messageId);
  if (!message || !['text', 'image'].includes(message.type)) return false;
  const conversation = await Conversation.findById(message.conversationId)
    .select('participants historyCutoffs bothHistoryCutoff');
  if (!conversation) return false;
  const recipientId = conversation.participants.find((id) => String(id) !== String(message.senderId));
  if (!recipientId || !isMessageVisibleToUser(message, conversation, recipientId)) return false;

  const [sender, subscriptions] = await Promise.all([
    User.findById(message.senderId).select('displayName username'),
    PushDeviceSubscription.find({ userId: recipientId }).select('+endpoint +keys.auth +keys.p256dh')
  ]);
  let shouldRetry = false;
  for (const subscription of subscriptions) {
    if (await deliverToSubscription({ message, conversation, sender, recipientId, subscription })) {
      shouldRetry = true;
    }
  }
  return shouldRetry;
}

function retryDelay(attemptCount) {
  return Math.min(15 * 60 * 1000, 15 * 1000 * (2 ** Math.max(0, attemptCount - 1)));
}

async function processOneJob(now) {
  const job = await claimNextJob(now);
  if (!job) return false;
  try {
    const shouldRetry = await deliverJob(job);
    const exhausted = shouldRetry && job.attemptCount >= maxAttempts;
    await PushNotificationJob.updateOne(
      { _id: job._id },
      {
        $set: {
          status: shouldRetry && !exhausted ? 'retry' : exhausted ? 'failed' : 'completed',
          nextAttemptAt: new Date(Date.now() + retryDelay(job.attemptCount)),
          leaseUntil: null
        }
      }
    );
  } catch (error) {
    const exhausted = job.attemptCount >= maxAttempts;
    await PushNotificationJob.updateOne(
      { _id: job._id },
      {
        $set: {
          status: exhausted ? 'failed' : 'retry',
          nextAttemptAt: new Date(Date.now() + retryDelay(job.attemptCount)),
          leaseUntil: null
        }
      }
    );
    console.error('Push notification job failed:', error?.name ?? 'PushError');
  }
  return true;
}

export async function processPendingPushJobs() {
  if (!env.vapidConfigured || workerRunning) return;
  workerRunning = true;
  try {
    for (let count = 0; count < jobBatchSize; count += 1) {
      if (!await processOneJob(new Date())) break;
    }
  } finally {
    workerRunning = false;
  }
}

export function startPushNotificationWorker() {
  if (!env.vapidConfigured || workerTimer) return;
  const reportWorkerError = (error) => {
    console.error('Push notification worker failed:', error?.name ?? 'PushError');
  };
  void processPendingPushJobs().catch(reportWorkerError);
  workerTimer = setInterval(() => { void processPendingPushJobs().catch(reportWorkerError); }, 30_000);
  workerTimer.unref?.();
}

export function buildPushPreview(message) {
  return messagePreview(message);
}
