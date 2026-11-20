import { Router } from 'express';
import { z } from 'zod';
import { authenticate } from '../middleware/auth.js';

const router = Router();
const updateSchema = z.object({
  displayName: z.string().trim().min(1).max(60).optional(),
  profilePicture: z.string().url().max(2048).refine((value) => {
    try { return new URL(value).hostname === 'res.cloudinary.com'; } catch { return false; }
  }, 'Profile picture must be hosted by Cloudinary.').optional()
}).strict();

router.use(authenticate);
router.get('/me', (req, res) => res.json({ user: req.user.toJSON() }));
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
