import { Router } from 'express';
import { z } from 'zod';
import { authenticate } from '../middleware/auth.js';
import { User } from '../models/User.js';
import {
  canDiscoverByPhone,
  getEffectivePreferences,
  getEffectivePreferencesForUsers,
  serializeUserForViewer
} from '../services/privacy.js';
import { normalizePhoneNumber } from '../utils/identity.js';

const router = Router();
const updateSchema = z.object({
  displayName: z.string().trim().min(1).max(60).optional(),
  profilePicture: z.string().url().max(2048).refine((value) => {
    try { return new URL(value).hostname === 'res.cloudinary.com'; } catch { return false; }
  }, 'Profile picture must be hosted by Cloudinary.').optional()
}).strict();
const searchSchema = z.object({ q: z.string().trim().min(1).max(64) }).strict();

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

router.use(authenticate);
router.get('/me', (req, res) => res.json({ user: req.user.toJSON() }));
router.get('/search', async (req, res, next) => {
  try {
    const { q } = searchSchema.parse(req.query);
    const normalizedUsername = q.toLowerCase();
    const clauses = [
      { username: { $regex: `^${escapeRegex(normalizedUsername)}` } },
      { displayName: { $regex: `^${escapeRegex(q)}`, $options: 'i' } }
    ];
    let phoneNumber = null;
    try {
      phoneNumber = normalizePhoneNumber(q);
    } catch (error) {
      if (!(error instanceof TypeError)) throw error;
    }
    if (phoneNumber) {
      const phoneMatch = await User.findOne({ phoneNumber }).select('_id').lean();
      if (phoneMatch) {
        const preferences = await getEffectivePreferences(phoneMatch._id);
        if (canDiscoverByPhone(preferences)) clauses.push({ _id: phoneMatch._id });
      }
    }

    const users = await User.find({
      _id: { $ne: req.user._id },
      $or: clauses
    })
      .select('_id username displayName profilePicture isOnline lastSeen')
      .sort({ username: 1 })
      .limit(20);
    const preferencesByUser = await getEffectivePreferencesForUsers(users.map((user) => user._id));

    res.json({
      users: users.map((user) => serializeUserForViewer(
        user,
        req.user._id,
        preferencesByUser.get(String(user._id))
      ))
    });
  } catch (error) {
    if (error?.name === 'ZodError') return res.status(400).json({ error: 'Enter a username or phone number to search.' });
    next(error);
  }
});
router.patch('/me', async (req, res, next) => {
  try {
    const update = updateSchema.parse(req.body);
    if (Object.keys(update).length === 0) return res.status(400).json({ error: 'No profile changes provided.' });
    Object.assign(req.user, update);
    await req.user.save();
    res.json({ user: req.user.toJSON() });
  } catch (error) {
    next(error);
  }
});

export default router;
