import { Router } from 'express';
import { z } from 'zod';
import { env } from '../config/env.js';
import { authenticate } from '../middleware/auth.js';
import { PushDeviceSubscription } from '../models/PushDeviceSubscription.js';

const router = Router();
const deviceIdSchema = z.string().uuid();
function isSupportedPushEndpoint(value) {
  const endpoint = new URL(value);
  const hostname = endpoint.hostname.toLowerCase();
  const supportedHost = hostname === 'fcm.googleapis.com'
    || hostname === 'web.push.apple.com'
    || hostname === 'push.services.mozilla.com'
    || hostname.endsWith('.push.services.mozilla.com');
  return endpoint.protocol === 'https:'
    && !endpoint.username
    && !endpoint.password
    && (!endpoint.port || endpoint.port === '443')
    && supportedHost;
}

const subscriptionSchema = z.object({
  endpoint: z.string().url().max(2048).refine(isSupportedPushEndpoint, 'Push endpoint is not supported.'),
  expirationTime: z.number().int().positive().max(8_640_000_000_000_000).nullable().optional(),
  keys: z.object({
    auth: z.string().min(16).max(256).regex(/^[A-Za-z0-9_-]+$/),
    p256dh: z.string().min(32).max(256).regex(/^[A-Za-z0-9_-]+$/)
  }).strict()
}).strict();

router.use(authenticate);

router.get('/config', async (req, res, next) => {
  try {
    const query = z.object({ deviceId: deviceIdSchema.optional() }).strict().parse(req.query);
    const enabled = env.vapidConfigured && query.deviceId
      ? Boolean(await PushDeviceSubscription.exists({ userId: req.user._id, deviceId: query.deviceId }))
      : false;
    res.json({
      configured: env.vapidConfigured,
      publicKey: env.vapidConfigured ? env.VAPID_PUBLIC_KEY : null,
      enabled
    });
  } catch (error) {
    next(error);
  }
});

router.post('/subscriptions', async (req, res, next) => {
  try {
    if (!env.vapidConfigured) {
      return res.status(503).json({ error: 'Push notifications are not configured on this server.' });
    }
    const input = z.object({
      deviceId: deviceIdSchema,
      subscription: subscriptionSchema
    }).strict().parse(req.body);
    const existing = await PushDeviceSubscription.findOne({
      endpoint: input.subscription.endpoint
    }).select('+endpoint');
    if (existing && (
      String(existing.userId) !== String(req.user._id)
      || existing.deviceId !== input.deviceId
    )) {
      return res.status(409).json({ error: 'This browser subscription is already registered to another device.' });
    }

    await PushDeviceSubscription.findOneAndUpdate(
      { userId: req.user._id, deviceId: input.deviceId },
      {
        $set: {
          endpoint: input.subscription.endpoint,
          expirationTime: input.subscription.expirationTime
            ? new Date(input.subscription.expirationTime)
            : null,
          keys: input.subscription.keys
        }
      },
      { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true }
    );
    res.status(201).json({ enabled: true });
  } catch (error) {
    if (error?.code === 11000) {
      return res.status(409).json({ error: 'This browser subscription is already registered to another device.' });
    }
    next(error);
  }
});

router.delete('/subscriptions', async (req, res, next) => {
  try {
    const { deviceId } = z.object({ deviceId: deviceIdSchema }).strict().parse(req.body);
    await PushDeviceSubscription.deleteOne({ userId: req.user._id, deviceId });
    res.status(204).end();
  } catch (error) {
    next(error);
  }
});

export default router;
