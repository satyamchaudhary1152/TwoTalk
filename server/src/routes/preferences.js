import { Router } from 'express';
import { z } from 'zod';
import { authenticate } from '../middleware/auth.js';
import { UserPreferences } from '../models/UserPreferences.js';
import { getEffectivePreferences } from '../services/privacy.js';
import { emitPrivacyUpdateForUser } from '../sockets/index.js';

const router = Router();
const visibility = z.enum(['everyone', 'contacts', 'nobody']);
const privacyPatchSchema = z.object({
  phoneVisibility: visibility.optional(),
  phoneDiscovery: visibility.optional(),
  lastSeenVisibility: visibility.optional(),
  onlineVisibility: visibility.optional(),
  profilePhotoVisibility: visibility.optional(),
  aboutVisibility: visibility.optional(),
  readReceipts: z.boolean().optional()
}).strict();
const patchSchema = z.object({
  privacy: privacyPatchSchema,
  revision: z.number().int().min(1).optional()
}).strict().refine(({ privacy }) => Object.keys(privacy).length > 0, {
  message: 'Provide at least one privacy preference.'
});

router.use(authenticate);

router.get('/me', async (req, res, next) => {
  try {
    res.json({ preferences: await getEffectivePreferences(req.user._id) });
  } catch (error) {
    next(error);
  }
});

router.patch('/me', async (req, res, next) => {
  try {
    const { privacy, revision } = patchSchema.parse(req.body);
    let document;
    try {
      document = await UserPreferences.findOneAndUpdate(
        { user: req.user._id },
        { $setOnInsert: { user: req.user._id } },
        { upsert: true, new: true, setDefaultsOnInsert: true, runValidators: true }
      );
    } catch (error) {
      if (error?.code !== 11000) throw error;
      document = await UserPreferences.findOne({ user: req.user._id });
    }

    const expectedRevision = revision ?? document.revision;
    const update = Object.fromEntries(
      Object.entries(privacy).map(([key, value]) => [`privacy.${key}`, value])
    );
    const updated = await UserPreferences.findOneAndUpdate(
      { user: req.user._id, revision: expectedRevision },
      { $set: update, $inc: { revision: 1 } },
      { new: true, runValidators: true }
    );
    if (!updated) {
      const current = await UserPreferences.findOne({ user: req.user._id }).select('revision').lean();
      return res.status(409).json({
        error: 'Privacy preferences changed in another session. Reload the latest settings and try again.',
        currentRevision: current?.revision ?? 1
      });
    }

    await emitPrivacyUpdateForUser(req.user._id);
    return res.json({ preferences: await getEffectivePreferences(req.user._id) });
  } catch (error) {
    return next(error);
  }
});

export default router;
