import { Router } from 'express';
import { authenticate } from '../middleware/auth.js';
import { getIceServers } from '../services/iceServers.js';

const router = Router();

router.get('/ice-servers', authenticate, (req, res) => {
  res.json({ iceServers: getIceServers(req.user._id) });
});

export default router;
