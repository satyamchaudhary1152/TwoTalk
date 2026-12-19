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
  privacy: privacyPatchSchema.optional(),
  chat: z.object({
    wallpaper: z.object({
      type: z.enum(['default', 'solid', 'pattern', 'custom']),
      value: z.string().max(2048).optional().default(''),
      customImageUrl: z.string().max(2048).optional().default('')
        .refine((value) => {
          if (!value) return true;
          try { return new URL(value).hostname === 'res.cloudinary.com'; } catch { return false; }
        }, 'Custom wallpaper must be hosted by Cloudinary.')
    }).optional(),
    messages: z.object({
      enterToSend: z.boolean().optional(),
      linkPreviews: z.boolean().optional(),
      showTimestamps: z.boolean().optional()
    }).strict().optional(),
    media: z.object({
      autoDownloadImages: z.boolean().optional(),
      autoDownloadVideos: z.boolean().optional(),
      autoDownloadDocuments: z.boolean().optional(),
      saveReceivedMedia: z.boolean().optional()
    }).strict().optional()
  }).strict().optional(),
  revision: z.number().int().min(1).optional()
}).strict().refine(({ privacy, chat }) => (
  (privacy && Object.keys(privacy).length > 0)
  || (chat && Object.keys(chat).length > 0)
), {
  message: 'Provide at least one preference.'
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
    const { privacy, chat, revision } = patchSchema.parse(req.body);
    if (chat?.wallpaper) {
      const { type, value, customImageUrl } = chat.wallpaper;
      if (type === 'solid' && !/^#[0-9a-f]{6}$/i.test(value)) {
        return res.status(400).json({ error: 'Invalid solid wallpaper value.' });
      }
      if (type === 'pattern' && !['dots', 'waves', 'petals'].includes(value)) {
        return res.status(400).json({ error: 'Invalid wallpaper pattern.' });
      }
      if (type === 'custom') {
        try {
          const url = new URL(customImageUrl);
          const ownerFolder = `/twotalk/user_${String(req.user._id)}/`;
          if (url.protocol !== 'https:' || url.hostname !== 'res.cloudinary.com' || !url.pathname.includes(ownerFolder)) {
            return res.status(400).json({ error: 'A valid custom wallpaper uploaded by this account is required.' });
          }
        } catch {
          return res.status(400).json({ error: 'A valid custom wallpaper uploaded by this account is required.' });
        }
      }
    }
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
    const update = {};
    if (privacy) {
      for (const [key, value] of Object.entries(privacy)) update[`privacy.${key}`] = value;
    }
    if (chat) {
      for (const [section, values] of Object.entries(chat)) {
        if (!values) continue;
        for (const [key, value] of Object.entries(values)) update[`chat.${section}.${key}`] = value;
      }
    }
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

    if (privacy) await emitPrivacyUpdateForUser(req.user._id);
    return res.json({ preferences: await getEffectivePreferences(req.user._id) });
  } catch (error) {
    return next(error);
  }
});

router.delete('/me', async (req, res, next) => {
  try {
    await UserPreferences.findOneAndUpdate(
      { user: req.user._id },
      {
        $set: {
          chat: {
            wallpaper: { type: 'default', value: '', customImageUrl: '' },
            messages: { enterToSend: true, linkPreviews: true, showTimestamps: true },
            media: {
              autoDownloadImages: true,
              autoDownloadVideos: false,
              autoDownloadDocuments: false,
              saveReceivedMedia: true
            }
          }
        },
        $setOnInsert: { user: req.user._id },
        $inc: { revision: 1 }
      },
      { upsert: true, new: true, setDefaultsOnInsert: true, runValidators: true }
    );
    res.json({ preferences: await getEffectivePreferences(req.user._id) });
  } catch (error) {
    next(error);
  }
});

export default router;
