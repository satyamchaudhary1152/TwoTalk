import { Router } from 'express';
import { authenticate } from '../middleware/auth.js';
import { env } from '../config/env.js';
import {
  AppleMusicConfigurationError,
  AppleMusicTokenError,
  createAppleMusicDeveloperToken
} from '../services/appleMusic.js';

const router = Router();
router.use(authenticate);

router.get('/apple/developer-token', (_req, res) => {
  try {
    res.json(createAppleMusicDeveloperToken(env));
  } catch (error) {
    if (error instanceof AppleMusicConfigurationError) {
      return res.status(503).json({ error: error.message });
    }
    if (error instanceof AppleMusicTokenError) {
      return res.status(503).json({ error: error.message });
    }
    throw error;
  }
});

export default router;
