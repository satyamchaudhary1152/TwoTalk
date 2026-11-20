import { Router } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { User } from '../models/User.js';
import { env } from '../config/env.js';
import { authenticate } from '../middleware/auth.js';
import { clearAuthCookie, setAuthCookie } from '../utils/cookies.js';

const router = Router();
const loginSchema = z.object({
  username: z.string().trim().min(1).max(254),
  password: z.string().min(1).max(200)
});

router.post('/login', async (req, res, next) => {
  try {
    const input = loginSchema.parse(req.body);
    const login = input.username.toLowerCase();
    const account = env.allowedAccounts.find((item) => item.username === login || item.email === login);
    const user = account
      ? await User.findOne({ username: account.username }).select('+passwordHash')
      : null;
    const valid = user ? await bcrypt.compare(input.password, user.passwordHash) : false;
    if (!user || !valid) return res.status(401).json({ error: 'Incorrect username or password.' });

    const token = jwt.sign({ sub: String(user._id) }, env.JWT_SECRET, { expiresIn: '7d' });
    setAuthCookie(res, token);
    res.json({ user: user.toJSON() });
  } catch (error) {
    next(error);
  }
});

router.post('/logout', (_req, res) => {
  clearAuthCookie(res);
  res.status(204).end();
});

router.get('/me', authenticate, (req, res) => res.json({ user: req.user.toJSON() }));

export default router;
